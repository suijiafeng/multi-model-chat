import {
  isAnthropicUpstream,
  isOpenAiReasoningOnlyModel,
  normalizeCompat,
  normalizeEffort,
  usesMaxCompletionTokens,
} from './compat.js';
import {
  ANTHROPIC_VERSION,
  THINK_BUDGET_BY_EFFORT,
  type CompatConfig,
  type DialectContext,
  type EffectiveThinkingFormat,
  type EffectiveTokenLimitParam,
  type ProviderDialect,
  type ProviderProtocol,
  type RawCompatInput,
  type ReasoningEffort,
  type ResolvedDialect,
  type SamplingOptions,
} from './types.js';

const LEGACY_CLAUDE_NON_THINKING_RE =
  /(?:^|\/)claude-(?:2(?:\.\d)?|instant|3-(?:opus|sonnet|haiku)|3[.-]5-)/i;

const OPENROUTER_REASONING_RE =
  /(?:^|\/)(?:o[134](?:-|\b)|gpt-[5-9]|claude-(?:3[.-]7|sonnet-4|opus-4|haiku-4|4)|gemini-(?:2\.5|[3-9])|deepseek-(?:r1|reasoner)|qwq|qwen3(?:\.\d+)?(?:-|:|\b)|grok-(?:3-mini|[4-9])|glm-(?:z1|4\.[5-9]|[5-9])|kimi-k2|minimax-m[12])|thinking|reasoner/i;

export const PROVIDER_DIALECTS: readonly ProviderDialect[] = [
  {
    id: 'anthropic-native',
    match: ({ apiUrl, protocol, apiFormat, provider }) =>
      protocol === 'anthropic' || isAnthropicUpstream(apiUrl, apiFormat || provider),
    thinkingFormat: ({ model }) =>
      LEGACY_CLAUDE_NON_THINKING_RE.test(String(model || '')) ? 'none' : 'thinking_budget',
    streamUsage: false,
    tokenLimitParam: 'max_tokens',
  },
  {
    id: 'gemini-openai',
    match: ({ apiUrl }) => /generativelanguage\.googleapis\.com/i.test(apiUrl),
    // Gemini 2.5 Pro/3 拒绝 reasoning_effort=none，仅 2.5 非 Pro 支持
    thinkingFormat: ({ model }) =>
      /gemini-(?:2\.5-pro|[3-9])/i.test(String(model || ''))
        ? 'reasoning_effort'
        : 'reasoning_effort_with_none',
    streamUsage: false,
  },
  {
    id: 'openai',
    match: ({ apiUrl }) => /api\.openai\.com/i.test(apiUrl),
    thinkingFormat: ({ model }) => (usesMaxCompletionTokens(model) ? 'reasoning_effort' : 'none'),
    streamUsage: true,
  },
  {
    id: 'deepseek',
    match: ({ apiUrl }) => /api\.deepseek\.com/i.test(apiUrl),
    thinkingFormat: 'thinking_toggle',
    streamUsage: true,
  },
  {
    id: 'dashscope',
    match: ({ apiUrl }) => /dashscope(?:-intl)?\.aliyuncs\.com/i.test(apiUrl),
    // 默认仅对 Qwen3/QwQ/thinking 模型传 enable_thinking，避免旧模型报 400
    thinkingFormat: ({ model }) =>
      /qwen3|qwq|thinking/i.test(String(model || '')) ? 'enable_thinking' : 'none',
    streamUsage: true,
  },
  {
    id: 'zhipu',
    match: ({ apiUrl }) => /open\.bigmodel\.cn|api\.z\.ai/i.test(apiUrl),
    thinkingFormat: ({ model }) =>
      /glm-(?:4\.[5-9]|[5-9]|z1)/i.test(String(model || '')) ? 'thinking_toggle' : 'none',
    streamUsage: false,
  },
  {
    id: 'siliconflow',
    match: ({ apiUrl }) => /api\.siliconflow\.cn/i.test(apiUrl),
    thinkingFormat: ({ model }) =>
      /qwen3|qwq|thinking|deepseek-v3\.[12]|glm-4\.[5-9]/i.test(String(model || ''))
        ? 'enable_thinking'
        : 'none',
    streamUsage: true,
  },
  {
    id: 'moonshot',
    match: ({ apiUrl }) => /api\.moonshot\.(?:cn|ai)/i.test(apiUrl),
    thinkingFormat: ({ model }) =>
      /kimi-k2\.5/i.test(String(model || '')) ? 'thinking_toggle' : 'none',
    streamUsage: true,
  },
  {
    id: 'volcengine',
    match: ({ apiUrl }) => /\.volces\.com/i.test(apiUrl),
    thinkingFormat: ({ model }) =>
      /doubao.*(?:thinking|seed-1\.[6-9]|seed-[2-9])|deepseek-(?:r1|v3\.[12])/i.test(
        String(model || '')
      )
        ? 'thinking_toggle'
        : 'none',
    streamUsage: true,
  },
  {
    id: 'ollama',
    match: ({ apiUrl, provider }) => provider === 'ollama' || /:11434\b/.test(apiUrl),
    thinkingFormat: 'ollama_think',
    streamUsage: false,
    tokenLimitParam: 'max_tokens',
  },
  {
    id: 'openrouter',
    match: ({ apiUrl }) => /openrouter\.ai/i.test(apiUrl),
    thinkingFormat: ({ model }) =>
      OPENROUTER_REASONING_RE.test(String(model || '')) ? 'reasoning_effort' : 'none',
    streamUsage: true,
  },
  {
    id: 'openai-usage-known',
    match: ({ apiUrl }) =>
      /api\.x\.ai|api\.groq\.com|api\.mistral\.ai|api\.together\.xyz/i.test(apiUrl),
    thinkingFormat: 'none',
    streamUsage: true,
  },
];

