// 云端会话与消息存储接口（全栈登录模式下与服务端 SQLite 同步）。
import request from './config';
import { WEBUI_API_BASE_URL } from '../constants';

export const remoteListSessions = async () => {
  const res = await request.get(`${WEBUI_API_BASE_URL}/chats`);
  return res.data?.sessions || [];
};

export const remoteSearchSessions = async (q) => {
  const res = await request.get(`${WEBUI_API_BASE_URL}/chats/search`, { params: { q } });
  return res.data?.sessions || [];
};

export const remoteCreateSession = async ({ title = '新对话', model = '', systemPrompt = '' } = {}) => {
  const res = await request.post(`${WEBUI_API_BASE_URL}/chats`, { title, model, systemPrompt });
  return res.data?.session;
};

export const remoteGetSession = async (sessionId) => {
  try {
    const res = await request.get(`${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}`);
    return res.data?.session || null;
  } catch (error) {
    if (error.response?.status === 404) return null;
    throw error;
  }
};

export const remoteUpdateSession = async (sessionId, patch) => {
  const res = await request.patch(`${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}`, patch);
  return res.data?.session || null;
};

export const remoteDeleteSession = async (sessionId) => {
  await request.delete(`${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}`);
};

export const remoteClearAllSessions = async () => {
  await request.delete(`${WEBUI_API_BASE_URL}/chats`);
};

export const remoteGetMessagesPaged = async (sessionId, limit = 30, offset = 0) => {
  try {
    const res = await request.get(
      `${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}/messages`,
      { params: { limit, offset } }
    );
    return res.data?.messages || [];
  } catch (error) {
    if (error.response?.status === 404) return [];
    throw error;
  }
};

export const remoteGetAllMessages = async (sessionId) => {
  try {
    const res = await request.get(
      `${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}/messages`,
      { params: { all: 'true' } }
    );
    return res.data?.messages || [];
  } catch (error) {
    if (error.response?.status === 404) return [];
    throw error;
  }
};

export const remoteSaveMessage = async (sessionId, message) => {
  const res = await request.post(
    `${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}/messages`,
    { message }
  );
  return res.data?.message;
};

export const remoteDeleteMessage = async (sessionId, messageId) => {
  await request.delete(
    `${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(messageId)}`
  );
};

export const remoteDeleteMessagesByIds = async (sessionId, ids) => {
  if (!ids?.length) return;
  await request.post(
    `${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}/messages/bulk-delete`,
    { ids }
  );
};

export const remoteEditMessageAndTruncate = async (sessionId, message, deleteIds = []) => {
  const res = await request.post(
    `${WEBUI_API_BASE_URL}/chats/${encodeURIComponent(sessionId)}/messages/${encodeURIComponent(message.id)}/edit-truncate`,
    { message, deleteIds }
  );
  return res.data?.message;
};

export const remoteImportSessions = async (sessions) => {
  const res = await request.post(`${WEBUI_API_BASE_URL}/chats/import`, { sessions });
  return res.data;
};
