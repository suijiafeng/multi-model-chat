import type { ChatMessage, MessageVersionSnapshot } from '../types';

const MAX_MESSAGE_VERSIONS = 20;

export const extractVersionSnapshot = (
  msg: ChatMessage | null | undefined
): MessageVersionSnapshot => ({
  text: msg?.text || '',
  reasoning: msg?.reasoning || '',
  thinkingMs: msg?.thinkingMs ?? null,
  model: msg?.model || '',
  errorMessage: msg?.errorMessage || '',
  isError: Boolean(msg?.isError),
  interrupted: Boolean(msg?.interrupted),
  ...(msg?.images?.length ? { images: msg.images } : {}),
  usage: msg?.usage || null,
});

export const getMessageVersions = (msg: ChatMessage): MessageVersionSnapshot[] =>
  Array.isArray(msg?.versions) && msg.versions.length > 0
    ? msg.versions
    : [extractVersionSnapshot(msg)];

export const getActiveVersionIndex = (msg: ChatMessage): number => {
  if (!Array.isArray(msg?.versions) || msg.versions.length === 0) return 0;
  const raw =
    typeof msg.activeVersionIndex === 'number' ? msg.activeVersionIndex : msg.versions.length - 1;
  return Math.max(0, Math.min(raw, msg.versions.length - 1));
};

export const syncActiveVersion = (msg: ChatMessage): ChatMessage => {
  if (!Array.isArray(msg?.versions) || msg.versions.length === 0) return msg;
  const idx = getActiveVersionIndex(msg);
  const nextVersions = msg.versions.map((v, i) => (i === idx ? extractVersionSnapshot(msg) : v));
  return { ...msg, versions: nextVersions, activeVersionIndex: idx };
};

export const pushNewMessageVersion = (msg: ChatMessage, nextModel = ''): ChatMessage => {
  const existing = getMessageVersions(msg);
  const activeIdx = getActiveVersionIndex(msg);
  const synced = existing.map((v, i) => (i === activeIdx ? extractVersionSnapshot(msg) : v));
  const emptyVersion: MessageVersionSnapshot = {
    text: '',
    reasoning: '',
    thinkingMs: null,
    model: nextModel || msg.model || '',
    errorMessage: '',
    isError: false,
    interrupted: false,
    images: [],
    usage: null,
  };
  let nextVersions = [...synced, emptyVersion];
  if (nextVersions.length > MAX_MESSAGE_VERSIONS) {
    nextVersions = nextVersions.slice(nextVersions.length - MAX_MESSAGE_VERSIONS);
  }
  return {
    ...msg,
    ...emptyVersion,
    versions: nextVersions,
    activeVersionIndex: nextVersions.length - 1,
  };
};

export const selectMessageVersion = (msg: ChatMessage, nextIndex: number): ChatMessage => {
  const versions = getMessageVersions(msg);
  if (versions.length <= 1) return msg;
  const activeIdx = getActiveVersionIndex(msg);
  const synced = versions.map((v, i) => (i === activeIdx ? extractVersionSnapshot(msg) : v));
  const targetIdx = Math.max(0, Math.min(nextIndex, synced.length - 1));
  const target = synced[targetIdx];
  return {
    ...msg,
    text: target.text || '',
    reasoning: target.reasoning || '',
    thinkingMs: target.thinkingMs ?? null,
    model: target.model || '',
    errorMessage: target.errorMessage || '',
    isError: Boolean(target.isError),
    interrupted: Boolean(target.interrupted),
    images: target.images || [],
    usage: target.usage || null,
    versions: synced,
    activeVersionIndex: targetIdx,
  };
};

export const popVersionAndRestore = (
  msg: ChatMessage,
  restoreIndex: number | null = null
): ChatMessage => {
  const versions = getMessageVersions(msg);
  if (versions.length <= 1) return msg;
  const nextVersions = versions.slice(0, -1);
  const targetIdx =
    typeof restoreIndex === 'number'
      ? Math.max(0, Math.min(restoreIndex, nextVersions.length - 1))
      : nextVersions.length - 1;
  const target = nextVersions[targetIdx];
  return {
    ...msg,
    text: target.text || '',
    reasoning: target.reasoning || '',
    thinkingMs: target.thinkingMs ?? null,
    model: target.model || '',
    errorMessage: target.errorMessage || '',
    isError: Boolean(target.isError),
    interrupted: Boolean(target.interrupted),
    images: target.images || [],
    usage: target.usage || null,
    versions: nextVersions,
    activeVersionIndex: targetIdx,
  };
};
