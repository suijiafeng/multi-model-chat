// SQLite 数据层：用户表 + 每用户一份 LLM 接入配置。
// better-sqlite3 是同步 API，路由里直接调用即可，不需要 await。

import Database from 'better-sqlite3';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// DB_PATH 可注入：集成测试指到临时文件，避免污染真实开发库；也便于部署时挂载数据卷
const dbPath = process.env.DB_PATH || path.join(__dirname, '..', 'data', 'app.sqlite');

export const db = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    profile_image_url TEXT DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS llm_configs (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    provider TEXT NOT NULL DEFAULT 'custom',
    api_url TEXT NOT NULL DEFAULT '',
    api_key_encrypted TEXT NOT NULL DEFAULT '',
    model TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS llm_profiles (
    id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '',
    provider TEXT NOT NULL DEFAULT 'custom',
    api_url TEXT NOT NULL DEFAULT '',
    api_key_encrypted TEXT NOT NULL DEFAULT '',
    models_json TEXT NOT NULL DEFAULT '[]',
    enabled_models_json TEXT NOT NULL DEFAULT '[]',
    model TEXT NOT NULL DEFAULT '',
    is_active INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
  );

`);

// ──────────────────────────────────────────────
// 用户
// ──────────────────────────────────────────────

export const findUserByEmail = (email) =>
  db.prepare('SELECT * FROM users WHERE email = ?').get(email.toLowerCase().trim());

export const findUserById = (id) => db.prepare('SELECT * FROM users WHERE id = ?').get(id);

export const insertUser = (user) => {
  db.prepare(
    `INSERT INTO users (id, name, email, password_hash, profile_image_url, created_at)
     VALUES (@id, @name, @email, @password_hash, @profile_image_url, @created_at)`
  ).run(user);
  return findUserById(user.id);
};

// ──────────────────────────────────────────────
// LLM 配置
// ──────────────────────────────────────────────

export const getLlmConfig = (userId) =>
  db.prepare('SELECT * FROM llm_configs WHERE user_id = ?').get(userId);

export const upsertLlmConfig = (userId, { provider, apiUrl, apiKeyEncrypted, model }) => {
  db.prepare(
    `INSERT INTO llm_configs (user_id, provider, api_url, api_key_encrypted, model, updated_at)
     VALUES (@userId, @provider, @apiUrl, @apiKeyEncrypted, @model, @updatedAt)
     ON CONFLICT(user_id) DO UPDATE SET
       provider = excluded.provider,
       api_url = excluded.api_url,
       api_key_encrypted = excluded.api_key_encrypted,
       model = excluded.model,
       updated_at = excluded.updated_at`
  ).run({
    userId,
    provider,
    apiUrl,
    apiKeyEncrypted,
    model,
    updatedAt: new Date().toISOString(),
  });
};

// ──────────────────────────────────────────────
// 多服务商 LLM Profiles
// ──────────────────────────────────────────────

const parseJsonArray = (raw) => {
  try {
    const parsed = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

const mapProfileRow = (row) => {
  if (!row) return null;
  return {
    id: row.id,
    userId: row.user_id,
    name: row.name,
    provider: row.provider,
    api_url: row.api_url,
    api_key_encrypted: row.api_key_encrypted,
    models: parseJsonArray(row.models_json),
    enabledModels: parseJsonArray(row.enabled_models_json),
    model: row.model,
    isActive: Boolean(row.is_active),
    updatedAt: row.updated_at,
  };
};

export const getLlmProfiles = (userId) =>
  db
    .prepare('SELECT * FROM llm_profiles WHERE user_id = ? ORDER BY rowid ASC')
    .all(userId)
    .map(mapProfileRow);

export const getLlmProfileById = (userId, profileId) =>
  mapProfileRow(
    db.prepare('SELECT * FROM llm_profiles WHERE user_id = ? AND id = ?').get(userId, profileId)
  );

export const getActiveLlmProfile = (userId) =>
  mapProfileRow(
    db
      .prepare('SELECT * FROM llm_profiles WHERE user_id = ? ORDER BY is_active DESC, rowid ASC LIMIT 1')
      .get(userId)
  );

export const replaceLlmProfiles = db.transaction((userId, profiles) => {
  db.prepare('DELETE FROM llm_profiles WHERE user_id = ?').run(userId);
  const insert = db.prepare(
    `INSERT INTO llm_profiles (
       id, user_id, name, provider, api_url, api_key_encrypted,
       models_json, enabled_models_json, model, is_active, updated_at
     ) VALUES (
       @id, @userId, @name, @provider, @apiUrl, @apiKeyEncrypted,
       @modelsJson, @enabledModelsJson, @model, @isActive, @updatedAt
     )`
  );
  const now = new Date().toISOString();
  for (const p of profiles) {
    insert.run({
      id: p.id,
      userId,
      name: p.name || '',
      provider: p.provider || 'custom',
      apiUrl: p.apiUrl || '',
      apiKeyEncrypted: p.apiKeyEncrypted || '',
      modelsJson: JSON.stringify(p.models || []),
      enabledModelsJson: JSON.stringify(p.enabledModels || []),
      model: p.model || '',
      isActive: p.isActive ? 1 : 0,
      updatedAt: now,
    });
  }
});
