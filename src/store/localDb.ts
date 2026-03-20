import { v4 as uuidv4 } from 'uuid';
import { encryptString } from '../utils/keyVault';
import type { BackupSession, ChatMessage, ChatSession } from '../types';
import {
  GUEST_USER_ID,
  MESSAGES_STORE,
  SESSIONS_STORE,
  clearLocalSummary,
  coveredBySummary,
  createStatusError,
  currentUserId,
  filterSessionsByUser,
  initDB,
  resolveOwnedSession,
  sortSessions,
  summaryConflict,
  updateLocalSession,
  writeLocal,
  type StoredMessageRecord,
  type StoredSessionRecord,
} from './localDbCore';
import {
  decryptMessageRecord,
  decryptSession,
  encryptMessageRecord,
  migrateMessageIfPlain,
} from './localDbCrypto';

export {
  GUEST_USER_ID,
  SESSIONS_STORE,
  currentUserId,
  filterSessionsByUser,
  initDB,
  sortSessions,
  summaryConflict,
  updateLocalSession,
};

export const createLocalSession = async (
  title: string,
  model: string,
  systemPrompt: string
): Promise<ChatSession> => {
  const db = await initDB();
  const now = new Date().toISOString();
  const trimmedPrompt = (systemPrompt || '').trim();
  const session: StoredSessionRecord = {
    id: uuidv4(),
    model,
    createdAt: now,
    updatedAt: now,
    userId: currentUserId(),
    contextRevision: 0,
    titleEnc: await encryptString(title),
    ...(trimmedPrompt ? { systemPromptEnc: await encryptString(trimmedPrompt) } : {}),
  };
  await db.put(SESSIONS_STORE, session);
  return {
    id: session.id,
    title,
    model,
    contextRevision: 0,
    ...(trimmedPrompt ? { systemPrompt: trimmedPrompt } : {}),
    createdAt: now,
    updatedAt: now,
  };
};

export const getLocalSessions = async (): Promise<ChatSession[]> => {
  const db = await initDB();
  const activeUserId = currentUserId();
  const all = await db.getAllFromIndex(SESSIONS_STORE, 'updatedAt');
  const ownSessions = filterSessionsByUser(all.reverse(), activeUserId);
  const decrypted = (await Promise.all(ownSessions.map(decryptSession))).filter(
    (item): item is ChatSession => item !== null
  );
  ownSessions
    .filter((s) => s && (!s.titleEnc || !s.userId))
    .forEach((s) => {
      const migrateSessionRecord = async () => {
        const titleEnc = !s.titleEnc ? await encryptString(s.title || '') : '';
        await updateLocalSession(db, s.id, (record) => {
          if (!record.userId) record.userId = activeUserId;
          if (!record.titleEnc && titleEnc && record.title === s.title) {
            delete record.title;
            record.titleEnc = titleEnc;
          }
        });
      };
      migrateSessionRecord().catch(() => {});
    });
  return sortSessions(decrypted);
};

export const getLocalSessionById = async (sessionId: string): Promise<ChatSession | null> => {
  const db = await initDB();
  return decryptSession(resolveOwnedSession(await db.get(SESSIONS_STORE, sessionId)));
};

export const setLocalSessionContextSummary = async (
  sessionId: string,
  trimmedSummary: string,
  boundaryId: string,
  count: number,
  expectedRevision?: number
): Promise<number> => {
  const db = await initDB();
  const encrypted = trimmedSummary ? await encryptString(trimmedSummary) : '';
  return writeLocal(db, [SESSIONS_STORE, MESSAGES_STORE], async (tx) => {
    const sessions = tx.objectStore(SESSIONS_STORE);
    const session = resolveOwnedSession(await sessions.get(sessionId));
    if (!session) throw createStatusError('会话不存在', 404);
    const revision = session.contextRevision ?? 0;
    if (expectedRevision !== undefined && expectedRevision !== revision) throw summaryConflict();
    clearLocalSummary(session);
    if (trimmedSummary) {
      const boundary = boundaryId ? await tx.objectStore(MESSAGES_STORE).get(boundaryId) : null;
      if (boundary?.sessionId !== sessionId) throw summaryConflict();
      session.contextSummaryEnc = encrypted;
      session.compressedUntilId = boundaryId;
      session.compressedCount = count;
    }
    session.contextRevision = revision + 1;
    await sessions.put(session);
    return session.contextRevision;
  });
};

export const deleteLocalSession = async (sessionId: string): Promise<void> => {
  const db = await initDB();
  await writeLocal(db, [SESSIONS_STORE, MESSAGES_STORE], async (tx) => {
    const sessions = tx.objectStore(SESSIONS_STORE);
    const messages = tx.objectStore(MESSAGES_STORE);
    if (!resolveOwnedSession(await sessions.get(sessionId))) return;
    const ids = await messages.index('sessionId').getAllKeys(sessionId);
    await Promise.all(ids.map((id) => messages.delete(id)));
    await sessions.delete(sessionId);
  });
};

