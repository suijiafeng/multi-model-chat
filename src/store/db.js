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
const MESSAGE_SECRET_FIELDS = ['text', 'reasoning', 'errorMessage', 'images', 'attachments', 'versions'];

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

// 同一事务中读最新数据并提交关联写入。WebCrypto 必须在事务开始前完成。
const writeLocal = async (db, stores, write) => {
  const tx = db.transaction(stores, 'readwrite');
  try {
    const result = await write(tx);
    await tx.done;
    return result;
  } catch (error) {
    // 同步异常也须回滚，避免部分编辑/删除已经生效。
    try {
      tx.abort();
    } catch {
      // IDB 请求本身出错时事务可能已经中止。
    }
    await tx.done.catch(() => {});
    throw error;
  }
};

// 惰性升级旧明文（含曾单独存储的错误详情）。不要覆盖迁移期间修改或删除的消息。
const migrateMessageIfPlain = async (db, record, decrypted) => {
  if (!record?.id || decrypted?.undecryptable || (record.enc && !record.errorMessage)) return;
  const encrypted = await encryptMessageRecord(decrypted, record.sessionId);
  await writeLocal(db, MESSAGES_STORE, async (tx) => {
    const current = await tx.store.get(record.id);
    if (current?.sessionId === record.sessionId && current.enc === record.enc) {
      await tx.store.put(encrypted);
    }
  });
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
    contextRevision: 0,
    titleEnc: await encryptString(title),
    ...(trimmedPrompt ? { systemPromptEnc: await encryptString(trimmedPrompt) } : {}),
  };
  await db.put(SESSIONS_STORE, session);
  // 返回给调用方的是明文形状，存储形态不外泄到上层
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

