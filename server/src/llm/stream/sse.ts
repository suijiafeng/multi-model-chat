import { ModelStreamError } from '../errors.js';

const MAX_EVENT_BYTES = 1024 * 1024;
const LF = 10;
const CR = 13;

interface SseEvent {
  event: string;
  data: string;
}

const parseEvent = (bytes: Uint8Array): SseEvent | undefined => {
  let text: string;
  try {
    text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    throw new ModelStreamError('INVALID_STREAM', 'SSE 事件包含无效的 UTF-8');
  }
  let event = 'message';
  const data: string[] = [];
  for (const line of text.split('\n')) {
    if (!line || line.startsWith(':')) continue;
    const colon = line.indexOf(':');
    const field = colon < 0 ? line : line.slice(0, colon);
    const value = colon < 0 ? '' : line.slice(colon + 1).replace(/^ /, '');
    if (field === 'event') event = value || 'message';
    if (field === 'data') data.push(value);
  }
  if (data.length || event === 'error') return { event, data: data.join('\n') };
};

/** 只处理 SSE 分帧，JSON、结束标记及错误事件由协议解析器处理。 */
export async function* readSse(
  body: NonNullable<Response['body']>,
  signal?: AbortSignal
): AsyncGenerator<SseEvent> {
  const reader = body.getReader();
  let buffer = new Uint8Array(4096);
  let size = 0;
  let previousCR = false;
  let released = false;
  const release = (cancel: boolean) => {
    if (released) return;
    released = true;
    // 取消挂起的 read，不让底层清理失败覆盖原始异常。
    if (cancel) void reader.cancel(signal?.reason).catch(() => {});
    reader.releaseLock();
  };
  const onAbort = () => release(true);
  signal?.addEventListener('abort', onAbort, { once: true });
  try {
    signal?.throwIfAborted();
    while (true) {
      const { value, done } = await reader.read();
      signal?.throwIfAborted();
      if (done) {
        release(false);
        if (size) throw new ModelStreamError('STREAM_INTERRUPTED', 'SSE 事件未完整结束');
        return;
      }
      // 按字节统一换行，整帧解码，避免拆开跨网络分片的 UTF-8 字符。
      for (const byte of value) {
        const skipLF = previousCR && byte === LF;
        previousCR = byte === CR;
        if (skipLF) continue;
        const current = previousCR ? LF : byte;
        if (current === LF && (!size || buffer[size - 1] === LF)) {
          if (!size) continue;
          const frame = parseEvent(buffer.subarray(0, size));
          size = 0;
          if (frame) {
            yield frame;
            signal?.throwIfAborted();
          }
          continue;
        }
        if (size === MAX_EVENT_BYTES) throw new ModelStreamError('INVALID_STREAM', 'SSE 事件超过大小限制');
        if (size === buffer.length) {
          const next = new Uint8Array(size * 2);
          next.set(buffer);
          buffer = next;
        }
        buffer[size++] = current;
      }
    }
  } finally {
    signal?.removeEventListener('abort', onAbort);
    release(true);
  }
}
