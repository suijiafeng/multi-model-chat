import crypto from 'node:crypto';
import {
  isRecord,
  type ChatMessageRecord,
  type ChatMessageRow,
  type ChatSessionRecord,
  type ChatSessionRow,
  type ConflictResult,
} from '../types.js';
import { db, parseJsonObject, toNonNegInt, toStr } from './connection.js';

const mapSessionRow = (row: ChatSessionRow | undefined): ChatSessionRecord | null => {
  if (!row) return null;
  return {
    id: row.id,
    title: row.title,
    model: row.model,
    pinned: Boolean(row.pinned),
    systemPrompt: row.system_prompt || '',
    contextSummary: row.context_summary || '',
    compressedUntilId: row.compressed_until_id || '',
    compressedCount: Number(row.compressed_count) || 0,
    contextRevision: row.context_revision,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
};

const mapMessageRow = (row: ChatMessageRow): ChatMessageRecord => ({
  ...parseJsonObject(row.payload_json),
  id: row.id,
  sessionId: row.session_id,
  isUser: Boolean(row.is_user),
  timestamp: row.timestamp,
});

export const listChatSessions = (userId: string): ChatSessionRecord[] =>
  (
    db
      .prepare('SELECT * FROM chat_sessions WHERE user_id = ? ORDER BY pinned DESC, updated_at DESC')
      .all(userId) as ChatSessionRow[]
  )
    .map(mapSessionRow)
    .filter((s): s is ChatSessionRecord => s !== null);

export const getChatSession = (userId: string, sessionId: string): ChatSessionRecord | null =>
  mapSessionRow(
    db.prepare('SELECT * FROM chat_sessions WHERE id = ? AND user_id = ?').get(sessionId, userId) as
      | ChatSessionRow
      | undefined
  );

export interface CreateSessionInput {
  id?: unknown;
  title?: unknown;
  model?: unknown;
  pinned?: unknown;
  systemPrompt?: unknown;
}

export const createChatSession = (
  userId: string,
  { id, title = '新对话', model = '', pinned = false, systemPrompt = '' }: CreateSessionInput = {}
): ChatSessionRecord => {
  const now = new Date().toISOString();
  const sessionId = typeof id === 'string' && id.trim() ? id.trim() : crypto.randomUUID();
  db.prepare(
    `INSERT INTO chat_sessions (
       id, user_id, title, model, pinned, system_prompt,
       created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    sessionId,
    userId,
    toStr(title, '新对话') || '新对话',
    toStr(model),
    pinned ? 1 : 0,
    toStr(systemPrompt),
    now,
    now
  );
  return getChatSession(userId, sessionId)!;
};

interface MessagePositionRow {
  timestamp: string;
  rowid: number;
}

const findSessionMessage = db.prepare(
  'SELECT timestamp, rowid FROM chat_messages WHERE id = ? AND session_id = ? AND user_id = ?'
);

export interface UpdateSessionInput {
  title?: unknown;
  model?: unknown;
  pinned?: unknown;
  systemPrompt?: unknown;
  contextSummary?: unknown;
  compressedUntilId?: unknown;
  compressedCount?: unknown;
  expectedRevision?: unknown;
  touch?: unknown;
}

export const updateChatSession = db.transaction(
  (
    userId: string,
    sessionId: string,
    {
      title,
      model,
      pinned,
      systemPrompt,
      contextSummary,
      compressedUntilId,
      compressedCount,
      expectedRevision,
      touch,
    }: UpdateSessionInput = {}
  ): ChatSessionRecord | ConflictResult | null => {
    const existing = getChatSession(userId, sessionId);
    if (!existing) return null;
    if (expectedRevision !== undefined && expectedRevision !== existing.contextRevision) {
      return { conflict: true };
    }
    const nextTitle = title !== undefined ? toStr(title, existing.title) : existing.title;
    const nextModel = model !== undefined ? toStr(model, existing.model) : existing.model;
    const nextPinned = pinned !== undefined ? (pinned ? 1 : 0) : existing.pinned ? 1 : 0;
    const nextPrompt =
      systemPrompt !== undefined ? toStr(systemPrompt, existing.systemPrompt) : existing.systemPrompt;
    const writesSummary =
      contextSummary !== undefined || compressedUntilId !== undefined || compressedCount !== undefined;
    const nextSummary = toStr(contextSummary, existing.contextSummary).trim();
    const nextBoundary = nextSummary ? toStr(compressedUntilId, existing.compressedUntilId) : '';
    const nextCount = nextSummary ? toNonNegInt(compressedCount, existing.compressedCount) : 0;
    if (writesSummary && nextSummary && !findSessionMessage.get(nextBoundary, sessionId, userId)) {
      return { conflict: true };
    }
    const nextUpdatedAt = touch || title !== undefined ? new Date().toISOString() : existing.updatedAt;
    db.prepare(
      `UPDATE chat_sessions
       SET title = ?, model = ?, pinned = ?, system_prompt = ?,
           context_summary = ?, compressed_until_id = ?, compressed_count = ?,
           context_revision = context_revision + ?, updated_at = ?
       WHERE id = ? AND user_id = ?`
    ).run(
      nextTitle,
      nextModel,
      nextPinned,
      nextPrompt,
      nextSummary,
      nextBoundary,
      nextCount,
      writesSummary ? 1 : 0,
      nextUpdatedAt,
      sessionId,
      userId
    );
    return getChatSession(userId, sessionId);
  }
);

export const deleteChatSession = (userId: string, sessionId: string): boolean => {
  const res = db
    .prepare('DELETE FROM chat_sessions WHERE id = ? AND user_id = ?')
    .run(sessionId, userId);
  return res.changes > 0;
};

export const clearChatSessions = (userId: string): void => {
  db.prepare('DELETE FROM chat_sessions WHERE user_id = ?').run(userId);
};

export const getChatMessagesPaged = (
  userId: string,
  sessionId: string,
  limit = 30,
  offset = 0
): ChatMessageRecord[] | null => {
  const session = getChatSession(userId, sessionId);
  if (!session) return null;
  const rows = db
    .prepare(
      `SELECT * FROM chat_messages
       WHERE session_id = ? AND user_id = ?
       ORDER BY timestamp DESC, rowid DESC
       LIMIT ? OFFSET ?`
    )
    .all(sessionId, userId, limit, offset) as ChatMessageRow[];
  return rows.reverse().map(mapMessageRow);
};

export const getAllChatMessages = (userId: string, sessionId: string): ChatMessageRecord[] | null => {
  const session = getChatSession(userId, sessionId);
  if (!session) return null;
  const rows = db
    .prepare(
      `SELECT * FROM chat_messages
       WHERE session_id = ? AND user_id = ?
       ORDER BY timestamp ASC, rowid ASC`
    )
    .all(sessionId, userId) as ChatMessageRow[];
  return rows.map(mapMessageRow);
};

const saveChatMessage = db.prepare(
  `INSERT INTO chat_messages (id, session_id, user_id, is_user, payload_json, timestamp)
   VALUES (?, ?, ?, ?, ?, ?)
   ON CONFLICT(id) DO UPDATE SET
     is_user = excluded.is_user,
     payload_json = excluded.payload_json,
     timestamp = excluded.timestamp
   WHERE chat_messages.user_id = ? AND chat_messages.session_id = ?`
);
const removeChatMessage = db.prepare(
  'DELETE FROM chat_messages WHERE id = ? AND session_id = ? AND user_id = ?'
);

const mutateChatMessages = db.transaction(
  (
    userId: string,
    sessionId: string,
    message: Record<string, unknown> | null,
    deleteIds: string[] = []
  ): ChatMessageRecord | ConflictResult | null => {
    const session = getChatSession(userId, sessionId);
    if (!session) return null;
    const boundary = session.compressedUntilId
      ? (findSessionMessage.get(session.compressedUntilId, sessionId, userId) as
          | MessagePositionRow
          | undefined)
      : undefined;
    const covered = (id: string): boolean => {
      if (!boundary) return false;
      const row = findSessionMessage.get(id, sessionId, userId) as MessagePositionRow | undefined;
      return Boolean(
        row &&
          (row.timestamp < boundary.timestamp ||
            (row.timestamp === boundary.timestamp && row.rowid <= boundary.rowid))
      );
    };

    let invalidate = Boolean(session.contextSummary && !boundary);
    let saved: ChatMessageRecord | null = null;
    if (message) {
      const { id, isUser, timestamp, ...rest } = message;
      const msgId = typeof id === 'string' && id.trim() ? id.trim() : crypto.randomUUID();
      const ts = typeof timestamp === 'string' && timestamp ? timestamp : new Date().toISOString();
      invalidate ||= covered(msgId);
      const result = saveChatMessage.run(
        msgId,
        sessionId,
        userId,
        isUser ? 1 : 0,
        JSON.stringify(rest),
        ts,
        userId,
        sessionId
      );
      if (result.changes === 0) return { conflict: true };
      invalidate ||= covered(msgId);
      saved = { ...rest, id: msgId, sessionId, isUser: Boolean(isUser), timestamp: ts };
    }

    let changed = Boolean(saved);
    for (const id of deleteIds) {
      invalidate ||= covered(id);
      if (removeChatMessage.run(id, sessionId, userId).changes) changed = true;
    }
    if (changed) {
      const sql = invalidate
        ? `UPDATE chat_sessions SET context_summary = '', compressed_until_id = '', compressed_count = 0,
             context_revision = context_revision + 1 WHERE id = ? AND user_id = ?`
        : 'UPDATE chat_sessions SET context_revision = context_revision + 1 WHERE id = ? AND user_id = ?';
      db.prepare(sql).run(sessionId, userId);
    }
    return saved;
  }
);

export const upsertChatMessage = (
  userId: string,
  sessionId: string,
  message: Record<string, unknown>
): ChatMessageRecord | ConflictResult | null => mutateChatMessages(userId, sessionId, message);

export const deleteChatMessage = (userId: string, sessionId: string, messageId: string): void => {
  mutateChatMessages(userId, sessionId, null, [messageId]);
};

export const deleteChatMessagesByIds = (
  userId: string,
  sessionId: string,
  ids: string[] = []
): void => {
  mutateChatMessages(userId, sessionId, null, ids);
};

export const editChatMessageAndTruncate = (
  userId: string,
  sessionId: string,
  message: Record<string, unknown>,
  deleteIds: string[] = []
): ChatMessageRecord | ConflictResult | null =>
  mutateChatMessages(userId, sessionId, message, deleteIds);

const makeSnippet = (text: string, query: string): string => {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const idx = clean.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return '';
  const start = Math.max(0, idx - 18);
  const end = Math.min(clean.length, idx + query.length + 42);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`;
};

export const searchChatSessions = (userId: string, keyword: string): ChatSessionRecord[] => {
  const q = String(keyword || '').trim().toLowerCase();
  const sessions = listChatSessions(userId);
  if (!q) return sessions;

  const msgStmt = db.prepare(
    'SELECT payload_json FROM chat_messages WHERE session_id = ? AND user_id = ? ORDER BY timestamp DESC'
  );
  const results: ChatSessionRecord[] = [];
  for (const session of sessions) {
    const titleMatched = (session.title || '').toLowerCase().includes(q);
    let matchSnippet = '';
    const rows = msgStmt.all(session.id, userId) as Array<{ payload_json: string }>;
    for (const row of rows) {
      const parsed = parseJsonObject(row.payload_json);
      const text = typeof parsed.text === 'string' ? parsed.text : '';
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

export const importChatSessions = db.transaction(
  (userId: string, sessions: unknown[] = []): { importedSessions: number; importedMessages: number } => {
    const findExistingSession = db.prepare('SELECT id FROM chat_sessions WHERE id = ?');
    const findExistingMessage = db.prepare('SELECT id FROM chat_messages WHERE id = ?');
    const insertSession = db.prepare(
      `INSERT INTO chat_sessions (
         id, user_id, title, model, pinned, system_prompt,
         context_summary, compressed_until_id, compressed_count,
         created_at, updated_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const insertMessage = db.prepare(
      `INSERT INTO chat_messages (id, session_id, user_id, is_user, payload_json, timestamp)
       VALUES (?, ?, ?, ?, ?, ?)`
    );

    let importedSessions = 0;
    let importedMessages = 0;
    for (const s of sessions) {
      if (!isRecord(s)) continue;
      const now = new Date().toISOString();
      const rawId = typeof s.id === 'string' && s.id.trim() ? s.id.trim() : '';
      const sid = rawId && !findExistingSession.get(rawId) ? rawId : crypto.randomUUID();
      const rawBoundaryId = toStr(s.compressedUntilId).trim();
      const rawSummary = toStr(s.contextSummary).trim();
      const rawCount = toNonNegInt(s.compressedCount, 0);
      insertSession.run(
        sid,
        userId,
        toStr(s.title, '新对话') || '新对话',
        toStr(s.model),
        s.pinned ? 1 : 0,
        toStr(s.systemPrompt),
        rawSummary,
        '',
        rawSummary ? rawCount : 0,
        toStr(s.createdAt, now) || now,
        toStr(s.updatedAt, now) || now
      );
      importedSessions++;
      let remappedBoundaryId = '';
      let boundaryMatches = 0;
      const msgList = Array.isArray(s.messages) ? s.messages : [];
      for (const m of msgList) {
        if (!isRecord(m)) continue;
        const { id, isUser, timestamp, ...rest } = m;
        const cleanId = typeof id === 'string' && id.trim() ? id.trim() : '';
        const mid = cleanId && !findExistingMessage.get(cleanId) ? cleanId : crypto.randomUUID();
        if (rawBoundaryId && cleanId === rawBoundaryId) {
          boundaryMatches++;
          remappedBoundaryId = mid;
        }
        insertMessage.run(
          mid,
          sid,
          userId,
          isUser ? 1 : 0,
          JSON.stringify(rest),
          typeof timestamp === 'string' && timestamp ? timestamp : now
        );
        importedMessages++;
      }
      if (rawSummary && boundaryMatches === 1) {
        db.prepare(
          'UPDATE chat_sessions SET compressed_until_id = ? WHERE id = ? AND user_id = ?'
        ).run(remappedBoundaryId, sid, userId);
      } else if (rawSummary) {
        db.prepare(
          "UPDATE chat_sessions SET compressed_until_id = '', context_summary = '', compressed_count = 0 WHERE id = ? AND user_id = ?"
        ).run(sid, userId);
      }
    }
    return { importedSessions, importedMessages };
  }
);
