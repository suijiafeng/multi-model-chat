import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http, { type IncomingHttpHeaders, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

interface JsonRecord {
  [key: string]: unknown;
}

const tmpDb = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'rcg-test-')), 'test.sqlite');
process.env.DB_PATH = tmpDb;
process.env.ENCRYPTION_KEY = 'a'.repeat(64);
process.env.SESSION_SECRET = 'test-secret';
process.env.PORT = '0';
process.env.ALLOW_LOCAL_UPSTREAM = 'true';
process.env.AUTH_SIGNIN_MAX = '1000';
process.env.AUTH_SIGNUP_MAX = '1000';

let base = '';
let server: Server;
let fakeUpstream: Server;
let fakeUpstreamPort: number;
let upstreamMode: 'ok' | 'die' = 'ok';
let lastAnthropicBody: JsonRecord | null = null;
let lastOllamaBody: JsonRecord | null = null;
let lastUpstreamHeaders: IncomingHttpHeaders | null = null;
let lastUpstreamUrl = '';

before(async () => {
  fakeUpstream = http.createServer((req, res) => {
    lastUpstreamHeaders = req.headers;
    lastUpstreamUrl = req.url || '';
    if (lastUpstreamUrl.startsWith('/unauthorized/')) {
      res.writeHead(401, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: 'Invalid credential: sk-test-auth-12345678' } }));
      return;
    }
    if (lastUpstreamUrl.includes('/models')) {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: [{ id: 'fake-a' }, { id: 'fake-b' }] }));
      return;
    }
    let rawBody = '';
    req.on('data', (chunk) => {
      rawBody += chunk;
    });
    req.on('end', () => {
      const pathname = (req.url || '').split('?')[0];
      let body: JsonRecord = {};
      try {
        body = JSON.parse(rawBody || '{}') as JsonRecord;
      } catch {
        body = {};
      }
      if (pathname.endsWith('/api/chat')) {
        lastOllamaBody = body;
        res.writeHead(200, { 'Content-Type': 'application/x-ndjson' });
        if (body.model === 'ollama-stream-error') {
          res.write(
            JSON.stringify({ error: 'model crashed with sk-ollama-secret-998877' }) + '\n'
          );
          res.write(
            JSON.stringify({ message: { role: 'assistant', content: 'should-not-emit' }, done: true }) + '\n'
          );
          res.end();
          return;
        }
        if (body.model === 'ollama-echo-secret') {
          res.write(JSON.stringify({ message: { thinking: 'sk-ollama-' } }) + '\n');
          res.write(JSON.stringify({ message: { thinking: 'secret-998877' } }) + '\n');
          res.write(
            JSON.stringify({
              message: { role: 'assistant', content: 'leak sk-ollama-secret-998877 end' },
              done: true,
            }) + '\n'
          );
          res.end();
          return;
        }
        res.write(JSON.stringify({ message: { role: 'assistant', thinking: 'ollama想' }, done: false }) + '\n');
        res.write(JSON.stringify({ message: { role: 'assistant', content: 'Ollama回复' }, done: false }) + '\n');
        res.write(JSON.stringify({ done: true, prompt_eval_count: 15, eval_count: 9 }));
        res.end();
        return;
      }
      if (pathname.endsWith('/messages')) {
        lastAnthropicBody = body;
        if (body.stream === false) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ id: 'msg_1', content: [{ type: 'text', text: 'ok' }] }));
          return;
        }
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        if (body.model === 'anthropic-stream-error') {
          res.write('event: error\ndata: {"type":"error","error":"ant boom sk-ant-secret-445566"}\n\n');
          res.write(
            'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"ant-should-not-emit"}}\n\n'
          );
          res.end();
          return;
        }
        if (body.model === 'anthropic-echo-secret') {
          for (const text of ['split sk-ant-', 'secret-445566 ']) {
            res.write(`data: ${JSON.stringify({ type: 'content_block_delta', delta: { type: 'text_delta', text } })}\n\n`);
          }
          res.write(
            'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"leaked sk-ant-secret-445566 ok"}}\n\n'
          );
          res.write('event: message_stop\ndata: {"type":"message_stop"}\n\n');
          res.end();
          return;
        }
        res.write('event: message_start\ndata: {"type":"message_start","message":{"usage":{"input_tokens":12}}}\n\n');
        res.write(
          'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"thinking_delta","thinking":"想一想"}}\n\n'
        );
        res.write(
          'event: content_block_delta\ndata: {"type":"content_block_delta","delta":{"type":"text_delta","text":"Claude 回复"}}\n\n'
        );
        res.write('event: message_delta\ndata: {"type":"message_delta","usage":{"output_tokens":7}}\n\n');
        res.write('event: message_stop\ndata: {"type":"message_stop"}\n\n');
        res.end();
        return;
      }
      if (body.model === 'echo-secret-in-delta') {
        res.writeHead(200, { 'Content-Type': 'text/event-stream' });
        res.write('data: {"choices":[{"delta":{"content":"echoed sk-leak-test-9876543210 ok"}}]}\n\n');
        res.write('data: {"choices":[{"delta":{"content":"normal line"}}]}\n\n');
        for (const content of [' and sk-', 'leak-test-', '9876543210', ' works']) {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`);
        }
        res.write('event: error\n');
        res.write('data: {"message":"upstream failed with Bearer sk-other-secret-999999"}\n\n');
        res.write('data: {"choices":[{"delta":{"content":"should-not-emit"}}]}\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
        return;
      }
      if (body.model === 'echo-secret-error') {
        res.writeHead(401, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            error: { message: 'Incorrect API key provided: sk-leak-test-9876543210' },
          })
        );
        return;
      }
      if (body.stream === false) {
        if (body.model === 'gpt-strict-completion' && body.max_tokens !== undefined) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: { message: "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead." },
            })
          );
          return;
        }
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }));
        return;
      }
      if (body.model === 'strict-stream-model') {
        if (body.stream_options !== undefined) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify({ error: { message: "Unknown parameter: 'stream_options'" } }));
          return;
        }
        if (body.max_tokens !== undefined) {
          res.writeHead(400, { 'Content-Type': 'application/json' });
          res.end(
            JSON.stringify({
              error: { message: "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead." },
            })
          );
          return;
        }
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"你好，"}}]}\n\n');
      res.write('data: {"choices":[{"delta":{"content":"世界"}}]}\n\n');
      if (upstreamMode === 'die') {
        setTimeout(() => res.destroy(), 100);
      } else {
        res.write('data: [DONE]\n\n');
        res.end();
      }
    });
  });
  await new Promise<void>((r) => fakeUpstream.listen(0, r));
  fakeUpstreamPort = (fakeUpstream.address() as AddressInfo).port;

  ({ server } = await import('../src/index.js'));
  if (!server.listening) await new Promise<void>((r) => server.once('listening', r));
  base = `http://localhost:${(server.address() as AddressInfo).port}/api/v1`;
});

after(() => {
  server?.close();
  fakeUpstream?.close();
  fs.rmSync(path.dirname(tmpDb), { recursive: true, force: true });
});