export const supportsReasoningEffort = (thinkingFormat: EffectiveThinkingFormat): boolean =>
  thinkingFormat === 'thinking_budget' ||
  thinkingFormat === 'reasoning_effort' ||
  thinkingFormat === 'reasoning_effort_with_none';

export const resolveDialect = ({
  apiUrl = '',
  provider = '',
  apiFormat = '',
  protocol,
  model = '',
  compat = {},
}: {
  apiUrl?: string;
  provider?: string;
  apiFormat?: string;
  protocol?: ProviderProtocol | '';
  model?: string;
  compat?: CompatConfig | RawCompatInput;
} = {}): ResolvedDialect => {
  const safeUrl = String(apiUrl || '');
  const normalizedCompat = normalizeCompat(compat);
  const resolvedProtocol: ProviderProtocol =
    protocol ||
    (isAnthropicUpstream(safeUrl, apiFormat || provider)
      ? 'anthropic'
      : provider === 'ollama'
      ? 'ollama'
      : 'openai');

  const ctx: DialectContext = { apiUrl: safeUrl, provider, apiFormat, protocol: resolvedProtocol, model };
  const matched = PROVIDER_DIALECTS.find((entry) => entry.match(ctx)) || null;

  const matchedThinking: EffectiveThinkingFormat | null = matched
    ? typeof matched.thinkingFormat === 'function'
      ? matched.thinkingFormat(ctx)
      : matched.thinkingFormat
    : null;
  const defaultThinking: EffectiveThinkingFormat =
    matchedThinking && matchedThinking !== 'none'
      ? matchedThinking
      : resolvedProtocol === 'openai' && usesMaxCompletionTokens(model)
      ? 'reasoning_effort'
      : 'none';
  const defaultTokenParam: EffectiveTokenLimitParam =
    resolvedProtocol === 'anthropic'
      ? 'max_tokens'
      : matched?.tokenLimitParam ||
        (usesMaxCompletionTokens(model) ? 'max_completion_tokens' : 'max_tokens');
  const defaultStreamUsage = matched?.streamUsage ?? false;

  return {
    id: matched?.id || 'generic-openai',
    protocol: resolvedProtocol,
    thinkingFormat: normalizedCompat.thinkingFormat || defaultThinking,
    tokenLimitParam: normalizedCompat.tokenLimitParam || defaultTokenParam,
    streamUsage:
      typeof normalizedCompat.streamUsage === 'boolean'
        ? normalizedCompat.streamUsage
        : defaultStreamUsage,
  };
};

export const supportsStreamUsage = (apiUrl: string, compat: CompatConfig = {}): boolean =>
  resolveDialect({ apiUrl, compat }).streamUsage;

