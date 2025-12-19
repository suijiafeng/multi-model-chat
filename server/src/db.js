// SQLite 数据层：用户表 + 每用户一份 LLM 接入配置。
// better-sqlite3 是同步 API，路由里直接调用即可，不需要 await。

import Database from 'better-sqlite3';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import crypto from 'node:crypto';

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

// 安全增量迁移：旧数据库补齐 llm_profiles.compat_json 列
const profileCols = db.prepare('PRAGMA table_info(llm_profiles)').all().map((c) => c.name);
if (!profileCols.includes('compat_json')) {
  db.exec("ALTER TABLE llm_profiles ADD COLUMN compat_json TEXT NOT NULL DEFAULT '{}'");
}

// 一次性幂等迁移：旧版单配置表 llm_configs 若仍存在且对应用户尚无 llm_profiles，则迁入 llm_profiles
export const migrateLegacyLlmConfigs = db.transaction(() => {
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
    .all();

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
    const provider = ['custom', 'ollama', 'anthropic'].includes(row.provider) ? row.provider : 'custom';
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

const parseJsonObject = (raw) => {
  try {
    const parsed = JSON.parse(raw || '{}');
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? parsed : {};
  } catch {
    return {};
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
    compat: parseJsonObject(row.compat_json),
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
       models_json, enabled_models_json, model, compat_json, is_active, updated_at
     ) VALUES (
       @id, @userId, @name, @provider, @apiUrl, @apiKeyEncrypted,
       @modelsJson, @enabledModelsJson, @model, @compatJson, @isActive, @updatedAt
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
      compatJson: JSON.stringify(p.compat && typeof p.compat === 'object' ? p.compat : {}),
      isActive: p.isActive ? 1 : 0,
      updatedAt: now,
    });
  }
});

// ──────────────────────────────────────────────
// 云端会话与消息存储
// ──────────────────────────────────────────────