const json = { 'Content-Type': 'application/json' };
const cookieOf = (res: Response): string => res.headers.get('set-cookie')?.split(';')[0] || '';
interface SseFrame {
  choices?: Array<{ delta?: Record<string, string> }>;
  error?: { message?: string };
}
const streamFrames = (raw: string): SseFrame[] =>
  raw
    .split('\n')
    .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
    .map((line) => JSON.parse(line.slice(6)) as SseFrame);
const streamText = (raw: string, field = 'content'): string =>
  streamFrames(raw)
    .map((frame) => frame.choices?.[0]?.delta?.[field] || '')
    .join('');
const readAll = async (res: Response): Promise<string> => {
  let raw = '';
  const rd = res.body!.getReader();
  const dec = new TextDecoder();
  for (;;) {
    const { value, done } = await rd.read();
    if (done) break;
    raw += dec.decode(value, { stream: true });
  }
  return raw;
};
const asJson = async <T = JsonRecord>(res: Response): Promise<T> => (await res.json()) as T;

test('登录链路：注册→me→重登录换会话ID→退出后全部 401', async () => {
  const su = await fetch(`${base}/auths/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 't', email: 't1@e.com', password: 'secret1' }),
  });
  assert.equal(su.status, 200);
  const cookieA = cookieOf(su);
  assert.ok(cookieA, '注册应下发会话 cookie');

  const me = await fetch(`${base}/auths/me`, { headers: { Cookie: cookieA } });
  assert.equal(me.status, 200);
  assert.equal((await asJson<{ email: string }>(me)).email, 't1@e.com');

  const si = await fetch(`${base}/auths/signin`, {
    method: 'POST',
    headers: { ...json, Cookie: cookieA },
    body: JSON.stringify({ email: 't1@e.com', password: 'secret1' }),
  });
  assert.equal(si.status, 200);
  const cookieB = cookieOf(si);
  assert.ok(cookieB && cookieB !== cookieA, '登录后必须更换会话 ID');

  const so = await fetch(`${base}/auths/signout`, { method: 'POST', headers: { Cookie: cookieB } });
  assert.equal(so.status, 200);
  for (const url of [`${base}/auths/me`, `${base}/llm/profiles`]) {
    const r = await fetch(url, { headers: { Cookie: cookieB } });
    assert.equal(r.status, 401, `退出后 ${url} 应拒绝`);
  }
});

test('未登录访问受保护接口一律 401', async () => {
  for (const [method, url] of [
    ['GET', `${base}/llm/profiles`],
    ['GET', `${base}/llm/models`],
    ['POST', `${base}/llm/chat/completions`],
  ] as const) {
    const r = await fetch(url, {
      method,
      headers: json,
      body: method === 'POST' ? '{}' : undefined,
    });
    assert.equal(r.status, 401, `${method} ${url}`);
  }
});

test('LLM 配置：密文落库、不回显、留空保留旧 Key、支持清空', async () => {
  const su = await fetch(`${base}/auths/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 't', email: 't2@e.com', password: 'secret1' }),
  });
  const cookie = cookieOf(su);
  const apiUrl = `http://localhost:${fakeUpstreamPort}/v1`;

  const sv = await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      activeProfileId: 'p-main',
      profiles: [
        {
          id: 'p-main',
          name: 'Main',
          provider: 'custom',
          apiUrl,
          apiKey: 'sk-plain-secret',
          models: ['fake-a', 'fake-b'],
          enabledModels: ['fake-a'],
          model: 'fake-a',
        },
      ],
    }),
  });
  assert.equal(sv.status, 200);

  const { db } = await import('../src/db.js');
  const row = db
    .prepare(
      "SELECT api_key_encrypted FROM llm_profiles WHERE user_id=(SELECT id FROM users WHERE email='t2@e.com') AND id='p-main'"
    )
    .get() as { api_key_encrypted: string };
  assert.ok(!row.api_key_encrypted.includes('sk-plain-secret'), '库内不得出现明文');

  const cg = await fetch(`${base}/llm/profiles`, { headers: { Cookie: cookie } });
  const cfg = await asJson<{ profiles: Array<{ hasApiKey: boolean }> }>(cg);
  assert.equal(cfg.profiles[0].hasApiKey, true);
  assert.ok(!JSON.stringify(cfg).includes('sk-plain-secret'), '回读不得回显明文');

  await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      activeProfileId: 'p-main',
      profiles: [
        {
          id: 'p-main',
          name: 'Main',
          provider: 'custom',
          apiUrl,
          apiKey: '',
          models: ['fake-a', 'fake-b'],
          enabledModels: ['fake-b'],
          model: 'fake-b',
        },
      ],
    }),
  });
  const row2 = db
    .prepare(
      "SELECT api_key_encrypted, model FROM llm_profiles WHERE user_id=(SELECT id FROM users WHERE email='t2@e.com') AND id='p-main'"
    )
    .get() as { api_key_encrypted: string; model: string };
  assert.equal(row2.api_key_encrypted, row.api_key_encrypted, '留空应保留旧 Key');
  assert.equal(row2.model, 'fake-b');

  const clr = await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      activeProfileId: 'p-main',
      profiles: [
        {
          id: 'p-main',
          name: 'Main',
          provider: 'custom',
          apiUrl,
          apiKey: '',
          clearApiKey: true,
          models: ['fake-b'],
          enabledModels: ['fake-b'],
          model: 'fake-b',
        },
      ],
    }),
  });
  assert.equal(clr.status, 200);
  const row3 = db
    .prepare(
      "SELECT api_key_encrypted FROM llm_profiles WHERE user_id=(SELECT id FROM users WHERE email='t2@e.com') AND id='p-main'"
    )
    .get() as { api_key_encrypted: string };
  assert.equal(row3.api_key_encrypted, '', 'clearApiKey 应清空密文');
  const cgAfter = await fetch(`${base}/llm/profiles`, { headers: { Cookie: cookie } });
  assert.equal((await asJson<{ profiles: Array<{ hasApiKey: boolean }> }>(cgAfter)).profiles[0].hasApiKey, false);
});

