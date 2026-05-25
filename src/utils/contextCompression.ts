import {
  estimateTokens,
  estimateConversationTokens,
  trimConversationWithStats,
} from './context';
import type {
  ChatMessage,
  CompressionSlice,
  ContextWithSummaryStats,
  ConversationMessage,
  OpenAiContentPart,
} from '../types';

export const DEFAULT_KEEP_RECENT_MESSAGES = 4;
export const MIN_MESSAGES_TO_COMPRESS = 4;
const SUMMARY_HEADER_ZH = '【历史对话摘要·仅供参考】';
const SUMMARY_HEADER_EN = '[Earlier conversation summary · context only]';

type MessageLike = Partial<ChatMessage> & { content?: string | OpenAiContentPart[] };

const extractMessagePlainText = (
  msg: MessageLike | null | undefined,
  { includeAttachmentBody = false } = {}
): string => {
  if (!msg) return '';
  if (typeof msg.content === 'string') return msg.content;
  if (Array.isArray(msg.content)) {
    return msg.content
      .map((part) => {
        if (part?.type === 'text') return part.text || '';
        if (part?.type === 'image_url') return '[图片]';
        return '';
      })
      .filter(Boolean)
      .join(' ');
  }
  const parts: string[] = [];
  if (typeof msg.text === 'string' && msg.text.trim()) parts.push(msg.text.trim());
  if (Array.isArray(msg.images) && msg.images.length) {
    parts.push(`[${msg.images.length} 张图片]`);
  }
  if (Array.isArray(msg.attachments) && msg.attachments.length) {
    if (includeAttachmentBody) {
      parts.push(
        ...msg.attachments.map((a) => {
          const name = a?.name || 'file';
          const body = typeof a?.textContent === 'string' ? a.textContent.trim() : '';
          return body ? `[附件: ${name}]\n${body}` : `[附件: ${name}]`;
        })
      );
    } else {
      parts.push(`[附件: ${msg.attachments.map((a) => a?.name || 'file').join(', ')}]`);
    }
  }
  return parts.join(' ');
};

export const buildSummarySystemBlock = (summaryText: string, lang = 'zh'): string => {
  const trimmed = summaryText.trim();
  if (!trimmed) return '';
  const header = lang.startsWith('en') ? SUMMARY_HEADER_EN : SUMMARY_HEADER_ZH;
  return `${header}\n${trimmed}`;
};

export const buildCompressionSlice = (
  messages: readonly ChatMessage[] = [],
  {
    compressedUntilId = '',
    keepRecentMessages = DEFAULT_KEEP_RECENT_MESSAGES,
  }: { compressedUntilId?: string; keepRecentMessages?: number } = {}
): CompressionSlice => {
  const valid = (Array.isArray(messages) ? messages : []).filter((m) => m && !m.isError);
  const keepRecent = Math.max(2, Math.floor(Number(keepRecentMessages) || DEFAULT_KEEP_RECENT_MESSAGES));

  const prevBoundaryIdx = compressedUntilId
    ? valid.findIndex((m) => m.id === compressedUntilId)
    : -1;
  const startIdx = prevBoundaryIdx >= 0 ? prevBoundaryIdx + 1 : 0;
  const uncompressed = valid.slice(startIdx);
  const compressibleCount = Math.max(0, uncompressed.length - keepRecent);

  if (compressibleCount < 2) {
    return {
      hasCompressible: false,
      toCompress: [],
      recentMessages: uncompressed,
      alreadyCompressedCount: prevBoundaryIdx >= 0 ? prevBoundaryIdx + 1 : 0,
      boundaryMessageId: prevBoundaryIdx >= 0 ? valid[prevBoundaryIdx].id : '',
      nextCompressedCount: prevBoundaryIdx >= 0 ? prevBoundaryIdx + 1 : 0,
      boundaryMissing: Boolean(compressedUntilId && prevBoundaryIdx === -1),
    };
  }

  let endOffset = compressibleCount;
  if (endOffset > 2 && uncompressed[endOffset - 1]?.isUser) {
    endOffset -= 1;
  }
  const toCompress = uncompressed.slice(0, endOffset);
  const recentMessages = uncompressed.slice(endOffset);
  const lastCompressed = toCompress.at(-1);

  return {
    hasCompressible: toCompress.length >= 2,
    toCompress,
    recentMessages,
    alreadyCompressedCount: prevBoundaryIdx >= 0 ? prevBoundaryIdx + 1 : 0,
    boundaryMessageId: lastCompressed?.id || '',
    nextCompressedCount: startIdx + toCompress.length,
    boundaryMissing: Boolean(compressedUntilId && prevBoundaryIdx === -1),
  };
};

