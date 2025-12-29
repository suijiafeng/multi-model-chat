import { describe, it, expect } from 'vitest';
import { buildDemoReply } from './demoReplies';

describe('buildDemoReply', () => {
  it('命中代码或 Markdown 关键词时返回排版示例', () => {
    const reply = buildDemoReply([{ role: 'user', content: '演示一下 markdown' }]);
    expect(reply).toContain('```javascript');
    expect(reply).toContain('| 能力 | 说明 |');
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
