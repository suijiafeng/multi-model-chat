import type { Response } from 'express';
import { redactSecrets, type ProviderProtocol } from '../../../shared/llmProtocol.js';
import { isRecord } from '../types.js';

export const createStreamWriter = (res: Response, apiKey: string) => {
  const secret = apiKey?.trim() || '';
  const pending = new Map<string, { index: number | string; field: string; text: string }>();
  const write = (data: unknown): void => {
    if (res.destroyed || res.writableEnded) return;
    const json = JSON.stringify(data, (_key, value: unknown) =>
      typeof value === 'string' && secret.length >= 6 ? value.replaceAll(secret, '[REDACTED]') : value
    );
    res.write(`data: ${json}\n\n`);
  };
  const flush = (): void => {
    for (const { index, field, text } of pending.values()) {
      write({ choices: [{ index, delta: { [field]: text } }] });
    }
    pending.clear();
  };
  const send = (frame: Record<string, unknown>): void => {
    if (secret.length >= 6 && Array.isArray(frame.choices)) {
      for (const [pos, choice] of frame.choices.entries()) {
        if (!isRecord(choice)) continue;
        const index =
          typeof choice.index === 'number' || typeof choice.index === 'string' ? choice.index : pos;
        const delta = choice.delta;
        if (!isRecord(delta)) continue;
        for (const field of ['content', 'reasoning', 'reasoning_content'] as const) {
          const val = delta[field];
          if (typeof val !== 'string' || !val) continue;
          const key = `${index}:${field}`;
          const text = (pending.get(key)?.text || '') + val;
          pending.delete(key);
          const last = text.lastIndexOf(secret);
          const start = Math.max(last < 0 ? 0 : last + secret.length, text.length - secret.length + 1);
          let tail = text.indexOf(secret[0], start);
          while (tail !== -1 && !secret.startsWith(text.slice(tail))) {
            tail = text.indexOf(secret[0], tail + 1);
          }
          if (tail !== -1) pending.set(key, { index, field, text: text.slice(tail) });
          delta[field] = tail === -1 ? text : text.slice(0, tail);
        }
      }
    }
    write(frame);
  };
  return { send, flush };
};

