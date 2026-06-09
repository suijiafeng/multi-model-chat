import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ModelHttpError } from '../src/llm/errors.js';
import { requestModel, requestModelList } from '../src/llm/transport.js';
import { UpstreamUrlError } from '../src/upstreamUrl.js';

// 保留 safeFetch 的地址校验。文档示例 IP 不触发 DNS，fetch 由每个测试单独模拟。
const connection = {
  apiUrl: 'https://203.0.113.10/v1',
  apiKey: 'transport-test-secret',
  protocol: 'openai',
  signal: new AbortController().signal,
} as const;
const chat = { ...connection, body: { model: 'demo', stream: true, messages: [{ role: 'user', content: 'hi' }] } };

test('400 重试只移除不兼容字段，保留工具配置并将未读取的流交给调用方', async (t) => {
  const body = {
    ...chat.body,
    temperature: 0,
    tools: [{ type: 'function', function: { name: 'read' } }],
    tool_choice: 'required',
    parallel_tool_calls: false,
  };
  const original = { ...body, stream_options: { include_usage: true } };
  const attempts: unknown[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(String(url), `${connection.apiUrl}/chat/completions`);
    assert.equal(init.signal, connection.signal);
    attempts.push(JSON.parse(String(init.body)));
    if (attempts.length === 1) {
      return Response.json({ error: { message: 'Unknown parameter: stream_options' } }, { status: 400 });
    }
    return new Response('data: [DONE]\n\n');
  });
  const response = await requestModel({ ...connection, body: original });
  assert.deepEqual(attempts, [original, body]);
  assert.equal(response.bodyUsed, false);
  assert.equal(await response.text(), 'data: [DONE]\n\n');
});

test('生图请求保留查询参数和自定义鉴权，返回未解析的 JSON 响应', async (t) => {
  const body = { model: 'gpt-image-1', prompt: '猫', n: 1 };
  const payload = { data: [{ b64_json: 'QUJDRA==' }] };
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(String(url), `${connection.apiUrl}/images/generations?version=1`);
    assert.equal(new Headers(init.headers).get('api-key'), connection.apiKey);
    assert.deepEqual(JSON.parse(String(init.body)), body);
    return Response.json(payload);
  });
  const response = await requestModel({
    ...connection,
    apiUrl: `${connection.apiUrl}?version=1`,
    compat: { authType: 'api-key' },
    endpoint: 'images',
    body,
  });
  assert.deepEqual(await response.json(), payload);
});

test('HTTP 错误保留上游状态和脱敏后的详情，不重试无法修复的请求', async (t) => {
  const cases = [
    [400, 'INVALID_REQUEST'],
    [401, 'AUTH_ERROR'],
    [429, 'RATE_LIMIT'],
    [503, 'UPSTREAM_ERROR'],
  ] as const;
  const upstream = t.mock.method(globalThis, 'fetch', async () => new Response('unexpected'));
  for (const [status, code] of cases) {
    upstream.mock.mockImplementationOnce(async () =>
      Response.json({ error: { message: `rejected ${connection.apiKey}` } }, { status })
    );
    await assert.rejects(requestModel(chat), (error) => {
      assert.ok(error instanceof ModelHttpError);
      assert.equal(error.status, status);
      assert.equal(error.code, code);
      assert.equal(error.message, 'rejected [REDACTED]');
      return true;
    });
  }
  assert.equal(upstream.mock.callCount(), cases.length);
});

test('密钥跨越错误详情的截断边界时也不能暴露部分密钥', async (t) => {
  const prefix = 'x'.repeat(390);
  t.mock.method(globalThis, 'fetch', async () => new Response(prefix + connection.apiKey, { status: 502 }));
  await assert.rejects(requestModel(chat), { message: prefix + '[REDACTED]' });
});

test('流式请求收到无响应体的 204 时在传输层失败', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 204 }));
  await assert.rejects(requestModel(chat), ModelHttpError);
});

test('模型列表的网络错误同样不会泄露密钥', async (t) => {
  t.mock.method(globalThis, 'fetch', async () => {
    throw new TypeError(`connection failed: ${connection.apiKey}`);
  });
  await assert.rejects(requestModelList(connection), { code: 'NETWORK_ERROR', message: 'connection failed: [REDACTED]' });
});

test('模型调用传递取消信号，区分主动停止和超时', async (t) => {
  const controller = new AbortController();
  const upstream = t.mock.method(globalThis, 'fetch', async (_url: URL, init: RequestInit) => {
    controller.abort();
    init.signal?.throwIfAborted();
    return new Response('unexpected');
  });
  await assert.rejects(requestModel({ ...chat, signal: controller.signal }), { name: 'AbortError', code: 'ABORTED' });
  const signal = AbortSignal.abort(Object.assign(new Error('stopped'), { name: 'TimeoutError' }));
  await assert.rejects(requestModel({ ...chat, signal }), { name: 'TimeoutError', code: 'TIMEOUT' });
  assert.equal(upstream.mock.callCount(), 1, '超时的请求不应再发出');
});

test('聊天和模型列表均在发出请求前拒绝内网地址', async (t) => {
  const mock = t.mock.method(globalThis, 'fetch', async () => new Response('unexpected'));
  const apiUrl = 'https://127.0.0.1/v1';
  await assert.rejects(requestModel({ ...chat, apiUrl }), UpstreamUrlError);
  await assert.rejects(requestModelList({ ...connection, apiUrl }), UpstreamUrlError);
  assert.equal(mock.mock.callCount(), 0);
});
