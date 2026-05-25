import { describe, expect, it, vi } from 'vitest';

vi.mock('../store/db', () => ({
  getAllSessions: vi.fn(),
  getSessionById: vi.fn(),
  loadAllMessagesForSession: vi.fn(),
}));

import i18n from '../locales/i18n';
import { formatMessagesAsMarkdown } from './exportMarkdown';

describe('formatMessagesAsMarkdown', () => {
  it('exports collapsible reasoning blocks and skips empty-message placeholder for image-only replies', async () => {
    await i18n.changeLanguage('zh');
    const md = formatMessagesAsMarkdown([
      {
        id: 'u1',
        isUser: true,
        text: '画一只猫',
        attachments: [{ name: 'ref.txt', size: 10, kind: 'text', textContent: 'cat', truncated: false }],
      },
      {
        id: 'a1',
        isUser: false,
        model: 'gpt-image-1',
        text: '',
        images: [{ name: 'cat.png', dataUrl: 'data:image/png;base64,abc' }],
      },
      {
        id: 'a2',
        isUser: false,
        model: 'deepseek-r1',
        reasoning: '先拆解步骤',
        text: '最终结论',
      },
    ]);

    expect(md).toContain('## 用户');
    expect(md).toContain('> 附件：ref.txt');
    expect(md).toContain('## 助手 · gpt-image-1');
    expect(md).toContain('> 附带 1 张图片');
    expect(md).not.toContain('*（空消息）*');
    expect(md).toContain('<details><summary>思考过程</summary>');
    expect(md).toContain('先拆解步骤');
    expect(md).toContain('最终结论');
  });

  it('respects active English locale when exporting markdown', async () => {
    await i18n.changeLanguage('en');
    const md = formatMessagesAsMarkdown([
      { id: 'u1', isUser: true, text: 'Hello' },
      { id: 'a1', isUser: false, model: 'claude-4', text: 'Hi there' },
    ]);
    expect(md).toContain('## User');
    expect(md).toContain('## Assistant · claude-4');
    await i18n.changeLanguage('zh');
  });
});