export async function forwardStream(
  upstream: globalThis.Response,
  res: Response,
  apiKey: string,
  protocol: ProviderProtocol
): Promise<void> {
  if (!upstream.body) {
    throw new Error('上游未返回流式响应体');
  }
  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const reader = upstream.body.getReader();
  const decoder = new TextDecoder();
  const { send, flush } = createStreamWriter(res, apiKey);
  const delta = (fields: Record<string, unknown>) => send({ choices: [{ delta: fields }] });
  const usage = (prompt: number, completion: number) =>
    send({
      choices: [],
      usage: { prompt_tokens: prompt, completion_tokens: completion, total_tokens: prompt + completion },
    });
  let inputTokens = 0;
  let errorEvent = false;
  let buffer = '';
  let finished = false;
  let hasFinishReason = false;

  const fail = (detail?: string) => {
    flush();
    send({ error: { message: redactSecrets(detail || '上游流式响应错误', apiKey) } });
    finished = true;
  };

  const handleLine = (line: string) => {
    let data = line.trim();
    if (!data) {
      if (errorEvent) fail();
      return;
    }
    if (protocol !== 'ollama') {
      if (/^event\s*:\s*error$/i.test(data)) {
        errorEvent = true;
        return;
      }
      if (data.startsWith(':')) {
        if (!res.destroyed && !res.writableEnded) res.write(': keep-alive\n\n');
        return;
      }
      if (data.startsWith('data:')) data = data.slice(5).trim();
      else if (!data.startsWith('{')) return;
      if (data === '[DONE]') {
        if (errorEvent) fail();
        finished = true;
        return;
      }
      if (!data) return;
    }
    let chunk: unknown;
    try {
      chunk = JSON.parse(data);
    } catch {
      fail(errorEvent ? data : '上游流式响应格式错误');
      return;
    }
    if (!isRecord(chunk)) {
      if (errorEvent) fail('上游流式响应错误');
      return;
    }
    if (errorEvent || chunk.error || chunk.type === 'error') {
      const error = chunk.error || chunk;
      let detail = '';
      if (typeof error === 'string') {
        detail = error;
      } else if (isRecord(error)) {
        const msg = typeof error.message === 'string' ? error.message.trim() : '';
        const pickTag = (...vals: unknown[]): string => {
          for (const v of vals) {
            if (typeof v === 'string' && v.trim() && !/^\d+$/.test(v.trim())) return v.trim();
          }
          for (const v of vals) {
            if ((typeof v === 'string' || typeof v === 'number') && String(v).trim()) return String(v).trim();
          }
          return '';
        };
        const tag = pickTag(error.status, error.type, error.code);
        if (msg && tag && !msg.toLowerCase().includes(tag.toLowerCase())) {
          detail = `[${tag}] ${msg}`;
        } else {
          detail = msg || tag || JSON.stringify(error);
        }
      } else {
        detail = JSON.stringify(error);
      }
      fail(detail);
      return;
    }

    if (protocol === 'openai') {
      if (
        Array.isArray(chunk.choices) &&
        chunk.choices.some((choice) => isRecord(choice) && Boolean(choice.finish_reason))
      ) {
        hasFinishReason = true;
      }
      send(chunk);
    } else if (protocol === 'anthropic') {
      if (chunk.type === 'message_start') {
        const msg = isRecord(chunk.message) ? chunk.message : null;
        const msgUsage = msg && isRecord(msg.usage) ? msg.usage : null;
        inputTokens = typeof msgUsage?.input_tokens === 'number' ? msgUsage.input_tokens : 0;
      } else if (chunk.type === 'content_block_delta') {
        const d = isRecord(chunk.delta) ? chunk.delta : null;
        if (d?.type === 'thinking_delta') delta({ reasoning: d.thinking });
        if (d?.type === 'text_delta') delta({ content: d.text });
      } else if (chunk.type === 'message_delta') {
        const d = isRecord(chunk.delta) ? chunk.delta : null;
        const stopReason = typeof d?.stop_reason === 'string' ? d.stop_reason : '';
        if (stopReason) {
          hasFinishReason = true;
          send({
            choices: [
              {
                delta: {},
                finish_reason:
                  stopReason === 'refusal'
                    ? 'content_filter'
                    : stopReason === 'max_tokens'
                    ? 'length'
                    : 'stop',
              },
            ],
          });
        }
        if (isRecord(chunk.usage) && typeof chunk.usage.output_tokens === 'number') {
          usage(inputTokens, chunk.usage.output_tokens);
        }
      } else if (chunk.type === 'message_stop') {
        finished = true;
      }
    } else {
      const msg = isRecord(chunk.message) ? chunk.message : null;
      if (msg?.thinking) delta({ reasoning: msg.thinking });
      if (msg?.content) delta({ content: msg.content });
      if (chunk.done) {
        if (typeof chunk.prompt_eval_count === 'number' || typeof chunk.eval_count === 'number') {
          usage(
            typeof chunk.prompt_eval_count === 'number' ? chunk.prompt_eval_count : 0,
            typeof chunk.eval_count === 'number' ? chunk.eval_count : 0
          );
        }
        finished = true;
      }
    }
  };

  try {
    while (!finished) {
      const { value, done } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      const lines = buffer.split('\n');
      buffer = done ? '' : (lines.pop() ?? '');
      for (const line of lines) {
        handleLine(line);
        if (finished) break;
      }
      if (done) break;
    }
    if (finished) await reader.cancel().catch(() => {});
    if (!finished && (errorEvent || !hasFinishReason)) fail('上游连接中断，回复不完整');
    flush();
    if (!res.destroyed && !res.writableEnded) res.end('data: [DONE]\n\n');
  } finally {
    reader.releaseLock();
  }
}