const decryptSession = async (session) => {
  if (!session) return session;
  let result = { contextRevision: 0, ...session };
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
  // 每会话压缩上下文摘要：加密落盘，读出时还原为明文字段
  if (session.contextSummaryEnc) {
    const { contextSummaryEnc, ...meta } = result;
    result = { ...meta, contextSummary: (await decryptString(contextSummaryEnc)) || '' };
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

// 同步修改事务内最新的记录，防止后台迁移、改名或置顶写回已失效的摘要。
const updateLocalSession = (db, sessionId, update) =>
  writeLocal(db, SESSIONS_STORE, async (tx) => {
    const session = resolveOwnedSession(await tx.store.get(sessionId));
    if (!session) return;
    update(session);
    await tx.store.put(session);
  });

export const setSessionPinned = async (sessionId, pinned) => {
  if (shouldUseRemoteChats()) {
    await remoteUpdateSession(sessionId, { pinned: Boolean(pinned) });
    return;
  }
  const db = await initDB();
  // 刻意不动 updatedAt：置顶不该改变"最近活跃"的语义
  await updateLocalSession(db, sessionId, (session) => {
    session.pinned = Boolean(pinned);
  });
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
  const trimmed = (systemPrompt || '').trim();
  const encrypted = trimmed ? await encryptString(trimmed) : '';
  await updateLocalSession(db, sessionId, (session) => {
    if (encrypted) session.systemPromptEnc = encrypted;
    else delete session.systemPromptEnc;
  });
};

const clearLocalSummary = (session) => {
  delete session.contextSummary;
  delete session.contextSummaryEnc;
  delete session.compressedUntilId;
  delete session.compressedCount;
};

const summaryConflict = () =>
  Object.assign(new Error('会话内容或摘要边界已变更，请重新加载后再压缩'), { status: 409 });

export const setSessionContextSummary = async (
  sessionId,
  { contextSummary = '', compressedUntilId = '', compressedCount = 0, expectedRevision } = {}
) => {
  const trimmedSummary = String(contextSummary || '').trim();
  const boundaryId = trimmedSummary ? String(compressedUntilId || '') : '';
  const count = trimmedSummary && Number.isFinite(Number(compressedCount))
    ? Math.max(0, Math.floor(Number(compressedCount)))
    : 0;
  if (shouldUseRemoteChats()) {
    try {
      const session = await remoteUpdateSession(sessionId, {
        contextSummary: trimmedSummary,
        compressedUntilId: boundaryId,
        compressedCount: count,
        expectedRevision,
      });
      return session?.contextRevision;
    } catch (error) {
      if (error.response?.status === 409) throw summaryConflict();
      throw error;
    }
  }
  const db = await initDB();
  const encrypted = trimmedSummary ? await encryptString(trimmedSummary) : '';
  return writeLocal(db, [SESSIONS_STORE, MESSAGES_STORE], async (tx) => {
    const sessions = tx.objectStore(SESSIONS_STORE);
    const session = resolveOwnedSession(await sessions.get(sessionId));
    if (!session) throw Object.assign(new Error('会话不存在'), { status: 404 });
    const revision = session.contextRevision ?? 0;
    if (expectedRevision !== undefined && expectedRevision !== revision) throw summaryConflict();
    clearLocalSummary(session);
    if (trimmedSummary) {
      const boundary = boundaryId && await tx.objectStore(MESSAGES_STORE).get(boundaryId);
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

export const updateSessionTitle = async (sessionId, title) => {
  if (shouldUseRemoteChats()) {
    await remoteUpdateSession(sessionId, { title });
    return;
  }
  const db = await initDB();
  const titleEnc = await encryptString(title);
  await updateLocalSession(db, sessionId, (session) => {
    delete session.title;
    session.titleEnc = titleEnc;
    session.updatedAt = new Date().toISOString();
  });
};

export const touchSession = async (sessionId) => {
  if (shouldUseRemoteChats()) {
    await remoteUpdateSession(sessionId, { touch: true });
    return;
  }
  const db = await initDB();
  await updateLocalSession(db, sessionId, (session) => {
    session.updatedAt = new Date().toISOString();
  });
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
  await writeLocal(db, [SESSIONS_STORE, MESSAGES_STORE], async (tx) => {
    const sessions = tx.objectStore(SESSIONS_STORE);
    const messages = tx.objectStore(MESSAGES_STORE);
    if (!resolveOwnedSession(await sessions.get(sessionId))) return;
    const ids = await messages.index('sessionId').getAllKeys(sessionId);
    await Promise.all(ids.map((id) => messages.delete(id)));
    await sessions.delete(sessionId);
  });
};

// ──────────────────────────────────────────────
// 消息（Message）操作
// ──────────────────────────────────────────────

// IndexedDB 对相同索引键按主键排序，与 sessionId_timestamp 游标的先后顺序保持一致。
const coveredBySummary = (record, boundary) =>
  record && boundary && (
    record.timestamp < boundary.timestamp ||
    (record.timestamp === boundary.timestamp && record.id <= boundary.id)
  );

// 修改消息和作废相关摘要必须一起提交。批量删除未指定会话时，分别验证各会话归属。
const mutateLocalMessages = async (sessionId, message, deleteIds = []) => {
  const encrypted = message ? await encryptMessageRecord(message, sessionId) : null;
  const db = await initDB();
  return writeLocal(db, [SESSIONS_STORE, MESSAGES_STORE], async (tx) => {
    const sessions = tx.objectStore(SESSIONS_STORE);
    const messages = tx.objectStore(MESSAGES_STORE);
    const changes = new Map();
    const getChange = async (id) => {
      if (!changes.has(id)) {
        const session = resolveOwnedSession(await sessions.get(id));
        if (!session) return null;
        const boundary = session.compressedUntilId
          ? await messages.get(session.compressedUntilId)
          : null;
        changes.set(id, {
          session,
          boundary,
          invalidate: Boolean(session.compressedUntilId && boundary?.sessionId !== id),
        });
      }
      return changes.get(id);
    };

    if (encrypted) {
      const change = await getChange(sessionId);
      if (!change) throw Object.assign(new Error('会话不存在'), { status: 404 });
      const previous = await messages.get(encrypted.id);
      if (previous && previous.sessionId !== sessionId) {
        throw Object.assign(new Error('消息 ID 冲突'), { status: 409 });
      }
      change.invalidate ||= coveredBySummary(previous, change.boundary) ||
        coveredBySummary(encrypted, change.boundary);
      await messages.put(encrypted);
    }

    for (const id of deleteIds) {
      const record = await messages.get(id);
      if (!record || (sessionId && record.sessionId !== sessionId)) continue;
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
    return encrypted ? { ...message, timestamp: encrypted.timestamp } : null;
  });
};

export const saveMessageToDB = async (message, sessionId) => {
  if (shouldUseRemoteChats()) {
    await remoteSaveMessage(sessionId, message);
    return;
  }
  await mutateLocalMessages(sessionId, message);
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

  if (offset > 0 && cursor) cursor = await cursor.advance(offset);

  const records = [];
  while (cursor && records.length < limit) {
    records.push(cursor.value);
    cursor = await cursor.continue();
  }

  const messages = await Promise.all(records.reverse().map(decryptMessageRecord));
  records.forEach((record, index) => {
    // 迁移失败留待下次读取重试，不影响已解密的消息展示。
    migrateMessageIfPlain(db, record, messages[index]).catch((error) => {
      console.warn('Error migrating message:', error);
    });
  });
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
    const trimmedPrompt = (s.systemPrompt || '').trim();
    const rawSummary = (s.contextSummary || '').trim();
    const boundaryId = typeof s.compressedUntilId === 'string' ? s.compressedUntilId : '';
    const rawCount = Number.isFinite(Number(s.compressedCount)) && Number(s.compressedCount) > 0
      ? Math.floor(Number(s.compressedCount))
      : 0;
    const records = [];
    for (const m of s.messages || []) {
      if (!m || typeof m !== 'object') continue;
      records.push(await encryptMessageRecord({ ...m, timestamp: m.timestamp || now }, s.id));
    }
    const session = {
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
    // 缺失或重复的边界无法唯一定位，保留原消息，丢弃孤立摘要。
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
        // 逐条在同一事务内判重，覆盖已有数据及本次导入中较早出现的相同 ID。
        if (!record.id || await messageStore.getKey(record.id)) record.id = uuidv4();
        record.sessionId = session.id;
        if (session.contextSummaryEnc && record === matches[0]) session.compressedUntilId = record.id;
        await messageStore.add(record);
      }
      await sessionStore.add(session);
    });
    importedSessions++;
    importedMessages += records.length;
  }
  return { importedSessions, importedMessages };
};

// 删除单条消息（不存在或不属于当前用户会话时静默忽略）
export const deleteMessageFromDB = async (messageId, sessionId = '') => {
  if (shouldUseRemoteChats()) {
    if (sessionId) await remoteDeleteMessage(sessionId, messageId);
    return;
  }
  await mutateLocalMessages(sessionId, null, [messageId]);
};

// 批量删除消息（编辑消息分叉重发时，清掉该消息之后的所有记录）
export const deleteMessagesByIds = async (messageIds, sessionId = '') => {
  if (!messageIds?.length) return;
  if (shouldUseRemoteChats()) {
    if (sessionId) await remoteDeleteMessagesByIds(sessionId, messageIds);
    return;
  }
  await mutateLocalMessages(sessionId, null, messageIds);
};

// 原子化编辑消息并清除其后的历史：避免先删后写失败导致原对话丢失
export const editMessageAndTruncateInDB = async (sessionId, message, idsAfter = []) => {
  if (shouldUseRemoteChats()) {
    return remoteEditMessageAndTruncate(sessionId, message, idsAfter);
  }
  return mutateLocalMessages(sessionId, message, idsAfter);
};

/** 从指定会话复制前序消息到一个全新的分支会话（兼容本地 IDB 与云端 SQLite） */
export const duplicateSessionBranch = async ({
  sourceSessionId,
  messages = [],
  title = '新对话',
  model = '',
  systemPrompt = '',
  compressionState = null,
} = {}) => {
  const session = await createSession(title, model, systemPrompt);
  const targetMessages = Array.isArray(messages) ? messages : [];
  const baseMs = Date.now();
  let remappedBoundaryId = '';
  for (let i = 0; i < targetMessages.length; i++) {
    const msg = targetMessages[i];
    if (!msg) continue;
    const nextId = uuidv4();
    if (compressionState?.compressedUntilId && msg.id === compressionState.compressedUntilId) {
      remappedBoundaryId = nextId;
    }
    await saveMessageToDB(
      {
        ...msg,
        id: nextId,
        timestamp: new Date(baseMs + i).toISOString(),
      },
      session.id
    );
  }
  if (compressionState?.contextSummary && remappedBoundaryId) {
    await setSessionContextSummary(session.id, {
      contextSummary: compressionState.contextSummary,
      compressedUntilId: remappedBoundaryId,
      compressedCount: compressionState.compressedCount || 0,
    });
  }
  await touchSession(session.id);
  return { session, sourceSessionId };
};