test('启动迁移：旧表 llm_configs 自动幂等迁入 llm_profiles', async () => {
  const su = await fetch(`${base}/auths/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 'legacy', email: 'legacy@e.com', password: 'secret1' }),
  });
  const cookie = cookieOf(su);
  const { db, migrateLegacyLlmConfigs } = await import('../src/db.js');
  const { encrypt } = await import('../src/crypto.js');
  const user = db.prepare("SELECT id FROM users WHERE email='legacy@e.com'").get() as { id: string };
  db.exec(`
    CREATE TABLE IF NOT EXISTS llm_configs (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
      provider TEXT NOT NULL DEFAULT 'custom',
      api_url TEXT NOT NULL DEFAULT '',
      api_key_encrypted TEXT NOT NULL DEFAULT '',
      model TEXT NOT NULL DEFAULT '',
      updated_at TEXT NOT NULL
    )
  `);
  db.prepare(
    `INSERT OR REPLACE INTO llm_configs (user_id, provider, api_url, api_key_encrypted, model, updated_at)
     VALUES (?, 'anthropic', 'https://api.anthropic.com/v1', ?, 'claude-test', '2025-12-01T00:00:00.000Z')`
  ).run(user.id, encrypt('sk-legacy-1234'));

  assert.equal(migrateLegacyLlmConfigs(), 1);
  assert.equal(migrateLegacyLlmConfigs(), 0, '重复迁移应幂等');

  const res = await fetch(`${base}/llm/profiles`, { headers: { Cookie: cookie } });
  const data = await asJson<{
    activeProfileId: string;
    profiles: Array<{ provider: string; model: string; hasApiKey: boolean; apiKeyMask: string }>;
  }>(res);
  assert.equal(data.activeProfileId, 'default');
  assert.equal(data.profiles.length, 1);
  assert.equal(data.profiles[0].provider, 'anthropic');
  assert.equal(data.profiles[0].model, 'claude-test');
  assert.equal(data.profiles[0].hasApiKey, true);
  assert.equal(data.profiles[0].apiKeyMask, '••••1234');
});

test('模型列表：GET 用已存配置，POST /models/test 用临时参数（密钥在 body）', async () => {
  const su = await fetch(`${base}/auths/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 't', email: 't3@e.com', password: 'secret1' }),
  });
  const cookie = cookieOf(su);
  const apiUrl = `http://localhost:${fakeUpstreamPort}/v1`;

  const t = await fetch(`${base}/llm/models/test`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({ apiUrl, apiKey: 'sk-x' }),
  });
  assert.equal(t.status, 200);
  assert.deepEqual(
    (await asJson<{ data: Array<{ id: string }> }>(t)).data.map((m) => m.id),
    ['fake-a', 'fake-b']
  );

  await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      activeProfileId: 'p-list',
      profiles: [
        {
          id: 'p-list',
          name: 'List',
          provider: 'custom',
          apiUrl,
          apiKey: 'sk-x',
          models: ['fake-a'],
          enabledModels: ['fake-a'],
          model: 'fake-a',
        },
      ],
    }),
  });
  const ms = await fetch(`${base}/llm/models`, { headers: { Cookie: cookie } });
  assert.equal(ms.status, 200);
  assert.equal((await asJson<{ data: Array<{ id: string }> }>(ms)).data.length, 2);
  const cleared = await fetch(`${base}/llm/models/test`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({ apiUrl, profileId: 'p-list', clearApiKey: true }),
  });
  assert.equal(cleared.status, 200);
  assert.equal(lastUpstreamHeaders?.authorization, undefined);
});

test('上游 401 与站内会话过期分开处理，覆盖模型列表、连接测试和对话', async () => {
  const su = await fetch(`${base}/auths/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 'proxy', email: 'proxy@e.com', password: 'secret1' }),
  });
  const headers = { ...json, Cookie: cookieOf(su) };
  const apiUrl = `http://localhost:${fakeUpstreamPort}/unauthorized/v1`;
  const apiKey = 'sk-test-auth-12345678';
  const profileId = 'bad-key';
  const saved = await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers,
    body: JSON.stringify({ profiles: [{ id: profileId, model: 'm', apiUrl, apiKey }] }),
  });
  assert.equal(saved.status, 200);
  for (const [reqPath, body] of [
    ['/models', undefined],
    ['/models/test', { apiUrl, profileId }],
    ['/models/test', { apiUrl, profileId, model: 'm' }],
    ['/chat/completions', { profileId, messages: [{ role: 'user', content: 'hi' }] }],
  ] as const) {
    const result = await fetch(`${base}/llm${reqPath}`, {
      method: body ? 'POST' : 'GET',
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(result.status, 502, reqPath);
    const error = await asJson<{ code: string; upstreamStatus: number; message: string }>(result);
    assert.equal(error.code, 'UPSTREAM_AUTH_FAILED');
    assert.equal(error.upstreamStatus, 401);
    assert.ok(!error.message.includes(apiKey));
    assert.ok(error.message.includes('[REDACTED]'));
  }
  assert.equal((await fetch(`${base}/auths/me`, { headers })).status, 200);
});

test('对话代理：正常流式透传；上游中断时补发错误块与 [DONE]', async () => {
  const su = await fetch(`${base}/auths/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 't', email: 't4@e.com', password: 'secret1' }),
  });
  const cookie = cookieOf(su);
  await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      activeProfileId: 'p-chat',
      profiles: [
        {
          id: 'p-chat',
          name: 'Chat',
          provider: 'custom',
          apiUrl: `http://localhost:${fakeUpstreamPort}/v1`,
          apiKey: 'sk-x',
          models: ['fake-a'],
          enabledModels: ['fake-a'],
          model: 'fake-a',
        },
      ],
    }),
  });
  const ask = () =>
    fetch(`${base}/llm/chat/completions`, {
      method: 'POST',
      headers: { ...json, Cookie: cookie },
      body: JSON.stringify({ model: 'fake-a', messages: [{ role: 'user', content: 'hi' }] }),
    });

  upstreamMode = 'ok';
  let raw = await readAll(await ask());
  assert.ok(raw.includes('你好，') && raw.includes('世界'), '内容透传');
  assert.ok(raw.includes('data: [DONE]'), '正常收尾');
  assert.ok(!raw.includes('sk-x'), '流内不得出现密钥');

  upstreamMode = 'die';
  raw = await readAll(await ask());
  assert.ok(raw.includes('你好，'), '已收内容保留');
  assert.ok(raw.includes('上游连接中断'), '补发错误块');
  assert.ok(raw.includes('data: [DONE]'), '补发 [DONE]');

  const apiUrl = `http://localhost:${fakeUpstreamPort}/v1`;
  const probe = await fetch(`${base}/llm/models/test`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({ apiUrl, apiKey: 'sk-x', model: 'gpt-strict-completion' }),
  });
  assert.equal(probe.status, 200);
  assert.equal((await asJson<{ modelOk: boolean }>(probe)).modelOk, true);

  const health = await fetch(`${base.replace('/api/v1', '')}/api/v1/health`);
  assert.equal((await asJson<{ ok: boolean }>(health)).ok, true, '服务进程仍存活');
});

