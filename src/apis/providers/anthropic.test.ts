import { describe, it, expect } from 'vitest';
import {
  isAnthropicApi,
  normalizeAnthropicUrls,
  toAnthropicMessages,
  parseAnthropicSseEvent,
} from './anthropic';

describe('anthropic protocol helpers', () => {
  it('detects anthropic endpoint by apiFormat or official hostname', () => {
    expect(isAnthropicApi('https://api.anthropic.com/v1')).toBe(true);
    expect(isAnthropicApi('https://proxy.example.com/v1', 'anthropic')).toBe(true);
    expect(isAnthropicApi('https://api.openai.com/v1')).toBe(false);
  });

  it('normalizes base URL with and without /messages', () => {
    expect(normalizeAnthropicUrls('https://api.anthropic.com/v1/')).toEqual({
      base: 'https://api.anthropic.com/v1',
      modelsUrl: 'https://api.anthropic.com/v1/models',
      messagesUrl: 'https://api.anthropic.com/v1/messages',
    });
    expect(normalizeAnthropicUrls('https://api.anthropic.com/v1/messages')).toEqual({
      base: 'https://api.anthropic.com/v1',
      modelsUrl: 'https://api.anthropic.com/v1/models',
      messagesUrl: 'https://api.anthropic.com/v1/messages',
    });
    expect(normalizeAnthropicUrls('https://api.anthropic.com')).toEqual({
      base: 'https://api.anthropic.com/v1',
      modelsUrl: 'https://api.anthropic.com/v1/models',
      messagesUrl: 'https://api.anthropic.com/v1/messages',
    });
  });

  it('extracts system prompt and converts vision base64 blocks', () => {
    const result = toAnthropicMessages([
      { role: 'system', content: 'Be concise' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'What is this?' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,AAAA' } },
        ],
      },
      { role: 'assistant', content: 'A cat.' },
    ]);
    expect(result).toEqual({
      system: 'Be concise',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'What is this?' },
            {
              type: 'image',
              source: { type: 'base64', media_type: 'image/png', data: 'AAAA' },
            },
          ],
        },
        { role: 'assistant', content: 'A cat.' },
      ],
    });
  });

  it('parses Anthropic thinking, text, error, and usage events', () => {
    const state = { inputTokens: 0 };
    expect(
      parseAnthropicSseEvent(
        { type: 'message_start', message: { usage: { input_tokens: 100 } } },
        state,
        true
      )
    ).toBeNull();
    expect(state.inputTokens).toBe(100);

    expect(
      parseAnthropicSseEvent(
        { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hmm' } },
        state,
        true
      )
    ).toEqual({ content: 'hmm', meta: { isReasoning: true } });

    expect(
      parseAnthropicSseEvent(
        { type: 'content_block_delta', delta: { type: 'thinking_delta', thinking: 'hmm' } },
        state,
        false
      )
    ).toBeNull();

    expect(
      parseAnthropicSseEvent(
        { type: 'content_block_delta', delta: { type: 'text_delta', text: 'Hello' } },
        state,
        true
      )
    ).toEqual({ content: 'Hello' });

    expect(
      parseAnthropicSseEvent(
        { type: 'message_delta', usage: { output_tokens: 50 } },
        state,
        true
      )
    ).toEqual({
      content: '',
      meta: { usage: { promptTokens: 100, completionTokens: 50, totalTokens: 150 } },
    });

    expect(
      parseAnthropicSseEvent(
        { type: 'error', error: { message: 'bad key custom-secret-value-999' } },
        state,
        true,
        'custom-secret-value-999'
      )
    ).toEqual({ content: '上游返回错误：bad key [REDACTED]', meta: { isError: true } });

    expect(
      parseAnthropicSseEvent(
        { type: 'message_delta', delta: { stop_reason: 'refusal' }, usage: { output_tokens: 12 } },
        state,
        true
      )
    ).toEqual([
      {
        content: '',
        meta: { usage: { promptTokens: 100, completionTokens: 12, totalTokens: 112 } },
      },
      {
        content: '本次回复因触发平台内容安全策略被中止，请调整提问后重试。',
        meta: { isError: true },
      },
    ]);
  });

  it('merges consecutive same-role messages, drops empty messages and leading assistant', () => {
    const result = toAnthropicMessages([
      { role: 'assistant', content: 'Leading assistant' },
      { role: 'user', content: '   ' },
      { role: 'user', content: 'First' },
      { role: 'user', content: 'Second' },
      {
        role: 'user',
        content: [
          { type: 'text', text: 'Third' },
          { type: 'image_url', image_url: { url: 'data:image/png;base64,BBBB' } },
        ],
      },
      { role: 'assistant', content: 'Reply 1' },
      { role: 'assistant', content: 'Reply 2' },
    ]);
    expect(result).toEqual({
      system: '',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: 'First\n\nSecond' },
            { type: 'text', text: 'Third' },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'BBBB' } },
          ],
        },
        {
          role: 'assistant',
          content: 'Reply 1\n\nReply 2',
        },
      ],
    });
  });
});
