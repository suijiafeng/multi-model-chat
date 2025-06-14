import { openDB } from 'idb';
import { v4 as uuidv4 } from 'uuid';

const DB_NAME = 'chatDB';
const DB_VERSION = 2;
const SESSIONS_STORE = 'chatSessions';
const MESSAGES_STORE = 'chatMessages';

export const initDB = async () => {
  return await openDB(DB_NAME, DB_VERSION, {
    upgrade(db, oldVersion) {
      if (oldVersion < 2 && db.objectStoreNames.contains(MESSAGES_STORE)) {
        db.deleteObjectStore(MESSAGES_STORE);
      }
      if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
        const sessionStore = db.createObjectStore(SESSIONS_STORE, { keyPath: 'id' });
        sessionStore.createIndex('updatedAt', 'updatedAt');
      }
      if (!db.objectStoreNames.contains(MESSAGES_STORE)) {
        const msgStore = db.createObjectStore(MESSAGES_STORE, { keyPath: 'id' });
        msgStore.createIndex('sessionId', 'sessionId');
        msgStore.createIndex('timestamp', 'timestamp');
      }
    },
  });
};

export const createSession = async (title = '新对话', model = '') => {
  const db = await initDB();
  const now = new Date().toISOString();
  const session = { id: uuidv4(), title, model, createdAt: now, updatedAt: now };
  await db.put(SESSIONS_STORE, session);
  return session;
};

export const getAllSessions = async () => {
  const db = await initDB();
  const all = await db.getAllFromIndex(SESSIONS_STORE, 'updatedAt');
  return all.reverse();
};

export const updateSessionTitle = async (sessionId, title) => {
  const db = await initDB();
  const session = await db.get(SESSIONS_STORE, sessionId);
  if (!session) return;
  await db.put(SESSIONS_STORE, { ...session, title, updatedAt: new Date().toISOString() });
};

export const touchSession = async (sessionId) => {
  const db = await initDB();
  const session = await db.get(SESSIONS_STORE, sessionId);
  if (!session) return;
  await db.put(SESSIONS_STORE, { ...session, updatedAt: new Date().toISOString() });
};

export const deleteSession = async (sessionId) => {
  const db = await initDB();
  const tx = db.transaction([SESSIONS_STORE, MESSAGES_STORE], 'readwrite');
  await tx.objectStore(SESSIONS_STORE).delete(sessionId);
  const index = tx.objectStore(MESSAGES_STORE).index('sessionId');
  let cursor = await index.openCursor(sessionId);
  while (cursor) {
    await cursor.delete();
    cursor = await cursor.continue();
  }
  await tx.done;
};

export const saveMessageToDB = async (message, sessionId) => {
  const db = await initDB();
  await db.put(MESSAGES_STORE, {
    ...message,
    sessionId,
    timestamp: message.timestamp || new Date().toISOString(),
  });
};

export const loadMessagesBySession = async (sessionId) => {
  const db = await initDB();
  const all = await db.getAllFromIndex(MESSAGES_STORE, 'sessionId', sessionId);
  return all.sort((a, b) => new Date(a.timestamp) - new Date(b.timestamp));
};

export const clearSessionMessages = async (sessionId) => {
  const db = await initDB();
  const tx = db.transaction(MESSAGES_STORE, 'readwrite');
  const index = tx.store.index('sessionId');
  let cursor = await index.openCursor(sessionId);
  while (cursor) {
    await cursor.delete();
    cursor = await cursor.continue();
  }
  await tx.done;
};
