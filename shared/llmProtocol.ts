export const ANTHROPIC_VERSION = '2023-06-01';

export type ReasoningEffort = 'low' | 'medium' | 'high';

export const THINK_BUDGET_BY_EFFORT: Record<ReasoningEffort, number> = {
  low: 2048,
  medium: 4096,
  high: 8192,
};

export const VALID_THINKING_FORMATS = [
  'auto',
  'none',
  'reasoning_effort',
  'reasoning_effort_with_none',
  'thinking_budget',
  'thinking_toggle',
  'enable_thinking',
  'ollama_think',
] as const;

export type ThinkingFormat = (typeof VALID_THINKING_FORMATS)[number];
export type EffectiveThinkingFormat = Exclude<ThinkingFormat, 'auto'>;

export const VALID_TOKEN_LIMIT_PARAMS = ['auto', 'max_tokens', 'max_completion_tokens'] as const;
export type TokenLimitParam = (typeof VALID_TOKEN_LIMIT_PARAMS)[number];
export type EffectiveTokenLimitParam = Exclude<TokenLimitParam, 'auto'>;

export const VALID_AUTH_TYPES = [
  'auto',
  'bearer',
  'x-api-key',
  'api-key',
  'x-goog-api-key',
  'custom',
  'none',
] as const;

export type AuthType = (typeof VALID_AUTH_TYPES)[number];
export type EffectiveAuthType = Exclude<AuthType, 'auto'>;

export type ProviderProtocol = 'openai' | 'anthropic' | 'ollama';

export interface CompatConfig {
  thinkingFormat?: EffectiveThinkingFormat;
  tokenLimitParam?: EffectiveTokenLimitParam;
  streamUsage?: boolean;
  authType?: EffectiveAuthType;
  authHeader?: string;
  extraHeaders?: Record<string, string>;
}

export interface RawCompatInput {
  thinkingFormat?: unknown;
  tokenLimitParam?: unknown;
  streamUsage?: unknown;
  authType?: unknown;
  authHeader?: unknown;
  extraHeaders?: unknown;
}

export interface TextContentPart {
  type: 'text';
  text: string;
}

export interface ImageUrlContentPart {
  type: 'image_url';
  image_url: { url: string };
}

export type OpenAiContentPart = TextContentPart | ImageUrlContentPart;

export interface ProtocolMessage {
  role: string;
  content: string | OpenAiContentPart[];
}

export interface AnthropicTextBlock {
  type: 'text';
  text: string;
}

export interface AnthropicImageBlock {
  type: 'image';
  source:
    | { type: 'base64'; media_type: string; data: string }
    | { type: 'url'; url: string };
}

export type AnthropicContentBlock = AnthropicTextBlock | AnthropicImageBlock | OpenAiContentPart;

export interface AnthropicMessage {
  role: 'user' | 'assistant';
  content: string | AnthropicContentBlock[];
}

export interface OllamaMessage {
  role: string;
  content: string;
  images?: string[];
}

export interface SamplingOptions {
  temperature?: number | null;
  topP?: number | null;
  maxTokens?: number | null;
  reasoningEffort?: ReasoningEffort | string;
}

export interface DialectContext {
  apiUrl: string;
  provider: string;
  apiFormat: string;
  protocol: ProviderProtocol;
  model: string;
}

export interface ProviderDialect {
  id: string;
  match: (ctx: DialectContext) => boolean;
  thinkingFormat: EffectiveThinkingFormat | ((ctx: DialectContext) => EffectiveThinkingFormat);
  streamUsage: boolean;
  tokenLimitParam?: EffectiveTokenLimitParam;
}

export interface ResolvedDialect {
  id: string;
  protocol: ProviderProtocol;
  thinkingFormat: EffectiveThinkingFormat;
  tokenLimitParam: EffectiveTokenLimitParam;
  streamUsage: boolean;
}

export interface RequestAdaptationResult {
  body: Record<string, unknown>;
  changed: true;
  action: string;
}

export interface AdaptiveRetryParams {
  fetchImpl: (url: string, init?: RequestInit) => Promise<Response>;
  url: string;
  headers: Record<string, string>;
  body: Record<string, unknown>;
  signal?: AbortSignal;
  protocol?: ProviderProtocol;
  readError: (response: Response) => Promise<string>;
  maxRetries?: number;
}

