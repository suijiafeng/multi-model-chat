import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { test } from 'node:test';
import type { ModelMessage, ToolDefinition } from '../../shared/llmProtocol.js';

const read: ToolDefinition = {
  name: 'read',
  description: '读取项目文件',
  parameters: { type: 'object', properties: { path: { type: 'string' } }, required: ['path'] },
};
const frame = (delta: unknown, finish_reason: string | null = null) =>
  `data: ${JSON.stringify({ choices: [{ index: 0, delta, finish_reason }] })}\n\n`;

test('两轮 HTTP 对话将分片工具调用和模拟结果按 ID 回传，再生成最终回答', { timeout: 10000 }, async (t) => {
  // 地址策略在模块加载时读取配置，仅在本测试进程中启用回环地址。
  process.env.ALLOW_LOCAL_UPSTREAM = 'true';
  const { ModelClient } = await import('../src/llm/client.js');
  const requests: unknown[] = [];
  const upstream = createServer((req, res) => {
    if (req.method !== 'POST' || req.url !== '/v1/chat/completions') {
      res.writeHead(404).end();
      return;
    }
    let raw = '';
    req.setEncoding('utf8');
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      requests.push(JSON.parse(raw));
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      if (requests.length === 1) {
        res.write(frame({ tool_calls: [{
          index: 0, id: 'call_read', type: 'function', function: { name: 'read', arguments: '{"path":"pack' },
        }] }));
        res.write(frame({ tool_calls: [{ index: 0, function: { arguments: 'age.json"}' } }] }, 'tool_calls'));
      } else {
        res.write(frame({ content: '项目名是 ' }));
        res.write(frame({ content: 'loftroom-demo。' }, 'stop'));
      }
      res.end('data: [DONE]\n\n');
    });
  });
  upstream.listen(0, '127.0.0.1');
  await once(upstream, 'listening');
  t.after(() => upstream.close());
  const address = upstream.address();
  assert.ok(address && typeof address !== 'string');
  const client = new ModelClient({ apiUrl: `http://127.0.0.1:${address.port}/v1`, apiKey: 'mock-key' });
  const model = 'demo';
  const question = { role: 'user', content: '项目名称是什么？' } as const;
  const first = await client.complete({ model, messages: [question], tools: [read] });
  assert.equal(first.finishReason, 'tool_calls');
  assert.deepEqual(first.toolCalls, [{ id: 'call_read', name: 'read', arguments: { path: 'package.json' } }]);

  const history: ModelMessage[] = [question, { role: 'assistant', toolCalls: first.toolCalls }];
  // 结果未回传时必须本地拒绝，不能多发一次上游请求。
  await assert.rejects(client.complete({ model, messages: history }), { code: 'INVALID_REQUEST' });
  assert.equal(requests.length, 1);

  const content = JSON.stringify({ name: 'loftroom-demo' });
  const final = await client.complete({
    model,
    messages: [...history, { role: 'tool', toolCallId: first.toolCalls[0].id, content }],
  });
  assert.deepEqual(requests, [
    { model, stream: true, messages: [question], tools: [{ type: 'function', function: read }] },
    {
      model,
      stream: true,
      messages: [
        question,
        { role: 'assistant', content: null, tool_calls: [{
          id: 'call_read', type: 'function', function: { name: 'read', arguments: '{"path":"package.json"}' },
        }] },
        { role: 'tool', tool_call_id: 'call_read', content },
      ],
    },
  ]);
  assert.deepEqual(final, { finishReason: 'stop', text: '项目名是 loftroom-demo。', reasoning: '', toolCalls: [] });
});
