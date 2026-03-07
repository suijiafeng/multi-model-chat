import { openDB, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb';
import { v4 as uuidv4 } from 'uuid';
import { encryptString, decryptString, encryptJson, decryptJson } from '../utils/keyVault';
import {
  isRecord,
  isStoredAuthSessionLike,
  type BackupSession,
  type ChatMessage,
  type ChatSession,
} from '../types';

export interface StoredSessionRecord {
  id: string;
  title?: string;
  model?: string;
  pinned?: boolean;
  systemPrompt?: string;
  contextSummary?: string;
  compressedUntilId?: string;
  compressedCount?: number;
  contextRevision?: number;
  createdAt?: string;
  updatedAt?: string;
  userId?: string | null;
  titleEnc?: string;
  systemPromptEnc?: string;
  contextSummaryEnc?: string;
  matchSnippet?: string;
}

export interface StoredMessageRecord extends Partial<ChatMessage> {
  id: string;
  sessionId?: string;
  isUser: boolean;
  timestamp: string;
  enc?: string;
}

export interface ChatDBSchema {
  chatSessions: {
    key: string;
    value: StoredSessionRecord;
    indexes: { updatedAt: string };
  };
  chatMessages: {
    key: string;
    value: StoredMessageRecord;
    indexes: {
      sessionId: string;
      timestamp: string;
      sessionId_timestamp: [string, string];
    };
  };
}

export type ChatDB = IDBPDatabase<ChatDBSchema>;

export const GUEST_USER_ID = 'guest-user-fixed-id';

const DB_NAME = 'chatDB';
const DB_VERSION = 4;
export const SESSIONS_STORE = 'chatSessions';
export const MESSAGES_STORE = 'chatMessages';

export interface StatusError extends Error {
  status?: number;
}

export const createStatusError = (message: string, status: number): StatusError => {
  const err: StatusError = new Error(message);
  err.status = status;
  return err;
};

export const summaryConflict = (): StatusError =>
  createStatusError('会话内容或摘要边界已变更，请重新加载后再压缩', 409);

export const initDB = async (): Promise<ChatDB> => {
  return await openDB<ChatDBSchema>(DB_NAME, DB_VERSION, {
    async upgrade(db, oldVersion, _newVersion, transaction) {
      if (oldVersion < 2) {
        if (db.objectStoreNames.contains(MESSAGES_STORE)) {
          db.deleteObjectStore(MESSAGES_STORE);
        }
      }

      if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
        const sessionStore = db.createObjectStore(SESSIONS_STORE, { keyPath: 'id' });
        sessionStore.createIndex('updatedAt', 'updatedAt');
      }

      let msgStore;
      if (!db.objectStoreNames.contains(MESSAGES_STORE)) {
        msgStore = db.createObjectStore(MESSAGES_STORE, { keyPath: 'id' });
        msgStore.createIndex('sessionId', 'sessionId');
        msgStore.createIndex('timestamp', 'timestamp');
      } else {
        msgStore = transaction.objectStore(MESSAGES_STORE);
      }

      if (oldVersion < 4) {
        if (msgStore && !msgStore.indexNames.contains('sessionId_timestamp')) {
          msgStore.createIndex('sessionId_timestamp', ['sessionId', 'timestamp']);
        }
      }
    },
  });
};

const MESSAGE_SECRET_FIELDS = new Set([
  'text',
  'reasoning',
  'errorMessage',
  'images',
  'attachments',
  'versions',
]);

const encryptMessageRecord = async (
  message: ChatMessage | (Partial<ChatMessage> & { id: string; isUser: boolean }),
  sessionId: string
): Promise<StoredMessageRecord> => {
  const { id, isUser, timestamp, ...rest } = message;
  const secret: Record<string, unknown> = {};
  const meta: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rest)) {
    if (MESSAGE_SECRET_FIELDS.has(k)) secret[k] = v;
    else meta[k] = v;
  }
  return {
    ...meta,
    id,
    sessionId,
    isUser,
    timestamp: timestamp || new Date().toISOString(),
    enc: await encryptJson(secret),
  };
};

const decryptMessageRecord = async (record: StoredMessageRecord): Promise<ChatMessage> => {
  if (!record?.enc) return { ...record, text: record.text ?? '' };
  const { enc, ...meta } = record;
  const secret = await decryptJson(enc);
  if (secret === null || !isRecord(secret)) {
    return { ...meta, text: '（本地密钥已失效，无法解密这条消息）', undecryptable: true };
  }
  return {
    ...meta,
    ...(secret as Partial<ChatMessage>),
    text: typeof secret.text === 'string' ? secret.text : '',
  };
};

