import { getConfig } from '../store/llmConfig';
import type { ContextTrimStats, ConversationMessage, OpenAiContentPart } from '../types';

const PER_MESSAGE_OVERHEAD = 4;
const PER_IMAGE_TOKENS = 1000;

export function estimateTokens(text: string | null | undefined): number {
  if (!text) return 0;
  let cjk = 0;
  let other = 0;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (
      (code >= 0x4e00 && code <= 0x9fff) ||
      (code >= 0x3000 && code <= 0x30ff) ||
      (code >= 0xff00 && code <= 0xffef)
    ) {
      cjk++;
    } else {
      other++;
    }
  }
  return Math.ceil(cjk + other / 4);
}

export function estimateContentTokens(
  content: string | readonly OpenAiContentPart[] | null | undefined
): number {
  if (typeof content === 'string') return estimateTokens(content);
  if (Array.isArray(content)) {
    return content.reduce((sum, part) => {
      if (part?.type === 'text') return sum + estimateTokens(part.text);
      if (part?.type === 'image_url') return sum + PER_IMAGE_TOKENS;
      return sum;
    }, 0);
  }
  return 0;
}

export function estimateConversationTokens(
  messages:
    | readonly (Pick<ConversationMessage, 'content'> & Partial<Pick<ConversationMessage, 'role'>>)[]
    | null
    | undefined
): number {
  if (!Array.isArray(messages) || messages.length === 0) return 0;
  return messages.reduce(
    (sum, msg) => sum + estimateContentTokens(msg?.content) + PER_MESSAGE_OVERHEAD,
    0
  );
}

export function trimConversationWithStats(
  messages: readonly ConversationMessage[],
  maxTokens: number = getConfig().contextTokens
): ContextTrimStats {
  const budget = Number(maxTokens) || 8000;
  if (!Array.isArray(messages) || messages.length === 0) {
    return { messages: [], totalTokens: 0, keptTokens: 0, droppedCount: 0, budget, ratio: 0 };
  }

  const totalTokens = estimateConversationTokens(messages);

  const systemMessages: ConversationMessage[] = [];
  let rest: readonly ConversationMessage[] = messages;
  while (rest.length && rest[0].role === 'system') {
    systemMessages.push(rest[0]);
    rest = rest.slice(1);
  }

  let used = systemMessages.reduce(
    (sum, m) => sum + estimateContentTokens(m.content) + PER_MESSAGE_OVERHEAD,
    0
  );

  const kept: ConversationMessage[] = [];
  for (let i = rest.length - 1; i >= 0; i--) {
    const cost = estimateContentTokens(rest[i].content) + PER_MESSAGE_OVERHEAD;
    if (kept.length > 0 && used + cost > budget) break;
    kept.unshift(rest[i]);
    used += cost;
  }

  while (kept.length > 1 && kept[0].role === 'assistant') {
    kept.shift();
  }

  const trimmed = [...systemMessages, ...kept];
  const keptTokens = estimateConversationTokens(trimmed);
  const droppedCount = Math.max(0, messages.length - trimmed.length);
  return {
    messages: trimmed,
    totalTokens,
    keptTokens,
    droppedCount,
    budget,
    ratio: budget > 0 ? keptTokens / budget : 0,
  };
}

export function trimConversation(
  messages: readonly ConversationMessage[],
  maxTokens: number = getConfig().contextTokens
): ConversationMessage[] {
  return trimConversationWithStats(messages, maxTokens).messages;
}
