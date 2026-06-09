import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelClient } from '../src/llm/client.js';
import type { ModelEvent, ModelRequest } from '../src/llm/types.js';

const client = new ModelClient({ apiUrl: 'https://203.0.113.10/v1', apiKey: '' });
const request: ModelRequest = {
  model: 'demo',
  messages: [{ role: 'user', content: '分析项目' }],
  tools: ['read', 'search'].map((name) => ({ name, description: name, parameters: { type: 'object' } })),
};

test('请求校验失败时不访问上游，也不丢弃不支持的工具历史', async (t) => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => new Response());
  const invalid = [
    { messages: [] },
    { model: ' ' },
    { toolChoice: { name: 'write' } },
    { messages: [{ role: 'tool', toolCallId: 'orphan', content: '结果' }] },
  ] satisfies Partial<ModelRequest>[];
  for (const input of invalid) {
    await assert.rejects(client.complete({ ...request, ...input }), { code: 'INVALID_REQUEST' });
  }
  await assert.rejects(client.complete({ ...request, model: 'gpt-image-1' }), { code: 'UNSUPPORTED_MODEL' });
  await assert.rejects(client.complete({
    ...request,
    tools: [],
    messages: [
      { role: 'assistant', toolCalls: [{ id: 'a', name: 'read', arguments: {} }] },
      { role: 'tool', toolCallId: 'a', content: '结果' },
    ],
    capabilities: { tools: 'unsupported' },
  }), { code: 'UNSUPPORTED_TOOLS' });
  assert.equal(upstream.mock.callCount(), 0);
});

test('网关忽略工具约束时不交付完成事件', async (t) => {
  const upstream = t.mock.method(globalThis, 'fetch', async () => new Response());
  const cases: [Partial<ModelRequest>, string[]][] = [
    [{ toolChoice: 'none' }, ['read']],
    [{ toolChoice: { name: 'read' } }, ['search']],
    [{ toolChoice: 'required' }, []],
    [{ parallelToolCalls: false }, ['read', 'search']],
    [{ capabilities: { parallelTools: 'unsupported' } }, ['read', 'read']],
  ];
  for (const [options, names] of cases) {
    const calls = names.map((name, index) => ({
      index, id: String(index), type: 'function', function: { name, arguments: '{}' },
    }));
    const choice = calls.length
      ? { delta: { tool_calls: calls }, finish_reason: 'tool_calls' }
      : { delta: { content: '完成' }, finish_reason: 'stop' };
    upstream.mock.mockImplementationOnce(async () =>
      new Response(`data: ${JSON.stringify({ choices: [choice] })}\n\ndata: [DONE]\n\n`)
    );
    const events: ModelEvent[] = [];
    await assert.rejects(async () => {
      for await (const event of client.stream({ ...request, ...options })) events.push(event);
    }, { code: 'INVALID_TOOL_CALL' });
    assert.ok(events.every(({ type }) => type !== 'tool_call.completed' && type !== 'finish'));
  }
});
