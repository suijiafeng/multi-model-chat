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

const execFileAsync = promisify(execFile);

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'rcg-authcfg-'));
const tmpDb = path.join(tmpDir, 'test.sqlite');
process.env.DB_PATH = tmpDb;
process.env.ENCRYPTION_KEY = 'a'.repeat(64);
process.env.SESSION_SECRET = 'test-secret';

let server: Server;
let base = '';
const originalAllowSignup = process.env.ALLOW_SIGNUP;

before(async () => {
  const { default: authRoutes } = await import('../src/routes/auth.js');
  const app = express();
  app.use('/api/v1/auths', express.json(), authRoutes);
  server = http.createServer(app);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address() as AddressInfo;
  base = `http://127.0.0.1:${addr.port}/api/v1/auths`;
});

after(async () => {
  if (originalAllowSignup === undefined) delete process.env.ALLOW_SIGNUP;
  else process.env.ALLOW_SIGNUP = originalAllowSignup;
  await new Promise<void>((resolve) => server.close(() => resolve()));
  const { db } = await import('../src/db.js');
  try {
    db.close();
  } catch {
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});

test('GET /api/v1/auths/config reflects ALLOW_SIGNUP', async () => {
  delete process.env.ALLOW_SIGNUP;
  let res = await fetch(`${base}/config`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { allowSignup: true });

  process.env.ALLOW_SIGNUP = 'true';
  res = await fetch(`${base}/config`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { allowSignup: true });

  process.env.ALLOW_SIGNUP = 'false';
  res = await fetch(`${base}/config`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { allowSignup: false });

  process.env.ALLOW_SIGNUP = '0';
  res = await fetch(`${base}/config`);
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { allowSignup: false });
});

test('POST /api/v1/auths/signup returns 403 when ALLOW_SIGNUP=false', async () => {
  process.env.ALLOW_SIGNUP = 'false';
  const res = await fetch(`${base}/signup`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      name: 'Blocked User',
      email: 'blocked@company.local',
      password: 'password123',
    }),
  });
  assert.equal(res.status, 403);
});

test('createUser CLI creates user in SQLite and rejects duplicate or short password', async () => {
  const scriptPath = path.resolve(process.cwd(), 'dist/server/src/scripts/createUser.js');
  const cliEnv = {
    ...process.env,
    DB_PATH: path.join(tmpDir, 'cli.sqlite'),
    USER_PASSWORD: 'strong-password-123',
  };

  const { stdout } = await execFileAsync(
    process.execPath,
    [scriptPath, '--email', 'Admin@Company.Local', '--name', 'Admin'],
    { env: cliEnv }
  );
  const created = JSON.parse(stdout) as { id: string; email: string; name: string };
  assert.equal(created.email, 'admin@company.local');
  assert.equal(created.name, 'Admin');
  assert.ok(created.id);

  await assert.rejects(
    execFileAsync(
      process.execPath,
      [scriptPath, '--email', 'admin@company.local', '--name', 'Admin'],
      { env: cliEnv }
    )
  );

  await assert.rejects(
    execFileAsync(
      process.execPath,
      [scriptPath, '--email', 'short@company.local', '--name', 'Short'],
      { env: { ...cliEnv, USER_PASSWORD: '123' } }
    )
  );
});
