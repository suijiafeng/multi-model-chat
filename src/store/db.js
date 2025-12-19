import { openDB } from 'idb';
import { v4 as uuidv4 } from 'uuid';
import { encryptString, decryptString, encryptJson, decryptJson } from '../utils/keyVault';
import { USE_LOCAL_DATA } from '../constants';
import {
  remoteListSessions,
  remoteSearchSessions,
  remoteCreateSession,
  remoteGetSession,
  remoteUpdateSession,
  remoteDeleteSession,
  remoteClearAllSessions,
  remoteGetMessagesPaged,
  remoteGetAllMessages,
  remoteSaveMessage,
  remoteDeleteMessage,
  remoteDeleteMessagesByIds,
  remoteEditMessageAndTruncate,
  remoteImportSessions,
} from '../apis/chats';

// 全栈登录态下，聊天记录走后端 SQLite 云端同步；纯前端 / 免登录体验走本地加密 IndexedDB
const shouldUseRemoteChats = () => {
  if (USE_LOCAL_DATA || typeof localStorage === 'undefined') return false;
  if (localStorage.getItem('demo_mode') === 'true') return false;
  try {
    return Boolean(JSON.parse(localStorage.getItem('auth_session'))?.id);
  } catch {
    return false;
  }
};

// 免登录体验（demo_mode）的固定身份，所有本机会话持久保存在该身份下
export const GUEST_USER_ID = 'guest-user-fixed-id';

const DB_NAME = 'chatDB';
const DB_VERSION = 4;
const SESSIONS_STORE = 'chatSessions';
const MESSAGES_STORE = 'chatMessages';
const USERS_STORE = 'users';

// ──────────────────────────────────────────────
// 数据库初始化
// ──────────────────────────────────────────────

export const initDB = async () => {
  return await openDB(DB_NAME, DB_VERSION, {
    async upgrade(db, oldVersion, newVersion, transaction) {
      // v1 → v2: 重建 messages 表（新增 sessionId 索引）
      if (oldVersion < 2) {
        if (db.objectStoreNames.contains(MESSAGES_STORE)) {
          db.deleteObjectStore(MESSAGES_STORE);
        }
      }

      let msgStore;
      if (!db.objectStoreNames.contains(SESSIONS_STORE)) {
        const sessionStore = db.createObjectStore(SESSIONS_STORE, { keyPath: 'id' });
        sessionStore.createIndex('updatedAt', 'updatedAt');
      }

      if (!db.objectStoreNames.contains(MESSAGES_STORE)) {
        msgStore = db.createObjectStore(MESSAGES_STORE, { keyPath: 'id' });
        msgStore.createIndex('sessionId', 'sessionId');
        msgStore.createIndex('timestamp', 'timestamp');
      } else {
        msgStore = transaction.objectStore(MESSAGES_STORE);
      }

      // v2 → v3: 新增 users 表
      if (oldVersion < 3) {
        if (!db.objectStoreNames.contains(USERS_STORE)) {
          const userStore = db.createObjectStore(USERS_STORE, { keyPath: 'id' });
          userStore.createIndex('email', 'email', { unique: true });
        }
      }

      // v3 → v4: 新增 sessionId_timestamp 联合索引
      if (oldVersion < 4) {
        if (msgStore && !msgStore.indexNames.contains('sessionId_timestamp')) {
          msgStore.createIndex('sessionId_timestamp', ['sessionId', 'timestamp']);
        }
      }
    },
  });
};

// ──────────────────────────────────────────────
// 聊天内容的落盘加密
//
// 会话标题、消息正文、图片与附件都属于用户的私密内容，此前是明文躺在 IndexedDB 里——
// 打开 DevTools 的 Application 面板、或任何能读到同源 IDB 的工具都能直接翻阅。
// 现在这些字段统一用 keyVault 的主密钥（AES-256-GCM，不可导出的 CryptoKey）加密后再落盘。
//
// 刻意保持明文的字段：id / sessionId / timestamp / isUser / createdAt / updatedAt / model。
// 它们是索引和排序的依据（加密后 sessionId_timestamp 索引就没法用了），且本身不含对话内容，
// 泄露的只是"某时刻有过一条消息"这种元数据。
//
// 老实说：和 keyVault 一样，这是"不落明文 + 纵深防御"，不是对抗同源 XSS 的护城河——
// 页面里跑起来的恶意代码同样能调用这里的解密函数。
// ──────────────────────────────────────────────