export interface AdaptiveRetryResult {
  response: Response | null;
  errorDetail: string;
  body: Record<string, unknown>;
}

export const isPlainObject = (value: unknown): value is Record<string, unknown> =>
  Boolean(value) && typeof value === 'object' && !Array.isArray(value);

export const isThinkingFormat = (value: unknown): value is ThinkingFormat =>
  typeof value === 'string' && (VALID_THINKING_FORMATS as readonly string[]).includes(value);

export const isTokenLimitParam = (value: unknown): value is TokenLimitParam =>
  typeof value === 'string' && (VALID_TOKEN_LIMIT_PARAMS as readonly string[]).includes(value);

export const isAuthType = (value: unknown): value is AuthType =>
  typeof value === 'string' && (VALID_AUTH_TYPES as readonly string[]).includes(value);

export const MAX_CUSTOM_HEADERS = 10;
const MAX_HEADER_VALUE_LEN = 512;
const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,64}$/;
// 屏蔽逐跳/伪造请求头；保留 OpenRouter 所需的 HTTP-Referer
export const FORBIDDEN_HEADER_NAMES = new Set<string>([
  'host',
  'content-length',
  'content-type',
  'transfer-encoding',
  'connection',
  'keep-alive',
  'upgrade',
  'expect',
  'te',
  'trailer',
  'proxy-authorization',
  'proxy-authenticate',
  'cookie',
  'set-cookie',
  'origin',
  'referer',
  'accept-encoding',
  'x-forwarded-for',
  'x-forwarded-host',
  'x-forwarded-proto',
  'x-real-ip',
]);

export const isValidCustomHeaderName = (name: unknown): name is string => {
  const trimmed = String(name ?? '').trim();
  if (!HEADER_NAME_RE.test(trimmed)) return false;
  return !FORBIDDEN_HEADER_NAMES.has(trimmed.toLowerCase());
};

export const normalizeCustomHeaders = (raw: unknown): Record<string, string> => {
  if (!isPlainObject(raw)) return {};
  const entries: Array<[string, string]> = [];
  const indexByLower = new Map<string, number>();
  for (const [rawKey, rawVal] of Object.entries(raw)) {
    const key = String(rawKey || '').trim();
    if (!isValidCustomHeaderName(key)) continue;
    const val = String(rawVal ?? '');
    if (/[\r\n]/.test(val)) continue;
    const trimmedVal = val.trim();
    if (!trimmedVal || trimmedVal.length > MAX_HEADER_VALUE_LEN) continue;
    const lower = key.toLowerCase();
    const existingIndex = indexByLower.get(lower);
    if (existingIndex !== undefined) {
      entries[existingIndex] = [key, trimmedVal];
    } else if (entries.length < MAX_CUSTOM_HEADERS) {
      indexByLower.set(lower, entries.length);
      entries.push([key, trimmedVal]);
    }
  }
  return Object.fromEntries(entries);
};

const REASONING_EFFORTS: readonly ReasoningEffort[] = ['low', 'medium', 'high'];
const OPENAI_REASONING_ONLY_RE = /(?:^|\/)o[134](?:-|\b)/i;
const COMPLETION_TOKENS_MODEL_RE = /(?:^|\/)(?:o[134](?:-|\b)|gpt-[5-9])/i;

export const isReasoningEffort = (value: unknown): value is ReasoningEffort =>
  typeof value === 'string' && (REASONING_EFFORTS as readonly string[]).includes(value);

const normalizeEffort = (reasoningEffort: unknown): ReasoningEffort =>
  isReasoningEffort(reasoningEffort) ? reasoningEffort : 'medium';

export const normalizeCompat = (raw: unknown): CompatConfig => {
  if (!isPlainObject(raw)) return {};
  const next: CompatConfig = {};
  if (isThinkingFormat(raw.thinkingFormat) && raw.thinkingFormat !== 'auto') {
    next.thinkingFormat = raw.thinkingFormat;
  }
  if (isTokenLimitParam(raw.tokenLimitParam) && raw.tokenLimitParam !== 'auto') {
    next.tokenLimitParam = raw.tokenLimitParam;
  }
  if (typeof raw.streamUsage === 'boolean') {
    next.streamUsage = raw.streamUsage;
  }
  if (isAuthType(raw.authType) && raw.authType !== 'auto') {
    next.authType = raw.authType;
    if (raw.authType === 'custom' && isValidCustomHeaderName(raw.authHeader)) {
      next.authHeader = raw.authHeader.trim();
    }
  }
  const extraHeaders = normalizeCustomHeaders(raw.extraHeaders);
  if (Object.keys(extraHeaders).length > 0) {
    next.extraHeaders = extraHeaders;
  }
  return next;
};

