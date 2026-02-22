import { describe, it, expect, vi } from 'vitest';

vi.mock('../store/llmConfig', () => ({
  getConfig: vi.fn(() => ({ contextTokens: 100 })),
}));

import {
  estimateTokens,
  estimateContentTokens,
  estimateConversationTokens,
  trimConversationWithStats,
  trimConversation,
} from './context';

import type { ConversationMessage } from '../types';

describe('context token estimation and trimming', () => {
  it('estimates CJK and ASCII token counts conservatively', () => {
    expect(estimateTokens('')).toBe(0);
    expect(estimateTokens('你好世界')).toBe(4);
    expect(estimateTokens('hello world!')).toBe(3);
  });

  it('estimates vision array content including image tokens', () => {
    const tokens = estimateContentTokens([
      { type: 'text', text: 'hello' },
      { type: 'image_url', image_url: { url: 'data:image/png;base64,abc' } },
    ]);
    expect(tokens).toBe(1002);
  });

  it('keeps system message, drops older messages beyond budget, and returns stats', () => {
    const conversation: ConversationMessage[] = [
      { role: 'system', content: '你是助手' },
      { role: 'user', content: '第一轮长问题'.repeat(8) },
      { role: 'assistant', content: '第一轮长回答'.repeat(8) },
      { role: 'user', content: '最新问题' },
    ];
    const stats = trimConversationWithStats(conversation, 50);
    expect(stats.messages[0]).toEqual({ role: 'system', content: '你是助手' });
    expect(stats.messages[stats.messages.length - 1]).toEqual({ role: 'user', content: '最新问题' });
    expect(stats.droppedCount).toBe(2);
    expect(stats.keptTokens).toBeLessThanOrEqual(50);
    expect(stats.totalTokens).toBeGreaterThan(stats.keptTokens);
    expect(stats.ratio).toBeCloseTo(stats.keptTokens / 50);
    expect(trimConversation(conversation, 50)).toEqual(stats.messages);
  });

  it('computes total conversation tokens including per-message overhead', () => {
    expect(estimateConversationTokens([])).toBe(0);
    expect(estimateConversationTokens([{ role: 'user', content: '你好' }])).toBe(6);
  });
});
