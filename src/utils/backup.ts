import {
  getAllSessions,
  loadAllMessagesForSession,
  importBackupSessions,
} from '../store/db';
import { isServerAccountSession } from '../store/llmConfig';
import { downloadBlob } from './download';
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
export const MAX_REMOTE_BACKUP_BYTES = 24 * 1024 * 1024;

const normalizeImageAttachment = (raw: unknown): ImageAttachment | null => {
  if (!isRecord(raw) || typeof raw.dataUrl !== 'string' || !raw.dataUrl) return null;
  return {
    name: typeof raw.name === 'string' ? raw.name : '',
    dataUrl: raw.dataUrl,
  };
};

const normalizeFileAttachment = (raw: unknown): FileAttachment | null => {
  if (!isRecord(raw) || typeof raw.name !== 'string' || typeof raw.textContent !== 'string') {
    return null;
  }
  const kind = raw.kind === 'pdf' ? 'pdf' : raw.kind === 'text' ? 'text' : null;
  if (!kind) return null;
  return {
    name: raw.name,
    size: typeof raw.size === 'number' && Number.isFinite(raw.size) && raw.size >= 0 ? raw.size : 0,
    kind,
    textContent: raw.textContent,
    truncated: Boolean(raw.truncated),
  };
};

const normalizeTokenUsage = (raw: unknown): TokenUsage | null => {
  if (!isRecord(raw)) return null;
  const usage: TokenUsage = {};
  if (typeof raw.promptTokens === 'number' && Number.isFinite(raw.promptTokens)) {
    usage.promptTokens = raw.promptTokens;
  }
  if (typeof raw.completionTokens === 'number' && Number.isFinite(raw.completionTokens)) {
    usage.completionTokens = raw.completionTokens;
  }
  if (typeof raw.totalTokens === 'number' && Number.isFinite(raw.totalTokens)) {
    usage.totalTokens = raw.totalTokens;
  }
  if (typeof raw.estimated === 'boolean') {
    usage.estimated = raw.estimated;
  }
  if (typeof raw.durationMs === 'number' && Number.isFinite(raw.durationMs)) {
    usage.durationMs = raw.durationMs;
  }
  return Object.keys(usage).length > 0 ? usage : null;
};

const normalizeVersionSnapshot = (raw: unknown): MessageVersionSnapshot | null => {
  if (!isRecord(raw)) return null;
  const images = Array.isArray(raw.images)
    ? raw.images
        .map(normalizeImageAttachment)
        .filter((item): item is ImageAttachment => item !== null)
    : [];
  return {
    text: typeof raw.text === 'string' ? raw.text : '',
    reasoning: typeof raw.reasoning === 'string' ? raw.reasoning : '',
    thinkingMs:
      typeof raw.thinkingMs === 'number' && Number.isFinite(raw.thinkingMs) && raw.thinkingMs >= 0
        ? raw.thinkingMs
        : null,
    model: typeof raw.model === 'string' ? raw.model : '',
    errorMessage: typeof raw.errorMessage === 'string' ? raw.errorMessage : '',
    isError: Boolean(raw.isError),
    interrupted: Boolean(raw.interrupted),
    ...(images.length ? { images } : {}),
    usage: normalizeTokenUsage(raw.usage),
  };
};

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
            .map((m): BackupMessage => {
              const images = Array.isArray(m.images)
                ? m.images
                    .map(normalizeImageAttachment)
                    .filter((item): item is ImageAttachment => item !== null)
                : [];
              const attachments = Array.isArray(m.attachments)
                ? m.attachments
                    .map(normalizeFileAttachment)
                    .filter((item): item is FileAttachment => item !== null)
                : [];
              const usage = normalizeTokenUsage(m.usage);
              const versions = Array.isArray(m.versions)
                ? m.versions
                    .map(normalizeVersionSnapshot)
                    .filter((item): item is MessageVersionSnapshot => item !== null)
                : [];
              return {
                id: typeof m.id === 'string' ? m.id : '',
                isUser: Boolean(m.isUser),
                text: typeof m.text === 'string' ? m.text : '',
                ...(typeof m.reasoning === 'string' && m.reasoning ? { reasoning: m.reasoning } : {}),
                ...(typeof m.thinkingMs === 'number' && m.thinkingMs > 0 ? { thinkingMs: m.thinkingMs } : {}),
                ...(typeof m.model === 'string' && m.model ? { model: m.model } : {}),
                ...(typeof m.errorMessage === 'string' && m.errorMessage ? { errorMessage: m.errorMessage } : {}),
                ...(m.isError ? { isError: true } : {}),
                ...(m.interrupted ? { interrupted: true } : {}),
                ...(images.length ? { images } : {}),
                ...(attachments.length ? { attachments } : {}),
                ...(usage ? { usage } : {}),
                ...(versions.length ? { versions } : {}),
                ...(typeof m.activeVersionIndex === 'number' && m.activeVersionIndex >= 0
                  ? { activeVersionIndex: m.activeVersionIndex }
                  : {}),
                ...(typeof m.timestamp === 'string' ? { timestamp: m.timestamp } : {}),
              };
            })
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
  const dateTag = new Date().toISOString().slice(0, 10);
  downloadBlob(blob, `${filenamePrefix}-${dateTag}.json`);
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
  if (!file || file.size === 0) {
    throw new Error('备份文件为空，请重新选择');
  }
  if (isServerAccountSession() && file.size > MAX_REMOTE_BACKUP_BYTES) {
    throw new Error('备份文件超过服务端单次 25 MB 导入限制，请拆分后分批导入');
  }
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
