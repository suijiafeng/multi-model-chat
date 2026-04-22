import {
  buildProviderThinkParams,
  buildSamplingParams,
  redactSecrets,
  supportsStreamUsage,
} from '../../../shared/llmProtocol';
import { isRecord, type ImageAttachment, type ParsedStreamChunk, type StreamCallback } from '../../types';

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
  let inInlineCode = false;
  let inCodeFence = false;
  let fenceTicks = 0;

  const scanVisibleCodeState = (chunk: string) => {
    let idx = 0;
    while (idx < chunk.length) {
      if (chunk[idx] === '`') {
        let run = 0;
        while (idx + run < chunk.length && chunk[idx + run] === '`') run++;
        if (run >= 3) {
          if (!inInlineCode) {
            if (!inCodeFence) {
              inCodeFence = true;
              fenceTicks = run;
            } else if (run >= fenceTicks) {
              inCodeFence = false;
              fenceTicks = 0;
            }
          }
        } else if (run === 1 && !inCodeFence) {
          inInlineCode = !inInlineCode;
        }
        idx += run;
        continue;
      }
      if (chunk[idx] === '\n' && inInlineCode) {
        inInlineCode = false;
      }
      idx++;
    }
  };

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
        const keep = inInlineCode || inCodeFence ? 0 : partialTagLen(source.slice(i), OPEN);
        const emitted = source.slice(i, source.length - keep);
        scanVisibleCodeState(emitted);
        visible += emitted;
        pending = source.slice(source.length - keep);
        return { visible, reasoning };
      }

      const before = source.slice(i, start);
      scanVisibleCodeState(before);
      visible += before;

      if (inInlineCode || inCodeFence) {
        visible += OPEN;
        i = start + OPEN.length;
        continue;
      }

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
      let detail = '';
      if (typeof parsed.error === 'string') {
        detail = parsed.error;
      } else if (isRecord(parsed.error)) {
        const errMsg = typeof parsed.error.message === 'string' ? parsed.error.message.trim() : '';
        const errTagCandidate = parsed.error.code ?? parsed.error.type ?? parsed.error.status;
        const errTag =
          typeof errTagCandidate === 'string' || typeof errTagCandidate === 'number'
            ? String(errTagCandidate).trim()
            : '';
        detail =
          errMsg && errTag && !errMsg.toLowerCase().includes(errTag.toLowerCase())
            ? `[${errTag}] ${errMsg}`
            : errMsg || errTag;
      }
      const msg = redactSecrets(detail || JSON.stringify(parsed.error), apiKey).slice(0, 300);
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
    } else if (delta && Array.isArray(delta.content)) {
      const imgs: ImageAttachment[] = [];
      for (const part of delta.content) {
        if (!isRecord(part)) continue;
        if (part.type === 'text' && typeof part.text === 'string' && part.text) {
          const { visible, reasoning: tagReasoning } = splitter.push(part.text);
          if (tagReasoning && thinkEnabled) {
            chunks.push({ content: tagReasoning, meta: { isReasoning: true } });
          }
          if (visible) chunks.push({ content: visible });
        } else if (part.type === 'image_url' && isRecord(part.image_url) && typeof part.image_url.url === 'string' && part.image_url.url) {
          imgs.push({ name: `generated-${imgs.length + 1}.png`, dataUrl: part.image_url.url });
        }
      }
      if (imgs.length > 0) {
        chunks.push({ content: '', meta: { generatedImages: imgs } });
      }
    }

    if (delta && Array.isArray(delta.images) && delta.images.length > 0) {
      const imgs: ImageAttachment[] = [];
      for (const entry of delta.images) {
        if (!isRecord(entry)) continue;
        const imgUrl = isRecord(entry.image_url) && typeof entry.image_url.url === 'string'
          ? entry.image_url.url
          : typeof entry.url === 'string'
          ? entry.url
          : typeof entry.b64_json === 'string' && entry.b64_json
          ? (entry.b64_json.startsWith('data:') ? entry.b64_json : `data:image/png;base64,${entry.b64_json}`)
          : '';
        if (imgUrl) {
          imgs.push({ name: `generated-${imgs.length + 1}.png`, dataUrl: imgUrl });
        }
      }
      if (imgs.length > 0) {
        chunks.push({ content: '', meta: { generatedImages: imgs } });
      }
    }

    const finishReason = firstChoice?.finish_reason;
    if (finishReason === 'content_filter') {
      chunks.push({
        content: '本次回复因触发平台内容安全策略被中止，请调整提问后重试。',
        meta: { isError: true },
      });
    }

    const xGroq = isRecord(parsed.x_groq) ? parsed.x_groq : null;
    const usage = isRecord(parsed.usage)
      ? parsed.usage
      : xGroq && isRecord(xGroq.usage)
      ? xGroq.usage
      : null;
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
