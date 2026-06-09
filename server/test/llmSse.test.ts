import assert from 'node:assert/strict';
import { ReadableStream } from 'node:stream/web';
import { test } from 'node:test';
import { readSse } from '../src/llm/stream/sse.js';

test('消费方提前退出时取消底层读取并释放锁', async () => {
  let cancelled = false;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode(': ping\revent: update\rdata: one\r\r'));
    },
    cancel() {
      cancelled = true;
    },
  });
  for await (const event of readSse(body)) {
    assert.deepEqual(event, { event: 'update', data: 'one' });
    break;
  }
  assert.equal(cancelled, true);
  assert.equal(body.locked, false);
});

test('拒绝不完整事件、非法 UTF-8 和超长事件', async () => {
  const cases = [
    ['data: missing blank line\n', 'STREAM_INTERRUPTED'],
    [Uint8Array.of(0xff, 10, 10), 'INVALID_STREAM'],
    ['data: ' + 'x'.repeat(1024 * 1024) + '\n\n', 'INVALID_STREAM'],
  ] as const;
  for (const [input, code] of cases) {
    const body = new Response(input).body!;
    await assert.rejects(readSse(body).next(), { name: 'ModelStreamError', code });
    assert.equal(body.locked, false);
  }
});
