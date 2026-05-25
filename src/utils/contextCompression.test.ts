import { describe, it, expect } from 'vitest';
import {
  buildSummarySystemBlock,
  buildCompressionSlice,
  buildExtractiveSummary,
  formatMessagesForSummary,
  composeContextWithSummary,
  shouldInvalidateSummary,
} from './contextCompression';

import type { ChatMessage, ConversationMessage } from '../types';

const makeMsg = (id: string, isUser: boolean, text: string, extra: Partial<ChatMessage> = {}): ChatMessage => ({
  id,
  isUser,
  text,
  ...extra,
});

describe('contextCompression', () => {
  it('wraps summary block with clear non-instruction framing in zh and en', () => {
    expect(buildSummarySystemBlock('', 'zh')).toBe('');
    expect(buildSummarySystemBlock('  要点一  ', 'zh')).toContain('历史对话摘要');
    expect(buildSummarySystemBlock('bullet 1', 'en')).toContain('Earlier conversation summary');
  });

  it('slices older turns for compression while preserving recent messages and turn boundaries', () => {
    const shortList = [makeMsg('1', true, 'hi'), makeMsg('2', false, 'hello')];
    expect(buildCompressionSlice(shortList).hasCompressible).toBe(false);

    const msgs = [
      makeMsg('m1', true, '第一问'),
      makeMsg('m2', false, '第一答'),
      makeMsg('m3', true, '第二问'),
      makeMsg('m4', false, '第二答'),
      makeMsg('m5', true, '第三问'),
      makeMsg('m6', false, '第三答'),
      makeMsg('m7', true, '第四问'),
      makeMsg('m8', false, '第四答'),
    ];
    const firstSlice = buildCompressionSlice(msgs, { keepRecentMessages: 4 });
    expect(firstSlice.hasCompressible).toBe(true);
    expect(firstSlice.toCompress.map((m) => m.id)).toEqual(['m1', 'm2', 'm3', 'm4']);
    expect(firstSlice.recentMessages.map((m) => m.id)).toEqual(['m5', 'm6', 'm7', 'm8']);
    expect(firstSlice.boundaryMessageId).toBe('m4');
    expect(firstSlice.nextCompressedCount).toBe(4);

    // Incremental compression after m8, m9, m10 arrive
    const grown = [
      ...msgs,
      makeMsg('m9', true, '第五问'),
      makeMsg('m10', false, '第五答'),
    ];
    const secondSlice = buildCompressionSlice(grown, {
      compressedUntilId: 'm4',
      keepRecentMessages: 4,
    });
    expect(secondSlice.hasCompressible).toBe(true);
    expect(secondSlice.toCompress.map((m) => m.id)).toEqual(['m5', 'm6']);
    expect(secondSlice.boundaryMessageId).toBe('m6');
    expect(secondSlice.nextCompressedCount).toBe(6);
  });

  it('falls back cleanly when compressed boundary message is missing', () => {
    const msgs = [
      makeMsg('m1', true, 'q1'),
      makeMsg('m2', false, 'a1'),
      makeMsg('m3', true, 'q2'),
      makeMsg('m4', false, 'a2'),
      makeMsg('m5', true, 'q3'),
      makeMsg('m6', false, 'a3'),
    ];
    const slice = buildCompressionSlice(msgs, { compressedUntilId: 'deleted-id', keepRecentMessages: 4 });
    expect(slice.boundaryMissing).toBe(true);
    expect(slice.hasCompressible).toBe(true);
    expect(slice.toCompress.map((m) => m.id)).toEqual(['m1', 'm2']);
  });

  it('builds deterministic extractive summaries preserving model tags, images, and attachments', () => {
    const summary = buildExtractiveSummary(
      [
        makeMsg('1', true, '请分析这张架构图', {
          images: [{ name: 'arch.png', dataUrl: '' }],
          attachments: [{ name: 'spec.md', size: 24, kind: 'text', textContent: 'must use SQLite WAL mode', truncated: false }],
        }),
        makeMsg('2', false, '该架构使用 **网关** 与 SQLite 存储', { model: 'deepseek-r1' }),
        makeMsg('2b', false, '该架构使用 **网关** 与 SQLite 存储', { model: 'deepseek-r1' }),
        makeMsg('3', false, '错误消息不应计入', { isError: true }),
      ],
      '已有结论：保留 HTTPS。',
      'zh'
    );
    expect(summary).toContain('已有结论：保留 HTTPS。');
    expect(summary).toContain('1 张图片');
    expect(summary).toContain('spec.md');
    expect(summary).toContain('deepseek-r1');
    expect(summary).not.toContain('**');
    expect(summary.split('网关').length - 1).toBe(1);
    expect(summary).not.toContain('错误消息不应计入');
  });

  it('caps extractive summary length on repeated compressions', () => {
    const longBatch = Array.from({ length: 30 }, (_, i) =>
      makeMsg(`m-${i}`, i % 2 === 0, '这是一段较长的历史对话内容'.repeat(10))
    );
    const summary = buildExtractiveSummary(longBatch, '', 'zh');
    expect(summary.length).toBeLessThanOrEqual(1400);
  });

  it('composes compressed context for model switching and reports token savings', () => {
    const rawMessages = [
      makeMsg('1', true, '旧讨论一'.repeat(60)),
      makeMsg('2', false, '旧回复一'.repeat(60), { model: 'gpt-5' }),
      makeMsg('3', true, '旧讨论二'.repeat(60)),
      makeMsg('4', false, '旧回复二'.repeat(60), { model: 'claude-sonnet' }),
      makeMsg('5', true, '最新问题'),
      makeMsg('6', false, '最新回答', { model: 'deepseek-chat' }),
    ];
    const conversation: ConversationMessage[] = rawMessages.map((m) => ({
      role: m.isUser ? 'user' : 'assistant',
      content: m.text,
    }));

    const compressed = composeContextWithSummary({
      systemPrompt: '保持简洁',
      contextSummary: '- 用户确认采用 SQLite 与 AES-256-GCM。',
      compressedUntilId: '4',
      compressedCount: 4,
      rawMessages,
      conversation,
      maxTokens: 2000,
      lang: 'zh',
    });

    expect(compressed.isCompressed).toBe(true);
    expect(compressed.compressedCount).toBe(4);
    expect(compressed.savedTokens).toBeGreaterThan(0);
    expect(compressed.messages[0]).toEqual({ role: 'system', content: '保持简洁' });
    expect(compressed.messages[1].role).toBe('system');
    expect(compressed.messages[1].content).toContain('SQLite 与 AES-256-GCM');
    expect(compressed.messages.slice(2)).toEqual([
      { role: 'user', content: '最新问题' },
      { role: 'assistant', content: '最新回答' },
    ]);
    expect(compressed.rawTotalTokens).toBeGreaterThan(compressed.keptTokens);
  });

  it('ignores orphaned summary safely instead of hiding history', () => {
    const rawMessages = [makeMsg('1', true, '问题一'), makeMsg('2', false, '回答一')];
    const conversation: ConversationMessage[] = [
      { role: 'user', content: '问题一' },
      { role: 'assistant', content: '回答一' },
    ];
    const stats = composeContextWithSummary({
      systemPrompt: '',
      contextSummary: 'stale summary',
      compressedUntilId: 'missing-id',
      rawMessages,
      conversation,
      maxTokens: 1000,
    });
    expect(stats.isCompressed).toBe(false);
    expect(stats.boundaryMissing).toBe(true);
    expect(stats.messages).toEqual(conversation);
  });

  it('invalidates summary only when editing or deleting at or before the boundary', () => {
    const msgs = [
      makeMsg('m1', true, 'a'),
      makeMsg('m2', false, 'b'),
      makeMsg('m3', true, 'c'),
      makeMsg('m4', false, 'd'),
    ];
    expect(shouldInvalidateSummary(msgs, 'm1', 'm2')).toBe(true);
    expect(shouldInvalidateSummary(msgs, 'm2', 'm2')).toBe(true);
    expect(shouldInvalidateSummary(msgs, 'm3', 'm2')).toBe(false);
    expect(shouldInvalidateSummary(msgs, 'm1', '')).toBe(false);
  });

  it('formats transcript cleanly skipping error turns and preserving attachment text', () => {
    const transcript = formatMessagesForSummary([
      makeMsg('1', true, 'Hello', {
        attachments: [{ name: 'notes.md', size: 28, kind: 'text', textContent: 'Constraint: max latency 120ms', truncated: false }],
      }),
      makeMsg('2', false, 'boom', { isError: true }),
      makeMsg('3', false, 'Hi there', { model: 'gemini-3' }),
    ]);
    expect(transcript).toContain('User: Hello');
    expect(transcript).toContain('Constraint: max latency 120ms');
    expect(transcript).toContain('Assistant (gemini-3): Hi there');
    expect(transcript).not.toContain('boom');
  });

  it('stays honest with boundaryMissing=true when loaded 600-message window does not include boundary', () => {
    const window600 = Array.from({ length: 600 }, (_, i) =>
      makeMsg(`m-${i + 51}`, i % 2 === 0, `msg ${i + 51}`)
    );
    const conv: ConversationMessage[] = window600.map((m) => ({ role: m.isUser ? 'user' : 'assistant', content: m.text }));
    const slice = buildCompressionSlice(window600, { compressedUntilId: 'm-10' });
    expect(slice.boundaryMissing).toBe(true);
    const stats = composeContextWithSummary({
      contextSummary: '- old summary',
      compressedUntilId: 'm-10',
      compressedCount: 10,
      rawMessages: window600,
      conversation: conv,
      maxTokens: 8000,
    });
    expect(stats.isCompressed).toBe(false);
    expect(stats.boundaryMissing).toBe(true);
    expect(stats.compressedCount).toBe(0);
    expect(stats.savedTokens).toBe(0);
  });
});