const compactLine = (text: string, maxLen = 64): string => {
  const normalized = text
    .replace(/\*\*|__|`/g, '')
    .replace(/^#+\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen).trim()}…`;
};

export const buildExtractiveSummary = (
  messagesToCompress: readonly MessageLike[] = [],
  existingSummary = '',
  lang = 'zh'
): string => {
  const isEn = lang.startsWith('en');
  const lines: string[] = [];
  const prev = existingSummary.trim();
  if (prev) lines.push(prev);
  const seen = new Set(prev ? prev.split('\n').map((l) => l.trim()) : []);

  for (const msg of messagesToCompress) {
    if (!msg || msg.isError) continue;
    const text = extractMessagePlainText(msg);
    if (!text) continue;
    const roleLabel = msg.isUser
      ? isEn
        ? 'U'
        : '用户'
      : msg.model
      ? `${isEn ? 'A' : '助手'}(${msg.model})`
      : isEn
      ? 'A'
      : '助手';
    const entry = `- ${roleLabel}: ${compactLine(text, 64)}`;
    if (seen.has(entry)) continue;
    seen.add(entry);
    lines.push(entry);
  }

  const joined = lines.join('\n');
  if (joined.length <= 1400) return joined;
  return `${joined.slice(0, 420).trim()}\n…\n${joined.slice(-900).trim()}`;
};

export const formatMessagesForSummary = (messages: readonly MessageLike[] = []): string =>
  (Array.isArray(messages) ? messages : [])
    .filter((m) => m && !m.isError)
    .map((m) => {
      const text = extractMessagePlainText(m, { includeAttachmentBody: true });
      if (!text) return '';
      const role = m.isUser
        ? 'User'
        : m.model
        ? `Assistant (${m.model})`
        : 'Assistant';
      return `${role}: ${text}`;
    })
    .filter(Boolean)
    .join('\n\n');

export function* summaryBatches(
  messages: readonly MessageLike[],
  tokenLimit: number
): Generator<string, void, undefined> {
  const fits = (text: string) => text.length <= 28000 && estimateTokens(text) <= tokenLimit;
  let batch = '';
  let tokens = 0;
  for (const msg of messages) {
    let line = formatMessagesForSummary([msg]);
    if (!line) continue;
    const cost = estimateTokens(line);
    if (batch && (tokens + cost + 1 > tokenLimit || batch.length + 2 + line.length > 28000)) {
      yield batch;
      batch = '';
      tokens = 0;
    }
    while (!fits(line)) {
      let size = Math.min(28000, line.length, tokenLimit * 4);
      while (size > 1 && !fits(line.slice(0, size))) size = Math.floor(size / 2);
      if (/[\uD800-\uDBFF]/.test(line[size - 1] || '')) size--;
      if (!size) throw new RangeError('Summary token budget is too small');
      yield line.slice(0, size);
      line = line.slice(size);
    }
    tokens += estimateTokens(line) + (batch ? 1 : 0);
    batch = batch ? `${batch}\n\n${line}` : line;
  }
  if (batch) yield batch;
}

export const composeContextWithSummary = ({
  systemPrompt = '',
  contextSummary = '',
  compressedUntilId = '',
  compressedCount = 0,
  rawMessages = [],
  conversation = [],
  maxTokens,
  lang = 'zh',
}: {
  systemPrompt?: string;
  contextSummary?: string;
  compressedUntilId?: string;
  compressedCount?: number;
  rawMessages?: readonly ChatMessage[];
  conversation?: readonly ConversationMessage[];
  maxTokens?: number;
  lang?: string;
} = {}): ContextWithSummaryStats => {
  const budget = Number(maxTokens) || 8000;
  const trimmedSys = systemPrompt.trim();
  const trimmedSummary = contextSummary.trim();

  const rawLeading: ConversationMessage[] = trimmedSys
    ? [{ role: 'system', content: trimmedSys }, ...conversation]
    : [...conversation];
  const rawTotalTokens = estimateConversationTokens(rawLeading);

  const validRaw = (Array.isArray(rawMessages) ? rawMessages : []).filter((m) => m && !m.isError);
  const boundaryIdx =
    trimmedSummary && compressedUntilId
      ? validRaw.findIndex((m) => m.id === compressedUntilId)
      : -1;

  if (boundaryIdx < 0) {
    const base = trimConversationWithStats(rawLeading, budget);
    return {
      ...base,
      rawTotalTokens,
      summaryTokens: 0,
      compressedCount: 0,
      savedTokens: 0,
      isCompressed: false,
      boundaryMissing: Boolean(trimmedSummary && compressedUntilId),
    };
  }

  // 与 toConversation 保持一致：纯生图（无文本）的助手消息不会进入 conversation，不能计入偏移量
  const countConversationEntries = (arr: readonly ChatMessage[]) =>
    arr.filter((msg) => {
      if (!msg.isUser) return typeof msg.text === 'string' && msg.text.trim().length > 0;
      return Boolean(
        (typeof msg.text === 'string' && msg.text.trim()) ||
          msg.images?.length ||
          msg.attachments?.length
      );
    }).length;
  const skippedCount = countConversationEntries(validRaw.slice(0, boundaryIdx + 1));
  const recentConversation = conversation.slice(Math.min(skippedCount, conversation.length));

  const systemMessages: ConversationMessage[] = [];
  if (trimmedSys) systemMessages.push({ role: 'system', content: trimmedSys });
  const summaryBlock = buildSummarySystemBlock(trimmedSummary, lang);
  systemMessages.push({ role: 'system', content: summaryBlock });

  const combined: ConversationMessage[] = [...systemMessages, ...recentConversation];
  const stats = trimConversationWithStats(combined, budget);
  const summaryTokens = estimateTokens(summaryBlock) + 4;
  const effectiveCompressed = Math.max(compressedCount || 0, boundaryIdx + 1);
  const uncompressedCompareTokens = estimateConversationTokens(rawLeading);
  const afterTokens = estimateConversationTokens(combined);
  const savedTokens = Math.max(0, uncompressedCompareTokens - afterTokens);

  return {
    ...stats,
    rawTotalTokens,
    summaryTokens,
    compressedCount: effectiveCompressed,
    savedTokens,
    isCompressed: true,
    boundaryMissing: false,
  };
};

export const shouldInvalidateSummary = (
  messages: readonly Pick<ChatMessage, 'id'>[] = [],
  targetMessageId = '',
  compressedUntilId = ''
): boolean => {
  if (!compressedUntilId || !targetMessageId) return false;
  if (targetMessageId === compressedUntilId) return true;
  const history = Array.isArray(messages) ? messages : [];
  const targetIdx = history.findIndex((m) => m?.id === targetMessageId);
  const boundaryIdx = history.findIndex((m) => m?.id === compressedUntilId);
  if (targetIdx === -1 || boundaryIdx === -1) return false;
  return targetIdx <= boundaryIdx;
};