test('多服务商 Profiles 与 Anthropic 原生代理', async () => {
  const su = await fetch(`${base}/auths/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 't5', email: 't5@e.com', password: 'secret1' }),
  });
  const cookie = cookieOf(su);
  const apiUrl = `http://localhost:${fakeUpstreamPort}/v1`;

  const saveRes = await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      activeProfileId: 'p-claude',
      profiles: [
        {
          id: 'p-openai',
          name: 'OpenAI',
          provider: 'custom',
          apiUrl,
          apiKey: 'sk-openai-1234',
          models: ['fake-a'],
          enabledModels: ['fake-a'],
          model: 'fake-a',
        },
        {
          id: 'p-claude',
          name: 'Anthropic',
          provider: 'anthropic',
          apiUrl,
          apiKey: 'sk-ant-9876',
          models: ['claude-sonnet-4-5'],
          enabledModels: ['claude-sonnet-4-5'],
          model: 'claude-sonnet-4-5',
        },
      ],
    }),
  });
  assert.equal(saveRes.status, 200);

  const getRes = await fetch(`${base}/llm/profiles`, { headers: { Cookie: cookie } });
  assert.equal(getRes.status, 200);
  const got = await asJson<{
    activeProfileId: string;
    profiles: Array<{ hasApiKey: boolean; apiKeyMask: string }>;
  }>(getRes);
  assert.equal(got.activeProfileId, 'p-claude');
  assert.equal(got.profiles.length, 2);
  assert.equal(got.profiles[0].apiKeyMask, '••••1234');
  assert.equal(got.profiles[1].apiKeyMask, '••••9876');
  assert.ok(!JSON.stringify(got).includes('sk-ant-9876'));

  await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      activeProfileId: 'p-claude',
      profiles: [
        {
          id: 'p-openai',
          name: 'OpenAI',
          provider: 'custom',
          apiUrl,
          apiKey: '',
          clearApiKey: true,
          models: ['fake-a'],
          enabledModels: ['fake-a'],
          model: 'fake-a',
        },
        {
          id: 'p-claude',
          name: 'Anthropic',
          provider: 'anthropic',
          apiUrl,
          apiKey: '',
          models: ['claude-sonnet-4-5'],
          enabledModels: ['claude-sonnet-4-5'],
          model: 'claude-sonnet-4-5',
        },
      ],
    }),
  });
  const afterRes = await asJson<{ profiles: Array<{ hasApiKey: boolean }> }>(
    await fetch(`${base}/llm/profiles`, { headers: { Cookie: cookie } })
  );
  assert.equal(afterRes.profiles[0].hasApiKey, false);
  assert.equal(afterRes.profiles[1].hasApiKey, true);

  upstreamMode = 'ok';
  const streamRes = await fetch(`${base}/llm/chat/completions`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      profileId: 'p-claude',
      model: 'claude-sonnet-4-5',
      think: true,
      messages: [
        { role: 'system', content: 'Be brief' },
        { role: 'user', content: 'hi' },
        { role: 'user', content: 'again' },
      ],
    }),
  });
  const raw = await readAll(streamRes);
  assert.ok(raw.includes('想一想'));
  assert.ok(raw.includes('Claude 回复'));
  assert.ok(raw.includes('"prompt_tokens":12'));
  assert.ok(raw.includes('"completion_tokens":7'));
  assert.ok(raw.includes('data: [DONE]'));
  const antMsgs = lastAnthropicBody?.messages as Array<{ content: string }> | undefined;
  assert.equal(antMsgs?.length, 1);
  assert.equal(antMsgs?.[0]?.content, 'hi\n\nagain');

  await fetch(`${base}/llm/chat/completions`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      profileId: 'p-claude',
      model: 'claude-sonnet-4-5',
      think: false,
      options: { temperature: 0.4, topP: 0.9 },
      messages: [{ role: 'user', content: 'hi' }],
    }),
  }).then(readAll);
  assert.equal(lastAnthropicBody?.temperature, 0.4);
  assert.equal(lastAnthropicBody?.top_p, undefined);

  const openaiRes = await fetch(`${base}/llm/chat/completions`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      profileId: 'p-openai',
      model: 'fake-a',
      messages: [{ role: 'user', content: 'hi' }],
    }),
  });
  const rawOpenai = await readAll(openaiRes);
  assert.ok(rawOpenai.includes('你好，'));

  await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      activeProfileId: 'p-ollama',
      profiles: [
        {
          id: 'p-ollama',
          name: 'Ollama',
          provider: 'ollama',
          apiUrl,
          models: ['qwen3'],
          enabledModels: ['qwen3'],
          model: 'qwen3',
        },
      ],
    }),
  });
  const ollamaRes = await fetch(`${base}/llm/chat/completions`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      profileId: 'p-ollama',
      model: 'qwen3',
      think: true,
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: '看图' },
            { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJDRA==' } },
          ],
        },
      ],
    }),
  });
  const rawOllama = await readAll(ollamaRes);
  const olMsgs = lastOllamaBody?.messages as Array<{ content: string; images?: string[] }> | undefined;
  assert.equal(olMsgs?.[0]?.content, '看图');
  assert.deepEqual(olMsgs?.[0]?.images, ['QUJDRA==']);
  assert.ok(rawOllama.includes('ollama想'));
  assert.ok(rawOllama.includes('Ollama回复'));
  assert.ok(rawOllama.includes('"prompt_tokens":15'));
  assert.ok(rawOllama.includes('"completion_tokens":9'));
  assert.ok(rawOllama.includes('data: [DONE]'));
});

test('云端会话 CRUD、全文搜索、JSON 导入与账号隔离', async () => {
  const suA = await fetch(`${base}/auths/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 'ua', email: 'ua@e.com', password: 'secret1' }),
  });
  const cookieA = cookieOf(suA);

  const suB = await fetch(`${base}/auths/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 'ub', email: 'ub@e.com', password: 'secret1' }),
  });
  const cookieB = cookieOf(suB);

  const created = await asJson<{ session: { id: string; systemPrompt: string } }>(
    await fetch(`${base}/chats`, {
      method: 'POST',
      headers: { ...json, Cookie: cookieA },
      body: JSON.stringify({ title: '云端对话', model: 'gpt-5', systemPrompt: '只说要点' }),
    })
  );
  const sid = created.session.id;
  assert.equal(created.session.systemPrompt, '只说要点');

  await fetch(`${base}/chats/${sid}/messages`, {
    method: 'POST',
    headers: { ...json, Cookie: cookieA },
    body: JSON.stringify({
      message: { id: 'm1', isUser: true, text: '关于量子纠缠的问题', timestamp: '2025-12-01T00:00:00.000Z' },
    }),
  });
  await fetch(`${base}/chats/${sid}/messages`, {
    method: 'POST',
    headers: { ...json, Cookie: cookieA },
    body: JSON.stringify({
      message: {
        id: 'm2',
        isUser: false,
        text: '这里有一段关于贝尔不等式的详细解释',
        usage: { promptTokens: 10, completionTokens: 20, totalTokens: 30 },
        timestamp: '2025-12-01T00:00:01.000Z',
      },
    }),
  });

  const bRead = await fetch(`${base}/chats/${sid}`, { headers: { Cookie: cookieB } });
  assert.equal(bRead.status, 404);

  const searched = await asJson<{ sessions: Array<{ matchSnippet: string }> }>(
    await fetch(`${base}/chats/search?q=${encodeURIComponent('贝尔不等式')}`, {
      headers: { Cookie: cookieA },
    })
  );
  assert.equal(searched.sessions.length, 1);
  assert.ok(searched.sessions[0].matchSnippet.includes('贝尔不等式'));

  const imp = await asJson<{ importedSessions: number; importedMessages: number }>(
    await fetch(`${base}/chats/import`, {
      method: 'POST',
      headers: { ...json, Cookie: cookieA },
      body: JSON.stringify({
        sessions: [
          {
            id: sid,
            title: '导入会话',
            model: 'gpt-5-mini',
            messages: [{ id: 'm1', isUser: true, text: '导入消息正文' }],
          },
        ],
      }),
    })
  );
  assert.equal(imp.importedSessions, 1);
  assert.equal(imp.importedMessages, 1);

  const listA = await asJson<{ sessions: unknown[] }>(
    await fetch(`${base}/chats`, { headers: { Cookie: cookieA } })
  );
  assert.equal(listA.sessions.length, 2);
});

