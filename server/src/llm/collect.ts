import { ModelStreamError } from './errors.js';
import type { ModelEvent, ModelFinishReason, ModelResult, ModelUsage } from './types.js';

/** 消费完整事件流，确保结束事件唯一，且上游异常不会被部分结果掩盖。 */
export async function collectModelResult(events: AsyncIterable<ModelEvent>): Promise<ModelResult> {
  let text = '';
  let reasoning = '';
  const toolCalls: ModelResult['toolCalls'] = [];
  let usage: ModelUsage | undefined;
  let finishReason: ModelFinishReason | undefined;

  for await (const event of events) {
    if (finishReason !== undefined) {
      throw new ModelStreamError('INVALID_STREAM', '模型结束后仍收到事件');
    }
    switch (event.type) {
      case 'text.delta':
        text += event.text;
        break;
      case 'reasoning.delta':
        reasoning += event.text;
        break;
      case 'tool_call.delta':
        // 参数分片仅用于进度展示，工具调用以解析器校验后的结果为准。
        break;
      case 'tool_call.completed':
        toolCalls.push(event.call);
        break;
      case 'usage':
        usage = event.usage;
        break;
      case 'finish':
        finishReason = event.reason;
        break;
    }
  }

  if (finishReason === undefined) {
    throw new ModelStreamError('STREAM_INTERRUPTED', '模型响应缺少结束事件');
  }
  if ((finishReason === 'tool_calls') !== (toolCalls.length > 0)) {
    throw new ModelStreamError('INVALID_TOOL_CALL', '已完成的工具调用与结束原因不一致');
  }
  return { text, reasoning, toolCalls, finishReason, ...(usage && { usage }) };
}
