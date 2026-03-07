import { v4 as uuidv4 } from 'uuid';
import { encryptString } from '../utils/keyVault';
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
import {
  getErrorStatus,
  isStoredAuthSessionLike,
  type BackupSession,
  type ChatMessage,
  type ChatSession,
  type CompressionState,
} from '../types';
import {
  GUEST_USER_ID,
  SESSIONS_STORE,
  createLocalSession,
  currentUserId,
  deleteLocalSession,
  filterSessionsByUser,
  getLocalSessionById,
  getLocalSessions,
  importLocalBackupSessions,
  initDB,
  loadAllLocalMessages,
  loadLocalMessagesPaged,
  mutateLocalMessages,
  setLocalSessionContextSummary,
  sortSessions,
  summaryConflict,
  updateLocalSession,
} from './localDb';

export { GUEST_USER_ID, filterSessionsByUser, initDB, sortSessions };

const shouldUseRemoteChats = (): boolean => {
  if (USE_LOCAL_DATA || typeof localStorage === 'undefined') return false;
  if (localStorage.getItem('demo_mode') === 'true') return false;
  try {
    const raw = localStorage.getItem('auth_session');
    if (!raw) return false;
    const parsed: unknown = JSON.parse(raw);
    return isStoredAuthSessionLike(parsed);
  } catch {
    return false;
  }
};

export const createSession = async (
  title = '新对话',
  model = '',
  systemPrompt = ''
): Promise<ChatSession> => {
  if (shouldUseRemoteChats()) {
    return remoteCreateSession({ title, model, systemPrompt });
  }
  return createLocalSession(title, model, systemPrompt);
};

export const setSessionPinned = async (sessionId: string, pinned: boolean): Promise<void> => {
  if (shouldUseRemoteChats()) {
    await remoteUpdateSession(sessionId, { pinned: Boolean(pinned) });
    return;
  }
  const db = await initDB();
  await updateLocalSession(db, sessionId, (session) => {
    session.pinned = Boolean(pinned);
  });
};

export const getAllSessions = async (): Promise<ChatSession[]> => {
  if (shouldUseRemoteChats()) {
    return remoteListSessions();
  }
  return getLocalSessions();
};

export const getSessionById = async (sessionId: string): Promise<ChatSession | null> => {
  if (shouldUseRemoteChats()) {
    return remoteGetSession(sessionId);
  }
  return getLocalSessionById(sessionId);
};