// 消息里需要加密的内容字段；其余字段是元数据，原样保留
const MESSAGE_SECRET_FIELDS = ['text', 'reasoning', 'images', 'attachments', 'versions'];

const encryptMessageRecord = async (message, sessionId) => {
  const { id, isUser, timestamp, ...rest } = message;
  const secret = {};
  const meta = {};
  for (const [k, v] of Object.entries(rest)) {
    if (MESSAGE_SECRET_FIELDS.includes(k)) secret[k] = v;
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

// 读出的记录还原成组件直接可用的形状。
// 兼容三种情况：新的密文记录、加密上线前写入的明文存量、以及解不开的坏记录
// （主密钥被清空时不该整页崩掉，降级成一条带标记的空消息，用户能看到出了什么事）。
const decryptMessageRecord = async (record) => {
  if (!record?.enc) return record; // 明文存量
  const { enc, ...meta } = record;
  const secret = await decryptJson(enc);
  if (secret === null) {
    return { ...meta, text: '（本地密钥已失效，无法解密这条消息）', undecryptable: true };
  }
  return { ...meta, ...secret };
};

// 明文存量惰性升级为密文：读到就顺手重写一次。
// 不 await、失败也不管——迁移失败顶多下次再试，绝不该拖慢或阻断读取。
const migrateMessageIfPlain = (db, record) => {
  if (record?.enc || !record?.id) return;
  encryptMessageRecord(record, record.sessionId)
    .then((encrypted) => db.put(MESSAGES_STORE, encrypted))
    .catch(() => {});
};

// ──────────────────────────────────────────────
// 会话（Session）操作
// ──────────────────────────────────────────────

// 当前登录用户 id：会话数据按用户隔离的依据。
// - 免登录演示：固定的访客用户 id，与登录默认演示账号（demo@aichat.local）是两个独立身份，
//   数据互不可见——避免"随手点一下试用"和"真的登录了默认账号"被当成同一个账号；
// - 账号登录：auth_session 里的用户 id。
// 直接读 localStorage 而不 import apis/auths，避免 db ↔ auths 循环依赖。
const currentUserId = () => {
  if (localStorage.getItem('demo_mode') === 'true') return GUEST_USER_ID;
  try {
    return JSON.parse(localStorage.getItem('auth_session'))?.id || null;
  } catch {
    return null;
  }
};

export const createSession = async (title = '新对话', model = '', systemPrompt = '') => {
  if (shouldUseRemoteChats()) {
    return remoteCreateSession({ title, model, systemPrompt });
  }
  const db = await initDB();
  const now = new Date().toISOString();
  const trimmedPrompt = (systemPrompt || '').trim();
  const session = {
    id: uuidv4(),
    model,
    createdAt: now,
    updatedAt: now,
    userId: currentUserId(),
    titleEnc: await encryptString(title),
    ...(trimmedPrompt ? { systemPromptEnc: await encryptString(trimmedPrompt) } : {}),
  };
  await db.put(SESSIONS_STORE, session);
  // 返回给调用方的是明文形状，存储形态不外泄到上层
  return {
    id: session.id,
    title,
    model,
    ...(trimmedPrompt ? { systemPrompt: trimmedPrompt } : {}),
    createdAt: now,
    updatedAt: now,
  };
};

const decryptSession = async (session) => {
  if (!session) return session;
  let result = session;
  if (session.titleEnc) {
    const { titleEnc, ...meta } = result;
    const title = await decryptString(titleEnc);
    result = { ...meta, title: title || '（无法解密的会话）' };
  }
  // 每会话系统提示词：与标题同样加密落盘，读出时还原为明文字段
  if (session.systemPromptEnc) {
    const { systemPromptEnc, ...meta } = result;
    result = { ...meta, systemPrompt: (await decryptString(systemPromptEnc)) || '' };
  }
  return result;
};

// 置顶优先的稳定排序：pinned 在前，组内保持传入顺序（即 updatedAt 倒序）。
// 抽成纯函数便于单测，也让排序规则只有一处定义。
export const sortSessions = (sessions) =>
  [...sessions].sort((a, b) => (b.pinned === true) - (a.pinned === true));

// 按用户过滤会话（数据隔离的唯一判断点，纯函数便于单测）。
// userId 为空的存量会话视为"隔离上线前的历史数据"，由当前用户继承（见 getAllSessions 的惰性迁移）。
export const filterSessionsByUser = (sessions, userId) =>
  sessions.filter((s) => !s.userId || s.userId === userId);

// 筛选出旧浏览器本地账号（非免登录游客且尚未迁移）的存量会话，供导出与一键迁移使用。
export const filterLegacyLocalSessions = (sessions, guestUserId = GUEST_USER_ID) =>
  sessions.filter((s) => Boolean(s?.userId) && s.userId !== guestUserId && !s.migratedAt);

const loadMessagesDirectFromDB = async (db, sessionId) => {
  const tx = db.transaction(MESSAGES_STORE, 'readonly');
  const index = tx.store.index('sessionId_timestamp');
  const range = IDBKeyRange.bound([sessionId, ''], [sessionId, '\uffff']);
  const records = await index.getAll(range);
  return Promise.all(records.map(decryptMessageRecord));
};

/** 检查本机 IndexedDB 中是否留有旧本地账号的未迁移会话 */
export const getLegacyLocalSessions = async () => {
  const db = await initDB();
  const all = await db.getAllFromIndex(SESSIONS_STORE, 'updatedAt');
  const legacy = filterLegacyLocalSessions(all.reverse());
  const decrypted = await Promise.all(legacy.map(decryptSession));
  return { count: legacy.length, sessions: decrypted };
};

/** 读取旧本地账号的全部未迁移会话与消息（导出标准备份 JSON 形状，绕过当前账号归属限制） */
export const loadLegacyLocalSessionsForExport = async () => {
  const db = await initDB();
  const all = await db.getAllFromIndex(SESSIONS_STORE, 'updatedAt');
  const legacy = filterLegacyLocalSessions(all.reverse());
  if (!legacy.length) return [];

  return Promise.all(
    legacy.map(async (rawSession) => {
      const session = await decryptSession(rawSession);
      const messages = await loadMessagesDirectFromDB(db, session.id);
      return {
        id: session.id,
        title: session.title || '新对话',
        model: session.model || '',
        pinned: Boolean(session.pinned),
        systemPrompt: session.systemPrompt || '',
        createdAt: session.createdAt || '',
        updatedAt: session.updatedAt || '',
        messages,
      };
    })
  );
};

/**
 * 将旧本地账号留下的会话迁移到当前身份（非破坏性）：
 * - 已登录自托管服务器：先打包导入云端，成功后再在本地标记 migratedAt；
 * - 免登录游客模式：直接将本地会话归属划入 GUEST_USER_ID。
 */
export const migrateLegacyLocalSessionsToCurrent = async () => {
  const db = await initDB();
  const all = await db.getAll(SESSIONS_STORE);
  const legacy = filterLegacyLocalSessions(all);
  if (!legacy.length) return { migratedSessions: 0, migratedMessages: 0 };

  if (shouldUseRemoteChats()) {
    const payload = await loadLegacyLocalSessionsForExport();
    const result = await remoteImportSessions(payload);
    const now = new Date().toISOString();
    const tx = db.transaction(SESSIONS_STORE, 'readwrite');
    await Promise.all(legacy.map((s) => tx.store.put({ ...s, migratedAt: now })));
    await tx.done;
    const totalMessages = payload.reduce((sum, s) => sum + (s.messages?.length || 0), 0);
    return {
      migratedSessions: result?.importedSessions ?? payload.length,
      migratedMessages: result?.importedMessages ?? totalMessages,
    };
  }

  let migratedMessages = 0;
  for (const s of legacy) {
    const msgs = await db.getAllFromIndex(MESSAGES_STORE, 'sessionId', s.id);
    migratedMessages += msgs.length;
  }
  const tx = db.transaction(SESSIONS_STORE, 'readwrite');
  await Promise.all(legacy.map((s) => tx.store.put({ ...s, userId: GUEST_USER_ID })));
  await tx.done;
  return { migratedSessions: legacy.length, migratedMessages };
};

export const setSessionPinned = async (sessionId, pinned) => {
  if (shouldUseRemoteChats()) {
    await remoteUpdateSession(sessionId, { pinned: Boolean(pinned) });
    return;
  }
  const db = await initDB();
  const session = await db.get(SESSIONS_STORE, sessionId);
  if (!session) return;
  // 刻意不动 updatedAt：置顶不该改变"最近活跃"的语义
  await db.put(SESSIONS_STORE, { ...session, pinned: Boolean(pinned) });
};

export const getAllSessions = async () => {
  if (shouldUseRemoteChats()) {
    return remoteListSessions();
  }
  const db = await initDB();
  const activeUserId = currentUserId();
  const all = await db.getAllFromIndex(SESSIONS_STORE, 'updatedAt');
  // 数据隔离：只返回当前用户的会话（无 userId 的存量视为当前用户的历史数据）
  const ownSessions = filterSessionsByUser(all.reverse(), activeUserId);
  const decrypted = await Promise.all(ownSessions.map(decryptSession));
  // 存量惰性升级（不阻塞列表渲染）：
  // - 明文标题 → 加密；
  // - 无 userId 的隔离前旧数据 → 归属当前用户，之后其他账号不再看到
  ownSessions
    .filter((s) => s && (!s.titleEnc || !s.userId))
    .forEach((s) => {
      const migrateSessionRecord = async () => {
        const record = { ...s, userId: s.userId || activeUserId };
        if (!s.titleEnc) {
          delete record.title;
          record.titleEnc = await encryptString(s.title || '');
        }
        await db.put(SESSIONS_STORE, record);
      };
      migrateSessionRecord().catch(() => {});
    });
  return sortSessions(decrypted);
};

// 会话归属校验：属于其他账号的会话按不存在处理。
// 会话 id 虽是不可猜的 UUID，但既然做了隔离，直接持有 URL 也不该能读到别人的会话
const resolveOwnedSession = (session) => {
  if (!session) return null;
  if (session.userId && session.userId !== currentUserId()) return null;
  return session;
};

export const getSessionById = async (sessionId) => {
  if (shouldUseRemoteChats()) {
    return remoteGetSession(sessionId);
  }
  const db = await initDB();
  return decryptSession(resolveOwnedSession(await db.get(SESSIONS_STORE, sessionId)));
};

export const setSessionSystemPrompt = async (sessionId, systemPrompt) => {
  if (shouldUseRemoteChats()) {
    await remoteUpdateSession(sessionId, { systemPrompt: (systemPrompt || '').trim() });
    return;
  }
  const db = await initDB();
  const session = await db.get(SESSIONS_STORE, sessionId);
  if (!session) return;
  const meta = { ...session };
  delete meta.systemPromptEnc;
  const trimmed = (systemPrompt || '').trim();
  // 清空时直接移除字段，避免留一条加密的空串
  if (trimmed) meta.systemPromptEnc = await encryptString(trimmed);
  await db.put(SESSIONS_STORE, meta);
};

export const updateSessionTitle = async (sessionId, title) => {
  if (shouldUseRemoteChats()) {
    await remoteUpdateSession(sessionId, { title });
    return;
  }
  const db = await initDB();
  const session = await db.get(SESSIONS_STORE, sessionId);
  if (!session) return;
  const meta = { ...session };
  delete meta.title; // 顺带清掉明文存量字段，改名即完成该会话的迁移
  await db.put(SESSIONS_STORE, {
    ...meta,
    titleEnc: await encryptString(title),
    updatedAt: new Date().toISOString(),
  });
};

export const touchSession = async (sessionId) => {
  if (shouldUseRemoteChats()) {
    await remoteUpdateSession(sessionId, { touch: true });
    return;
  }
  const db = await initDB();
  const session = await db.get(SESSIONS_STORE, sessionId);
  if (!session) return;
  await db.put(SESSIONS_STORE, { ...session, updatedAt: new Date().toISOString() });
};

// 清空当前用户的全部会话与消息（个人设置里的数据管理功能）。
// 按用户圈定范围：不 clear 整表，避免误删其他账号的数据
export const clearAllSessions = async () => {
  if (shouldUseRemoteChats()) {
    await remoteClearAllSessions();
    return;
  }
  const db = await initDB();
  const all = await db.getAll(SESSIONS_STORE);
  const ownSessions = filterSessionsByUser(all, currentUserId());
  for (const session of ownSessions) {
    await deleteSession(session.id);
  }
};

export const deleteSession = async (sessionId) => {
  if (shouldUseRemoteChats()) {
    await remoteDeleteSession(sessionId);
    return;
  }
  const db = await initDB();
  const messages = await db.getAllFromIndex(MESSAGES_STORE, 'sessionId', sessionId);
  const tx = db.transaction(MESSAGES_STORE, 'readwrite');
  await Promise.all(messages.map((msg) => tx.store.delete(msg.id)));
  await tx.done;
  await db.delete(SESSIONS_STORE, sessionId);
};

// ──────────────────────────────────────────────
// 消息（Message）操作
// ──────────────────────────────────────────────

export const saveMessageToDB = async (message, sessionId) => {
  if (shouldUseRemoteChats()) {
    await remoteSaveMessage(sessionId, message);
    return;
  }
  const db = await initDB();
  await db.put(
    MESSAGES_STORE,
    await encryptMessageRecord({ ...message, timestamp: message.timestamp || null }, sessionId)
  );
};

export const loadMessagesBySessionPaged = async (sessionId, limit = 30, offset = 0) => {
  if (shouldUseRemoteChats()) {
    return remoteGetMessagesPaged(sessionId, limit, offset);
  }
  const db = await initDB();
  // 数据隔离：其他账号的会话即使拿到 URL 也读不到消息
  if (!resolveOwnedSession(await db.get(SESSIONS_STORE, sessionId))) return [];
  const tx = db.transaction(MESSAGES_STORE, 'readonly');
  const index = tx.store.index('sessionId_timestamp');
  const range = IDBKeyRange.bound([sessionId, ''], [sessionId, '\uffff']);
  let cursor = await index.openCursor(range, 'prev');

  if (offset > 0 && cursor) {
    try {
      await cursor.advance(offset);
    } catch {
      cursor = null;
    }
  }

  const records = [];
  while (cursor && records.length < limit) {
    records.push(cursor.value);
    cursor = await cursor.continue();
  }

  const messages = await Promise.all(records.reverse().map(decryptMessageRecord));
  records.forEach((record) => migrateMessageIfPlain(db, record));
  return messages;
};

/** 读取指定会话的全部消息（正序，用于导出/备份/全文搜索） */
export const loadAllMessagesForSession = async (sessionId) => {
  if (shouldUseRemoteChats()) {
    return remoteGetAllMessages(sessionId);
  }
  const db = await initDB();
  if (!resolveOwnedSession(await db.get(SESSIONS_STORE, sessionId))) return [];
  const tx = db.transaction(MESSAGES_STORE, 'readonly');
  const index = tx.store.index('sessionId_timestamp');
  const range = IDBKeyRange.bound([sessionId, ''], [sessionId, '\uffff']);
  const records = await index.getAll(range);
  return Promise.all(records.map(decryptMessageRecord));
};

const makeSearchSnippet = (text, query) => {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const idx = clean.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return '';
  const start = Math.max(0, idx - 18);
  const end = Math.min(clean.length, idx + query.length + 42);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`;
};

/** 全文搜索当前用户的会话（同时匹配标题与消息正文，返回带 matchSnippet 的列表） */
export const searchSessions = async (keyword) => {
  const q = String(keyword || '').trim();
  if (!q) return getAllSessions();
  if (shouldUseRemoteChats()) {
    return remoteSearchSessions(q);
  }
  const sessions = await getAllSessions();
  const lower = q.toLowerCase();
  const matched = [];
  for (const session of sessions) {
    const titleHit = (session.title || '').toLowerCase().includes(lower);
    let matchSnippet = '';
    const msgs = await loadAllMessagesForSession(session.id);
    for (let i = msgs.length - 1; i >= 0; i--) {
      const text = msgs[i]?.text || '';
      if (text.toLowerCase().includes(lower)) {
        matchSnippet = makeSearchSnippet(text, q);
        break;
      }
    }
    if (titleHit || matchSnippet) {
      matched.push({ ...session, ...(matchSnippet ? { matchSnippet } : {}) });
    }
  }
  return matched;
};

/** 导入备份会话到当前账号（ID 冲突时自动生成新 UUID） */
export const importBackupSessions = async (sessions = []) => {
  if (shouldUseRemoteChats()) {
    return remoteImportSessions(sessions);
  }
  const db = await initDB();
  const userId = currentUserId();
  let importedSessions = 0;
  let importedMessages = 0;
  for (const s of sessions) {
    const now = new Date().toISOString();
    const existing = s.id ? await db.get(SESSIONS_STORE, s.id) : null;
    const sessionId = s.id && !existing ? s.id : uuidv4();
    const trimmedPrompt = (s.systemPrompt || '').trim();
    await db.put(SESSIONS_STORE, {
      id: sessionId,
      model: s.model || '',
      pinned: Boolean(s.pinned),
      createdAt: s.createdAt || now,
      updatedAt: s.updatedAt || now,
      userId,
      titleEnc: await encryptString(s.title || '新对话'),
      ...(trimmedPrompt ? { systemPromptEnc: await encryptString(trimmedPrompt) } : {}),
    });
    importedSessions++;

    for (const m of s.messages || []) {
      const existingMsg = m.id ? await db.get(MESSAGES_STORE, m.id) : null;
      const msgId = m.id && !existingMsg ? m.id : uuidv4();
      const record = await encryptMessageRecord(
        {
          ...m,
          id: msgId,
          timestamp: m.timestamp || now,
        },
        sessionId
      );
      await db.put(MESSAGES_STORE, record);
      importedMessages++;
    }
  }
  return { importedSessions, importedMessages };
};

// 删除单条消息（不存在时静默忽略）
export const deleteMessageFromDB = async (messageId, sessionId = '') => {
  if (shouldUseRemoteChats()) {
    if (sessionId) await remoteDeleteMessage(sessionId, messageId);
    return;
  }
  const db = await initDB();
  await db.delete(MESSAGES_STORE, messageId);
};

// 批量删除消息（编辑消息分叉重发时，清掉该消息之后的所有记录）
export const deleteMessagesByIds = async (messageIds, sessionId = '') => {
  if (!messageIds?.length) return;
  if (shouldUseRemoteChats()) {
    if (sessionId) await remoteDeleteMessagesByIds(sessionId, messageIds);
    return;
  }
  const db = await initDB();
  const tx = db.transaction(MESSAGES_STORE, 'readwrite');
  await Promise.all(messageIds.map((id) => tx.store.delete(id)));
  await tx.done;
};

// 原子化编辑消息并清除其后的历史：避免先删后写失败导致原对话丢失
export const editMessageAndTruncateInDB = async (sessionId, message, idsAfter = []) => {
  if (shouldUseRemoteChats()) {
    return remoteEditMessageAndTruncate(sessionId, message, idsAfter);
  }
  const db = await initDB();
  // WebCrypto 异步加密必须在开启 IndexedDB 事务之前完成，否则事务会因微任务间隙自动提交/中止
  const encryptedRecord = await encryptMessageRecord(
    { ...message, timestamp: message.timestamp || null },
    sessionId
  );
  const tx = db.transaction(MESSAGES_STORE, 'readwrite');
  await Promise.all([
    tx.store.put(encryptedRecord),
    ...idsAfter.map((id) => tx.store.delete(id)),
  ]);
  await tx.done;
  return { ...message, timestamp: encryptedRecord.timestamp };
};

/** 从指定会话复制前序消息到一个全新的分支会话（兼容本地 IDB 与云端 SQLite） */
export const duplicateSessionBranch = async ({
  sourceSessionId,
  messages = [],
  title = '新对话',
  model = '',
  systemPrompt = '',
} = {}) => {
  const session = await createSession(title, model, systemPrompt);
  const targetMessages = Array.isArray(messages) ? messages : [];
  const baseMs = Date.now();
  for (let i = 0; i < targetMessages.length; i++) {
    const msg = targetMessages[i];
    if (!msg) continue;
    await saveMessageToDB(
      {
        ...msg,
        id: uuidv4(),
        timestamp: new Date(baseMs + i).toISOString(),
      },
      session.id
    );
  }
  await touchSession(session.id).catch(() => {});
  return { session, sourceSessionId };
};
