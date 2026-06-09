import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ModelClient } from '../src/llm/client.js';
import type { ModelEvent } from '../src/llm/types.js';

const config = { apiUrl: 'https://203.0.113.10/v1', apiKey: 'client-test-secret' };
const chat = { model: 'demo', messages: [{ role: 'user', content: '你好' }] } as const;
const tool = { name: 'read', description: '读取文件', parameters: { type: 'object' } } as const;
const request = { ...chat, tools: [tool], toolChoice: 'required', parallelToolCalls: false } as const;
const frame = (delta: unknown, finish_reason: string | null = null) =>
  'data: ' + JSON.stringify({ choices: [{ delta, finish_reason }] }) + '\n\n';
const done = 'data: [DONE]\n\n';

test('普通请求沿用兼容参数和鉴权，不携带工具，聚合时保留思考、脱敏文本和用量', async (t) => {
  const client = new ModelClient({
    ...config,
    compat: { authType: 'api-key', thinkingFormat: 'enable_thinking', streamUsage: true },
  });
  const upstream = t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(String(url), config.apiUrl + '/chat/completions');
    assert.equal(new Headers(init.headers).get('api-key'), config.apiKey);
    assert.deepEqual(JSON.parse(String(init.body)), {
      ...chat, stream: true, stream_options: { include_usage: true },
      enable_thinking: true, temperature: 0, max_tokens: 128,
    });
    return new Response(
      frame({ reasoning_content: '思考' }) + frame({ content: '回复 ' + config.apiKey }, 'stop') +
      'data: {"choices":[],"usage":{"prompt_tokens":5,"completion_tokens":2}}\n\n' + done
    );
  });
  const result = await client.complete({ ...chat, think: true, options: { temperature: 0, maxTokens: 128 } });
  assert.deepEqual(result, {
    text: '回复 [REDACTED]', reasoning: '思考', toolCalls: [], finishReason: 'stop',
    usage: { promptTokens: 5, completionTokens: 2, totalTokens: 7 },
  });
  assert.equal(upstream.mock.callCount(), 1);
});

test('stream 与 complete 使用相同的工具定义和调用结果', async (t) => {
  const client = new ModelClient(config);
  const call = { id: 'a', name: 'read', arguments: { path: 'a.md' } };
  const args = JSON.stringify(call.arguments);
  const upstream = t.mock.method(globalThis, 'fetch', async (_url: URL, init: RequestInit) => {
    assert.deepEqual(JSON.parse(String(init.body)), {
      ...chat, stream: true, tools: [{ type: 'function', function: tool }],
      tool_choice: 'required', parallel_tool_calls: false,
    });
    const delta = { index: 0, id: call.id, type: 'function', function: { name: call.name, arguments: args } };
    return new Response(frame({ tool_calls: [delta] }, 'tool_calls') + done);
  });
  const events: ModelEvent[] = [];
  for await (const event of client.stream(request)) events.push(event);
  assert.deepEqual(events, [
    { type: 'tool_call.delta', index: 0, argumentsDelta: args },
    { type: 'tool_call.completed', call },
    { type: 'finish', reason: 'tool_calls' },
  ]);
  assert.deepEqual(await client.complete(request), {
    text: '', reasoning: '', toolCalls: [call], finishReason: 'tool_calls',
  });
  assert.equal(upstream.mock.callCount(), 2);
});

test('明确不支持工具或已主动取消时不发送请求', async (t) => {
  const client = new ModelClient(config);
  const upstream = t.mock.method(globalThis, 'fetch', async () => new Response(done));
  await assert.rejects(client.complete({ ...request, capabilities: { tools: 'unsupported' } }), {
    code: 'UNSUPPORTED_TOOLS',
  });
  await assert.rejects(client.complete({ ...chat, signal: AbortSignal.abort() }), { code: 'ABORTED' });
  assert.equal(upstream.mock.callCount(), 0);
});

test('上游拒绝工具时不移除工具重试，区分参数错误和密钥错误', async (t) => {
  const client = new ModelClient(config);
  const upstream = t.mock.method(globalThis, 'fetch', async () => new Response(done));
  const reject = (status: number, message: string) => {
    upstream.mock.mockImplementationOnce(async () => Response.json({ error: { message } }, { status }));
    return client.complete(request);
  };
  await assert.rejects(reject(400, 'This model does not support tools'), { code: 'UNSUPPORTED_TOOLS' });
  await assert.rejects(reject(400, 'Invalid schema for tools[0].function'), { code: 'INVALID_REQUEST' });
  await assert.rejects(reject(401, 'Invalid key ' + config.apiKey), {
    code: 'AUTH_ERROR', message: 'Invalid key [REDACTED]',
  });
  assert.equal(upstream.mock.callCount(), 3);
});

test('断流时 complete 不将半条回复当成成功结果', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(frame({ content: '半句' })));
  await assert.rejects(new ModelClient(config).complete(chat), { code: 'STREAM_INTERRUPTED' });
});