test('大体积备份导入/带图消息/LLM 代理放行，auth 保持 100kb 限制，编辑分叉原子事务', async () => {
  const su = await fetch(`${base}/auths/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 'big', email: 'big@e.com', password: 'secret1' }),
  });
  const cookie = cookieOf(su);
  const apiUrl = `http://localhost:${fakeUpstreamPort}/v1`;

  await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      activeProfileId: 'p1',
      profiles: [
        {
          id: 'p1',
          name: 'OpenAI',
          provider: 'custom',
          apiUrl,
          apiKey: 'sk-test',
          models: ['fake-a'],
          enabledModels: ['fake-a'],
          model: 'fake-a',
        },
      ],
    }),
  });

  const bigAuthPayload = 'x'.repeat(160 * 1024);
  const authRes = await fetch(`${base}/auths/signin`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ email: 'big@e.com', password: bigAuthPayload }),
  });
  assert.equal(authRes.status, 413);
  const authErr = await asJson<{ message: string }>(authRes);
  assert.ok(authErr.message);

  const bigText = 'a'.repeat(180 * 1024);
  const impRes = await fetch(`${base}/chats/import`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      sessions: [{ title: '大备份', messages: [{ isUser: true, text: bigText }] }],
    }),
  });
  assert.equal(impRes.status, 200);
  assert.equal((await asJson<{ importedMessages: number }>(impRes)).importedMessages, 1);

  const created = await asJson<{ session: { id: string } }>(
    await fetch(`${base}/chats`, {
      method: 'POST',
      headers: { ...json, Cookie: cookie },
      body: JSON.stringify({ title: '大图与事务测试' }),
    })
  );
  const sid = created.session.id;

  const bigImageUrl = `data:image/png;base64,${'A'.repeat(160 * 1024)}`;
  const saveBigMsgRes = await fetch(`${base}/chats/${sid}/messages`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      message: {
        id: 'msg-big',
        isUser: true,
        text: '看这张大图',
        images: [{ name: 'big.png', dataUrl: bigImageUrl }],
        timestamp: '2025-12-01T00:00:00.000Z',
      },
    }),
  });
  assert.equal(saveBigMsgRes.status, 200);

  upstreamMode = 'ok';
  const llmBigRes = await fetch(`${base}/llm/chat/completions`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      profileId: 'p1',
      model: 'fake-a',
      messages: [{ role: 'user', content: bigText }],
    }),
  });
  assert.equal(llmBigRes.status, 200);
  assert.ok((await readAll(llmBigRes)).includes('data: [DONE]'));

  for (const m of [
    { id: 'e2', isUser: false, text: 'reply 1', timestamp: '2025-12-01T00:00:01.000Z' },
    { id: 'e3', isUser: true, text: 'follow up', timestamp: '2025-12-01T00:00:02.000Z' },
  ]) {
    await fetch(`${base}/chats/${sid}/messages`, {
      method: 'POST',
      headers: { ...json, Cookie: cookie },
      body: JSON.stringify({ message: m }),
    });
  }

  const badEdit = await fetch(`${base}/chats/${sid}/messages/msg-big/edit-truncate`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({ message: { isUser: true, text: 'should fail' }, deleteIds: 'not-array' }),
  });
  assert.equal(badEdit.status, 400);

  const beforeMsgs = await asJson<{ messages: unknown[] }>(
    await fetch(`${base}/chats/${sid}/messages?all=true`, { headers: { Cookie: cookie } })
  );
  assert.equal(beforeMsgs.messages.length, 3);

  const goodEdit = await fetch(`${base}/chats/${sid}/messages/msg-big/edit-truncate`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      message: { isUser: true, text: '编辑后的提问', timestamp: '2025-12-01T00:00:00.000Z' },
      deleteIds: ['e2', 'e3'],
    }),
  });
  assert.equal(goodEdit.status, 200);

  const afterMsgs = await asJson<{ messages: Array<{ id: string; text: string }> }>(
    await fetch(`${base}/chats/${sid}/messages?all=true`, { headers: { Cookie: cookie } })
  );
  assert.equal(afterMsgs.messages.length, 1);
  assert.equal(afterMsgs.messages[0].id, 'msg-big');
  assert.equal(afterMsgs.messages[0].text, '编辑后的提问');
});

test('compat 持久化与对话流式代理 HTTP 400 自适应重试', async () => {
  const su = await fetch(`${base}/auths/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 'compat', email: 'compat@e.com', password: 'secret1' }),
  });
  const cookie = cookieOf(su);
  const apiUrl = `http://localhost:${fakeUpstreamPort}/v1`;

  const saveRes = await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      activeProfileId: 'p-compat',
      profiles: [
        {
          id: 'p-compat',
          name: 'StrictGateway',
          provider: 'custom',
          apiUrl,
          apiKey: 'sk-compat',
          models: ['strict-stream-model'],
          enabledModels: ['strict-stream-model'],
          model: 'strict-stream-model',
          compat: { streamUsage: true, thinkingFormat: 'auto', tokenLimitParam: 'max_tokens' },
        },
      ],
    }),
  });
  assert.equal(saveRes.status, 200);

  const got = await asJson<{ profiles: Array<{ compat: JsonRecord }> }>(
    await fetch(`${base}/llm/profiles`, { headers: { Cookie: cookie } })
  );
  assert.deepEqual(got.profiles[0].compat, { streamUsage: true, tokenLimitParam: 'max_tokens' });

  upstreamMode = 'ok';
  const streamRes = await fetch(`${base}/llm/chat/completions`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      profileId: 'p-compat',
      model: 'strict-stream-model',
      options: { maxTokens: 256 },
      messages: [{ role: 'user', content: 'hi' }],
    }),
  });
  assert.equal(streamRes.status, 200);
  const raw = await readAll(streamRes);
  assert.ok(raw.includes('你好，') && raw.includes('data: [DONE]'));
});