export const writeLocal = async <
  T,
  S extends StoreNames<ChatDBSchema> | Array<StoreNames<ChatDBSchema>>,
>(
  db: ChatDB,
  stores: S,
  write: (
    tx: IDBPTransaction<
      ChatDBSchema,
      S extends Array<StoreNames<ChatDBSchema>> ? S : [S],
      'readwrite'
    >
  ) => Promise<T>
): Promise<T> => {
  const tx = db.transaction(
    stores as S extends Array<StoreNames<ChatDBSchema>> ? S : [S],
    'readwrite'
  );
  try {
    const result = await write(tx);
    await tx.done;
    return result;
  } catch (error) {
    try {
      tx.abort();
    } catch {
      // IDB transaction may already be aborted.
    }
    await tx.done.catch(() => {});
    throw error;
  }
};

const migrateMessageIfPlain = async (
  db: ChatDB,
  record: StoredMessageRecord,
  decrypted: ChatMessage
): Promise<void> => {
  if (!record?.id || !record.sessionId || decrypted?.undecryptable || (record.enc && !record.errorMessage)) {
    return;
  }
  const encrypted = await encryptMessageRecord(decrypted, record.sessionId);
  await writeLocal(db, MESSAGES_STORE, async (tx) => {
    const current = await tx.store.get(record.id);
    if (current?.sessionId === record.sessionId && current.enc === record.enc) {
      await tx.store.put(encrypted);
    }
  });
};

export const currentUserId = (): string | null => {
  if (localStorage.getItem('demo_mode') === 'true') return GUEST_USER_ID;
  try {
    const raw = localStorage.getItem('auth_session');
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isStoredAuthSessionLike(parsed) ? parsed.id : null;
  } catch {
    return null;
  }
};

export const sortSessions = <T extends { pinned?: boolean }>(sessions: T[]): T[] =>
  [...sessions].sort((a, b) => Number(b.pinned === true) - Number(a.pinned === true));

export const filterSessionsByUser = <T extends { userId?: string | null }>(
  sessions: T[],
  userId: string | null
): T[] => sessions.filter((s) => !s.userId || s.userId === userId);

const resolveOwnedSession = (session: StoredSessionRecord | undefined): StoredSessionRecord | null => {
  if (!session) return null;
  if (session.userId && session.userId !== currentUserId()) return null;
  return session;
};

const decryptSession = async (
  session: StoredSessionRecord | null | undefined
): Promise<ChatSession | null> => {
  if (!session) return null;
  let result: StoredSessionRecord = { contextRevision: 0, ...session };
  if (session.titleEnc) {
    const { titleEnc, ...meta } = result;
    const title = await decryptString(titleEnc);
    result = { ...meta, title: title || '（无法解密的会话）' };
  }
  if (session.systemPromptEnc) {
    const { systemPromptEnc, ...meta } = result;
    result = { ...meta, systemPrompt: (await decryptString(systemPromptEnc)) || '' };
  }
  if (session.contextSummaryEnc) {
    const { contextSummaryEnc, ...meta } = result;
    result = { ...meta, contextSummary: (await decryptString(contextSummaryEnc)) || '' };
  }
  return { ...result, title: result.title || '' };
};

export const updateLocalSession = (
  db: ChatDB,
  sessionId: string,
  update: (session: StoredSessionRecord) => void
): Promise<void> =>
  writeLocal(db, SESSIONS_STORE, async (tx) => {
    const session = resolveOwnedSession(await tx.store.get(sessionId));
    if (!session) return;
    update(session);
    await tx.store.put(session);
  });

const clearLocalSummary = (session: StoredSessionRecord): void => {
  delete session.contextSummary;
  delete session.contextSummaryEnc;
  delete session.compressedUntilId;
  delete session.compressedCount;
};

const coveredBySummary = (
  record: StoredMessageRecord | undefined,
  boundary: StoredMessageRecord | null | undefined
): boolean =>
  Boolean(
    record &&
      boundary &&
      (record.timestamp < boundary.timestamp ||
        (record.timestamp === boundary.timestamp && record.id <= boundary.id))
  );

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
