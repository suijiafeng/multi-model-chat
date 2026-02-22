import request from './config';
import { WEBUI_API_BASE_URL } from '../constants';
import { getErrorStatus, type BackupSession, type ChatMessage, type ChatSession } from '../types';

export const remoteListSessions = async (): Promise<ChatSession[]> => {
  const res = await request.get<{ sessions?: ChatSession[] }>(`${WEBUI_API_BASE_URL}/chats`);
  return res.data?.sessions || [];
};

export const remoteSearchSessions = async (q: string): Promise<ChatSession[]> => {
  const res = await request.get<{ sessions?: ChatSession[] }>(`${WEBUI_API_BASE_URL}/chats/search`, { params: { q } });
  return res.data?.sessions || [];
};

export const remoteCreateSession = async ({
  title = '新对话',
  model = '',
  systemPrompt = '',
}: { title?: string; model?: string; systemPrompt?: string } = {}): Promise<ChatSession> => {
  const res = await request.post<{ session: ChatSession }>(`${WEBUI_API_BASE_URL}/chats`, {
    title,
    model,
    systemPrompt,
  });
  return res.data?.session;
};

export const remoteGetSession = async (sessionId: string): Promise<ChatSession | null> => {
  try {
    const res = await request.get<{ session?: ChatSession }>(
      `${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}`
    );
    return res.data?.session || null;
  } catch (error: unknown) {
    if (getErrorStatus(error) === 404) return null;
    throw error;
  }
};

export const remoteUpdateSession = async (
  sessionId: string,
  patch: Partial<ChatSession> & { expectedRevision?: number; touch?: boolean }
): Promise<ChatSession | null> => {
  const res = await request.patch<{ session?: ChatSession }>(
    `${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}`,
    patch
  );
  return res.data?.session || null;
};

export const remoteDeleteSession = async (sessionId: string): Promise<void> => {
  await request.delete(`${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}`);
};

export const remoteClearAllSessions = async (): Promise<void> => {
  await request.delete(`${WEBUI_API_BASE_URL}/chats`);
};

export const remoteGetMessagesPaged = async (
  sessionId: string,
  limit = 30,
  offset = 0
): Promise<ChatMessage[]> => {
  try {
    const res = await request.get<{ messages?: ChatMessage[] }>(
      `${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}/messages`,
      { params: { limit, offset } }
    );
    return res.data?.messages || [];
  } catch (error: unknown) {
    if (getErrorStatus(error) === 404) return [];
    throw error;
  }
};

export const remoteGetAllMessages = async (sessionId: string): Promise<ChatMessage[]> => {
  try {
    const res = await request.get<{ messages?: ChatMessage[] }>(
      `${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}/messages`,
      { params: { all: 'true' } }
    );
    return res.data?.messages || [];
  } catch (error: unknown) {
    if (getErrorStatus(error) === 404) return [];
    throw error;
  }
};

export const remoteSaveMessage = async (
  sessionId: string,
  message: ChatMessage
): Promise<ChatMessage> => {
  const res = await request.post<{ message: ChatMessage }>(
    `${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}/messages`,
    { message }
  );
  return res.data?.message;
};

export const remoteDeleteMessage = async (sessionId: string, messageId: string): Promise<void> => {
  await request.delete(
    `${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}`
  );
};

export const remoteDeleteMessagesByIds = async (sessionId: string, ids: string[]): Promise<void> => {
  if (!ids?.length) return;
  await request.post(
    `${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}/messages/bulk-delete`,
    { ids }
  );
};

export const remoteEditMessageAndTruncate = async (
  sessionId: string,
  message: ChatMessage,
  deleteIds: string[] = []
): Promise<ChatMessage> => {
  const res = await request.post<{ message: ChatMessage }>(
    `${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(message.id)}/edit-truncate`,
    { message, deleteIds }
  );
  return res.data?.message;
};

export const remoteImportSessions = async (
  sessions: BackupSession[]
): Promise<{ importedSessions: number; importedMessages: number }> => {
  const res = await request.post<{ importedSessions: number; importedMessages: number }>(
    `${WEBUI_API_BASE_URL}/chats/import`,
    { sessions }
  );
  return res.data;
};
