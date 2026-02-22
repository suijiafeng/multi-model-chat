import {
  buildProviderThinkParams,
  buildSamplingParams,
  redactSecrets,
  supportsStreamUsage,
} from '../../../shared/llmProtocol';
import { isRecord, type ParsedStreamChunk, type StreamCallback } from '../../types';

export { buildProviderThinkParams, buildSamplingParams, supportsStreamUsage };

const OPEN = '<think>';
const CLOSE = '</think>';

const partialTagLen = (s: string, token: string): number => {
  const max = Math.min(token.length - 1, s.length);
  for (let k = max; k > 0; k--) {
    if (token.startsWith(s.slice(s.length - k))) return k;
  }
  return 0;
};

export interface ThinkSplitResult {
  visible: string;
  reasoning: string;
}

export const createThinkSplitter = () => {
  let inTag = false;
  let pending = '';

  const push = (input?: string | null): ThinkSplitResult => {
    const source = pending + (input || '');
    pending = '';
    let visible = '';
    let reasoning = '';
    let i = 0;

    while (i < source.length) {
      if (inTag) {
        const end = source.indexOf(CLOSE, i);
        if (end === -1) {
          const keep = partialTagLen(source.slice(i), CLOSE);
          reasoning += source.slice(i, source.length - keep);
          pending = source.slice(source.length - keep);
          return { visible, reasoning };
        }
        reasoning += source.slice(i, end);
        i = end + CLOSE.length;
        inTag = false;
        continue;
      }

      const start = source.indexOf(OPEN, i);
      if (start === -1) {
        const keep = partialTagLen(source.slice(i), OPEN);
        visible += source.slice(i, source.length - keep);
        pending = source.slice(source.length - keep);
        return { visible, reasoning };
      }
      visible += source.slice(i, start);
      i = start + OPEN.length;
      inTag = true;
    }
    return { visible, reasoning };
  };

  const flush = (): ThinkSplitResult => {
    const rest = pending;
    pending = '';
    if (!rest) return { visible: '', reasoning: '' };
    return inTag ? { visible: '', reasoning: rest } : { visible: rest, reasoning: '' };
  };

  return { push, flush };
};

export const deltaReasoning = (delta: unknown): string => {
  if (!isRecord(delta)) return '';
  if (typeof delta.reasoning_content === 'string') return delta.reasoning_content;
  if (typeof delta.reasoning === 'string') return delta.reasoning;
  return '';
};

export const createSseThinkAdapter = (
  callback: StreamCallback,
  thinkEnabled: boolean,
  apiKey = ''
) => {
  const splitter = createThinkSplitter();

  const wrappedCallback: StreamCallback = (content, meta) => {
    if (content === '[DONE]') {
      const rest = splitter.flush();
      if (rest.visible) callback(rest.visible);
      if (rest.reasoning && thinkEnabled) callback(rest.reasoning, { isReasoning: true });
    }
    callback(content, meta);
  };

  const dataParser = (parsed: Record<string, unknown>): ParsedStreamChunk[] | ParsedStreamChunk | null => {
    if (parsed.error) {
      const detail =
        typeof parsed.error === 'string'
          ? parsed.error
          : isRecord(parsed.error) && typeof parsed.error.message === 'string'
            ? parsed.error.message
            : '';
      const msg = redactSecrets(detail || JSON.stringify(parsed.error), apiKey).slice(0, 200);
      return { content: `上游返回错误：${msg}`, meta: { isError: true } };
    }

    const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
    const firstChoice = isRecord(choices[0]) ? choices[0] : null;
    const delta = firstChoice && isRecord(firstChoice.delta) ? firstChoice.delta : null;
    const chunks: ParsedStreamChunk[] = [];

    const reasoning = deltaReasoning(delta);
    if (reasoning && thinkEnabled) {
      chunks.push({ content: reasoning, meta: { isReasoning: true } });
    }

    if (delta && typeof delta.content === 'string' && delta.content) {
      const { visible, reasoning: tagReasoning } = splitter.push(delta.content);
      if (tagReasoning && thinkEnabled) {
        chunks.push({ content: tagReasoning, meta: { isReasoning: true } });
      }
      if (visible) chunks.push({ content: visible });
    }

    const finishReason = firstChoice?.finish_reason;
    if (finishReason === 'content_filter') {
      chunks.push({
        content: '本次回复因触发平台内容安全策略被中止，请调整提问后重试。',
        meta: { isError: true },
      });
    }

    const usage = isRecord(parsed.usage) ? parsed.usage : null;
    if (
      usage &&
      (typeof usage.prompt_tokens === 'number' ||
        typeof usage.completion_tokens === 'number' ||
        typeof usage.total_tokens === 'number')
    ) {
      const promptTokens = typeof usage.prompt_tokens === 'number' ? usage.prompt_tokens : 0;
      const completionTokens = typeof usage.completion_tokens === 'number' ? usage.completion_tokens : 0;
      const totalTokens =
        typeof usage.total_tokens === 'number' ? usage.total_tokens : promptTokens + completionTokens;
      chunks.push({
        content: '',
        meta: {
          usage: { promptTokens, completionTokens, totalTokens },
        },
      });
    }

    return chunks.length ? chunks : null;
  };

  return { wrappedCallback, dataParser };
};
