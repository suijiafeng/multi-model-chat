import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadEnvFiles } from '../src/loadEnv.js';

test('loadEnvFiles 按 Vite 同款优先级从仓库根目录加载，并向后兼容 server/.env', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rcg-loadenv-'));
  const serverDir = path.join(root, 'server');
  fs.mkdirSync(serverDir, { recursive: true });

  try {
    fs.writeFileSync(path.join(serverDir, '.env'), 'FROM_LEGACY=legacy\nSHARED=legacy\n');
    fs.writeFileSync(path.join(root, '.env'), 'FROM_ROOT=root\nSHARED=root\nMODE_KEY=root\n');
    fs.writeFileSync(path.join(root, '.env.development'), 'MODE_KEY=dev\nLOCAL_KEY=dev\n');
    fs.writeFileSync(path.join(root, '.env.local'), 'LOCAL_KEY=local\nMODE_LOCAL_KEY=local\n');
    fs.writeFileSync(
      path.join(root, '.env.development.local'),
      'MODE_LOCAL_KEY=dev-local\nPRE_EXISTING=from-file\n'
    );

    const targetEnv: Record<string, string> = { PRE_EXISTING: 'from-process' };
    const loaded = loadEnvFiles({
      cwd: serverDir,
      repoRoot: root,
      serverRoot: serverDir,
      mode: 'development',
      targetEnv,
    });

    assert.equal(loaded.length, 5);
    assert.equal(targetEnv.PRE_EXISTING, 'from-process');
    assert.equal(targetEnv.MODE_LOCAL_KEY, 'dev-local');
    assert.equal(targetEnv.LOCAL_KEY, 'local');
    assert.equal(targetEnv.MODE_KEY, 'dev');
    assert.equal(targetEnv.SHARED, 'root');
    assert.equal(targetEnv.FROM_ROOT, 'root');
    assert.equal(targetEnv.FROM_LEGACY, 'legacy');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('loadEnvFiles 在仓库外目录启动时不读取仓库根目录 .env', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rcg-loadenv-repo-'));
  const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'rcg-loadenv-out-'));
  const serverDir = path.join(root, 'server');
  fs.mkdirSync(serverDir, { recursive: true });

  try {
    fs.writeFileSync(path.join(root, '.env'), 'LEAKED=should-not-load\n');
    const targetEnv: Record<string, string> = {};
    const loaded = loadEnvFiles({
      cwd: outside,
      repoRoot: root,
      serverRoot: serverDir,
      mode: 'production',
      targetEnv,
    });

    assert.deepEqual(loaded, []);
    assert.equal(targetEnv.LEAKED, undefined);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
    fs.rmSync(outside, { recursive: true, force: true });
  }
});