it('压缩前缀中的失败回复切换成正常版本时也要失效摘要', () => {
  const messages: ChatMessage[] = [
    { id: 'a', isUser: false, text: '', isError: true },
    { id: 'b', isUser: true, text: '' },
    { id: 'c', isUser: false, text: '' },
  ];
  expect(shouldInvalidateSummary(messages, 'a', 'b')).toBe(true);
});

it('压缩边界前含纯生图助手消息时，recentConversation 偏移量不错位', () => {
  const rawMessages: ChatMessage[] = [
    makeMsg('u1', true, '画一只橘猫'),
    makeMsg('a1', false, '', { images: [{ name: 'cat.png', dataUrl: 'data:image/png;base64,AAA' }] }),
    makeMsg('u2', true, '改成水彩风格'),
    makeMsg('a2', false, '好的，已按水彩风格调整说明'),
    makeMsg('u3', true, '接下来写一段文案'),
    makeMsg('a3', false, '这是配图文案'),
  ];
  // toConversation skips pure image-only assistant messages (a1 has empty text)
  const conversation: ConversationMessage[] = [
    { role: 'user', content: '画一只橘猫' },
    { role: 'user', content: '改成水彩风格' },
    { role: 'assistant', content: '好的，已按水彩风格调整说明' },
    { role: 'user', content: '接下来写一段文案' },
    { role: 'assistant', content: '这是配图文案' },
  ];
  const stats = composeContextWithSummary({
    contextSummary: '- 用户先生成橘猫图片并改为水彩风格。',
    compressedUntilId: 'a2',
    compressedCount: 4,
    rawMessages,
    conversation,
    maxTokens: 2000,
    lang: 'zh',
  });
  expect(stats.isCompressed).toBe(true);
  expect(stats.messages.slice(1)).toEqual([
    { role: 'user', content: '接下来写一段文案' },
    { role: 'assistant', content: '这是配图文案' },
  ]);
});
