import { isPlainObject } from '../../../../shared/llmProtocol.js';
import { ModelStreamError } from '../errors.js';
import type { ModelFinishReason, ModelUsage } from '../types.js';

const invalid = () => new ModelStreamError('INVALID_STREAM', '模型流式响应格式错误');

function readUsage(raw: unknown): ModelUsage | undefined {
  if (raw == null) return;
  if (!isPlainObject(raw)) throw invalid();
  const tokens = (value: unknown): number => {
    if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) throw invalid();
    return value;
  };
  const promptTokens = tokens(raw.prompt_tokens ?? 0);
  const completionTokens = tokens(raw.completion_tokens ?? 0);
  const totalTokens = tokens(raw.total_tokens ?? promptTokens + completionTokens);
  return { promptTokens, completionTokens, totalTokens };
}

function readReason(value: unknown): ModelFinishReason | undefined {
  if (value == null) return;
  if (value === 'stop' || value === 'length' || value === 'content_filter' || value === 'tool_calls') {
    return value;
  }
  throw invalid();
}

export function parseOpenAiChunk(data: string) {
  let chunk: unknown;
  try {
    chunk = JSON.parse(data);
  } catch {
    // JSON.parse 的原始错误可能包含上游返回的敏感内容。
    throw invalid();
  }
  if (!isPlainObject(chunk)) throw invalid();
  if (chunk.error || chunk.type === 'error') {
    throw new ModelStreamError('UPSTREAM_ERROR', '上游模型返回流式错误');
  }

  const usage = readUsage(chunk.usage ?? (isPlainObject(chunk.x_groq) ? chunk.x_groq.usage : undefined));
  const choices = chunk.choices ?? (usage ? [] : undefined);
  // 当前请求只生成一个候选，不能把不同候选的调用分片合并。
  if (!Array.isArray(choices) || choices.length > 1) throw invalid();
  if (choices.length === 0) return { usage };
  const choice: unknown = choices[0];
  if (!isPlainObject(choice) || (choice.index != null && choice.index !== 0)) throw invalid();
  const reason = readReason(choice.finish_reason);
  const delta = choice.delta ?? (reason ? {} : undefined);
  if (!isPlainObject(delta) || delta.function_call != null) throw invalid();
  const reasoning = delta.reasoning_content ?? delta.reasoning;
  const text = delta.content;
  const calls: unknown = delta.tool_calls ?? [];
  if (text != null && typeof text !== 'string') throw invalid();
  if (reasoning != null && typeof reasoning !== 'string') throw invalid();
  if (!Array.isArray(calls)) throw invalid();
  return { usage, choice: { reason, text, reasoning, calls } };
}
