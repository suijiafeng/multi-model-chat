import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { Request, Response } from 'express';
import { createSameOriginGuard } from '../src/middleware/sameOrigin.js';

interface MockResponse {
  statusCode: number;
  body: { message?: string } | null;
  status: (code: number) => MockResponse;
  json: (payload: { message?: string }) => MockResponse;
}

const mkRes = (): MockResponse => ({
  statusCode: 200,
  body: null,
  status(code) {
    this.statusCode = code;
    return this;
  },
  json(payload) {
    this.body = payload;
    return this;
  },
});

const runGuard = (
  guard: ReturnType<typeof createSameOriginGuard>,
  {
    method = 'POST',
    origin,
    host = 'localhost:8080',
    protocol = 'http',
  }: {
    method?: string;
    origin?: string;
    host?: string;
    protocol?: string;
  } = {}
) => {
  const res = mkRes();
  let passed = false;
  const req = {
    method,
    protocol,
    get(name: string) {
      const lower = name.toLowerCase();
      if (lower === 'origin') return origin;
      if (lower === 'host') return host;
      return undefined;
    },
  } as unknown as Request;

  guard(req, res as unknown as Response, () => {
    passed = true;
  });

  return { passed, res };
};

test('安全方法放行，无 Origin 的写请求放行', () => {
  const guard = createSameOriginGuard(['http://localhost:5173']);
  assert.equal(runGuard(guard, { method: 'GET', origin: 'https://evil.example' }).passed, true);
  assert.equal(runGuard(guard, { method: 'HEAD', origin: 'https://evil.example' }).passed, true);
  assert.equal(runGuard(guard, { method: 'OPTIONS', origin: 'https://evil.example' }).passed, true);
  assert.equal(runGuard(guard, { method: 'POST' }).passed, true);
});

test('同源或白名单 Origin 的写请求放行', () => {
  const guard = createSameOriginGuard(['http://localhost:5173']);
  assert.equal(
    runGuard(guard, { method: 'POST', origin: 'http://localhost:8080', host: 'localhost:8080' })
      .passed,
    true
  );
  assert.equal(
    runGuard(guard, { method: 'DELETE', origin: 'http://localhost:5173', host: 'localhost:3000' })
      .passed,
    true
  );
});

test('跨站 Origin、null 或非法 Origin 的写请求返回 403', () => {
  const guard = createSameOriginGuard(['http://localhost:5173']);
  for (const origin of ['https://evil.example', 'null', 'not-a-url']) {
    const { passed, res } = runGuard(guard, { method: 'POST', origin });
    assert.equal(passed, false, `origin=${origin} 应被拒绝`);
    assert.equal(res.statusCode, 403);
    assert.match(res.body?.message || '', /跨站/);
  }
});
