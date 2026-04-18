import { describe, it, expect, beforeEach, vi } from 'vitest';

const mockGetConfig = vi.fn();
vi.mock('../../store/llmConfig', () => ({
  getConfig: () => mockGetConfig(),
  ensureKeyCacheReady: () => Promise.resolve(),
}));

import { OpenAIProvider } from './openai';
import { AnthropicProvider } from './anthropic';

describe('explicit profileId resolution', () => {
  beforeEach(() => {
    mockGetConfig.mockReturnValue({
      activeProfileId: 'active-p',
      apiKey: 'sk-active-key',
      apiUrl: 'https://api.openai.com/v1',
      model: 'gpt-4o-mini',
      profiles: [
        {
          id: 'active-p',
          name: 'Active',
          apiUrl: 'https://api.openai.com/v1',
          apiKey: 'sk-active-key',
          model: 'gpt-4o-mini',
          compat: {},
        },
      ],
    });
  });

  it('OpenAIProvider throws 404 when explicit profileId is missing instead of falling back', async () => {
    const provider = new OpenAIProvider();
    await expect(
      provider.complete(
        {
          profileId: 'missing-profile',
          messages: [{ role: 'user', content: 'hi' }],
        },
        vi.fn()
      )
    ).rejects.toMatchObject({
      status: 404,
      message: expect.stringContaining('所选模型服务商不存在或已删除'),
    });
  });

  it('AnthropicProvider throws 404 when explicit profileId is missing instead of falling back', async () => {
    const provider = new AnthropicProvider();
    await expect(
      provider.complete(
        {
          profileId: 'missing-anthropic',
          messages: [{ role: 'user', content: 'hi' }],
        },
        vi.fn()
      )
    ).rejects.toMatchObject({
      status: 404,
      message: expect.stringContaining('所选模型服务商不存在或已删除'),
    });
  });

  it.each([
    ['data: {"error":{"message":"bad key KEY"}}', 'bad key [REDACTED]'],
    ['data: {"error":"KEY and Bearer secret_abcdefghijkl"}', '[REDACTED] and Bearer [REDACTED]'],
    ['event: error\ndata: {"message":"bad key KEY"}', 'bad key [REDACTED]'],
  ])('sanitizes and terminates HTTP 200 error streams (%s)', async (errorLine, expected) => {
    const secret = 'nonstandard-credential-1234';
    const config = mockGetConfig();
    config.profiles.push({ ...config.profiles[0], id: 'other', apiKey: secret });
    const body = [
      'data: {"choices":[{"delta":{"content":"ok"}}]}',
      errorLine.replace('KEY', secret),
      'data: {"choices":[{"delta":{"content":"ignored"}}]}',
      'data: [DONE]',
    ].join('\n\n');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(body)));
    const callback = vi.fn();
    try {
      await new OpenAIProvider().complete({ profileId: 'other', messages: [] }, callback);
      expect(callback).toHaveBeenCalledWith('ok', undefined);
      expect(callback).toHaveBeenCalledWith(`上游返回错误：${expected}`, { isError: true });
      expect(callback.mock.calls.map(([text]) => text)).toEqual(['ok', `上游返回错误：${expected}`, '[DONE]']);
      expect(JSON.stringify(callback.mock.calls)).not.toContain(secret);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('OpenAIProvider delegates to AnthropicProvider when provider=anthropic and apiFormat is empty', async () => {
    const fetchMock = vi.fn().mockResolvedValue(
      new Response('data: {"type":"message_stop"}\n\n', {
        status: 200,
        headers: { 'Content-Type': 'text/event-stream' },
      })
    );
    vi.stubGlobal('fetch', fetchMock);
    mockGetConfig.mockReturnValue({
      activeProfileId: 'ant-proxy',
      apiKey: 'sk-ant-proxy',
      apiUrl: 'https://proxy.example.com/v1',
      model: 'claude-test',
      profiles: [
        {
          id: 'ant-proxy',
          name: 'Claude Proxy',
          provider: 'anthropic',
          apiFormat: '',
          apiUrl: 'https://proxy.example.com/v1',
          apiKey: 'sk-ant-proxy',
          model: 'claude-test',
          compat: {},
        },
      ],
    });
    try {
      const provider = new OpenAIProvider();
      await provider.complete(
        { messages: [{ role: 'user', content: 'hi' }] },
        vi.fn()
      );
      expect(fetchMock).toHaveBeenCalledTimes(1);
      expect(fetchMock.mock.calls[0][0]).toBe('https://proxy.example.com/v1/messages');
      expect(fetchMock.mock.calls[0][1].headers['x-api-key']).toBe('sk-ant-proxy');
    } finally {
      vi.unstubAllGlobals();
    }
  });
});
