import { BaseProvider } from './base';
import { buildDemoReply } from '../../constants/demoReplies';
import i18n from '../../locales/i18n';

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
    const t = i18n.getFixedT(i18n.language);
    if (think) {
      await streamText(
        t('demo.thinking'),
        (piece) => callback(piece, { isReasoning: true }),
        signal,
        2
      );
    }
    await streamText(buildDemoReply(messages, t), (piece) => callback(piece), signal, 4);
    callback('[DONE]');
  }
}