test('自定义鉴权头、额外请求头过滤与 URL 查询参数保留', async () => {
  const su = await fetch(`${base}/auths/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 'hdr', email: 'hdr@e.com', password: 'secret1' }),
  });
  const cookie = cookieOf(su);
  const azureLikeUrl = `http://localhost:${fakeUpstreamPort}/openai/deployments/demo?api-version=2024-10-21`;

  await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      activeProfileId: 'p-azure',
      profiles: [
        {
          id: 'p-azure',
          name: 'AzureGateway',
          provider: 'custom',
          apiUrl: azureLikeUrl,
          apiKey: 'az-secret-9999',
          models: ['gpt-4o'],
          enabledModels: ['gpt-4o'],
          model: 'gpt-4o',
          compat: {
            authType: 'api-key',
            extraHeaders: {
              'X-Tenant': 'acme',
              'HTTP-Referer': 'https://chat.example',
              Cookie: 'should-be-dropped',
            },
          },
        },
        {
          id: 'p-custom-hdr',
          name: 'CustomHeaderGateway',
          provider: 'custom',
          apiUrl: `http://localhost:${fakeUpstreamPort}/v1`,
          apiKey: 'gw-token-8888',
          models: ['fake-a'],
          enabledModels: ['fake-a'],
          model: 'fake-a',
          compat: {
            authType: 'custom',
            authHeader: 'X-Gateway-Token',
          },
        },
      ],
    }),
  });

  const got = await asJson<{ profiles: Array<{ compat: JsonRecord }> }>(
    await fetch(`${base}/llm/profiles`, { headers: { Cookie: cookie } })
  );
  assert.deepEqual(got.profiles[0].compat, {
    authType: 'api-key',
    extraHeaders: { 'X-Tenant': 'acme', 'HTTP-Referer': 'https://chat.example' },
  });
  assert.ok(!JSON.stringify(got).includes('az-secret-9999'));

  upstreamMode = 'ok';
  const azureRes = await fetch(`${base}/llm/chat/completions`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      profileId: 'p-azure',
      model: 'gpt-4o',
      messages: [{ role: 'user', content: 'hi' }],
    }),
  });
  await readAll(azureRes);
  assert.equal(lastUpstreamUrl, '/openai/deployments/demo/chat/completions?api-version=2024-10-21');
  assert.equal(lastUpstreamHeaders?.['api-key'], 'az-secret-9999');
  assert.equal(lastUpstreamHeaders?.authorization, undefined);
  assert.equal(lastUpstreamHeaders?.['x-tenant'], 'acme');
  assert.equal(lastUpstreamHeaders?.['http-referer'], 'https://chat.example');
  assert.equal(lastUpstreamHeaders?.cookie, undefined);

  const customRes = await fetch(`${base}/llm/chat/completions`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      profileId: 'p-custom-hdr',
      model: 'fake-a',
      messages: [{ role: 'user', content: 'hi' }],
    }),
  });
  await readAll(customRes);
  assert.equal(lastUpstreamHeaders?.['x-gateway-token'], 'gw-token-8888');
  assert.equal(lastUpstreamHeaders?.authorization, undefined);
});