export const maskApiKey = (key: unknown): string => {
  const trimmed = String(key ?? '').trim();
  if (!trimmed) return '';
  if (trimmed.length < 8) return '••••';
  return `••••${trimmed.slice(-4)}`;
};

const REDACT_BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi;
const REDACT_SK_RE = /\b(?:sk|rk|pk)-[A-Za-z0-9_-]{12,}\b/gi;
const REDACT_GOOGLE_KEY_RE = /\bAIza[A-Za-z0-9_-]{20,}\b/g;

export const redactSecrets = (text: unknown, extraSecret = ''): string => {
  let output = String(text ?? '');
  if (!output) return '';
  const trimmedSecret = String(extraSecret || '').trim();
  if (trimmedSecret) {
    output = output.split(trimmedSecret).join('[REDACTED]');
  }
  return output
    .replace(REDACT_BEARER_RE, '$1[REDACTED]')
    .replace(REDACT_SK_RE, '[REDACTED]')
    .replace(REDACT_GOOGLE_KEY_RE, '[REDACTED]');
};

// o1/o3/o4 与 GPT-5+ 默认使用 max_completion_tokens
export const usesMaxCompletionTokens = (model: unknown): boolean =>
  COMPLETION_TOKENS_MODEL_RE.test(String(model ?? '').trim());

// 纯推理模型通常拒绝 temperature/top_p
export const isOpenAiReasoningOnlyModel = (model: unknown): boolean =>
  OPENAI_REASONING_ONLY_RE.test(String(model ?? '').trim());

export const isAnthropicUpstream = (apiUrl: unknown, apiFormatOrProvider = ''): boolean =>
  apiFormatOrProvider === 'anthropic' || /api\.anthropic\.com/i.test(String(apiUrl ?? ''));

export const isOllamaNativeUpstream = (apiUrl: unknown, provider = ''): boolean =>
  !isAnthropicUpstream(apiUrl, provider) &&
  (provider === 'ollama' || /:11434\b/.test(String(apiUrl ?? '')));

const splitUrlQuery = (rawUrl: unknown): { path: string; query: string } => {
  const trimmed = String(rawUrl ?? '').trim();
  const qIndex = trimmed.indexOf('?');
  if (qIndex === -1) return { path: trimmed.replace(/\/+$/, ''), query: '' };
  return {
    path: trimmed.slice(0, qIndex).replace(/\/+$/, ''),
    query: trimmed.slice(qIndex),
  };
};

export const normalizeOpenAiUrls = (
  baseUrl: unknown
): { base: string; modelsUrl: string; chatUrl: string } => {
  const { path, query } = splitUrlQuery(baseUrl);
  const base = path.replace(/\/chat\/completions$/i, '');
  return {
    base: base ? `${base}${query}` : '',
    modelsUrl: base ? `${base}/models${query}` : '',
    chatUrl: base ? `${base}/chat/completions${query}` : '',
  };
};

export const normalizeAnthropicUrls = (
  baseUrl: unknown
): { base: string; modelsUrl: string; messagesUrl: string } => {
  const { path, query } = splitUrlQuery(baseUrl);
  const base = path.replace(/\/messages$/i, '');
  return {
    base: base ? `${base}${query}` : '',
    modelsUrl: base ? `${base}/models${query}` : '',
    messagesUrl: base ? `${base}/messages${query}` : '',
  };
};

export const normalizeOllamaChatUrl = (baseUrl: unknown): string => {
  const base = String(baseUrl ?? '').trim().replace(/\/+$/, '').replace(/\/v1$/i, '');
  return base ? `${base}/api/chat` : '';
};

// 非透明、非 blob URL 且协议与源完全一致
export const isSameOrigin = (urlA: unknown, urlB: unknown): boolean => {
  try {
    const parsedA = new URL(String(urlA ?? '').trim());
    const parsedB = new URL(String(urlB ?? '').trim());
    return (
      parsedA.origin !== 'null' &&
      parsedA.protocol !== 'blob:' &&
      parsedA.protocol === parsedB.protocol &&
      parsedA.origin === parsedB.origin
    );
  } catch {
    return false;
  }
};