export const buildProviderThinkParams = (
  apiUrl: string,
  thinkEnabled: boolean,
  reasoningEffort: ReasoningEffort | string = 'medium',
  model = '',
  compat: CompatConfig = {},
  meta: { provider?: string; apiFormat?: string; protocol?: ProviderProtocol | '' } = {}
): Record<string, unknown> => {
  const enabled = Boolean(thinkEnabled);
  const effort = normalizeEffort(reasoningEffort);
  const { thinkingFormat } = resolveDialect({
    apiUrl,
    model,
    compat,
    provider: meta.provider || '',
    apiFormat: meta.apiFormat || '',
    protocol: meta.protocol || '',
  });

  switch (thinkingFormat) {
    case 'thinking_budget':
      return enabled
        ? { thinking: { type: 'enabled', budget_tokens: THINK_BUDGET_BY_EFFORT[effort] } }
        : { thinking: { type: 'disabled' } };
    case 'thinking_toggle':
      return { thinking: { type: enabled ? 'enabled' : 'disabled' } };
    case 'reasoning_effort_with_none':
      return { reasoning_effort: enabled ? effort : 'none' };
    case 'reasoning_effort':
      return enabled ? { reasoning_effort: effort } : {};
    case 'enable_thinking':
      return { enable_thinking: enabled };
    case 'ollama_think':
      return { think: enabled };
    case 'none':
    default:
      return {};
  }
};

export const buildSamplingParams = ({
  model = '',
  temperature,
  topP,
  maxTokens,
  apiUrl = '',
  provider = '',
  apiFormat = '',
  protocol = '',
  compat = {},
}: SamplingOptions & {
  model?: string;
  apiUrl?: string;
  provider?: string;
  apiFormat?: string;
  protocol?: ProviderProtocol | '';
  compat?: CompatConfig;
} = {}): Record<string, number> => {
  const params: Record<string, number> = {};
  const dialect = resolveDialect({ apiUrl, provider, apiFormat, protocol, model, compat });
  const skipReasoningSampling =
    dialect.protocol !== 'anthropic' && isOpenAiReasoningOnlyModel(model);

  if (!skipReasoningSampling) {
    if (typeof temperature === 'number' && Number.isFinite(temperature)) {
      params.temperature = temperature;
    }
    if (typeof topP === 'number' && Number.isFinite(topP)) {
      params.top_p = topP;
    }
  }

  if (typeof maxTokens === 'number' && Number.isFinite(maxTokens) && maxTokens > 0) {
    const rounded = Math.round(maxTokens);
    params[dialect.tokenLimitParam] = rounded;
  }
  return params;
};

export const buildProviderHeaders = ({
  protocol = 'openai',
  apiKey = '',
  includeJson = true,
  directBrowser = false,
  compat = {},
}: {
  protocol?: ProviderProtocol;
  apiKey?: string;
  includeJson?: boolean;
  directBrowser?: boolean;
  compat?: CompatConfig;
} = {}): Record<string, string> => {
  const normalizedCompat = normalizeCompat(compat);
  const extraHeaders = normalizedCompat.extraHeaders || {};
  const headers: Record<string, string> = { ...extraHeaders };

  if (includeJson) headers['Content-Type'] = 'application/json';
  if (protocol === 'anthropic') {
    if (!Object.keys(headers).some((k) => k.toLowerCase() === 'anthropic-version')) {
      headers['anthropic-version'] = ANTHROPIC_VERSION;
    }
    if (directBrowser) headers['anthropic-dangerous-direct-browser-access'] = 'true';
  }

  const trimmedKey = String(apiKey || '').trim();
  const authType = normalizedCompat.authType || 'auto';
  if (!trimmedKey || authType === 'none') return headers;

  let authHeaderName = '';
  let authHeaderValue = trimmedKey;
  if (authType === 'auto') {
    if (protocol === 'anthropic') {
      authHeaderName = 'x-api-key';
    } else {
      authHeaderName = 'Authorization';
      authHeaderValue = `Bearer ${trimmedKey}`;
    }
  } else if (authType === 'bearer') {
    authHeaderName = 'Authorization';
    authHeaderValue = `Bearer ${trimmedKey}`;
  } else if (authType === 'x-api-key' || authType === 'api-key' || authType === 'x-goog-api-key') {
    authHeaderName = authType;
  } else if (authType === 'custom' && normalizedCompat.authHeader) {
    authHeaderName = normalizedCompat.authHeader;
  }

  if (authHeaderName) {
    const lowerTarget = authHeaderName.toLowerCase();
    for (const existingKey of Object.keys(headers)) {
      if (existingKey.toLowerCase() === lowerTarget) delete headers[existingKey];
    }
    headers[authHeaderName] = authHeaderValue;
  }
  return headers;
};
