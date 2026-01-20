// 上下文压缩引擎：将较早的多轮对话压缩为结构化摘要，保留最近原文与系统提示词。
// 原始消息始终保留在存储与界面中，用户可查看/编辑摘要、继续增量压缩或一键还原完整上下文。

import {
  estimateTokens,
  estimateConversationTokens,
  trimConversationWithStats,
} from './context';

export const DEFAULT_KEEP_RECENT_MESSAGES = 4;
export const MIN_MESSAGES_TO_COMPRESS = 4;
const SUMMARY_HEADER_ZH = '【历史对话摘要·仅供参考】';
const SUMMARY_HEADER_EN = '[Earlier conversation summary · context only]';

const extractMessagePlainText = (msg, { includeAttachmentBody = false } = {}) => {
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
  const parts = [];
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

/** 包装压缩摘要为前置 system 消息块，兼容 OpenAI / Anthropic / Ollama 等多厂商协议 */
export const buildSummarySystemBlock = (summaryText, lang = 'zh') => {
  const trimmed = String(summaryText || '').trim();
  if (!trimmed) return '';
  const header = String(lang || '').startsWith('en') ? SUMMARY_HEADER_EN : SUMMARY_HEADER_ZH;
  return `${header}\n${trimmed}`;
};

/**
 * 计算待压缩的历史消息切片与保留的近期原文消息。
 * 规则：
 * - 从头到 boundaryIdx（含）视为已压缩历史；
 * - 剩余消息中至少保留末尾 keepRecentMessages 条原文（至少 2 条，避免刚问完就没上下文）；
 * - 若边界消息已被删除或不存在，自动回退为从头计算，避免静默丢失历史消息。
 */
export const buildCompressionSlice = (
  messages = [],
  { compressedUntilId = '', keepRecentMessages = DEFAULT_KEEP_RECENT_MESSAGES } = {}
) => {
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
  // 尽量在完整对话轮次处切分（若边界停在 user 且后面还有可压缩空间或前一条是 assistant，退一条）
  if (endOffset > 2 && uncompressed[endOffset - 1]?.isUser) {
    endOffset -= 1;
  }
  const toCompress = uncompressed.slice(0, endOffset);
  const recentMessages = uncompressed.slice(endOffset);
  const lastCompressed = toCompress[toCompress.length - 1];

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

const compactLine = (text, maxLen = 64) => {
  const normalized = String(text || '')
    .replace(/\*\*|__|`/g, '')
    .replace(/^#+\s*/gm, '')
    .replace(/\s+/g, ' ')
    .trim();
  if (normalized.length <= maxLen) return normalized;
  return `${normalized.slice(0, maxLen).trim()}…`;
};

/**
 * 零网络本地提取式摘要器：用于演示模式体验真实压缩流程，或在用户选择离线压缩时保留要点。
 */
export const buildExtractiveSummary = (messagesToCompress = [], existingSummary = '', lang = 'zh') => {
  const isEn = String(lang || '').startsWith('en');
  const lines = [];
  const prev = String(existingSummary || '').trim();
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
  // 限制摘要总长度，保证反复增量压缩仍显著小于原文
  if (joined.length <= 1400) return joined;
  return `${joined.slice(0, 420).trim()}\n…\n${joined.slice(-900).trim()}`;
};

/** 把消息列表格式化为供 LLM 总结的纯文本稿本 */
export const formatMessagesForSummary = (messages = []) =>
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

// 优先按消息分批。单条超长消息按 Unicode 码点拆分，保留后续全部内容。
export function* summaryBatches(messages, tokenLimit) {
  const fits = (text) => text.length <= 28000 && estimateTokens(text) <= tokenLimit;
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
      if (/[\uD800-\uDBFF]/.test(line[size - 1])) size--;
      if (!size) throw new RangeError('Summary token budget is too small');
      yield line.slice(0, size);
      line = line.slice(size);
    }
    tokens += estimateTokens(line) + (batch ? 1 : 0);
    batch = batch ? `${batch}\n\n${line}` : line;
  }
  if (batch) yield batch;
}

/**
 * 组合「系统提示词 + 已压缩历史摘要 + 未压缩近期消息」并按 token 预算裁剪。
 * 返回值兼容 trimConversationWithStats 的字段，并补充 rawTotalTokens / summaryTokens / compressedCount / savedTokens。
 */
export const composeContextWithSummary = ({
  systemPrompt = '',
  contextSummary = '',
  compressedUntilId = '',
  compressedCount = 0,
  rawMessages = [],
  conversation = [],
  maxTokens,
  lang = 'zh',
} = {}) => {
  const budget = Number(maxTokens) || 8000;
  const trimmedSys = String(systemPrompt || '').trim();
  const trimmedSummary = String(contextSummary || '').trim();

  const rawLeading = trimmedSys ? [{ role: 'system', content: trimmedSys }, ...conversation] : conversation;
  const rawTotalTokens = estimateConversationTokens(rawLeading);

  // 查找当前消息列表中的压缩边界索引；仅当边界确实存在且有摘要文本时才启用折叠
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

  // 与 toConversation 对齐：计算有效（非空）且位于边界之后的最近消息数量
  const countNonEmpty = (arr) =>
    arr.filter((msg) => {
      const text = extractMessagePlainText(msg);
      return text.trim().length > 0;
    }).length;
  const skippedCount = countNonEmpty(validRaw.slice(0, boundaryIdx + 1));
  const recentConversation = conversation.slice(Math.min(skippedCount, conversation.length));

  const systemMessages = [];
  if (trimmedSys) systemMessages.push({ role: 'system', content: trimmedSys });
  const summaryBlock = buildSummarySystemBlock(trimmedSummary, lang);
  systemMessages.push({ role: 'system', content: summaryBlock });

  const combined = [...systemMessages, ...recentConversation];
  const stats = trimConversationWithStats(combined, budget);
  const summaryTokens = estimateTokens(summaryBlock) + 4;
  const effectiveCompressed = Math.max(compressedCount || 0, boundaryIdx + 1);
  const uncompressedCompareTokens = estimateConversationTokens(
    trimmedSys ? [{ role: 'system', content: trimmedSys }, ...conversation] : conversation
  );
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

/** 判断某次编辑/删除是否落在压缩边界之内（若命中则应失效摘要，避免模型记忆已删除内容） */
export const shouldInvalidateSummary = (messages = [], targetMessageId = '', compressedUntilId = '') => {
  if (!compressedUntilId || !targetMessageId) return false;
  if (targetMessageId === compressedUntilId) return true;
  // 版本切换可能把之前的失败消息换成有效正文，按原始顺序与数据库判定保持一致。
  const history = Array.isArray(messages) ? messages : [];
  const targetIdx = history.findIndex((m) => m?.id === targetMessageId);
  const boundaryIdx = history.findIndex((m) => m?.id === compressedUntilId);
  if (targetIdx === -1 || boundaryIdx === -1) return false;
  return targetIdx <= boundaryIdx;
};
