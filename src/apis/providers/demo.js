import { BaseProvider } from './base';
import { buildDemoReply } from '../../constants/demoReplies';

const streamText = async (text, onChar, signal, chunkSize = 4) => {
  for (let i = 0; i < text.length; i += chunkSize) {
    if (signal?.aborted) {
      throw new DOMException('The operation was aborted.', 'AbortError');
    }
    onChar(text.slice(i, i + chunkSize));
    await new Promise((resolve) => setTimeout(resolve, 12));
  }
};

export class DemoProvider extends BaseProvider {
  async complete(params, callback, signal) {
    const { messages, think } = params;
    if (think) {
      await streamText(
        '免登录体验模式：直接返回本地预设示例。',
        (piece) => callback(piece, { isReasoning: true }),
        signal,
        2
      );
    }
    await streamText(buildDemoReply(messages), (piece) => callback(piece), signal, 4);
    callback('[DONE]');
  }
}
