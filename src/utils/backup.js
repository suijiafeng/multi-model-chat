// 聊天记录完整 JSON 备份导出与导入恢复。

import {
  getAllSessions,
  loadAllMessagesForSession,
  importBackupSessions,
} from '../store/db';

export const BACKUP_VERSION = 1;

/**
 * 校验并规范化导入的 JSON 备份结构。
 * 返回标准化的 sessions 数组；结构不合法时抛出错误。
 */
export const validateBackupPayload = (raw) => {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.sessions)) {
    throw new Error('备份文件格式无效：缺少 sessions 列表');
  }

  return raw.sessions
    .filter((s) => s && typeof s === 'object')
    .map((s) => {
      const messages = Array.isArray(s.messages)
        ? s.messages
            .filter((m) => m && typeof m === 'object')
            .map((m) => ({
              id: typeof m.id === 'string' ? m.id : '',
              isUser: Boolean(m.isUser),
              text: typeof m.text === 'string' ? m.text : '',
              ...(typeof m.reasoning === 'string' && m.reasoning ? { reasoning: m.reasoning } : {}),
              ...(typeof m.thinkingMs === 'number' && m.thinkingMs > 0 ? { thinkingMs: m.thinkingMs } : {}),
              ...(typeof m.model === 'string' && m.model ? { model: m.model } : {}),
              ...(typeof m.errorMessage === 'string' && m.errorMessage ? { errorMessage: m.errorMessage } : {}),
              ...(m.isError ? { isError: true } : {}),
              ...(m.interrupted ? { interrupted: true } : {}),
              ...(Array.isArray(m.images) && m.images.length ? { images: m.images } : {}),
              ...(Array.isArray(m.attachments) && m.attachments.length ? { attachments: m.attachments } : {}),
              ...(m.usage && typeof m.usage === 'object' ? { usage: m.usage } : {}),
              ...(Array.isArray(m.versions) && m.versions.length ? { versions: m.versions } : {}),
              ...(typeof m.activeVersionIndex === 'number' && m.activeVersionIndex >= 0
                ? { activeVersionIndex: m.activeVersionIndex }
                : {}),
              ...(typeof m.timestamp === 'string' ? { timestamp: m.timestamp } : {}),
            }))
        : [];
      return {
        id: typeof s.id === 'string' ? s.id : '',
        title: typeof s.title === 'string' && s.title.trim() ? s.title.trim() : '新对话',
        model: typeof s.model === 'string' ? s.model : '',
        pinned: Boolean(s.pinned),
        systemPrompt: typeof s.systemPrompt === 'string' ? s.systemPrompt : '',
        ...(typeof s.contextSummary === 'string' && s.contextSummary.trim()
          ? {
              contextSummary: s.contextSummary.trim(),
              compressedUntilId: typeof s.compressedUntilId === 'string' ? s.compressedUntilId : '',
              compressedCount:
                Number.isFinite(Number(s.compressedCount)) && Number(s.compressedCount) > 0
                  ? Math.floor(Number(s.compressedCount))
                  : 0,
            }
          : {}),
        createdAt: typeof s.createdAt === 'string' ? s.createdAt : '',
        updatedAt: typeof s.updatedAt === 'string' ? s.updatedAt : '',
        messages,
      };
    });
};

const triggerJsonDownload = (payload, filenamePrefix) => {
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateTag = new Date().toISOString().slice(0, 10);
  a.href = url;
  a.download = `${filenamePrefix}-${dateTag}.json`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
};

/** 导出当前账号全部会话为 JSON 备份文件，返回导出的会话数 */
export const exportAllSessionsAsJson = async () => {
  const sessions = await getAllSessions();
  if (!sessions.length) return 0;

  const exported = await Promise.all(
    sessions.map(async (session) => {
      const messages = await loadAllMessagesForSession(session.id);
      return {
        id: session.id,
        title: session.title || '新对话',
        model: session.model || '',
        pinned: Boolean(session.pinned),
        systemPrompt: session.systemPrompt || '',
        ...(session.contextSummary
          ? {
              contextSummary: session.contextSummary,
              compressedUntilId: session.compressedUntilId || '',
              compressedCount: Number(session.compressedCount) || 0,
            }
          : {}),
        createdAt: session.createdAt || '',
        updatedAt: session.updatedAt || '',
        messages,
      };
    })
  );

  triggerJsonDownload(
    {
      version: BACKUP_VERSION,
      exportedAt: new Date().toISOString(),
      sessions: exported,
    },
    'loftroom-backup'
  );
  return exported.length;
};

/** 从本地选择的 JSON 文件解析并导入会话记录 */
export const importSessionsFromJson = async (file) => {
  const text = await file.text();
  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error('无法解析 JSON 文件，请确认备份文件未损坏');
  }
  const sessions = validateBackupPayload(parsed);
  if (!sessions.length) {
    throw new Error('备份文件中没有可导入的会话');
  }
  return importBackupSessions(sessions);
};
