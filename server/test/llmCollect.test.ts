import assert from 'node:assert/strict';
import { test } from 'node:test';
import { collectModelResult } from '../src/llm/collect.js';
import { ModelTransportError } from '../src/llm/errors.js';
import type { ModelEvent } from '../src/llm/types.js';

async function* stream(...events: ModelEvent[]) {
  yield* events;
}

const stop = { type: 'finish', reason: 'stop' } as const;
const first = { id: 'a', name: 'read', arguments: { path: 'a.md' } };

test('按顺序拼接正文和思考，只保留最后的用量及校验完成的工具调用', async () => {
  const second = { id: 'b', name: 'read', arguments: { path: 'b.md' } };
  const usage = { promptTokens: 6, completionTokens: 4, totalTokens: 10 };
  const events = stream(
    { type: 'reasoning.delta', text: '先' },
    { type: 'text.delta', text: '检查' },
    { type: 'usage', usage: { promptTokens: 6, completionTokens: 0, totalTokens: 6 } },
    { type: 'tool_call.delta', index: 0, argumentsDelta: '{"path":' },
    { type: 'reasoning.delta', text: '读取' },
    { type: 'text.delta', text: '文件' },
    { type: 'usage', usage },
    { type: 'tool_call.completed', call: first },
    { type: 'tool_call.completed', call: second },
    { type: 'finish', reason: 'tool_calls' }
  );
  assert.deepEqual(await collectModelResult(events), {
    text: '检查文件',
    reasoning: '先读取',
    toolCalls: [first, second],
    usage,
    finishReason: 'tool_calls',
  });
});

test('未报告用量时省略 usage，保留非工具结束原因', async () => {
  for (const reason of ['stop', 'length', 'content_filter'] as const) {
    assert.deepEqual(await collectModelResult(stream({ type: 'finish', reason })), {
      text: '', reasoning: '', toolCalls: [], finishReason: reason,
    });
  }
});

test('拒绝缺失、重复、提前结束或与工具冲突的终态', async () => {
  const text = { type: 'text.delta', text: '部分正文' } as const;
  await assert.rejects(collectModelResult(stream(text)), { code: 'STREAM_INTERRUPTED' });
  await assert.rejects(collectModelResult(stream(stop, stop)), { code: 'INVALID_STREAM' });
  await assert.rejects(collectModelResult(stream(stop, text)), { code: 'INVALID_STREAM' });
  await assert.rejects(collectModelResult(stream({ type: 'finish', reason: 'tool_calls' })), {
    code: 'INVALID_TOOL_CALL',
  });
  await assert.rejects(collectModelResult(stream({ type: 'tool_call.completed', call: first }, stop)), {
    code: 'INVALID_TOOL_CALL',
  });
});

test('已收到部分内容时仍原样抛出上游错误', async () => {
  const error = new ModelTransportError('ABORTED', '已取消');
  async function* interrupted(): AsyncGenerator<ModelEvent> {
    yield { type: 'text.delta', text: '部分正文' };
    throw error;
  }
  await assert.rejects(collectModelResult(interrupted()), (caught) => caught === error);
});
