import type { ToolDefinition } from '../../../../shared/llmProtocol.js';
import { ModelStreamError, ModelTransportError, getErrorName } from '../errors.js';
import type { ModelEvent, ModelFinishReason } from '../types.js';
import { parseOpenAiChunk } from './openaiChunk.js';
import { readSse } from './sse.js';
import { TextDeltas } from './textDeltas.js';
import { ToolCallAccumulator } from './toolCallAccumulator.js';

interface StreamOptions {
  tools?: readonly ToolDefinition[];
  signal?: AbortSignal;
  apiKey?: string;
}

/** 消费 requestModel 返回的成功响应。所有增量只在服务端使用，不能直接转发到 UI。 */
export async function* parseOpenAiStream(
  response: Response,
  { tools = [], signal, apiKey = '' }: StreamOptions = {}
): AsyncGenerator<ModelEvent> {
  if (!response.ok || !response.body) {
    throw new ModelStreamError('INVALID_STREAM', '模型未返回可读取的响应流');
  }

  const calls = new ToolCallAccumulator(tools);
  const text = new TextDeltas(apiKey);
  let reason: ModelFinishReason | undefined;
  let done = false;
  try {
    for await (const frame of readSse(response.body, signal)) {
      if (frame.event === 'error') {
        throw new ModelStreamError('UPSTREAM_ERROR', '上游模型返回流式错误');
      }
      if (frame.data.trim() === '[DONE]') {
        done = true;
        break;
      }

      const { choice, usage } = parseOpenAiChunk(frame.data);
      // finish_reason 之后仍可有用量帧，但不再接受新的候选消息。
      if (choice) {
        if (reason) throw new ModelStreamError('INVALID_STREAM', '模型在结束后继续返回消息');
        if (choice.reasoning) yield* text.push('reasoning.delta', choice.reasoning);
        signal?.throwIfAborted();
        if (choice.text) yield* text.push('text.delta', choice.text);
        for (const delta of choice.calls) {
          signal?.throwIfAborted();
          yield calls.push(delta);
        }
        reason = choice.reason;
      }
      if (usage) {
        signal?.throwIfAborted();
        yield { type: 'usage', usage };
      }
    }

    signal?.throwIfAborted();
    if (!done && (!reason || calls.size || reason === 'tool_calls')) {
      throw new ModelStreamError('STREAM_INTERRUPTED', '模型响应未完整结束');
    }
    if ((calls.size > 0) !== (reason === 'tool_calls')) {
      throw new ModelStreamError('INVALID_TOOL_CALL', '工具调用与结束原因不一致');
    }

    yield* text.flush();
    signal?.throwIfAborted();
    // 先校验整批参数，避免后面的调用无效时先交付前面的调用。
    for (const call of calls.finish()) {
      yield { type: 'tool_call.completed', call };
      signal?.throwIfAborted();
    }
    yield { type: 'finish', reason: reason ?? 'stop' };
  } catch (error) {
    const name = getErrorName(signal?.aborted ? signal.reason : error);
    if (name === 'TimeoutError') throw new ModelTransportError('TIMEOUT', '模型响应超时');
    if (signal?.aborted || name === 'AbortError') throw new ModelTransportError('ABORTED', '模型请求已取消');
    if (error instanceof ModelStreamError) throw error;
    throw new ModelStreamError('STREAM_INTERRUPTED', '读取模型响应时连接中断');
  }
}