test('安全加固：跨源测试拒绝复用旧密钥、错误回显脱敏、响应头与参数类型校验', async () => {
  const health = await fetch(`${base}/health`);
  assert.equal(health.headers.get('x-powered-by'), null);
  assert.equal(health.headers.get('permissions-policy'), 'camera=(), microphone=(), geolocation=()');
  assert.equal(health.headers.get('cross-origin-opener-policy'), 'same-origin');

  const badAuth = await fetch(`${base}/auths/signin`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ email: { bad: true }, password: 123 }),
  });
  assert.equal(badAuth.status, 400);

  const badEmail = await fetch(`${base}/auths/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 'u', email: 'not-an-email', password: 'secret1' }),
  });
  assert.equal(badEmail.status, 400);

  const su = await fetch(`${base}/auths/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 'sec', email: 'sec@e.com', password: 'secret1' }),
  });
  const cookie = cookieOf(su);

  await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      activeProfileId: 'p-sec',
      profiles: [
        {
          id: 'p-sec',
          name: 'Sec',
          provider: 'custom',
          apiUrl: `http://localhost:${fakeUpstreamPort}/v1`,
          apiKey: 'sk-leak-test-9876543210',
          models: ['echo-secret-error'],
          enabledModels: ['echo-secret-error'],
          model: 'echo-secret-error',
        },
      ],
    }),
  });

  const exfilAttempt = await fetch(`${base}/llm/models/test`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      profileId: 'p-sec',
      apiUrl: 'https://api.openai.com/v1',
      apiKey: '',
    }),
  });
  assert.equal(exfilAttempt.status, 400);

  const profileExfilAttempt = await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      activeProfileId: 'p-sec',
      profiles: [
        {
          id: 'p-sec',
          name: 'Sec',
          provider: 'custom',
          apiUrl: 'https://evil.example.com/v1',
          apiKey: '',
          models: ['m1'],
          enabledModels: ['m1'],
          model: 'm1',
        },
      ],
    }),
  });
  assert.equal(profileExfilAttempt.status, 400);

  const missingModelRes = await fetch(`${base}/llm/models?profileId=does-not-exist`, {
    headers: { Cookie: cookie },
  });
  assert.equal(missingModelRes.status, 404);

  const missingChatRes = await fetch(`${base}/llm/chat/completions`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      profileId: 'does-not-exist',
      model: 'm1',
      messages: [{ role: 'user', content: 'hi' }],
    }),
  });
  assert.equal(missingChatRes.status, 404);

  const errRes = await fetch(`${base}/llm/chat/completions`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      profileId: 'p-sec',
      model: 'echo-secret-error',
      messages: [{ role: 'user', content: 'hi' }],
    }),
  });
  assert.equal(errRes.status, 502);
  const errJson = await asJson<{ code: string; message: string }>(errRes);
  assert.equal(errJson.code, 'UPSTREAM_AUTH_FAILED');
  assert.ok(!errJson.message.includes('sk-leak-test-9876543210'));
  assert.ok(errJson.message.includes('[REDACTED]'));

  const created = await asJson<{ session: { id: string } }>(
    await fetch(`${base}/chats`, {
      method: 'POST',
      headers: { ...json, Cookie: cookie },
      body: JSON.stringify({ title: '压缩测试', model: 'm1' }),
    })
  );
  const sid = created.session.id;
  const boundary = await fetch(`${base}/chats/${sid}/messages`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({ message: { id: 'm-4', text: '方案 B' } }),
  });
  assert.equal(boundary.status, 200);

  const patched = await fetch(`${base}/chats/${sid}`, {
    method: 'PATCH',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      contextSummary: '- 用户确认采用方案 B',
      compressedUntilId: 'm-4',
      compressedCount: 4,
    }),
  });
  assert.equal(patched.status, 200);
  const patchedBody = await asJson<{
    session: { contextSummary: string; compressedUntilId: string; compressedCount: number };
  }>(patched);
  assert.equal(patchedBody.session.contextSummary, '- 用户确认采用方案 B');
  assert.equal(patchedBody.session.compressedUntilId, 'm-4');
  assert.equal(patchedBody.session.compressedCount, 4);

  const nonStringPatch = await fetch(`${base}/chats/${sid}`, {
    method: 'PATCH',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({ title: 999, contextSummary: { bad: true }, compressedCount: -5 }),
  });
  assert.equal(nonStringPatch.status, 200);
  const safeBody = await asJson<{
    session: { title: string; contextSummary: string; compressedCount: number };
  }>(nonStringPatch);
  assert.equal(safeBody.session.title, '压缩测试');
  assert.equal(safeBody.session.contextSummary, '- 用户确认采用方案 B');
  assert.equal(safeBody.session.compressedCount, 4);

  const imported1 = await fetch(`${base}/chats/import`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      sessions: [
        {
          id: 'imp-s1',
          title: '导入压缩会话',
          contextSummary: '- 要点 1',
          compressedUntilId: 'imp-m1',
          compressedCount: 1,
          messages: [
            { id: 'imp-m1', isUser: true, text: 'hello' },
            { id: 'imp-m2', isUser: false, text: 'world' },
          ],
        },
        {
          id: 'imp-s2',
          title: '坏边界会话',
          contextSummary: '- 孤立摘要',
          compressedUntilId: 'nonexistent-msg',
          compressedCount: 2,
          messages: [{ id: 'imp-m3', isUser: true, text: 'hi' }],
        },
      ],
    }),
  });
  assert.equal(imported1.status, 200);

  const imported2 = await fetch(`${base}/chats/import`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      sessions: [
        {
          id: 'imp-s1',
          title: '重复导入压缩会话',
          contextSummary: '- 要点 1',
          compressedUntilId: 'imp-m1',
          compressedCount: 1,
          messages: [
            { id: 'imp-m1', isUser: true, text: 'hello' },
            { id: 'imp-m2', isUser: false, text: 'world' },
          ],
        },
      ],
    }),
  });
  assert.equal(imported2.status, 200);

  interface SessionSummary {
    id: string;
    title: string;
    compressedUntilId: string;
    contextSummary: string;
  }
  const allSessions = (
    await asJson<{ sessions: SessionSummary[] }>(
      await fetch(`${base}/chats`, { headers: { Cookie: cookie } })
    )
  ).sessions;
  const dupSession = allSessions.find((s) => s.title === '重复导入压缩会话');
  assert.ok(dupSession);
  assert.notEqual(dupSession.compressedUntilId, 'imp-m1');
  const dupMsgs = (
    await asJson<{ messages: Array<{ id: string }> }>(
      await fetch(`${base}/chats/${dupSession.id}/messages?all=true`, { headers: { Cookie: cookie } })
    )
  ).messages;
  assert.ok(dupMsgs.some((m) => m.id === dupSession.compressedUntilId));

  const badBoundarySession = allSessions.find((s) => s.title === '坏边界会话')!;
  assert.equal(badBoundarySession.compressedUntilId, '');
  assert.equal(badBoundarySession.contextSummary, '');

  const su2 = await fetch(`${base}/auths/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 'sec2', email: 'sec2@e.com', password: 'secret1' }),
  });
  const cookie2 = cookieOf(su2);
  const u2Chat = await asJson<{ session: { id: string } }>(
    await fetch(`${base}/chats`, {
      method: 'POST',
      headers: { ...json, Cookie: cookie2 },
      body: JSON.stringify({ title: 'u2', model: 'm1' }),
    })
  );
  const collisionRes = await fetch(`${base}/chats/${u2Chat.session.id}/messages`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie2 },
    body: JSON.stringify({
      message: { id: 'imp-m1', isUser: true, text: 'collision' },
    }),
  });
  assert.equal(collisionRes.status, 409);

  const deltaLeakRes = await fetch(`${base}/llm/chat/completions`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      profileId: 'p-sec',
      model: 'echo-secret-in-delta',
      messages: [{ role: 'user', content: 'hi' }],
    }),
  });
  assert.equal(deltaLeakRes.status, 200);
  const deltaLeakRaw = await readAll(deltaLeakRes);
  assert.ok(!deltaLeakRaw.includes('sk-leak-test-9876543210'), '普通 SSE 行不得回显明文 apiKey');
  assert.ok(!deltaLeakRaw.includes('sk-other-secret-999999'), 'event: error 块中无 "error" 键的数据行也必须脱敏');
  assert.ok(deltaLeakRaw.includes('[REDACTED]'));
  assert.ok(deltaLeakRaw.includes('normal line'));
  assert.equal(streamText(deltaLeakRaw), 'echoed [REDACTED] oknormal line and [REDACTED] works');
  assert.match(streamFrames(deltaLeakRaw).at(-1)?.error?.message || '', /upstream failed/);
  assert.equal(deltaLeakRaw.match(/data: \[DONE\]/g)?.length, 1);
  assert.ok(!deltaLeakRaw.includes('should-not-emit'));

  const dupProfileRes = await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      activeProfileId: 'dup-id',
      profiles: [
        { id: 'dup-id', name: 'A', provider: 'custom', apiUrl: `http://localhost:${fakeUpstreamPort}/v1`, model: 'm1' },
        { id: ' dup-id ', name: 'B', provider: 'custom', apiUrl: `http://localhost:${fakeUpstreamPort}/v1`, model: 'm2' },
      ],
    }),
  });
  assert.equal(dupProfileRes.status, 400);

  const implicitDupRes = await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      activeProfileId: 'profile-1',
      profiles: [
        { name: 'Implicit', provider: 'custom', apiUrl: `http://localhost:${fakeUpstreamPort}/v1`, model: 'm1' },
        { id: 'profile-1', name: 'Explicit', provider: 'custom', apiUrl: `http://localhost:${fakeUpstreamPort}/v1`, model: 'm2' },
      ],
    }),
  });
  assert.equal(implicitDupRes.status, 400);

  const ollamaSave = await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      activeProfileId: 'p-ol-err',
      profiles: [
        {
          id: 'p-ol-err',
          name: 'OllamaErr',
          provider: 'ollama',
          apiUrl: `http://localhost:${fakeUpstreamPort}`,
          apiKey: 'sk-ollama-secret-998877',
          models: ['ollama-stream-error'],
          enabledModels: ['ollama-stream-error'],
          model: 'ollama-stream-error',
        },
      ],
    }),
  });
  assert.equal(ollamaSave.status, 200);
  const olErrRes = await fetch(`${base}/llm/chat/completions`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      profileId: 'p-ol-err',
      model: 'ollama-stream-error',
      messages: [{ role: 'user', content: 'hi' }],
    }),
  });
  assert.equal(olErrRes.status, 200);
  const olErrRaw = await readAll(olErrRes);
  assert.ok(olErrRaw.includes('"error"'), 'Ollama chunk.error 应转为 SSE error 事件');
  assert.ok(!olErrRaw.includes('sk-ollama-secret-998877'), 'Ollama SSE error 必须脱敏密钥');
  assert.ok(olErrRaw.includes('[REDACTED]'));
  assert.ok(olErrRaw.includes('data: [DONE]'));
  assert.ok(!olErrRaw.includes('should-not-emit'), '遇到 chunk.error 后不得继续输出后续内容');

  const multiSave = await fetch(`${base}/llm/profiles`, {
    method: 'PUT',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      activeProfileId: 'p-ol-err',
      profiles: [
        {
          id: 'p-ol-err',
          name: 'OllamaErr',
          provider: 'ollama',
          apiUrl: `http://localhost:${fakeUpstreamPort}`,
          apiKey: 'sk-ollama-secret-998877',
          models: ['ollama-echo-secret'],
          enabledModels: ['ollama-echo-secret'],
          model: 'ollama-echo-secret',
        },
        {
          id: 'p-ant-sec',
          name: 'AntSec',
          provider: 'anthropic',
          apiUrl: `http://localhost:${fakeUpstreamPort}/v1`,
          apiKey: 'sk-ant-secret-445566',
          models: ['anthropic-stream-error', 'anthropic-echo-secret'],
          enabledModels: ['anthropic-stream-error', 'anthropic-echo-secret'],
          model: 'anthropic-stream-error',
        },
        {
          id: { bad: true },
          name: 'ObjId1',
          provider: 'custom',
          apiUrl: `http://localhost:${fakeUpstreamPort}/v1`,
          models: ['m1'],
          enabledModels: ['m1'],
          model: 'm1',
        },
        {
          id: { bad: true },
          name: 'ObjId2',
          provider: 'custom',
          apiUrl: `http://localhost:${fakeUpstreamPort}/v1`,
          models: ['m2'],
          enabledModels: ['m2'],
          model: 'm2',
        },
      ],
    }),
  });
  assert.equal(multiSave.status, 200);

  const olEchoRes = await fetch(`${base}/llm/chat/completions`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      profileId: 'p-ol-err',
      model: 'ollama-echo-secret',
      messages: [{ role: 'user', content: 'hi' }],
    }),
  });
  const olEchoRaw = await readAll(olEchoRes);
  assert.equal(streamText(olEchoRaw, 'reasoning'), '[REDACTED]');
  assert.ok(!olEchoRaw.includes('sk-ollama-secret-998877'));
  assert.ok(olEchoRaw.includes('[REDACTED]'));

  const antErrRes = await fetch(`${base}/llm/chat/completions`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      profileId: 'p-ant-sec',
      model: 'anthropic-stream-error',
      messages: [{ role: 'user', content: 'hi' }],
    }),
  });
  const antErrRaw = await readAll(antErrRes);
  assert.ok(antErrRaw.includes('ant boom'));
  assert.ok(!antErrRaw.includes('sk-ant-secret-445566'));
  assert.ok(antErrRaw.includes('data: [DONE]'));
  assert.ok(!antErrRaw.includes('ant-should-not-emit'));

  const antEchoRes = await fetch(`${base}/llm/chat/completions`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({
      profileId: 'p-ant-sec',
      model: 'anthropic-echo-secret',
      messages: [{ role: 'user', content: 'hi' }],
    }),
  });
  const antEchoRaw = await readAll(antEchoRes);
  assert.equal(streamText(antEchoRaw), 'split [REDACTED] leaked [REDACTED] ok');
  assert.ok(!antEchoRaw.includes('sk-ant-secret-445566'));
  assert.ok(antEchoRaw.includes('[REDACTED]'));
});