const mapSessionRow = (row) => {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    model: row.model,
    pinned: Boolean(row.pinned),
    systemPrompt: row.system_prompt || '',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const mapMessageRow = (row) => {
  if (!row) return null;
  let payload = {};
  try {
    payload = JSON.parse(row.payload_json || '{}');
  } catch {
    payload = {};
  }
  return {
    ...payload,
    id: row.id,
    sessionId: row.session_id,
    isUser: Boolean(row.is_user),
    timestamp: row.timestamp,
  };
};

export const listChatSessions = (userId) =>
  db
    .prepare(
      'SELECT * FROM chat_sessions WHERE user_id = ? ORDER BY pinned DESC, updated_at DESC'
    )
    .all(userId)
    .map(mapSessionRow);

export const getChatSession = (userId, sessionId) =>
  mapSessionRow(
    db.prepare('SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?').get(sessionId, userId)
  );

export const createChatSession = (
  userId,
  { id, title = '新对话', model = '', pinned = false, systemPrompt = '' } = {}
) => {
  const now = new Date().toISOString();
  const sessionId = id || crypto.randomUUID();
  db.prepare(
    `INSERT INTO chat_sessions (id, user_id, title, model, pinned, system_prompt, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(sessionId, userId, title || '新对话', model || '', pinned ? 1 : 0, systemPrompt || '', now, now);
  return getChatSession(userId, sessionId);
};

export const updateChatSession = (userId, sessionId, { title, pinned, systemPrompt, touch } = {}) => {
  const existing = getChatSession(userId, sessionId);
  if (!existing) return null;
  const nextTitle = title !== undefined ? title : existing.title;
  const nextPinned = pinned !== undefined ? (pinned ? 1 : 0) : existing.pinned ? 1 : 0;
  const nextPrompt = systemPrompt !== undefined ? systemPrompt : existing.systemPrompt;
  const nextUpdatedAt =
    touch || title !== undefined ? new Date().toISOString() : existing.updatedAt;
  db.prepare(
    `UPDATE chat_sessions
     SET title = ?, pinned = ?, system_prompt = ?, updated_at = ?
     WHERE id = ? AND user_id = ?`
  ).run(nextTitle, nextPinned, nextPrompt, nextUpdatedAt, sessionId, userId);
  return getChatSession(userId, sessionId);
};

export const deleteChatSession = (userId, sessionId) => {
  const res = db
    .prepare('DELETE FROM chat_sessions WHERE id = ? AND user_id = ?')
    .run(sessionId, userId);
  return res.changes > 0;
};

export const clearChatSessions = (userId) => {
  db.prepare('DELETE FROM chat_sessions WHERE user_id = ?').run(userId);
};

export const getChatMessagesPaged = (userId, sessionId, limit = 30, offset = 0) => {
  const session = getChatSession(userId, sessionId);
  if (!session) return null;
  const rows = db
    .prepare(
      `SELECT * FROM chat_messages
       WHERE session_id = ? AND user_id = ?
       ORDER BY timestamp DESC, rowid DESC
       LIMIT ? OFFSET ?`
    )
    .all(sessionId, userId, limit, offset);
  return rows.reverse().map(mapMessageRow);
};

export const getAllChatMessages = (userId, sessionId) => {
  const session = getChatSession(userId, sessionId);
  if (!session) return null;
  const rows = db
    .prepare(
      `SELECT * FROM chat_messages
       WHERE session_id = ? AND user_id = ?
       ORDER BY timestamp ASC, rowid ASC`
    )
    .all(sessionId, userId);
  return rows.map(mapMessageRow);
};

export const upsertChatMessage = (userId, sessionId, message) => {
  const session = getChatSession(userId, sessionId);
  if (!session) return null;
  const { id, isUser, timestamp, ...rest } = message;
  const msgId = id || crypto.randomUUID();
  const ts = timestamp || new Date().toISOString();
  db.prepare(
    `INSERT INTO chat_messages (id, session_id, user_id, is_user, payload_json, timestamp)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(id) DO UPDATE SET
       is_user = excluded.is_user,
       payload_json = excluded.payload_json,
       timestamp = excluded.timestamp
     WHERE chat_messages.user_id = ? AND chat_messages.session_id = ?`
  ).run(msgId, sessionId, userId, isUser ? 1 : 0, JSON.stringify(rest), ts, userId, sessionId);
  return { id: msgId, sessionId, isUser: Boolean(isUser), timestamp: ts, ...rest };
};

export const deleteChatMessage = (userId, sessionId, messageId) => {
  db.prepare('DELETE FROM chat_messages WHERE id = ? AND session_id = ? AND user_id = ?').run(
    messageId,
    sessionId,
    userId
  );
};

export const deleteChatMessagesByIds = (userId, sessionId, ids = []) => {
  if (!ids.length) return;
  const del = db.prepare(
    'DELETE FROM chat_messages WHERE id = ? AND session_id = ? AND user_id = ?'
  );
  const runBatch = db.transaction((list) => {
    for (const id of list) del.run(id, sessionId, userId);
  });
  runBatch(ids);
};

export const editChatMessageAndTruncate = db.transaction(
  (userId, sessionId, message, deleteIds = []) => {
    const session = getChatSession(userId, sessionId);
    if (!session) return null;
    const { id, isUser, timestamp, ...rest } = message;
    const msgId = id || crypto.randomUUID();
    const ts = timestamp || new Date().toISOString();
    db.prepare(
      `INSERT INTO chat_messages (id, session_id, user_id, is_user, payload_json, timestamp)
       VALUES (?, ?, ?, ?, ?, ?)
       ON CONFLICT(id) DO UPDATE SET
         is_user = excluded.is_user,
         payload_json = excluded.payload_json,
         timestamp = excluded.timestamp
       WHERE chat_messages.user_id = ? AND chat_messages.session_id = ?`
    ).run(msgId, sessionId, userId, isUser ? 1 : 0, JSON.stringify(rest), ts, userId, sessionId);

    if (deleteIds.length > 0) {
      const del = db.prepare(
        'DELETE FROM chat_messages WHERE id = ? AND session_id = ? AND user_id = ?'
      );
      for (const targetId of deleteIds) {
        del.run(targetId, sessionId, userId);
      }
    }
    return { id: msgId, sessionId, isUser: Boolean(isUser), timestamp: ts, ...rest };
  }
);

const makeSnippet = (text, query) => {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const idx = clean.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return '';
  const start = Math.max(0, idx - 18);
  const end = Math.min(clean.length, idx + query.length + 42);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`;
};

export const searchChatSessions = (userId, keyword) => {
  const q = String(keyword || '').trim().toLowerCase();
  const sessions = listChatSessions(userId);
  if (!q) return sessions;

  const msgStmt = db.prepare(
    'SELECT payload_json FROM chat_messages WHERE session_id = ? AND user_id = ? ORDER BY timestamp DESC'
  );
  const results = [];
  for (const session of sessions) {
    const titleMatched = (session.title || '').toLowerCase().includes(q);
    let matchSnippet = '';
    const rows = msgStmt.all(session.id, userId);
    for (const row of rows) {
      let text = '';
      try {
        text = JSON.parse(row.payload_json || '{}').text || '';
      } catch {
        text = '';
      }
      if (text.toLowerCase().includes(q)) {
        matchSnippet = makeSnippet(text, q);
        break;
      }
    }
    if (titleMatched || matchSnippet) {
      results.push({ ...session, ...(matchSnippet ? { matchSnippet } : {}) });
    }
  }
  return results;
};

export const importChatSessions = db.transaction((userId, sessions = []) => {
  const findExistingSession = db.prepare('SELECT id FROM chat_sessions WHERE id = ?');
  const findExistingMessage = db.prepare('SELECT id FROM chat_messages WHERE id = ?');
  const insertSession = db.prepare(
    `INSERT INTO chat_sessions (id, user_id, title, model, pinned, system_prompt, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  );
  const insertMessage = db.prepare(
    `INSERT INTO chat_messages (id, session_id, user_id, is_user, payload_json, timestamp)
     VALUES (?, ?, ?, ?, ?, ?)`
  );

  let importedSessions = 0;
  let importedMessages = 0;
  for (const s of sessions) {
    const now = new Date().toISOString();
    const sid = s.id && !findExistingSession.get(s.id) ? s.id : crypto.randomUUID();
    insertSession.run(
      sid,
      userId,
      s.title || '新对话',
      s.model || '',
      s.pinned ? 1 : 0,
      s.systemPrompt || '',
      s.createdAt || now,
      s.updatedAt || now
    );
    importedSessions++;
    for (const m of s.messages || []) {
      const { id, isUser, timestamp, ...rest } = m;
      const mid = id && !findExistingMessage.get(id) ? id : crypto.randomUUID();
      insertMessage.run(
        mid,
        sid,
        userId,
        isUser ? 1 : 0,
        JSON.stringify(rest),
        timestamp || now
      );
      importedMessages++;
    }
  }
  return { importedSessions, importedMessages };
});
