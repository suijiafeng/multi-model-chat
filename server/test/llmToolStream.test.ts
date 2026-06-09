import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ReadableStream } from 'node:stream/web';
import { parseOpenAiStream } from '../src/llm/stream/openai.js';
import type { ModelEvent } from '../src/llm/types.js';

const tools = [{ name: 'read', description: '读取文件', parameters: { type: 'object' } }] as const;
const data = (value: unknown) => 'data: ' + JSON.stringify(value) + '\n\n';
const frame = (delta: unknown, reason: string | null = null) =>
  data({ choices: [{ index: 0, delta, finish_reason: reason }] });
const call = (index: number, id: string, args = '{}', name = 'read') =>
  ({ index, id, type: 'function', function: { name, arguments: args } });
const calls = (...items: unknown[]) => frame({ tool_calls: items });
const done = 'data: [DONE]\n\n';
const finishCalls = frame({}, 'tool_calls');
const apiKey = 'stream-test-secret';

async function collect(response: Response, events: ModelEvent[] = []) {
  for await (const event of parseOpenAiStream(response, { tools, apiKey })) events.push(event);
  return events;
}

test('跨字节读取 UTF-8 和 CRLF，忽略注释，按空行合并多行 data', async () => {
  const raw = ': ping\r\n\r\ndata:{"choices":\r\ndata: [{"delta":{"content":"你好"}}]}\r\n\r\n' + done;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const byte of new TextEncoder().encode(raw)) controller.enqueue(Uint8Array.of(byte));
      controller.close();
    },
  });
  assert.deepEqual(await collect(new Response(body)), [
    { type: 'text.delta', text: '你好' },
    { type: 'finish', reason: 'stop' },
  ]);
});

test('纯文本允许显式结束后正常 EOF，保留思考、正文和最后一帧用量', async () => {
  const raw = frame({ reasoning_content: '推理' }) + frame({ content: '回答' }, 'stop') +
    data({ choices: [], usage: { prompt_tokens: 5, completion_tokens: 3, total_tokens: 8 } });
  assert.deepEqual(await collect(new Response(raw)), [
    { type: 'reasoning.delta', text: '推理' },
    { type: 'text.delta', text: '回答' },
    { type: 'usage', usage: { promptTokens: 5, completionTokens: 3, totalTokens: 8 } },
    { type: 'finish', reason: 'stop' },
  ]);
});

test('正文和思考独立脱敏跨帧密钥，正常收尾时保留未匹配的前缀', async () => {
  const raw = frame({ content: 'stream-', reasoning: '先看stream-test-' }) +
    frame({ content: 'test-', reasoning: 'secret' }) +
    frame({ content: 'secret / stream-' }) + done;
  const events = await collect(new Response(raw));
  assert.deepEqual(events, [
    { type: 'reasoning.delta', text: '先看' },
    { type: 'reasoning.delta', text: '[REDACTED]' },
    { type: 'text.delta', text: '[REDACTED] / ' },
    { type: 'text.delta', text: 'stream-' },
    { type: 'finish', reason: 'stop' },
  ]);
});

test('工具参数交错到达时按索引合并，全部验证后按调用顺序完成', async () => {
  const raw = frame({ content: '读取', tool_calls: [call(0, 'a', '{"path":"'), call(1, 'b', '{"n":')] }) +
    calls({ index: 1, function: { arguments: '2}' } }) +
    calls({ index: 0, function: { arguments: '说明.md"}' } }) + finishCalls +
    data({ choices: [], usage: { prompt_tokens: 11, completion_tokens: 9 } }) + done;
  assert.deepEqual(await collect(new Response(raw)), [
    { type: 'text.delta', text: '读取' },
    { type: 'tool_call.delta', index: 0, argumentsDelta: '{"path":"' },
    { type: 'tool_call.delta', index: 1, argumentsDelta: '{"n":' },
    { type: 'tool_call.delta', index: 1, argumentsDelta: '2}' },
    { type: 'tool_call.delta', index: 0, argumentsDelta: '说明.md"}' },
    { type: 'usage', usage: { promptTokens: 11, completionTokens: 9, totalTokens: 20 } },
    { type: 'tool_call.completed', call: { id: 'a', name: 'read', arguments: { path: '说明.md' } } },
    { type: 'tool_call.completed', call: { id: 'b', name: 'read', arguments: { n: 2 } } },
    { type: 'finish', reason: 'tool_calls' },
  ]);
});

test('无正文的工具调用保留完成原因，遇到 [DONE] 即停止读取', async () => {
  const response = new Response(calls(call(0, 'a')) + finishCalls + done + frame({ content: '忽略' }));
  const events = await collect(response);
  assert.deepEqual(events.map((e) => e.type), ['tool_call.delta', 'tool_call.completed', 'finish']);
  assert.equal(response.body?.locked, false);
});

test('残缺响应、无效调用或上游错误均不可产生完成事件或在异常中泄露密钥', async () => {
  const first = calls(call(0, 'a'));
  const end = finishCalls + done;
  const invalid = {
    无结束标记: frame({ content: '半句' }),
    缺少工具结束原因: first + done,
    缺少结束标记: first + finishCalls,
    输出截断: first + frame({}, 'length') + done,
    空调用: end,
    非法帧: first + 'data: {broken}\n\n' + end,
    非法参数: first + calls(call(1, 'b', '{"token":"' + apiKey)) + end,
    参数非对象: first + calls(call(1, 'b', '[]')) + end,
    参数超限: calls(call(0, 'a', JSON.stringify({ text: '字'.repeat(22000) }))) + end,
    调用数超限: calls(...Array.from({ length: 33 }, (_, i) => call(i, 'id-' + i))) + end,
    重复ID: first + calls(call(1, 'a')) + end,
    同一索引ID冲突: first + calls(call(0, 'b', '')) + end,
    缺少首个索引: calls(call(1, 'b')) + end,
    未声明工具: calls(call(0, 'a', '{}', 'write')) + end,
    混入其他候选: first + data({ choices: [{ index: 1, delta: {} }] }) + end,
    结束后追加内容: first + finishCalls + frame({ content: '意外消息' }) + done,
    上游报错: first + data({ error: { message: apiKey } }) + end,
    结束后报错: first + finishCalls + 'event: error\n' + data({ message: apiKey }) + done,
  };
  for (const [label, raw] of Object.entries(invalid)) {
    const response = new Response(raw);
    const events: ModelEvent[] = [];
    await assert.rejects(collect(response, events), (error) => {
      assert.ok(error instanceof Error);
      assert.ok(!error.message.includes(apiKey), label);
      return true;
    }, label);
    assert.ok(!events.some((e) => e.type === 'tool_call.completed' || e.type === 'finish'), label);
    assert.equal(response.body?.locked, false, label);
  }
});

test('等待下一帧时主动取消，终止底层流并释放锁', { timeout: 3000 }, async () => {
  const controller = new AbortController();
  let cancelled = false;
  const response = new Response(new ReadableStream<Uint8Array>({
    start(stream) {
      stream.enqueue(new TextEncoder().encode(calls(call(0, 'a'))));
    },
    cancel() {
      cancelled = true;
    },
  }));
  const events = parseOpenAiStream(response, { tools, signal: controller.signal });
  assert.equal((await events.next()).value?.type, 'tool_call.delta');
  const pending = events.next();
  await new Promise<void>((resolve) => setImmediate(resolve));
  controller.abort();
  await assert.rejects(pending, { name: 'AbortError' });
  assert.equal(cancelled, true);
  assert.equal(response.body?.locked, false);
});
