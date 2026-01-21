// 零配置体验模式下的精简本地回复（无真实 API Key 时使用）。
import { BookOpen, Code2 } from 'lucide-react';
import { contentToText } from '../utils/attachments';
import i18n from '../locales/i18n';

const CODE_SAMPLE = `\`\`\`javascript
function debounce(fn, delay = 300) {
  let timer = null;
  return (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), delay);
  };
}
\`\`\``;

export const buildDemoReply = (messages = [], t = i18n.t) => {
  const lastUserMessage =
    [...messages].reverse().find((m) => m.role === 'user')?.content || '';
  const text = contentToText(lastUserMessage).toLowerCase();
  if (/代码|防抖|javascript|\bcode\b|debounce/.test(text)) {
    return [t('demo.codeIntro'), CODE_SAMPLE, t('demo.codeExample')].join('\n\n');
  }
  if (/markdown|排版|表格|演示|示例|\btable\b|\bdemo\b/.test(text)) {
    return t('demo.markdownReply');
  }
  return t('demo.fallback');
};

export const getDemoPrompts = (t) => [
  { id: 'markdown', icon: BookOpen, title: t('demo.markdownTitle'), prompt: t('demo.markdownPrompt') },
  { id: 'code', icon: Code2, title: t('demo.codeTitle'), prompt: t('demo.codePrompt') },
];
