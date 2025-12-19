import { BaseProvider } from './base';
import { buildDemoReply } from '../../constants/demoReplies';
import { matchDemoErrorScenario } from '../../constants/demoErrors';
import { contentToText } from '../../utils/attachments';

const buildDemoReasoning = (messages = []) => {
  const lastUser = [...messages].reverse().find((m) => m.role === 'user')?.content || '';
  const query = contentToText(lastUser).trim().slice(0, 60);
  return `1. 识别用户意图：${query || '通用对话'}\n2. 检索本地演示素材库并匹配最相关回复\n3. 组织结构清晰的 Markdown 输出（演示模式模拟思考流）`;
};

const streamText = async (text, onChar, signal, { base, jitter, pause = {}, chunkSize = 1 }) => {
  for (let i = 0; i < text.length; i += chunkSize) {
    if (signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }
    const piece = text.slice(i, i + chunkSize);
    onChar(piece);
    const lastChar = piece[piece.length - 1];
    const extra = pause[lastChar] ?? 0;
    await new Promise((resolve) => setTimeout(resolve, base + extra + Math.random() * jitter));
  }
};

export class DemoProvider extends BaseProvider {
  async complete(params, callback, signal) {
    const { messages, think } = params;
    const errorScenario = matchDemoErrorScenario(messages);
    if (errorScenario) {
      if (errorScenario.partialText) {
        await streamText(errorScenario.partialText, (piece) => callback(piece), signal, {
          base: 14,
          jitter: 8,
          chunkSize: 4,
        });
      } else {
        await new Promise((resolve) => setTimeout(resolve, 350));
      }
      if (signal?.aborted) {
        throw new DOMException('The operation was aborted.', 'AbortError');
      }
      callback(errorScenario.errorMessage, { isError: true });
      callback('[DONE]');
      return;
    }

    if (think) {
      const reasoning = buildDemoReasoning(messages);
      await streamText(
        reasoning,
        (char) => callback(char, { isReasoning: true }),
        signal,
        { base: 14, jitter: 10, pause: { '\n': 100, '：': 30 }, chunkSize: 2 }
      );
    }

    const reply = buildDemoReply(messages);
    const isLong = reply.length > 500;
    await streamText(reply, (piece) => callback(piece), signal, {
      base: isLong ? 12 : 20,
      jitter: isLong ? 8 : 16,
      pause: isLong ? {} : { '。': 100, '！': 100, '？': 100, '，': 40, '\n': 60 },
      chunkSize: isLong ? 8 : 1,
    });

    callback('[DONE]');
  }
}
