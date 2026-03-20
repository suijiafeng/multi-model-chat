import { decryptJson, decryptString, encryptJson } from '../utils/keyVault';
import { isRecord, type ChatMessage, type ChatSession } from '../types';
import {
  MESSAGES_STORE,
  writeLocal,
  type ChatDB,
  type StoredMessageRecord,
  type StoredSessionRecord,
} from './localDbCore';

const MESSAGE_SECRET_FIELDS = new Set([
  'text',
  'reasoning',
  'errorMessage',
  'images',
  'attachments',
  'versions',
]);

export const encryptMessageRecord = async (
  message: ChatMessage | (Partial<ChatMessage> & { id: string; isUser: boolean }),
  sessionId: string
): Promise<StoredMessageRecord> => {
  const { id, isUser, timestamp, ...rest } = message;
  const secret: Record<string, unknown> = {};
  const meta: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rest)) {
    if (MESSAGE_SECRET_FIELDS.has(k)) secret[k] = v;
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

export const decryptMessageRecord = async (record: StoredMessageRecord): Promise<ChatMessage> => {
  if (!record?.enc) return { ...record, text: record.text ?? '' };
  const { enc, ...meta } = record;
  const secret = await decryptJson(enc);
  if (secret === null || !isRecord(secret)) {
    return { ...meta, text: '（本地密钥已失效，无法解密这条消息）', undecryptable: true };
  }
  return {
    ...meta,
    ...(secret as Partial<ChatMessage>),
    text: typeof secret.text === 'string' ? secret.text : '',
  };
};

export const migrateMessageIfPlain = async (
  db: ChatDB,
  record: StoredMessageRecord,
  decrypted: ChatMessage
): Promise<void> => {
  if (!record?.id || !record.sessionId || decrypted?.undecryptable || (record.enc && !record.errorMessage)) {
    return;
  }
  const encrypted = await encryptMessageRecord(decrypted, record.sessionId);
  await writeLocal(db, MESSAGES_STORE, async (tx) => {
    const current = await tx.store.get(record.id);
    if (current?.sessionId === record.sessionId && current.enc === record.enc) {
      await tx.store.put(encrypted);
    }
  });
};

export const decryptSession = async (
  session: StoredSessionRecord | null | undefined
): Promise<ChatSession | null> => {
  if (!session) return null;
  let result: StoredSessionRecord = { contextRevision: 0, ...session };
  if (session.titleEnc) {
    const { titleEnc, ...meta } = result;
    const title = await decryptString(titleEnc);
    result = { ...meta, title: title || '（无法解密的会话）' };
  }
  if (session.systemPromptEnc) {
    const { systemPromptEnc, ...meta } = result;
    result = { ...meta, systemPrompt: (await decryptString(systemPromptEnc)) || '' };
  }
  if (session.contextSummaryEnc) {
    const { contextSummaryEnc, ...meta } = result;
    result = { ...meta, contextSummary: (await decryptString(contextSummaryEnc)) || '' };
  }
  return { ...result, title: result.title || '' };
};