export const setSessionSystemPrompt = async (
  sessionId: string,
  systemPrompt: string
): Promise<void> => {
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

export interface SetSessionContextSummaryOptions {
  contextSummary?: string;
  compressedUntilId?: string;
  compressedCount?: number;
  expectedRevision?: number;
}

export const setSessionContextSummary = async (
  sessionId: string,
  {
    contextSummary = '',
    compressedUntilId = '',
    compressedCount = 0,
    expectedRevision,
  }: SetSessionContextSummaryOptions = {}
): Promise<number | undefined> => {
  const trimmedSummary = String(contextSummary || '').trim();
  const boundaryId = trimmedSummary ? String(compressedUntilId || '') : '';
  const count =
    trimmedSummary && Number.isFinite(Number(compressedCount))
      ? Math.max(0, Math.floor(Number(compressedCount)))
      : 0;
  if (shouldUseRemoteChats()) {
    try {
      const session = await remoteUpdateSession(sessionId, {
        contextSummary: trimmedSummary,
        compressedUntilId: boundaryId,
        compressedCount: count,
        ...(expectedRevision !== undefined ? { expectedRevision } : {}),
      });
      return session?.contextRevision;
    } catch (error: unknown) {
      if (getErrorStatus(error) === 409) throw summaryConflict();
      throw error;
    }
  }
  return setLocalSessionContextSummary(sessionId, trimmedSummary, boundaryId, count, expectedRevision);
};

export const updateSessionTitle = async (sessionId: string, title: string): Promise<void> => {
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

export const touchSession = async (sessionId: string): Promise<void> => {
  if (shouldUseRemoteChats()) {
    await remoteUpdateSession(sessionId, { touch: true });
    return;
  }
  const db = await initDB();
  await updateLocalSession(db, sessionId, (session) => {
    session.updatedAt = new Date().toISOString();
  });
};

export const clearAllSessions = async (): Promise<void> => {
  if (shouldUseRemoteChats()) {
    await remoteClearAllSessions();
    return;
  }
  const db = await initDB();
  const all = await db.getAll(SESSIONS_STORE);
  const ownSessions = filterSessionsByUser(all, currentUserId());
  for (const session of ownSessions) {
    await deleteLocalSession(session.id);
  }
};

export const deleteSession = async (sessionId: string): Promise<void> => {
  if (shouldUseRemoteChats()) {
    await remoteDeleteSession(sessionId);
    return;
  }
  await deleteLocalSession(sessionId);
};

export const saveMessageToDB = async (message: ChatMessage, sessionId: string): Promise<void> => {
  if (shouldUseRemoteChats()) {
    await remoteSaveMessage(sessionId, message);
    return;
  }
  await mutateLocalMessages(sessionId, message);
};

export const loadMessagesBySessionPaged = async (
  sessionId: string,
  limit = 30,
  offset = 0
): Promise<ChatMessage[]> => {
  if (shouldUseRemoteChats()) {
    return remoteGetMessagesPaged(sessionId, limit, offset);
  }
  return loadLocalMessagesPaged(sessionId, limit, offset);
};

export const loadAllMessagesForSession = async (sessionId: string): Promise<ChatMessage[]> => {
  if (shouldUseRemoteChats()) {
    return remoteGetAllMessages(sessionId);
  }
  return loadAllLocalMessages(sessionId);
};

const makeSearchSnippet = (text: string, query: string): string => {
  const clean = String(text || '').replace(/\s+/g, ' ').trim();
  const idx = clean.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) return '';
  const start = Math.max(0, idx - 18);
  const end = Math.min(clean.length, idx + query.length + 42);
  return `${start > 0 ? '…' : ''}${clean.slice(start, end)}${end < clean.length ? '…' : ''}`;
};

export const searchSessions = async (keyword: string): Promise<ChatSession[]> => {
  const q = String(keyword || '').trim();
  if (!q) return getAllSessions();
  if (shouldUseRemoteChats()) {
    return remoteSearchSessions(q);
  }
  const sessions = await getAllSessions();
  const lower = q.toLowerCase();
  const matched: ChatSession[] = [];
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

export const importBackupSessions = async (
  sessions: BackupSession[] = []
): Promise<{ importedSessions: number; importedMessages: number }> => {
  if (shouldUseRemoteChats()) {
    return remoteImportSessions(sessions);
  }
  return importLocalBackupSessions(sessions);
};

export const deleteMessageFromDB = async (messageId: string, sessionId = ''): Promise<void> => {
  if (shouldUseRemoteChats()) {
    if (sessionId) await remoteDeleteMessage(sessionId, messageId);
    return;
  }
  await mutateLocalMessages(sessionId, null, [messageId]);
};

export const deleteMessagesByIds = async (messageIds: string[], sessionId = ''): Promise<void> => {
  if (!messageIds?.length) return;
  if (shouldUseRemoteChats()) {
    if (sessionId) await remoteDeleteMessagesByIds(sessionId, messageIds);
    return;
  }
  await mutateLocalMessages(sessionId, null, messageIds);
};

export const editMessageAndTruncateInDB = async (
  sessionId: string,
  message: ChatMessage,
  idsAfter: string[] = []
): Promise<ChatMessage | null> => {
  if (shouldUseRemoteChats()) {
    return remoteEditMessageAndTruncate(sessionId, message, idsAfter);
  }
  return mutateLocalMessages(sessionId, message, idsAfter);
};

export interface DuplicateSessionBranchParams {
  sourceSessionId?: string;
  messages?: ChatMessage[];
  title?: string;
  model?: string;
  systemPrompt?: string;
  compressionState?: CompressionState | null;
}

export const duplicateSessionBranch = async ({
  sourceSessionId,
  messages = [],
  title = '新对话',
  model = '',
  systemPrompt = '',
  compressionState = null,
}: DuplicateSessionBranchParams = {}): Promise<{ session: ChatSession; sourceSessionId?: string }> => {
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
