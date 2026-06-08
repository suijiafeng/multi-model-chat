import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

const checkProductionStart = (overrides: Record<string, string>) => {
  const directory = mkdtempSync(path.join(tmpdir(), 'multi-model-chat-test-'));
  try {
    return spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        'const { server } = await import(process.env.TEST_SERVER_URL); server.close();',
      ],
      {
        cwd: directory,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          PORT: '0',
          DB_PATH: path.join(directory, 'test.sqlite'),
          SESSION_SECRET: 'test-only-session-secret-27e944de',
          ENCRYPTION_KEY: 'c'.repeat(64),
          TEST_SERVER_URL: new URL('../src/index.js', import.meta.url).href,
          ...overrides,
        },
        encoding: 'utf8',
        timeout: 8000,
      }
    );
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
};

test('生产实例使用独立的配置启动', () => {
  const result = checkProductionStart({});
  assert.equal(result.status, 0, result.error?.message || result.stderr);
});

test('数据库所在目录不存在时自动创建并正常启动', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'multi-model-chat-dbdir-'));
  try {
    const nestedDbPath = path.join(directory, 'nested', 'data', 'app.sqlite');
    const result = checkProductionStart({ DB_PATH: nestedDbPath });
    assert.equal(result.status, 0, result.error?.message || result.stderr);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});

test('生产实例拒绝空白和公开的会话签名密钥', () => {
  for (const SESSION_SECRET of [
    '',
    '   ',
    'change-me-to-a-long-random-string',
    'dev-only-insecure-secret',
  ]) {
    const result = checkProductionStart({ SESSION_SECRET });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /SESSION_SECRET/);
  }
});

test('生产实例在监听前拒绝缺失、错误或全零的加密密钥', () => {
  for (const ENCRYPTION_KEY of ['', 'abc', '0'.repeat(64)]) {
    const result = checkProductionStart({ ENCRYPTION_KEY });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /ENCRYPTION_KEY/);
  }
});

test('生产实例支持指定 HOST 绑定与多跳 TRUST_PROXY 配置', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'multi-model-chat-proxy-'));
  try {
    const result = spawnSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
        const { app, server } = await import(process.env.TEST_SERVER_URL);
        if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
        const addr = server.address();
        const trustProxy = app.get('trust proxy');
        server.close();
        console.log(JSON.stringify({ address: typeof addr === 'object' && addr ? addr.address : '', trustProxy }));
        `,
      ],
      {
        cwd: directory,
        env: {
          ...process.env,
          NODE_ENV: 'production',
          HOST: '127.0.0.1',
          PORT: '0',
          TRUST_PROXY: '2',
          DB_PATH: path.join(directory, 'test.sqlite'),
          SESSION_SECRET: 'test-only-session-secret-27e944de',
          ENCRYPTION_KEY: 'c'.repeat(64),
          TEST_SERVER_URL: new URL('../src/index.js', import.meta.url).href,
        },
        encoding: 'utf8',
        timeout: 8000,
      }
    );
    assert.equal(result.status, 0, result.error?.message || result.stderr);
    const lines = result.stdout.trim().split('\n');
    const parsed = JSON.parse(lines.at(-1) || '{}') as { address?: string; trustProxy?: unknown };
    assert.equal(parsed.address, '127.0.0.1');
    assert.equal(parsed.trustProxy, 2);
  } finally {
    rmSync(directory, { recursive: true, force: true });
  }
});
