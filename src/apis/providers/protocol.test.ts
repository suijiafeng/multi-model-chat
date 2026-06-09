import { describe, it, expect, vi } from 'vitest';
import {
  normalizeCompat,
  normalizeCustomHeaders,
  isSameOrigin,
  isValidCustomHeaderName,
  normalizeOpenAiUrls,
  normalizeAnthropicUrls,
  buildProviderHeaders,
  resolveDialect,
  buildOpenAiChatBody,
  buildAnthropicMessagesBody,
  buildOllamaChatBody,
  buildProviderThinkParams,
  buildSamplingParams,
  buildProtocolProbeBody,
  adaptRequestBodyOn400,
  fetchJsonWithAdaptiveRetry,
  redactSecrets,
  type ProtocolMessage,
} from '../../../shared/llmProtocol';

describe('普通聊天请求兼容基线', () => {
  it('OpenAI 兼容接口只发送普通多轮消息和采样参数，不透传工具字段', () => {
    const messages = [
      { role: 'system', content: '简短回答' },
      { role: 'user', content: '你好' },
      { role: 'assistant', content: '你好！', tool_calls: [], tool_call_id: 'unused' },
      { role: 'user', content: '继续' },
    ];
    expect(
      buildOpenAiChatBody({
        apiUrl: 'https://gateway.example/v1',
        model: 'custom-model',
        messages,
        options: { temperature: 0, topP: 0.8, maxTokens: 256 },
      })
    ).toStrictEqual({
      model: 'custom-model',
      messages: [
        { role: 'system', content: '简短回答' },
        { role: 'user', content: '你好' },
        { role: 'assistant', content: '你好！' },
        { role: 'user', content: '继续' },
      ],
      stream: true,
      temperature: 0,
      top_p: 0.8,
      max_tokens: 256,
    });
  });

  const imageMessages = (): ProtocolMessage[] => [
    {
      role: 'user',
      content: [
        { type: 'text', text: '描述图片' },
        { type: 'image_url', image_url: { url: 'data:image/png;base64,QUJDRA==' } },
      ],
    },
  ];

  it('OpenAI 保留图文消息和用量设置，不附加工具定义', () => {
    expect(
      buildOpenAiChatBody({ apiUrl: 'https://api.openai.com/v1', model: 'gpt-4o', messages: imageMessages() })
    ).toStrictEqual({
      model: 'gpt-4o',
      messages: imageMessages(),
      stream: true,
      stream_options: { include_usage: true },
    });
  });

  it('Anthropic 转换图文内容块，不附加工具定义', () => {
    expect(buildAnthropicMessagesBody({ model: 'claude-sonnet-4-5', messages: imageMessages() })).toStrictEqual({
      model: 'claude-sonnet-4-5',
      messages: [
        {
          role: 'user',
          content: [
            { type: 'text', text: '描述图片' },
            { type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJDRA==' } },
          ],
        },
      ],
      stream: true,
      max_tokens: 4096,
    });
  });

  it('Ollama 分离文本和图片数据，不附加工具定义', () => {
    expect(buildOllamaChatBody({ model: 'llava', messages: imageMessages() })).toStrictEqual({
      model: 'llava',
      messages: [{ role: 'user', content: '描述图片', images: ['QUJDRA=='] }],
      stream: true,
      think: false,
    });
  });

  it.each([
    { protocol: 'openai' as const, model: 'gpt-4o', limit: { max_tokens: 16 } },
    { protocol: 'anthropic' as const, model: 'claude-sonnet-4-5', limit: { max_tokens: 16 } },
    { protocol: 'ollama' as const, model: 'llama3.2', limit: { options: { num_predict: 8 } } },
  ])('$protocol 连接探测只发送非流式短消息和输出上限', ({ protocol, model, limit }) => {
    expect(buildProtocolProbeBody({ protocol, model })).toStrictEqual({
      model,
      messages: [{ role: 'user', content: 'Hi' }],
      stream: false,
      ...limit,
    });
  });
});

describe('compat normalization & declarative dialect resolution', () => {
  it('strips auto/invalid compat entries', () => {
    expect(
      normalizeCompat({
        thinkingFormat: 'auto',
        tokenLimitParam: 'bogus',
        streamUsage: true,
        extra: 123,
      })
    ).toEqual({ streamUsage: true });
    expect(normalizeCompat(null)).toEqual({});
  });

  it('lets explicit compat override soft defaults for custom gateways', () => {
    const gateway = 'https://gateway.internal.example/v1';
    expect(resolveDialect({ apiUrl: gateway, model: 'custom-model' })).toMatchObject({
      id: 'generic-openai',
      protocol: 'openai',
      thinkingFormat: 'none',
      tokenLimitParam: 'max_tokens',
      streamUsage: false,
    });

    const overridden = resolveDialect({
      apiUrl: gateway,
      model: 'custom-model',
      compat: {
        thinkingFormat: 'enable_thinking',
        tokenLimitParam: 'max_completion_tokens',
        streamUsage: true,
      },
    });
    expect(overridden).toMatchObject({
      thinkingFormat: 'enable_thinking',
      tokenLimitParam: 'max_completion_tokens',
      streamUsage: true,
    });

    expect(
      buildOpenAiChatBody({
        apiUrl: gateway,
        model: 'custom-model',
        messages: [{ role: 'user', content: 'hi' }],
        think: true,
        options: { maxTokens: 512, temperature: 0.4 },
        compat: {
          thinkingFormat: 'enable_thinking',
          tokenLimitParam: 'max_completion_tokens',
          streamUsage: true,
        },
      })
    ).toEqual({
      model: 'custom-model',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      stream_options: { include_usage: true },
      temperature: 0.4,
      max_completion_tokens: 512,
      enable_thinking: true,
    });
  });

  it('handles thinking_toggle and reasoning_effort overrides', () => {
    expect(
      buildProviderThinkParams('https://relay.example/v1', false, 'high', 'm', {
        thinkingFormat: 'thinking_toggle',
      })
    ).toEqual({ thinking: { type: 'disabled' } });

    expect(
      buildProviderThinkParams('https://relay.example/v1', false, 'high', 'm', {
        thinkingFormat: 'reasoning_effort_with_none',
      })
    ).toEqual({ reasoning_effort: 'none' });
  });
});

describe('vendor sampling guards', () => {
  it('omits both temperature and top_p for OpenAI o1/o3/o4 models', () => {
    expect(
      buildSamplingParams({ model: 'o3-mini', temperature: 0.7, topP: 0.9, maxTokens: 1024 })
    ).toEqual({ max_completion_tokens: 1024 });
    expect(
      buildSamplingParams({ model: 'openai/o4-mini', temperature: 0.2, topP: 0.8, maxTokens: 256 })
    ).toEqual({ max_completion_tokens: 256 });
  });

  it('prevents Anthropic temperature + top_p conflict when thinking is disabled', () => {
    const both = buildAnthropicMessagesBody({
      model: 'claude-sonnet-4-5',
      messages: [{ role: 'user', content: 'hi' }],
      think: false,
      options: { temperature: 0.5, topP: 0.9, maxTokens: 1024 },
    });
    expect(both.temperature).toBe(0.5);
    expect(both.top_p).toBeUndefined();

    const topPOnly = buildAnthropicMessagesBody({
      model: 'claude-sonnet-4-5',
      messages: [{ role: 'user', content: 'hi' }],
      think: false,
      options: { topP: 0.85, maxTokens: 1024 },
    });
    expect(topPOnly.temperature).toBeUndefined();
    expect(topPOnly.top_p).toBe(0.85);

    const thinkingOn = buildAnthropicMessagesBody({
      model: 'claude-sonnet-4-5',
      messages: [{ role: 'user', content: 'hi' }],
      think: true,
      options: { temperature: 0.5, topP: 0.9, reasoningEffort: 'low', maxTokens: 500 },
    });
    expect(thinkingOn.temperature).toBeUndefined();
    expect(thinkingOn.top_p).toBeUndefined();
    expect(thinkingOn.thinking).toEqual({ type: 'enabled', budget_tokens: 2048 });
    expect(thinkingOn.max_tokens).toBe(3072);
  });

  it('honors compat tokenLimitParam when building probe body', () => {
    expect(
      buildProtocolProbeBody({
        protocol: 'openai',
        model: 'future-reasoning-x',
        compat: { tokenLimitParam: 'max_completion_tokens' },
      })
    ).toEqual({
      model: 'future-reasoning-x',
      messages: [{ role: 'user', content: 'Hi' }],
      stream: false,
      max_completion_tokens: 32,
    });
  });
});

describe('adaptRequestBodyOn400', () => {
  it('swaps max_tokens and max_completion_tokens only for non-Anthropic protocols', () => {
    const res1 = adaptRequestBodyOn400(
      { model: 'm', messages: [], stream: true, max_tokens: 100 },
      400,
      "Unsupported parameter: 'max_tokens'. Use 'max_completion_tokens' instead."
    );
    expect(res1).toEqual({
      body: { model: 'm', messages: [], stream: true, max_completion_tokens: 100 },
      changed: true,
      action: 'swap:max_tokens->max_completion_tokens',
    });

    const res2 = adaptRequestBodyOn400(
      { model: 'm', messages: [], stream: false, max_completion_tokens: 32 },
      400,
      "Unknown parameter: 'max_completion_tokens'"
    );
    expect(res2?.body).toEqual({ model: 'm', messages: [], stream: false, max_tokens: 32 });

    expect(
      adaptRequestBodyOn400(
        { model: 'claude', messages: [], stream: true, max_tokens: 100 },
        400,
        "Unsupported parameter: 'max_tokens'",
        { protocol: 'anthropic' }
      )
    ).toBeNull();
  });

  it('drops stream_options, resolves temp/top_p conflict, and drops unsupported thinking/sampling', () => {
    expect(
      adaptRequestBodyOn400(
        { model: 'm', messages: [], stream_options: { include_usage: true } },
        400,
        'Unknown name "stream_options": Cannot find field.'
      )?.body
    ).toEqual({ model: 'm', messages: [] });

    expect(
      adaptRequestBodyOn400(
        { model: 'm', messages: [], temperature: 0.7, top_p: 0.9 },
        400,
        'temperature and top_p cannot both be specified'
      )?.body
    ).toEqual({ model: 'm', messages: [], temperature: 0.7 });

    expect(
      adaptRequestBodyOn400(
        { model: 'm', messages: [], temperature: 0.3 },
        400,
        "Unsupported value: 'temperature' does not support 0.3 with this model. Only the default (1) value is supported."
      )?.body
    ).toEqual({ model: 'm', messages: [] });

    expect(
      adaptRequestBodyOn400(
        { model: 'm', messages: [], reasoning_effort: 'high' },
        400,
        "Unrecognized parameter: 'reasoning_effort'"
      )?.body
    ).toEqual({ model: 'm', messages: [] });

    // Range validation error must NOT silently strip user temperature
    expect(
      adaptRequestBodyOn400(
        { model: 'm', messages: [], temperature: 5 },
        400,
        'temperature must be between 0 and 2'
      )
    ).toBeNull();
  });
});

describe('fetchJsonWithAdaptiveRetry', () => {
  it('converges across sequential 400 parameter rejections', async () => {
    const seenBodies: Array<Record<string, unknown>> = [];
    const fetchImpl = vi.fn(async (_url: string, init?: RequestInit) => {
      const parsed = JSON.parse(String(init?.body)) as Record<string, unknown>;
      seenBodies.push(parsed);
      if (parsed.stream_options) {
        return new Response(JSON.stringify({ error: { message: 'Unknown parameter: stream_options' } }), {
          status: 400,
        });
      }
      if (parsed.max_tokens !== undefined) {
        return new Response(
          JSON.stringify({ error: { message: "Use 'max_completion_tokens' instead of 'max_tokens'" } }),
          { status: 400 }
        );
      }
      return new Response('ok', { status: 200 });
    });

    const { response, errorDetail } = await fetchJsonWithAdaptiveRetry({
      fetchImpl,
      url: 'https://gateway.example/v1/chat/completions',
      headers: { 'Content-Type': 'application/json' },
      body: {
        model: 'next-gen-model',
        messages: [{ role: 'user', content: 'hi' }],
        stream: true,
        stream_options: { include_usage: true },
        max_tokens: 256,
      },
      protocol: 'openai',
      readError: async (res) => (await res.json()).error.message,
    });

    expect(response?.ok).toBe(true);
    expect(errorDetail).toBe('');
    expect(seenBodies).toHaveLength(3);
    expect(seenBodies[2]).toEqual({
      model: 'next-gen-model',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      max_completion_tokens: 256,
    });
  });

  it('returns errorDetail without looping on unrecoverable 400 errors', async () => {
    const fetchImpl = vi.fn(async () => new Response('invalid model name', { status: 400 }));
    const { response, errorDetail } = await fetchJsonWithAdaptiveRetry({
      fetchImpl,
      url: 'https://gateway.example/v1/chat/completions',
      headers: {},
      body: { model: 'bad', messages: [] },
      protocol: 'openai',
      readError: (res) => res.text(),
    });
    expect(response?.status).toBe(400);
    expect(errorDetail).toBe('invalid model name');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('custom auth headers, extra headers, and URL query preservation', () => {
  it('validates custom header names and rejects forbidden headers and CRLF values', () => {
    expect(isValidCustomHeaderName('HTTP-Referer')).toBe(true);
    expect(isValidCustomHeaderName('OpenAI-Organization')).toBe(true);
    expect(isValidCustomHeaderName('X-Custom-Token')).toBe(true);
    expect(isValidCustomHeaderName('Host')).toBe(false);
    expect(isValidCustomHeaderName('cookie')).toBe(false);
    expect(isValidCustomHeaderName('Content-Type')).toBe(false);
    expect(isValidCustomHeaderName('Referer')).toBe(false);
    expect(isValidCustomHeaderName('X-Forwarded-For')).toBe(false);
    expect(isValidCustomHeaderName('Bad Header')).toBe(false);

    expect(
      normalizeCustomHeaders({
        'HTTP-Referer': 'https://chat.example',
        'X-Title': 'My App',
        Host: 'evil.example',
        'X-Inject': 'ok\r\nEvil: true',
        'X-Empty': '   ',
        'X-TooLong': 'a'.repeat(600),
      })
    ).toEqual({
      'HTTP-Referer': 'https://chat.example',
      'X-Title': 'My App',
    });

    const twelve = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`X-H-${i}`, String(i)]));
    expect(Object.keys(normalizeCustomHeaders(twelve))).toHaveLength(10);
  });

  it('normalizes authType, authHeader, and extraHeaders in compat', () => {
    expect(
      normalizeCompat({
        authType: 'custom',
        authHeader: 'X-Gateway-Token',
        extraHeaders: { 'X-Tenant': 't1', Cookie: 'a=b' },
      })
    ).toEqual({
      authType: 'custom',
      authHeader: 'X-Gateway-Token',
      extraHeaders: { 'X-Tenant': 't1' },
    });

    expect(
      normalizeCompat({
        authType: 'bearer',
        authHeader: 'X-Ignored',
      })
    ).toEqual({ authType: 'bearer' });

    expect(
      normalizeCompat({
        authType: 'custom',
        authHeader: 'Host',
      })
    ).toEqual({ authType: 'custom' });
  });

  it('builds protocol-appropriate auth headers including Azure, Gemini, custom, and none', () => {
    expect(buildProviderHeaders({ protocol: 'openai', apiKey: 'sk-1' })).toEqual({
      'Content-Type': 'application/json',
      Authorization: 'Bearer sk-1',
    });

    expect(
      buildProviderHeaders({ protocol: 'anthropic', apiKey: 'ak-1', directBrowser: true })
    ).toEqual({
      'Content-Type': 'application/json',
      'anthropic-version': '2023-06-01',
      'anthropic-dangerous-direct-browser-access': 'true',
      'x-api-key': 'ak-1',
    });

    expect(
      buildProviderHeaders({
        protocol: 'openai',
        apiKey: 'az-key',
        compat: { authType: 'api-key', extraHeaders: { 'api-key': 'stale', 'X-Org': 'o1' } },
      })
    ).toEqual({
      'Content-Type': 'application/json',
      'X-Org': 'o1',
      'api-key': 'az-key',
    });

    expect(
      buildProviderHeaders({
        protocol: 'openai',
        apiKey: 'gm-key',
        compat: { authType: 'x-goog-api-key' },
      })
    ).toEqual({
      'Content-Type': 'application/json',
      'x-goog-api-key': 'gm-key',
    });

    expect(
      buildProviderHeaders({
        protocol: 'openai',
        apiKey: 'gw-secret',
        compat: { authType: 'custom', authHeader: 'X-Gateway-Token' },
      })
    ).toEqual({
      'Content-Type': 'application/json',
      'X-Gateway-Token': 'gw-secret',
    });

    expect(
      buildProviderHeaders({
        protocol: 'openai',
        apiKey: 'ignored',
        compat: { authType: 'none', extraHeaders: { 'X-Title': 'Demo' } },
      })
    ).toEqual({
      'Content-Type': 'application/json',
      'X-Title': 'Demo',
    });
  });

  it('preserves query parameters like Azure api-version during URL normalization', () => {
    expect(
      normalizeOpenAiUrls(
        'https://res.openai.azure.com/openai/deployments/gpt-4o?api-version=2024-10-21'
      )
    ).toEqual({
      base: 'https://res.openai.azure.com/openai/deployments/gpt-4o?api-version=2024-10-21',
      modelsUrl: 'https://res.openai.azure.com/openai/deployments/gpt-4o/models?api-version=2024-10-21',
      chatUrl:
        'https://res.openai.azure.com/openai/deployments/gpt-4o/chat/completions?api-version=2024-10-21',
      imagesUrl:
        'https://res.openai.azure.com/openai/deployments/gpt-4o/images/generations?api-version=2024-10-21',
    });

    expect(
      normalizeOpenAiUrls(
        'https://res.openai.azure.com/openai/deployments/gpt-4o/chat/completions?api-version=2024-10-21'
      ).chatUrl
    ).toBe(
      'https://res.openai.azure.com/openai/deployments/gpt-4o/chat/completions?api-version=2024-10-21'
    );

    expect(normalizeAnthropicUrls('https://proxy.example/v1/messages?v=2')).toEqual({
      base: 'https://proxy.example/v1?v=2',
      modelsUrl: 'https://proxy.example/v1/models?v=2',
      messagesUrl: 'https://proxy.example/v1/messages?v=2',
    });
  });
});

describe('official vendor dialect fixes & max_tokens clamping', () => {
  it('omits invalid reasoning_effort=none on Gemini 2.5 Pro / 3 while keeping it on Gemini 2.5 Flash', () => {
    const url = 'https://generativelanguage.googleapis.com/v1beta/openai';
    expect(buildProviderThinkParams(url, false, 'medium', 'gemini-2.5-pro')).toEqual({});
    expect(buildProviderThinkParams(url, false, 'medium', 'gemini-3-flash')).toEqual({});
    expect(buildProviderThinkParams(url, false, 'medium', 'gemini-3-pro')).toEqual({});
    expect(buildProviderThinkParams(url, true, 'high', 'gemini-3-pro')).toEqual({
      reasoning_effort: 'high',
    });
    expect(buildProviderThinkParams(url, false, 'medium', 'gemini-2.5-flash')).toEqual({
      reasoning_effort: 'none',
    });
  });

  it('sends thinking toggle for DeepSeek and scopes DashScope enable_thinking to Qwen3/QwQ models', () => {
    expect(buildProviderThinkParams('https://api.deepseek.com/v1', false, 'medium', 'deepseek-reasoner')).toEqual({
      thinking: { type: 'disabled' },
    });
    expect(buildProviderThinkParams('https://api.deepseek.com/v1', true, 'medium', 'deepseek-reasoner')).toEqual({
      thinking: { type: 'enabled' },
    });
    expect(
      buildProviderThinkParams('https://dashscope.aliyuncs.com/compatible-mode/v1', true, 'medium', 'qwen3-235b')
    ).toEqual({ enable_thinking: true });
    expect(
      buildProviderThinkParams('https://dashscope.aliyuncs.com/compatible-mode/v1', true, 'medium', 'qwen-vl-max')
    ).toEqual({});
  });

  it('clamps oversized max_tokens/max_completion_tokens on HTTP 400 without mis-swapping field names', () => {
    const clampedOpenAi = adaptRequestBodyOn400(
      { model: 'm', messages: [], stream: true, max_tokens: 32768 },
      400,
      'max_tokens exceeds the maximum allowed value of 8192'
    );
    expect(clampedOpenAi).toEqual({
      body: { model: 'm', messages: [], stream: true, max_tokens: 8192 },
      changed: true,
      action: 'clamp:max_tokens->8192',
    });

    const clampedRange = adaptRequestBodyOn400(
      { model: 'gpt-5', messages: [], stream: true, max_completion_tokens: 65536 },
      400,
      'max_completion_tokens must be in range [1, 16384]'
    );
    expect(clampedRange?.body).toEqual({
      model: 'gpt-5',
      messages: [],
      stream: true,
      max_completion_tokens: 16384,
    });

    // Anthropic thinking budget stays strictly below clamped max_tokens
    const clampedAnthropic = adaptRequestBodyOn400(
      {
        model: 'claude',
        messages: [],
        stream: true,
        max_tokens: 16000,
        thinking: { type: 'enabled', budget_tokens: 8192 },
      },
      400,
      'max_tokens must be <= 4096',
      { protocol: 'anthropic' }
    );
    expect(clampedAnthropic?.body).toEqual({
      model: 'claude',
      messages: [],
      stream: true,
      max_tokens: 4096,
      thinking: { type: 'enabled', budget_tokens: 3072 },
    });

    const droppedTinyThinking = adaptRequestBodyOn400(
      {
        model: 'claude',
        messages: [],
        stream: true,
        max_tokens: 8192,
        thinking: { type: 'enabled', budget_tokens: 4096 },
      },
      400,
      'max_tokens must be at most 1024',
      { protocol: 'anthropic' }
    );
    expect(droppedTinyThinking?.body).toEqual({
      model: 'claude',
      messages: [],
      stream: true,
      max_tokens: 1024,
    });
  });

  it('redacts echoed API keys and token patterns from error messages', () => {
    expect(redactSecrets('invalid key: abc', 'abc')).toBe('invalid key: [REDACTED]');
    const raw =
      'Invalid key sk-proj-1234567890abcdef and Authorization: Bearer tok_super_secret_value plus AIzaSyB12345678901234567890 and custom-secret-xyz';
    const clean = redactSecrets(raw, 'custom-secret-xyz');
    expect(clean).not.toContain('sk-proj-1234567890abcdef');
    expect(clean).not.toContain('tok_super_secret_value');
    expect(clean).not.toContain('AIzaSyB12345678901234567890');
    expect(clean).not.toContain('custom-secret-xyz');
    expect(clean).toContain('[REDACTED]');
  });

  it('adapts Moonshot temperature=1 errors and xAI camelCase reasoningEffort errors', () => {
    const moonshot = adaptRequestBodyOn400(
      { model: 'kimi-k2.5', messages: [], stream: true, temperature: 0.7 },
      400,
      'invalid temperature: only 1 is allowed for this model'
    );
    expect(moonshot).toEqual({
      body: { model: 'kimi-k2.5', messages: [], stream: true },
      changed: true,
      action: 'drop:temperature',
    });

    const xai = adaptRequestBodyOn400(
      { model: 'grok-3', messages: [], stream: true, reasoning_effort: 'medium' },
      400,
      'Model grok-3 does not support parameter reasoningEffort'
    );
    expect(xai).toEqual({
      body: { model: 'grok-3', messages: [], stream: true },
      changed: true,
      action: 'drop:reasoning_effort',
    });
  });

  it('resolves SiliconFlow, Moonshot, Ollama URLs, and supportsReasoningEffort per vendor', async () => {
    const { resolveDialect, normalizeOllamaModelsUrl, supportsReasoningEffort } = await import('../../../shared/llmProtocol');
    expect(
      resolveDialect({ apiUrl: 'https://api.siliconflow.cn/v1', model: 'Qwen/Qwen3-32B' })
    ).toMatchObject({ id: 'siliconflow', thinkingFormat: 'enable_thinking', streamUsage: true });
    expect(
      resolveDialect({ apiUrl: 'https://api.moonshot.cn/v1', model: 'kimi-k2.5' })
    ).toMatchObject({ id: 'moonshot', thinkingFormat: 'thinking_toggle', streamUsage: true });
    expect(
      resolveDialect({ apiUrl: 'https://relay.example.com/v1', model: 'o3-mini' })
    ).toMatchObject({ thinkingFormat: 'reasoning_effort', tokenLimitParam: 'max_completion_tokens' });

    expect(supportsReasoningEffort('thinking_budget')).toBe(true);
    expect(supportsReasoningEffort('reasoning_effort')).toBe(true);
    expect(supportsReasoningEffort('reasoning_effort_with_none')).toBe(true);
    expect(supportsReasoningEffort('thinking_toggle')).toBe(false);
    expect(supportsReasoningEffort('enable_thinking')).toBe(false);
    expect(supportsReasoningEffort('ollama_think')).toBe(false);
    expect(supportsReasoningEffort('none')).toBe(false);

    expect(normalizeOllamaModelsUrl('http://localhost:11434')).toBe('http://localhost:11434/v1/models');
    expect(normalizeOllamaModelsUrl('http://localhost:11434/v1')).toBe('http://localhost:11434/v1/models');
  });

  it('handles Ollama thinking 400 retry, Ollama chat body, and expanded mainstream vendor dialects', () => {
    // Ollama 0.9+ rejects `think` on non-thinking models with message mentioning "thinking"
    const adaptedOllama = adaptRequestBodyOn400(
      { model: 'llama3.2', messages: [{ role: 'user', content: 'hi' }], stream: true, think: false },
      400,
      '"llama3.2" does not support thinking',
      { protocol: 'ollama' }
    );
    expect(adaptedOllama).toEqual({
      body: { model: 'llama3.2', messages: [{ role: 'user', content: 'hi' }], stream: true },
      changed: true,
      action: 'drop:think',
    });

    expect(
      buildOllamaChatBody({
        model: 'qwen3:8b',
        messages: [{ role: 'user', content: 'hi' }],
        think: true,
        options: { temperature: 0.4, topP: 0.9, maxTokens: 512 },
      })
    ).toEqual({
      model: 'qwen3:8b',
      messages: [{ role: 'user', content: 'hi' }],
      stream: true,
      think: true,
      options: { temperature: 0.4, top_p: 0.9, num_predict: 512 },
    });

    // Volcengine Ark (Doubao), DashScope Intl, Zhipu CN/Intl, Moonshot Intl, OpenRouter, legacy Claude
    expect(
      resolveDialect({ apiUrl: 'https://ark.cn-beijing.volces.com/api/v3', model: 'doubao-seed-1.6' })
    ).toMatchObject({ id: 'volcengine', thinkingFormat: 'thinking_toggle', streamUsage: true });
    expect(
      resolveDialect({ apiUrl: 'https://dashscope-intl.aliyuncs.com/compatible-mode/v1', model: 'qwen3-32b' })
    ).toMatchObject({ id: 'dashscope', thinkingFormat: 'enable_thinking', streamUsage: true });
    expect(
      resolveDialect({ apiUrl: 'https://api.z.ai/api/paas/v4', model: 'glm-4.5' })
    ).toMatchObject({ id: 'zhipu', thinkingFormat: 'thinking_toggle' });
    expect(
      resolveDialect({ apiUrl: 'https://open.bigmodel.cn/api/paas/v4', model: 'glm-4-flash' })
    ).toMatchObject({ id: 'zhipu', thinkingFormat: 'none' });
    expect(
      resolveDialect({ apiUrl: 'https://api.moonshot.ai/v1', model: 'kimi-k2.5' })
    ).toMatchObject({ id: 'moonshot', thinkingFormat: 'thinking_toggle', streamUsage: true });
    expect(
      resolveDialect({ apiUrl: 'https://openrouter.ai/api/v1', model: 'anthropic/claude-sonnet-4' })
    ).toMatchObject({ id: 'openrouter', thinkingFormat: 'reasoning_effort', streamUsage: true });
    expect(
      resolveDialect({ apiUrl: 'https://openrouter.ai/api/v1', model: 'openai/gpt-4o' })
    ).toMatchObject({ id: 'openrouter', thinkingFormat: 'none', streamUsage: true });
    expect(
      resolveDialect({ apiUrl: 'https://api.anthropic.com/v1', model: 'claude-3-5-sonnet-20241022' })
    ).toMatchObject({ id: 'anthropic-native', thinkingFormat: 'none' });
    expect(
      resolveDialect({ apiUrl: 'https://api.anthropic.com/v1', model: 'claude-sonnet-4-5' })
    ).toMatchObject({ id: 'anthropic-native', thinkingFormat: 'thinking_budget' });
  });

  it('builds image generation payloads and extracts OpenAI & SiliconFlow image responses', async () => {
    const {
      buildImageGenerationBody,
      extractGeneratedImages,
      extractLastUserPrompt,
    } = await import('../../../shared/llmProtocol');

    expect(
      extractLastUserPrompt([
        { role: 'user', content: 'first' },
        { role: 'assistant', content: 'reply' },
        { role: 'user', content: '一只在窗台晒太阳的橘猫' },
      ])
    ).toBe('一只在窗台晒太阳的橘猫');

    expect(buildImageGenerationBody({ model: 'gpt-image-1', prompt: 'cat' })).toEqual({
      model: 'gpt-image-1',
      prompt: 'cat',
      n: 1,
    });

    expect(
      extractGeneratedImages({
        data: [{ b64_json: 'AAAA', revised_prompt: 'A warm sunlit orange cat' }],
      })
    ).toEqual({
      images: [{ url: 'data:image/png;base64,AAAA', name: 'generated-1.png' }],
      revisedPrompt: 'A warm sunlit orange cat',
    });

    expect(
      extractGeneratedImages({
        images: [{ url: 'https://cdn.example/flux.png' }],
      })
    ).toEqual({
      images: [{ url: 'https://cdn.example/flux.png', name: 'generated-1.png' }],
      revisedPrompt: '',
    });
  });
});

describe('isSameOrigin', () => {
  it('matches identical HTTP(S) origins across paths, queries, casing, whitespace, and default ports', () => {
    expect(isSameOrigin('https://api.example.com/v1', 'https://api.example.com/v2/chat?k=1')).toBe(true);
    expect(isSameOrigin('https://API.EXAMPLE.COM:443/v1', '  https://api.example.com/v1  ')).toBe(true);
    expect(isSameOrigin('http://localhost:80/v1', 'http://localhost/v1')).toBe(true);
    expect(isSameOrigin('http://127.0.0.1:11434/v1', 'http://127.0.0.1:11434/api/chat')).toBe(true);
    expect(isSameOrigin('http://[::1]:11434/v1', 'http://[::1]:11434/api/chat')).toBe(true);
  });

  it('rejects mismatched schemes, hosts, ports, invalid/empty inputs, blob URLs, and opaque origins', () => {
    expect(isSameOrigin('http://api.example.com/v1', 'https://api.example.com/v1')).toBe(false);
    expect(isSameOrigin('https://api.example.com/v1', 'https://other.example.com/v1')).toBe(false);
    expect(isSameOrigin('http://localhost:11434/v1', 'http://localhost:11435/v1')).toBe(false);
    expect(isSameOrigin('http://[::1]:11434/v1', 'http://[::1]:11435/v1')).toBe(false);
    expect(isSameOrigin('', 'https://api.example.com/v1')).toBe(false);
    expect(isSameOrigin(null, undefined)).toBe(false);
    expect(isSameOrigin({ toString() { throw new Error('boom'); } }, 'https://api.example.com/v1')).toBe(false);
    expect(isSameOrigin('not-a-url', 'not-a-url')).toBe(false);
    expect(isSameOrigin('/relative/path', '/relative/path')).toBe(false);
    expect(isSameOrigin('blob:https://api.example.com/123', 'https://api.example.com/v1')).toBe(false);
    expect(isSameOrigin('blob:https://api.example.com/123', 'blob:https://api.example.com/456')).toBe(false);
    expect(isSameOrigin('file:///tmp/a', 'file:///tmp/b')).toBe(false);
    expect(isSameOrigin('data:text/plain,a', 'data:text/plain,b')).toBe(false);
  });
});