export const mutateLocalMessages = async (
  sessionId: string,
  message: ChatMessage | null,
  deleteIds: string[] = []
): Promise<ChatMessage | null> => {
  const encrypted = message ? await encryptMessageRecord(message, sessionId) : null;
  const db = await initDB();
  return writeLocal(db, [SESSIONS_STORE, MESSAGES_STORE], async (tx) => {
    const sessions = tx.objectStore(SESSIONS_STORE);
    const messages = tx.objectStore(MESSAGES_STORE);
    const changes = new Map<
      string,
      { session: StoredSessionRecord; boundary: StoredMessageRecord | null; invalidate: boolean }
    >();
    const getChange = async (id: string) => {
      if (!changes.has(id)) {
        const session = resolveOwnedSession(await sessions.get(id));
        if (!session) return null;
        const boundary = session.compressedUntilId
          ? (await messages.get(session.compressedUntilId)) ?? null
          : null;
        changes.set(id, {
          session,
          boundary,
          invalidate: Boolean(session.compressedUntilId && boundary?.sessionId !== id),
        });
      }
      return changes.get(id) ?? null;
    };

    if (encrypted) {
      const change = await getChange(sessionId);
      if (!change) throw createStatusError('会话不存在', 404);
      const previous = await messages.get(encrypted.id);
      if (previous && previous.sessionId !== sessionId) {
        throw createStatusError('消息 ID 冲突', 409);
      }
      change.invalidate ||=
        coveredBySummary(previous, change.boundary) ||
        coveredBySummary(encrypted, change.boundary);
      await messages.put(encrypted);
    }

    for (const id of deleteIds) {
      const record = await messages.get(id);
      if (!record || (sessionId && record.sessionId !== sessionId)) continue;
      if (!record.sessionId) continue;
      const change = await getChange(record.sessionId);
      if (!change) continue;
      change.invalidate ||= coveredBySummary(record, change.boundary);
      await messages.delete(id);
    }

    for (const { session, invalidate } of changes.values()) {
      if (invalidate) clearLocalSummary(session);
      session.contextRevision = (session.contextRevision ?? 0) + 1;
      await sessions.put(session);
    }
    return encrypted && message ? { ...message, timestamp: encrypted.timestamp } : null;
  });
};

export const loadLocalMessagesPaged = async (
  sessionId: string,
  limit = 30,
  offset = 0
): Promise<ChatMessage[]> => {
  const db = await initDB();
  if (!resolveOwnedSession(await db.get(SESSIONS_STORE, sessionId))) return [];
  const tx = db.transaction(MESSAGES_STORE, 'readonly');
  const index = tx.store.index('sessionId_timestamp');
  const range = IDBKeyRange.bound([sessionId, ''], [sessionId, '\uffff']);
  let cursor = await index.openCursor(range, 'prev');

  if (offset > 0 && cursor) cursor = await cursor.advance(offset);

  const records: StoredMessageRecord[] = [];
  while (cursor && records.length < limit) {
    records.push(cursor.value);
    cursor = await cursor.continue();
  }

  const messages = await Promise.all(records.reverse().map(decryptMessageRecord));
  records.forEach((record, indexPos) => {
    migrateMessageIfPlain(db, record, messages[indexPos]).catch((error) => {
      console.warn('Error migrating message:', error);
    });
  });
  return messages;
};

export const loadAllLocalMessages = async (sessionId: string): Promise<ChatMessage[]> => {
  const db = await initDB();
  if (!resolveOwnedSession(await db.get(SESSIONS_STORE, sessionId))) return [];
  const tx = db.transaction(MESSAGES_STORE, 'readonly');
  const index = tx.store.index('sessionId_timestamp');
  const range = IDBKeyRange.bound([sessionId, ''], [sessionId, '\uffff']);
  const records = await index.getAll(range);
  return Promise.all(records.map(decryptMessageRecord));
};

export const importLocalBackupSessions = async (
  sessions: BackupSession[] = []
): Promise<{ importedSessions: number; importedMessages: number }> => {
  const db = await initDB();
  const userId = currentUserId();
  let importedSessions = 0;
  let importedMessages = 0;
  for (const s of sessions) {
    const now = new Date().toISOString();
    const trimmedPrompt = (s.systemPrompt || '').trim();
    const rawSummary = (s.contextSummary || '').trim();
    const boundaryId = typeof s.compressedUntilId === 'string' ? s.compressedUntilId : '';
    const rawCount =
      Number.isFinite(Number(s.compressedCount)) && Number(s.compressedCount) > 0
        ? Math.floor(Number(s.compressedCount))
        : 0;
    const records: StoredMessageRecord[] = [];
    for (const m of s.messages || []) {
      if (!m || typeof m !== 'object') continue;
      records.push(await encryptMessageRecord({ ...m, timestamp: m.timestamp || now }, s.id));
    }
    const session: StoredSessionRecord = {
      id: s.id || uuidv4(),
      model: s.model || '',
      pinned: Boolean(s.pinned),
      createdAt: s.createdAt || now,
      updatedAt: s.updatedAt || now,
      userId,
      contextRevision: 0,
      titleEnc: await encryptString(s.title || '新对话'),
      ...(trimmedPrompt ? { systemPromptEnc: await encryptString(trimmedPrompt) } : {}),
    };
    const matches = boundaryId ? records.filter((m) => m.id === boundaryId) : [];
    if (rawSummary && matches.length === 1) {
      session.contextSummaryEnc = await encryptString(rawSummary);
      session.compressedCount = rawCount;
    }

    await writeLocal(db, [SESSIONS_STORE, MESSAGES_STORE], async (tx) => {
      const sessionStore = tx.objectStore(SESSIONS_STORE);
      const messageStore = tx.objectStore(MESSAGES_STORE);
      if (await sessionStore.getKey(session.id)) session.id = uuidv4();
      for (const record of records) {
        if (!record.id || (await messageStore.getKey(record.id))) record.id = uuidv4();
        record.sessionId = session.id;
        if (session.contextSummaryEnc && record === matches[0]) {
          session.compressedUntilId = record.id;
        }
        await messageStore.add(record);
      }
      await sessionStore.add(session);
    });
    importedSessions++;
    importedMessages += records.length;
  }
  return { importedSessions, importedMessages };
};