// 常见服务商的软默认方言；未知代理回退最小 OpenAI 参数，可由 compat 覆盖或在 400 时重试收敛
export const PROVIDER_DIALECTS: readonly ProviderDialect[] = [
  {
    id: 'anthropic-native',
    match: ({ apiUrl, protocol, apiFormat, provider }) =>
      protocol === 'anthropic' || isAnthropicUpstream(apiUrl, apiFormat || provider),
    thinkingFormat: 'thinking_budget',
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
    match: ({ apiUrl }) => /dashscope\.aliyuncs\.com/i.test(apiUrl),
    // 默认仅对 Qwen3/QwQ/thinking 模型传 enable_thinking，避免旧模型报 400
    thinkingFormat: ({ model }) =>
      /qwen3|qwq|thinking/i.test(String(model || '')) ? 'enable_thinking' : 'none',
    streamUsage: true,
  },
  {
    id: 'zhipu',
    match: ({ apiUrl }) => /open\.bigmodel\.cn/i.test(apiUrl),
    thinkingFormat: 'thinking_toggle',
    streamUsage: false,
  },
  {
    id: 'ollama',
    match: ({ apiUrl, provider }) => provider === 'ollama' || /:11434\b/.test(apiUrl),
    thinkingFormat: 'ollama_think',
    streamUsage: false,
    tokenLimitParam: 'max_tokens',
  },
  {
    id: 'openai-usage-known',
    match: ({ apiUrl }) =>
      /openrouter\.ai|api\.moonshot\.cn|api\.siliconflow\.cn|api\.x\.ai|api\.groq\.com/i.test(
        apiUrl
      ),
    thinkingFormat: 'none',
    streamUsage: true,
  },
];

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

  const defaultThinking: EffectiveThinkingFormat =
    typeof matched?.thinkingFormat === 'function'
      ? matched.thinkingFormat(ctx)
      : matched?.thinkingFormat || 'none';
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
    // 剔除 extraHeaders 中的同名大小写变体，确保鉴权密钥优先
    const lowerTarget = authHeaderName.toLowerCase();
    for (const existingKey of Object.keys(headers)) {
      if (existingKey.toLowerCase() === lowerTarget) delete headers[existingKey];
    }
    headers[authHeaderName] = authHeaderValue;
  }
  return headers;
};

const toAnthropicBlocks = (content: string | AnthropicContentBlock[]): AnthropicContentBlock[] =>
  typeof content === 'string'
    ? content
      ? [{ type: 'text', text: content }]
      : []
    : Array.isArray(content)
    ? content
    : [];

// 转为 Anthropic Messages 格式：去空/去前导 assistant，合并连续同角色消息
export const toAnthropicMessages = (
  messages: readonly (ProtocolMessage | null | undefined)[] = []
): { system: string; messages: AnthropicMessage[] } => {
  const systemParts: string[] = [];
  const converted: AnthropicMessage[] = [];

  for (const msg of messages) {
    if (!msg) continue;
    if (msg.role === 'system') {
      const text = typeof msg.content === 'string' ? msg.content.trim() : '';
      if (text) systemParts.push(text);
      continue;
    }

    const role: 'user' | 'assistant' = msg.role === 'assistant' ? 'assistant' : 'user';
    let content: string | AnthropicContentBlock[] | null = null;
    if (typeof msg.content === 'string') {
      if (!msg.content.trim()) continue;
      content = msg.content;
    } else if (Array.isArray(msg.content)) {
      const blocks: AnthropicContentBlock[] = [];
      for (const part of msg.content) {
        if (!part) continue;
        if (part.type === 'text') {
          if (part.text) blocks.push({ type: 'text', text: part.text });
        } else if (part.type === 'image_url' && part.image_url?.url) {
          const url = String(part.image_url.url);
          const dataMatch = url.match(/^data:(image\/[^;]+);base64,(.+)$/i);
          if (dataMatch) {
            blocks.push({
              type: 'image',
              source: { type: 'base64', media_type: dataMatch[1], data: dataMatch[2] },
            });
          } else {
            blocks.push({ type: 'image', source: { type: 'url', url } });
          }
        }
      }
      if (!blocks.length) continue;
      content = blocks;
    } else {
      continue;
    }

    if (converted.length === 0 && role === 'assistant') continue;

    const prev = converted.at(-1);
    if (prev && prev.role === role) {
      if (typeof prev.content === 'string' && typeof content === 'string') {
        prev.content = `${prev.content}\n\n${content}`;
      } else {
        prev.content = [...toAnthropicBlocks(prev.content), ...toAnthropicBlocks(content)];
      }
    } else {
      converted.push({ role, content });
    }
  }

  return { system: systemParts.join('\n\n'), messages: converted };
};

