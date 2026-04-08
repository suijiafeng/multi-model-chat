import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import http, { type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import express from 'express';
import session from 'express-session';

const execFileAsync = promisify(execFile);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rcg-acct-shared-'));
const tmpDb = path.join(tmpDir, 'test.sqlite');
process.env.DB_PATH = tmpDb;
process.env.ENCRYPTION_KEY = 'b'.repeat(64);
process.env.SESSION_SECRET = 'test-secret-shared';
process.env.ALLOW_LOCAL_UPSTREAM = 'true';
process.env.ALLOW_SIGNUP = 'true';

let mockUpstream: Server;
let mockUpstreamUrl = '';
let server: Server;
let base = '';

const cookieFrom = (res: Response): string => {
  const raw = res.headers.getSetCookie?.() || [];
  return raw.map((c) => c.split(';')[0]).join('; ');
};

const api = async (
  pathname: string,
  { method = 'GET', body, cookie = '' }: { method?: string; body?: unknown; cookie?: string } = {}
) => {
  const headers: Record<string, string> = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  if (cookie) headers.Cookie = cookie;
  const res = await fetch(`${base}${pathname}`, {
    method,
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json: Record<string, unknown> | null = null;
  try {
    json = JSON.parse(text) as Record<string, unknown>;
  } catch {
  }
  return { res, status: res.status, json, text, cookie: cookieFrom(res) };
};

before(async () => {
  mockUpstream = http.createServer((req, res) => {
    if (req.url === '/v1/chat/completions' && req.method === 'POST') {
      assert.equal(req.headers.authorization, 'Bearer shared-secret-key-12345');
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: {"choices":[{"delta":{"content":"hello-shared"}}]}\n\n');
      res.write('data: [DONE]\n\n');
      res.end();
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((resolve) => mockUpstream.listen(0, '127.0.0.1', resolve));
  const mockAddr = mockUpstream.address() as AddressInfo;
  mockUpstreamUrl = `http://127.0.0.1:${mockAddr.port}/v1`;

  process.env.DEFAULT_LLM_NAME = 'Company Default';
  process.env.DEFAULT_LLM_PROVIDER = 'custom';
  process.env.DEFAULT_LLM_API_URL = mockUpstreamUrl;
  process.env.DEFAULT_LLM_API_KEY = 'shared-secret-key-12345';
  process.env.DEFAULT_LLM_MODELS = 'gpt-4o,gpt-4o-mini';
  process.env.DEFAULT_LLM_MODEL = 'gpt-4o';

  const { SqliteSessionStore } = await import('../src/sessionStore.js');
  const { default: authRoutes } = await import('../src/routes/auth.js');
  const { default: llmRoutes } = await import('../src/routes/llm.js');
  const app = express();
  app.use(express.json());
  app.use(
    session({
      secret: 'test-secret-shared',
      resave: false,
      saveUninitialized: false,
      store: new SqliteSessionStore(),
      cookie: { httpOnly: true, sameSite: 'lax' },
    })
  );
  app.use('/api/v1/auths', authRoutes);
  app.use('/api/v1/llm', llmRoutes);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  base = `http://127.0.0.1:${addr.port}/api/v1`;
});

after(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  await new Promise<void>((resolve) => mockUpstream.close(() => resolve()));
  const { db } = await import('../src/db.js');
  try {
    db.close();
  } catch {
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('修改昵称持久化、修改密码吊销其他设备会话', async () => {
  const signup = await api('/auths/signup', {
    method: 'POST',
    body: { name: 'Alice', email: 'alice@company.local', password: 'password123' },
  });
  assert.equal(signup.status, 200);
  const device1 = signup.cookie;

  const login2 = await api('/auths/signin', {
    method: 'POST',
    body: { email: 'alice@company.local', password: 'password123' },
  });
  assert.equal(login2.status, 200);
  const device2 = login2.cookie;

  const rename = await api('/auths/me', {
    method: 'PATCH',
    cookie: device1,
    body: { name: 'Alice Wang' },
  });
  assert.equal(rename.status, 200);
  assert.equal(rename.json?.name, 'Alice Wang');

  const wrongPw = await api('/auths/password', {
    method: 'POST',
    cookie: device1,
    body: { currentPassword: 'wrong-password', newPassword: 'newpassword123' },
  });
  assert.equal(wrongPw.status, 400);

  const changePw = await api('/auths/password', {
    method: 'POST',
    cookie: device1,
    body: { currentPassword: 'password123', newPassword: 'newpassword123' },
  });
  assert.equal(changePw.status, 200);
  assert.equal(changePw.json?.revokedSessions, 1);

  assert.equal((await api('/auths/me', { cookie: device1 })).status, 200);
  assert.equal((await api('/auths/me', { cookie: device2 })).status, 401);
});

test('manageUsers CLI 支持 list / disable / enable / reset-password / delete 并吊销会话', async () => {
  const scriptPath = path.resolve(process.cwd(), 'dist/server/src/scripts/manageUsers.js');
  const envBase = {
    ...process.env,
    DB_PATH: tmpDb,
    ENCRYPTION_KEY: 'b'.repeat(64),
  };

  const signup = await api('/auths/signup', {
    method: 'POST',
    body: { name: 'Bob', email: 'bob@company.local', password: 'password123' },
  });
  assert.equal(signup.status, 200);
  const bobCookie = signup.cookie;

  const listOut = await execFileAsync(process.execPath, [scriptPath, 'list'], { env: envBase });
  const users = JSON.parse(listOut.stdout) as Array<{ email: string; disabled: boolean }>;
  assert.ok(users.some((u) => u.email === 'bob@company.local' && u.disabled === false));

  await execFileAsync(process.execPath, [scriptPath, 'disable', '--email', 'bob@company.local'], {
    env: envBase,
  });
  assert.equal((await api('/auths/me', { cookie: bobCookie })).status, 401);
  assert.equal(
    (
      await api('/auths/signin', {
        method: 'POST',
        body: { email: 'bob@company.local', password: 'password123' },
      })
    ).status,
    403
  );

  await execFileAsync(process.execPath, [scriptPath, 'enable', '--email', 'bob@company.local'], {
    env: envBase,
  });
  await execFileAsync(
    process.execPath,
    [scriptPath, 'reset-password', '--email', 'bob@company.local'],
    { env: { ...envBase, USER_PASSWORD: 'resetpassword123' } }
  );
  assert.equal(
    (
      await api('/auths/signin', {
        method: 'POST',
        body: { email: 'bob@company.local', password: 'password123' },
      })
    ).status,
    401
  );
  const relogin = await api('/auths/signin', {
    method: 'POST',
    body: { email: 'bob@company.local', password: 'resetpassword123' },
  });
  assert.equal(relogin.status, 200);

  await execFileAsync(process.execPath, [scriptPath, 'delete', '--email', 'bob@company.local'], {
    env: envBase,
  });
  assert.equal((await api('/auths/me', { cookie: relogin.cookie })).status, 401);
});

test('实例级默认共享模型：不回显明文、拒绝覆盖、拒绝跨源复用 Key、可直接对话', async () => {
  const login = await api('/auths/signin', {
    method: 'POST',
    body: { email: 'alice@company.local', password: 'newpassword123' },
  });
  assert.equal(login.status, 200);
  const cookie = login.cookie;

  const list = await api('/llm/profiles', { cookie });
  assert.equal(list.status, 200);
  assert.equal(list.json?.activeProfileId, 'instance-default');
  const profiles = list.json?.profiles as Array<Record<string, unknown>>;
  assert.equal(profiles.length, 1);
  assert.equal(profiles[0].id, 'instance-default');
  assert.equal(profiles[0].isShared, true);
  assert.equal(profiles[0].readOnly, true);
  assert.equal(profiles[0].hasApiKey, true);
  assert.ok(!JSON.stringify(profiles[0]).includes('shared-secret-key-12345'));

  const crossOrigin = await api('/llm/models/test', {
    method: 'POST',
    cookie,
    body: {
      profileId: 'instance-default',
      apiUrl: 'https://evil.example/v1',
      model: 'gpt-4o',
    },
  });
  assert.equal(crossOrigin.status, 400);

  const overwriteAttempt = await api('/llm/profiles', {
    method: 'PUT',
    cookie,
    body: {
      activeProfileId: 'instance-default',
      profiles: [
        {
          id: 'instance-default',
          name: 'Hacked',
          apiUrl: 'https://evil.example/v1',
          models: ['fake'],
        },
      ],
    },
  });
  assert.equal(overwriteAttempt.status, 200);
  const afterPut = await api('/llm/profiles', { cookie });
  const afterProfiles = afterPut.json?.profiles as Array<Record<string, unknown>>;
  assert.equal(afterProfiles.length, 1);
  assert.equal(afterProfiles[0].apiUrl, mockUpstreamUrl);

  const chat = await api('/llm/chat/completions', {
    method: 'POST',
    cookie,
    body: {
      model: 'gpt-4o',
      messages: [{ role: 'user', content: 'hi' }],
    },
  });
  assert.equal(chat.status, 200);
  const combined = chat.text
    .split('\n')
    .filter((line) => line.startsWith('data: ') && line !== 'data: [DONE]')
    .map((line) => {
      const parsed = JSON.parse(line.slice(6)) as { choices?: Array<{ delta?: { content?: string } }> };
      return parsed.choices?.[0]?.delta?.content || '';
    })
    .join('');
  assert.equal(combined, 'hello-shared');
});