test('摘要仅接受当前版本和同会话边界，修改已压缩历史时与消息同步失效', async () => {
  const signup = await fetch(`${base}/auths/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 'history', email: 'summary@e.com', password: 'secret1' }),
  });
  const headers = { ...json, Cookie: cookieOf(signup) };
  const request = async <T = { session: Record<string, unknown> }>(
    reqPath: string,
    method = 'GET',
    body?: unknown,
    status = 200
  ): Promise<T> => {
    const response = await fetch(`${base}/chats${reqPath}`, {
      method,
      headers,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    assert.equal(response.status, status, `${method} ${reqPath}`);
    return (await response.json()) as T;
  };
  const create = async () => '/' + (await request<{ session: { id: string } }>('', 'POST', {})).session.id;
  const chat = await create();
  const other = await create();
  const read = async () =>
    (
      await request<{
        session: {
          contextRevision: number;
          contextSummary: string;
          compressedUntilId: string;
          compressedCount: number;
        };
      }>(chat)
    ).session;
  const save = (id: string, n: number, reqPath = chat) =>
    request(reqPath + '/messages', 'POST', {
      message: { id, text: 'turn ' + n, timestamp: new Date(n * 1000).toISOString() },
    });
  const summary = { contextSummary: 'A', compressedUntilId: 'rev-2', compressedCount: 2 };
  const patch = (body: unknown, status?: number) =>
    request<{ session: { contextRevision: number } }>(chat, 'PATCH', body, status);
  const initial = await read();
  assert.equal(typeof initial.contextRevision, 'number');
  await save('rev-1', 1);
  await save('rev-2', 2);
  await save('rev-3', 3);
  await save('other-boundary', 1, other);
  const otherState = await request(other, 'PATCH', { ...summary, compressedUntilId: 'other-boundary' });

  const revision = (await read()).contextRevision;
  assert.ok(revision > initial.contextRevision);
  await patch({ title: 'changed', pinned: true, touch: true });
  assert.equal((await read()).contextRevision, revision);
  for (const compressedUntilId of ['missing', 'other-boundary']) {
    await patch({ ...summary, compressedUntilId }, 409);
  }
  const { session } = await patch({ ...summary, expectedRevision: revision });
  assert.ok(session.contextRevision > revision);
  await patch({ contextSummary: '', expectedRevision: revision }, 409);
  await save('rev-3', 4);
  assert.equal((await read()).contextSummary, 'A');
  await patch({ ...summary, contextSummary: 'stale', expectedRevision: session.contextRevision }, 409);
  assert.equal((await read()).contextSummary, 'A');

  for (const change of [
    () => patch({ contextSummary: '' }),
    () => save('rev-1', 1),
    () => request(chat + '/messages/rev-1', 'DELETE'),
    () => request(chat + '/messages/bulk-delete', 'POST', { ids: ['rev-1', 'other-boundary'] }),
    () =>
      request(chat + '/messages/rev-1/edit-truncate', 'POST', {
        message: { text: 'edited' },
        deleteIds: ['rev-2', 'rev-3'],
      }),
  ]) {
    await save('rev-1', 1);
    const before = (await patch(summary)).session;
    await change();
    const after = await read();
    assert.ok(after.contextRevision > before.contextRevision);
    assert.equal(after.contextSummary, '');
    assert.equal(after.compressedUntilId, '');
    assert.equal(after.compressedCount, 0);
  }
  assert.deepEqual(await request(other), otherState);
});

test('畸形 JSON 返回 400 JSON、/import 限制单次会话数量、limit 参数严格校验', async () => {
  const badJsonRes = await fetch(`${base}/auths/signin`, {
    method: 'POST',
    headers: json,
    body: '{broken',
  });
  assert.equal(badJsonRes.status, 400);
  const badJsonBody = await asJson<{ message?: string }>(badJsonRes);
  assert.match(badJsonBody.message || '', /JSON/);

  const su = await fetch(`${base}/auths/signup`, {
    method: 'POST',
    headers: json,
    body: JSON.stringify({ name: 'lim', email: 'lim@e.com', password: 'secret1' }),
  });
  const cookie = cookieOf(su);
  const tooMany = Array.from({ length: 501 }, (_, i) => ({ id: `imp-${i}`, title: `t-${i}`, messages: [] }));
  const importRes = await fetch(`${base}/chats/import`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({ sessions: tooMany }),
  });
  assert.equal(importRes.status, 400);

  const created = await fetch(`${base}/chats`, {
    method: 'POST',
    headers: { ...json, Cookie: cookie },
    body: JSON.stringify({ title: 'strict-limit' }),
  });
  const { session } = await asJson<{ session: { id: string } }>(created);
  const msgRes = await fetch(`${base}/chats/${session.id}/messages?limit=30abc&offset=-5`, {
    headers: { Cookie: cookie },
  });
  assert.equal(msgRes.status, 200);
});
