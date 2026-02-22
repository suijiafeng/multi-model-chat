import { describe, it, expect } from 'vitest';
import { buildDemoReply, getDemoPrompts } from './demoReplies';
import i18n from '../locales/i18n';

describe('buildDemoReply', () => {
  it.each(['zh', 'en'])('%s 的两个演示入口分别触发表格和代码', (lang) => {
    const t = i18n.getFixedT(lang);
    const [table, code] = getDemoPrompts(t);
    const reply = (item: { prompt: string }) => buildDemoReply([{ role: 'user', content: item.prompt }], t);
    expect(reply(table)).toContain(lang === 'zh' ? '| 能力 | 说明 |' : '| Feature | What it does |');
    expect(reply(table)).not.toContain('```javascript');
    expect(reply(code)).toContain('```javascript');
    expect(reply(code)).not.toContain('| --- |');
  });

  it('vision 数组 content 也能安全提取文本', () => {
    const reply = buildDemoReply([
      {
        role: 'user',
        content: [
          { type: 'text', text: '给一个代码示例' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,x' } },
        ],
      },
    ]);
    expect(reply).toContain('debounce');
  });

  it('未命中关键词时返回简短兜底说明', () => {
    const reply = buildDemoReply([{ role: 'user', content: '你好' }]);
    expect(reply).toContain('Loftroom');
    expect(reply).toContain('免登录体验模式');
  });
});
