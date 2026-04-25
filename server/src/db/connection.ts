import Database from 'better-sqlite3';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isRecord, isServerProviderType } from '../types.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
// 比 server/src 多一层目录
const serverRoot = __dirname.includes(`${path.sep}dist${path.sep}`)
  ? path.resolve(__dirname, '..', '..', '..', '..')
  : path.resolve(__dirname, '..', '..');
const dbPath = process.env.DB_PATH || path.join(serverRoot, 'data', 'app.sqlite');

if (dbPath && dbPath !== ':memory:') {
  fs.mkdirSync(path.dirname(dbPath), { recursive: true });
}

export const db: Database.Database = new Database(dbPath);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    name TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    profile_image_url TEXT DEFAULT '',
    disabled INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT ''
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
    compat_json TEXT NOT NULL DEFAULT '{}',
    is_active INTEGER NOT NULL DEFAULT 0,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, id)
  );

  CREATE TABLE IF NOT EXISTS chat_sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    title TEXT NOT NULL DEFAULT '新对话',
    model TEXT NOT NULL DEFAULT '',
    pinned INTEGER NOT NULL DEFAULT 0,
    system_prompt TEXT NOT NULL DEFAULT '',
    context_summary TEXT NOT NULL DEFAULT '',
    compressed_until_id TEXT NOT NULL DEFAULT '',
    compressed_count INTEGER NOT NULL DEFAULT 0,
    context_revision INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_chat_sessions_user_updated
    ON chat_sessions (user_id, pinned DESC, updated_at DESC);

  CREATE TABLE IF NOT EXISTS chat_messages (
    id TEXT PRIMARY KEY,
    session_id TEXT NOT NULL REFERENCES chat_sessions(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    is_user INTEGER NOT NULL DEFAULT 0,
    payload_json TEXT NOT NULL,
    timestamp TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_chat_messages_session_ts
    ON chat_messages (session_id, timestamp);
`);

interface TableColumnInfo {
  name: string;
}

const userCols = (db.prepare('PRAGMA table_info(users)').all() as TableColumnInfo[]).map((c) => c.name);
if (!userCols.includes('disabled')) {
  db.exec('ALTER TABLE users ADD COLUMN disabled INTEGER NOT NULL DEFAULT 0');
}
if (!userCols.includes('updated_at')) {
  db.exec("ALTER TABLE users ADD COLUMN updated_at TEXT NOT NULL DEFAULT ''");
}
const profileCols = (db.prepare('PRAGMA table_info(llm_profiles)').all() as TableColumnInfo[]).map((c) => c.name);
if (!profileCols.includes('compat_json')) {
  db.exec("ALTER TABLE llm_profiles ADD COLUMN compat_json TEXT NOT NULL DEFAULT '{}'");
}
const sessionCols = (db.prepare('PRAGMA table_info(chat_sessions)').all() as TableColumnInfo[]).map((c) => c.name);
if (!sessionCols.includes('context_summary')) {
  db.exec("ALTER TABLE chat_sessions ADD COLUMN context_summary TEXT NOT NULL DEFAULT ''");
}
if (!sessionCols.includes('compressed_until_id')) {
  db.exec("ALTER TABLE chat_sessions ADD COLUMN compressed_until_id TEXT NOT NULL DEFAULT ''");
}
if (!sessionCols.includes('compressed_count')) {
  db.exec('ALTER TABLE chat_sessions ADD COLUMN compressed_count INTEGER NOT NULL DEFAULT 0');
}
if (!sessionCols.includes('context_revision')) {
  db.exec('ALTER TABLE chat_sessions ADD COLUMN context_revision INTEGER NOT NULL DEFAULT 0');
}

interface LegacyLlmConfigRow {
  user_id: string;
  provider: string;
  api_url: string;
  api_key_encrypted: string;
  model: string;
  updated_at: string;
}

export const migrateLegacyLlmConfigs = db.transaction((): number => {
  const hasLegacyTable = db
    .prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'llm_configs'")
    .get();
  if (!hasLegacyTable) return 0;

  const legacyRows = db
    .prepare(
      `SELECT c.user_id, c.provider, c.api_url, c.api_key_encrypted, c.model, c.updated_at
       FROM llm_configs c
       WHERE TRIM(c.api_url) != ''
         AND NOT EXISTS (SELECT 1 FROM llm_profiles p WHERE p.user_id = c.user_id)`
    )
    .all() as LegacyLlmConfigRow[];

  if (legacyRows.length === 0) return 0;

  const insert = db.prepare(
    `INSERT OR IGNORE INTO llm_profiles (
       id, user_id, name, provider, api_url, api_key_encrypted,
       models_json, enabled_models_json, model, compat_json, is_active, updated_at
     ) VALUES (
       'default', @userId, @name, @provider, @apiUrl, @apiKeyEncrypted,
       @modelsJson, @enabledModelsJson, @model, '{}', 1, @updatedAt
     )`
  );

  for (const row of legacyRows) {
    const provider = isServerProviderType(row.provider) ? row.provider : 'custom';
    const name = provider === 'ollama' ? 'Ollama' : provider === 'anthropic' ? 'Anthropic' : 'Default';
    const model = (row.model || '').trim();
    const modelsJson = JSON.stringify(model ? [model] : []);
    insert.run({
      userId: row.user_id,
      name,
      provider,
      apiUrl: row.api_url,
      apiKeyEncrypted: row.api_key_encrypted || '',
      modelsJson,
      enabledModelsJson: modelsJson,
      model,
      updatedAt: row.updated_at || new Date().toISOString(),
    });
  }
  return legacyRows.length;
});

migrateLegacyLlmConfigs();

export const toStr = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback);

export const toNonNegInt = (v: unknown, fallback = 0): number => {
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.floor(n) : fallback;
};

export const parseStringArray = (raw: string | undefined): string[] => {
  try {
    const parsed: unknown = JSON.parse(raw || '[]');
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
};

export const parseJsonObject = (raw: string | undefined): Record<string, unknown> => {
  try {
    const parsed: unknown = JSON.parse(raw || '{}');
    return isRecord(parsed) ? parsed : {};
  } catch {
    return {};
  }
};