export const toOllamaMessage = (msg: ProtocolMessage): OllamaMessage => {
  if (typeof msg?.content === 'string') return { role: msg.role, content: msg.content };
  const parts = Array.isArray(msg?.content) ? msg.content : [];
  const text = parts
    .filter((p): p is TextContentPart => p?.type === 'text' && Boolean(p.text))
    .map((p) => p.text)
    .join('\n');
  const images = parts
    .filter((p): p is ImageUrlContentPart => p?.type === 'image_url')
    .map((p) => p.image_url?.url?.replace(/^data:[^,]+,/, ''))
    .filter((u): u is string => Boolean(u));
  return {
    role: msg?.role,
    content: text,
    ...(images.length ? { images } : {}),
  };
};

export const buildOpenAiChatBody = ({
  apiUrl = '',
  provider = '',
  apiFormat = '',
  model = '',
  messages = [],
  stream = true,
  think = false,
  options = {},
  compat = {},
}: {
  apiUrl?: string;
  provider?: string;
  apiFormat?: string;
  model?: string;
  messages?: readonly ProtocolMessage[];
  stream?: boolean;
  think?: boolean;
  options?: SamplingOptions;
  compat?: CompatConfig;
} = {}): Record<string, unknown> => {
  const dialect = resolveDialect({
    apiUrl,
    provider,
    apiFormat,
    protocol: 'openai',
    model,
    compat,
  });
  return {
    model,
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
    stream,
    ...(stream && dialect.streamUsage ? { stream_options: { include_usage: true } } : {}),
    ...buildSamplingParams({
      model,
      apiUrl,
      provider,
      apiFormat,
      protocol: 'openai',
      compat,
      temperature: options.temperature,
      topP: options.topP,
      maxTokens: options.maxTokens,
    }),
    ...buildProviderThinkParams(apiUrl, Boolean(think), options.reasoningEffort, model, compat, {
      provider,
      apiFormat,
      protocol: 'openai',
    }),
  };
};

export const buildAnthropicMessagesBody = ({
  apiUrl = '',
  model = '',
  messages = [],
  stream = true,
  think = false,
  options = {},
  compat = {},
}: {
  apiUrl?: string;
  model?: string;
  messages?: readonly ProtocolMessage[];
  stream?: boolean;
  think?: boolean;
  options?: SamplingOptions;
  compat?: CompatConfig;
} = {}): Record<string, unknown> => {
  const thinkEnabled = Boolean(think);
  const effort = normalizeEffort(options.reasoningEffort);
  const budgetTokens = THINK_BUDGET_BY_EFFORT[effort];
  const dialect = resolveDialect({
    apiUrl,
    protocol: 'anthropic',
    apiFormat: 'anthropic',
    model,
    compat,
  });

  const requestedMaxTokens =
    typeof options.maxTokens === 'number' && Number.isFinite(options.maxTokens) && options.maxTokens > 0
      ? Math.round(options.maxTokens)
      : 4096;
  const sendThinking = thinkEnabled && dialect.thinkingFormat !== 'none';
  const useToggleOnly = dialect.thinkingFormat === 'thinking_toggle';
  const maxTokens =
    sendThinking && !useToggleOnly
      ? Math.max(requestedMaxTokens, budgetTokens + 1024)
      : requestedMaxTokens;

  const { system, messages: anthropicMessages } = toAnthropicMessages(messages);
  const body: Record<string, unknown> = {
    model,
    max_tokens: maxTokens,
    stream,
    messages: anthropicMessages,
    ...(system ? { system } : {}),
  };

  if (sendThinking) {
    body.thinking = useToggleOnly
      ? { type: 'enabled' }
      : { type: 'enabled', budget_tokens: budgetTokens };
  } else {
    // 新版 Claude 拒绝同时传 temperature 和 top_p，优先保留 temperature
    if (typeof options.temperature === 'number' && Number.isFinite(options.temperature)) {
      body.temperature = options.temperature;
    } else if (typeof options.topP === 'number' && Number.isFinite(options.topP)) {
      body.top_p = options.topP;
    }
  }

  return body;
};

