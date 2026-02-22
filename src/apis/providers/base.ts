import type { ParsedStreamChunk, ProviderCompleteParams, StreamCallback } from '../../types';
import { isRecord } from '../../types';

export type SseDataParser = (
  parsed: Record<string, unknown>
) => ParsedStreamChunk | ParsedStreamChunk[] | string | null | undefined;

export abstract class BaseProvider {
  abstract complete(
    params: ProviderCompleteParams,
    callback: StreamCallback,
    signal?: AbortSignal
  ): Promise<void>;

  async parseStream(
    streamBody: ReadableStream<Uint8Array>,
    callback: StreamCallback,
    signal: AbortSignal | undefined,
    dataParser: SseDataParser
  ): Promise<void> {
    const reader = streamBody.getReader();
    const decoder = new TextDecoder('utf-8');
    let buffer = '';
    let sawData = false;
    let sawBody = false;
    let doneSent = false;
    let errorEvent = false;
    let sawFinish = false;

    const sendDone = () => {
      if (doneSent) return;
      doneSent = true;
      callback('[DONE]');
    };

    const emit = (parsedChunk: ParsedStreamChunk | ParsedStreamChunk[] | string | null | undefined) => {
      for (const chunk of Array.isArray(parsedChunk) ? parsedChunk : [parsedChunk]) {
        if (!chunk) continue;
        if (typeof chunk === 'object' && 'content' in chunk) {
          callback(chunk.content, chunk.meta);
          if (chunk.meta?.isError) {
            sendDone();
            return;
          }
        } else {
          callback(chunk);
        }
      }
    };

    const failStream = (content: string) => {
      sawData = true;
      emit({ content, meta: { isError: true } });
    };

    const handleLine = (line: string) => {
      if (doneSent) return;
      const cleanedLine = line.trim();
      if (!cleanedLine || cleanedLine.startsWith('event:')) {
        if (errorEvent) {
          failStream('上游返回流式错误');
          return;
        }
        errorEvent = /^event:\s*error$/i.test(cleanedLine);
        return;
      }
      if (!cleanedLine.startsWith('data:')) return;

      const dataStr = cleanedLine.slice(5).trim();
      if (dataStr === '[DONE]') {
        if (errorEvent) {
          failStream('上游返回流式错误');
          return;
        }
        sawData = true;
        sendDone();
        return;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(dataStr);
      } catch {
        if (errorEvent) {
          failStream('上游返回流式错误');
          return;
        }
        console.warn('已跳过无法解析的 SSE 数据行');
        return;
      }
      if (!isRecord(parsed)) return;
      sawData = true;
      const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
      const firstChoice = isRecord(choices[0]) ? choices[0] : null;
      if (parsed.type === 'message_stop' || firstChoice?.finish_reason) sawFinish = true;
      emit(
        dataParser(
          errorEvent || parsed.type === 'error' || parsed.error
            ? {
                type: 'error',
                error:
                  parsed.error || {
                    message: typeof parsed.message === 'string' ? parsed.message : 'Upstream stream error',
                  },
              }
            : parsed
        )
      );
    };

    try {
      while (true) {
        if (signal?.aborted) {
          throw signal.reason ?? new DOMException('The operation was aborted.', 'AbortError');
        }

        const { value, done } = await reader.read();
        if (done) break;

        const text = decoder.decode(value, { stream: true });
        buffer += text;
        if (!sawBody && text.trim()) sawBody = true;
        const lines = buffer.split('\n');

        buffer = lines.pop() || '';
        lines.forEach(handleLine);
        if (doneSent) {
          await reader.cancel().catch(() => {});
          break;
        }
      }

      if (buffer.trim()) {
        handleLine(buffer);
      }
      if (!doneSent && errorEvent) failStream('上游返回流式错误');

      if (!sawData && sawBody) {
        throw new Error('响应不是有效的流式格式，请检查接口地址和服务商协议');
      }

      if (!doneSent && sawData && !sawFinish) failStream('上游连接中断，回复不完整');
      sendDone();
    } finally {
      reader.releaseLock();
    }
  }
}
