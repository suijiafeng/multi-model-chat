import {
  getAllSessions,
  loadAllMessagesForSession,
  importBackupSessions,
} from '../store/db';
import {
  isRecord,
  type BackupMessage,
  type BackupSession,
  type FileAttachment,
  type ImageAttachment,
  type MessageVersionSnapshot,
  type TokenUsage,
} from '../types';

export const BACKUP_VERSION = 1;

export const validateBackupPayload = (raw: unknown): BackupSession[] => {
  if (!isRecord(raw) || !Array.isArray(raw.sessions)) {
    throw new Error('备份文件格式无效：缺少 sessions 列表');
  }

  return raw.sessions
    .filter(isRecord)
    .map((s): BackupSession => {
      const messages: BackupMessage[] = Array.isArray(s.messages)
        ? s.messages
            .filter(isRecord)
            .map((m): BackupMessage => ({
              id: typeof m.id === 'string' ? m.id : '',
              isUser: Boolean(m.isUser),
              text: typeof m.text === 'string' ? m.text : '',
              ...(typeof m.reasoning === 'string' && m.reasoning ? { reasoning: m.reasoning } : {}),
              ...(typeof m.thinkingMs === 'number' && m.thinkingMs > 0 ? { thinkingMs: m.thinkingMs } : {}),
              ...(typeof m.model === 'string' && m.model ? { model: m.model } : {}),
              ...(typeof m.errorMessage === 'string' && m.errorMessage ? { errorMessage: m.errorMessage } : {}),
              ...(m.isError ? { isError: true } : {}),
              ...(m.interrupted ? { interrupted: true } : {}),
              ...(Array.isArray(m.images) && m.images.length
                ? { images: m.images as ImageAttachment[] }
                : {}),
              ...(Array.isArray(m.attachments) && m.attachments.length
                ? { attachments: m.attachments as FileAttachment[] }
                : {}),
              ...(isRecord(m.usage) ? { usage: m.usage as TokenUsage } : {}),
              ...(Array.isArray(m.versions) && m.versions.length
                ? { versions: m.versions as MessageVersionSnapshot[] }
                : {}),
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

const triggerJsonDownload = (payload: unknown, filenamePrefix: string): void => {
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

export const exportAllSessionsAsJson = async (): Promise<number> => {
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

export const importSessionsFromJson = async (
  file: File
): Promise<{ importedSessions: number; importedMessages: number }> => {
  const text = await file.text();
  let parsed: unknown;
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