export const buildProtocolProbeBody = ({
  protocol = 'openai',
  apiUrl = '',
  provider = '',
  model = '',
  compat = {},
}: {
  protocol?: ProviderProtocol;
  apiUrl?: string;
  provider?: string;
  model?: string;
  compat?: CompatConfig;
} = {}): Record<string, unknown> => {
  if (protocol === 'anthropic') {
    return buildAnthropicMessagesBody({
      apiUrl,
      model,
      messages: [{ role: 'user', content: 'Hi' }],
      stream: false,
      think: false,
      options: { maxTokens: 16 },
      compat,
    });
  }
  if (protocol === 'ollama') {
    return {
      model,
      messages: [{ role: 'user', content: 'Hi' }],
      stream: false,
      think: false,
      options: { num_predict: 8 },
    };
  }
  const { tokenLimitParam } = resolveDialect({
    apiUrl,
    provider,
    protocol: 'openai',
    model,
    compat,
  });
  return {
    model,
    messages: [{ role: 'user', content: 'Hi' }],
    stream: false,
    [tokenLimitParam]: tokenLimitParam === 'max_completion_tokens' ? 32 : 16,
  };
};

const INCOMPAT_PARAM_RE =
  /unsupported|unknown|unrecognized|not\s+(?:supported|allowed|permitted|accepted|valid)|unexpected|extra\s+(?:field|param|input)|invalid\s+param|does\s+not\s+support|doesn't\s+support|only\s+(?:the\s+)?default|only\s+supported\s+with|cannot\s+be\s+(?:set|used|modified|specified)|must\s+not\s+be\s+set|deprecated|not\s+enabled|incompatible|conflict|forbid|disallow/i;

const OPTIONAL_STRIP_ORDER = [
  'reasoning_effort',
  'enable_thinking',
  'thinking',
  'think',
  'top_p',
  'temperature',
] as const;

const hasParamMention = (detail: string, param: string): boolean =>
  new RegExp(`(?:^|[^a-z0-9_])${param}(?:$|[^a-z0-9_])`, 'i').test(detail);

const extractMaxTokenCeiling = (detail: string): number | null => {
  const patterns = [
    /(?:<=|≤|at\s+most|less\s+than\s+or\s+equal\s+to|must\s+not\s+exceed|not\s+exceed|cannot\s+exceed)\s*(\d{1,7})\b/i,
    /maximum(?:\s+allowed)?(?:\s+output)?(?:\s+tokens?|\s+value|\s+limit)?(?:\s+is|\s+of|:)?\s*(\d{1,7})\b/i,
    /exceeds?\s+(?:the\s+)?(?:max(?:imum)?|limit)(?:\s+allowed)?(?:\s+output)?(?:\s+tokens?|\s+value)?(?:\s+of|:)?\s*(\d{1,7})\b/i,
    /range\s*[[(]\s*\d+\s*,\s*(\d{1,7})\s*[\])]/i,
    /between\s+\d+\s+and\s+(\d{1,7})\b/i,
    /max\s*(?:value|tokens?)?\s*[:=]\s*(\d{1,7})\b/i,
  ];
  for (const re of patterns) {
    const match = detail.match(re);
    if (!match) continue;
    const limit = Number.parseInt(match[1], 10);
    if (Number.isFinite(limit) && limit >= 1) return limit;
  }
  return null;
};

