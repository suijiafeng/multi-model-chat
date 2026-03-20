import { openDB, type IDBPDatabase, type IDBPTransaction, type StoreNames } from 'idb';
import { isStoredAuthSessionLike, type ChatMessage } from '../types';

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

export const resolveOwnedSession = (
  session: StoredSessionRecord | undefined
): StoredSessionRecord | null => {
  if (!session) return null;
  if (session.userId && session.userId !== currentUserId()) return null;
  return session;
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

export const clearLocalSummary = (session: StoredSessionRecord): void => {
  delete session.contextSummary;
  delete session.contextSummaryEnc;
  delete session.compressedUntilId;
  delete session.compressedCount;
};

export const coveredBySummary = (
  record: StoredMessageRecord | undefined,
  boundary: StoredMessageRecord | null | undefined
): boolean =>
  Boolean(
    record &&
      boundary &&
      (record.timestamp < boundary.timestamp ||
        (record.timestamp === boundary.timestamp && record.id <= boundary.id))
  );