// 从 HTTP 400 响应中推断至多一项安全的参数修复（不动 model/messages/stream）
export const adaptRequestBodyOn400 = (
  body: Record<string, unknown>,
  status: number,
  errorDetail: unknown,
  { protocol = 'openai' }: { protocol?: ProviderProtocol } = {}
): RequestAdaptationResult | null => {
  if (status !== 400 || !isPlainObject(body)) return null;
  const detail = String(errorDetail ?? '');
  if (!detail) return null;

  // 先截断超限 token 上限
  for (const tokenField of ['max_tokens', 'max_completion_tokens'] as const) {
    const sent = body[tokenField];
    if (typeof sent === 'number' && Number.isFinite(sent) && hasParamMention(detail, tokenField)) {
      const ceiling = extractMaxTokenCeiling(detail);
      if (ceiling !== null && ceiling < sent) {
        const next: Record<string, unknown> = { ...body, [tokenField]: ceiling };
        if (
          protocol === 'anthropic' &&
          isPlainObject(next.thinking) &&
          typeof next.thinking.budget_tokens === 'number' &&
          next.thinking.budget_tokens >= ceiling
        ) {
          if (ceiling >= 2048) {
            next.thinking = { ...next.thinking, budget_tokens: Math.max(1024, ceiling - 1024) };
          } else {
            delete next.thinking;
          }
        }
        return { body: next, changed: true, action: `clamp:${tokenField}->${ceiling}` };
      }
    }
  }

  // token 上限字段名互换
  if (protocol !== 'anthropic') {
    const mentionsMaxTokens = hasParamMention(detail, 'max_tokens');
    const mentionsMaxCompletion = hasParamMention(detail, 'max_completion_tokens');

    if (mentionsMaxTokens && mentionsMaxCompletion) {
      if (body.max_tokens !== undefined) {
        const next: Record<string, unknown> = { ...body, max_completion_tokens: body.max_tokens };
        delete next.max_tokens;
        return { body: next, changed: true, action: 'swap:max_tokens->max_completion_tokens' };
      }
      if (body.max_completion_tokens !== undefined) {
        const next: Record<string, unknown> = { ...body, max_tokens: body.max_completion_tokens };
        delete next.max_completion_tokens;
        return { body: next, changed: true, action: 'swap:max_completion_tokens->max_tokens' };
      }
    } else if (mentionsMaxTokens && body.max_tokens !== undefined && INCOMPAT_PARAM_RE.test(detail)) {
      const next: Record<string, unknown> = { ...body, max_completion_tokens: body.max_tokens };
      delete next.max_tokens;
      return { body: next, changed: true, action: 'swap:max_tokens->max_completion_tokens' };
    } else if (
      mentionsMaxCompletion &&
      body.max_completion_tokens !== undefined &&
      INCOMPAT_PARAM_RE.test(detail)
    ) {
      const next: Record<string, unknown> = { ...body, max_tokens: body.max_completion_tokens };
      delete next.max_completion_tokens;
      return { body: next, changed: true, action: 'swap:max_completion_tokens->max_tokens' };
    }
  }

  // 网关不支持 stream_options
  if (body.stream_options !== undefined && hasParamMention(detail, 'stream_options')) {
    const next: Record<string, unknown> = { ...body };
    delete next.stream_options;
    return { body: next, changed: true, action: 'drop:stream_options' };
  }

  // temperature 与 top_p 冲突
  if (
    body.temperature !== undefined &&
    body.top_p !== undefined &&
    hasParamMention(detail, 'temperature') &&
    hasParamMention(detail, 'top_p')
  ) {
    const next: Record<string, unknown> = { ...body };
    delete next.top_p;
    return { body: next, changed: true, action: 'drop:top_p' };
  }

  // 不支持的可选参数
  if (INCOMPAT_PARAM_RE.test(detail)) {
    for (const key of OPTIONAL_STRIP_ORDER) {
      if (body[key] !== undefined && hasParamMention(detail, key)) {
        const next: Record<string, unknown> = { ...body };
        delete next[key];
        return { body: next, changed: true, action: `drop:${key}` };
      }
    }
  }

  return null;
};

export const fetchJsonWithAdaptiveRetry = async ({
  fetchImpl,
  url,
  headers,
  body,
  signal,
  protocol = 'openai',
  readError,
  maxRetries = 3,
}: AdaptiveRetryParams): Promise<AdaptiveRetryResult> => {
  let currentBody = body;
  const seen = new Set<string>([JSON.stringify(currentBody)]);

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const response = await fetchImpl(url, {
      method: 'POST',
      headers,
      body: JSON.stringify(currentBody),
      signal,
    });
    if (response.ok || response.status !== 400 || attempt === maxRetries) {
      return { response, errorDetail: '', body: currentBody };
    }
    const detail = await readError(response);
    const adapted = adaptRequestBodyOn400(currentBody, response.status, detail, { protocol });
    if (!adapted?.changed) {
      return { response, errorDetail: detail, body: currentBody };
    }
    const sig = JSON.stringify(adapted.body);
    if (seen.has(sig)) {
      return { response, errorDetail: detail, body: currentBody };
    }
    seen.add(sig);
    currentBody = adapted.body;
  }

  return { response: null, errorDetail: '', body: currentBody };
};
