// Pure zero-dependency LLM protocol & dialect adapter shared by browser and server.

export const ANTHROPIC_VERSION = '2023-06-01';

export const THINK_BUDGET_BY_EFFORT = {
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
];

export const VALID_TOKEN_LIMIT_PARAMS = ['auto', 'max_tokens', 'max_completion_tokens'];

export const VALID_AUTH_TYPES = [
  'auto',
  'bearer',
  'x-api-key',
  'api-key',
  'x-goog-api-key',
  'custom',
  'none',
];

export const MAX_CUSTOM_HEADERS = 10;
const MAX_HEADER_VALUE_LEN = 512;
const HEADER_NAME_RE = /^[!#$%&'*+\-.^_`|~0-9A-Za-z]{1,64}$/;
// Block hop-by-hop, framing, cookie, and proxy-spoofing headers (HTTP-Referer stays allowed for OpenRouter).
export const FORBIDDEN_HEADER_NAMES = new Set([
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

/** Validate a custom HTTP header name against RFC token syntax and forbidden headers. */
export const isValidCustomHeaderName = (name) => {
  const trimmed = String(name || '').trim();
  if (!HEADER_NAME_RE.test(trimmed)) return false;
  return !FORBIDDEN_HEADER_NAMES.has(trimmed.toLowerCase());
};

/** Normalize custom extra headers map, dropping invalid names, CRLF values, and excess entries. */
export const normalizeCustomHeaders = (raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const entries = [];
  const indexByLower = new Map();
  for (const [rawKey, rawVal] of Object.entries(raw)) {
    const key = String(rawKey || '').trim();
    if (!isValidCustomHeaderName(key)) continue;
    const val = String(rawVal ?? '');
    if (/[\r\n]/.test(val)) continue;
    const trimmedVal = val.trim();
    if (!trimmedVal || trimmedVal.length > MAX_HEADER_VALUE_LEN) continue;
    const lower = key.toLowerCase();
    if (indexByLower.has(lower)) {
      entries[indexByLower.get(lower)] = [key, trimmedVal];
    } else if (entries.length < MAX_CUSTOM_HEADERS) {
      indexByLower.set(lower, entries.length);
      entries.push([key, trimmedVal]);
    }
  }
  return Object.fromEntries(entries);
};

const REASONING_EFFORTS = ['low', 'medium', 'high'];
const OPENAI_REASONING_ONLY_RE = /(?:^|\/)o[134](?:-|\b)/i;
const COMPLETION_TOKENS_MODEL_RE = /(?:^|\/)(?:o[134](?:-|\b)|gpt-[5-9])/i;

const normalizeEffort = (reasoningEffort) =>
  REASONING_EFFORTS.includes(reasoningEffort) ? reasoningEffort : 'medium';

/** Normalize per-profile compatibility overrides, stripping default/invalid entries. */
export const normalizeCompat = (raw) => {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return {};
  const next = {};
  if (
    typeof raw.thinkingFormat === 'string' &&
    raw.thinkingFormat !== 'auto' &&
    VALID_THINKING_FORMATS.includes(raw.thinkingFormat)
  ) {
    next.thinkingFormat = raw.thinkingFormat;
  }
  if (
    typeof raw.tokenLimitParam === 'string' &&
    raw.tokenLimitParam !== 'auto' &&
    VALID_TOKEN_LIMIT_PARAMS.includes(raw.tokenLimitParam)
  ) {
    next.tokenLimitParam = raw.tokenLimitParam;
  }
  if (typeof raw.streamUsage === 'boolean') {
    next.streamUsage = raw.streamUsage;
  }
  if (
    typeof raw.authType === 'string' &&
    raw.authType !== 'auto' &&
    VALID_AUTH_TYPES.includes(raw.authType)
  ) {
    next.authType = raw.authType;
    if (raw.authType === 'custom' && isValidCustomHeaderName(raw.authHeader)) {
      next.authHeader = String(raw.authHeader).trim();
    }
  }
  const extraHeaders = normalizeCustomHeaders(raw.extraHeaders);
  if (Object.keys(extraHeaders).length > 0) {
    next.extraHeaders = extraHeaders;
  }
  return next;
};

/** Mask API key without exposing the secret body. */
export const maskApiKey = (key) => {
  const trimmed = String(key || '').trim();
  if (!trimmed) return '';
  if (trimmed.length < 8) return '••••';
  return `••••${trimmed.slice(-4)}`;
};

const REDACT_BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/=-]{12,}/gi;
const REDACT_SK_RE = /\b(?:sk|rk|pk)-[A-Za-z0-9_-]{12,}\b/gi;
const REDACT_GOOGLE_KEY_RE = /\bAIza[A-Za-z0-9_-]{20,}\b/g;

/** Scrub echoed API keys and common credential patterns from error details before displaying or storing. */
export const redactSecrets = (text, extraSecret = '') => {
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

/** OpenAI o1/o3/o4 and GPT-5+ default to max_completion_tokens instead of max_tokens. */
export const usesMaxCompletionTokens = (model) =>
  COMPLETION_TOKENS_MODEL_RE.test(String(model || '').trim());

/** Reasoning-only models (o1/o3/o4) typically reject temperature and top_p. */
export const isOpenAiReasoningOnlyModel = (model) =>
  OPENAI_REASONING_ONLY_RE.test(String(model || '').trim());

/** Detect whether an endpoint should speak Anthropic native Messages protocol. */
export const isAnthropicUpstream = (apiUrl, apiFormatOrProvider = '') =>
  apiFormatOrProvider === 'anthropic' || /api\.anthropic\.com/i.test(String(apiUrl || ''));

/** Detect whether an endpoint should speak Ollama native /api/chat protocol. */
export const isOllamaNativeUpstream = (apiUrl, provider = '') =>
  !isAnthropicUpstream(apiUrl, provider) &&
  (provider === 'ollama' || /:11434\b/.test(String(apiUrl || '')));

const splitUrlQuery = (rawUrl) => {
  const trimmed = String(rawUrl || '').trim();
  const qIndex = trimmed.indexOf('?');
  if (qIndex === -1) return { path: trimmed.replace(/\/+$/, ''), query: '' };
  return {
    path: trimmed.slice(0, qIndex).replace(/\/+$/, ''),
    query: trimmed.slice(qIndex),
  };
};

/** Normalize OpenAI-compatible base URL into base/models/chat endpoints (preserving query params like Azure api-version). */
export const normalizeOpenAiUrls = (baseUrl) => {
  const { path, query } = splitUrlQuery(baseUrl);
  const base = path.replace(/\/chat\/completions$/i, '');
  return {
    base: base ? `${base}${query}` : '',
    modelsUrl: base ? `${base}/models${query}` : '',
    chatUrl: base ? `${base}/chat/completions${query}` : '',
  };
};

/** Normalize Anthropic Messages base URL into base/models/messages endpoints (preserving query params). */
export const normalizeAnthropicUrls = (baseUrl) => {
  const { path, query } = splitUrlQuery(baseUrl);
  const base = path.replace(/\/messages$/i, '');
  return {
    base: base ? `${base}${query}` : '',
    modelsUrl: base ? `${base}/models${query}` : '',
    messagesUrl: base ? `${base}/messages${query}` : '',
  };
};

/** Normalize Ollama base URL (with or without /v1) to native /api/chat endpoint. */
export const normalizeOllamaChatUrl = (baseUrl) => {
  const base = String(baseUrl || '').trim().replace(/\/+$/, '').replace(/\/v1$/i, '');
  return base ? `${base}/api/chat` : '';
};

// Declarative soft defaults for well-known endpoints.
// Unknown proxies/gateways never fail here — they fall back to safe minimal OpenAI defaults
// and can be customized per profile via compat overrides or self-healed on HTTP 400.
export const PROVIDER_DIALECTS = [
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
    // Gemini 2.5 Pro, 3, and 4 reject reasoning_effort='none'; only 2.5 non-Pro allows disabling.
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
    // Only send enable_thinking to Qwen3/QwQ/thinking models by default to avoid 400s on legacy/VL models.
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

/** Resolve effective protocol dialect by merging explicit profile compat over soft defaults. */
export const resolveDialect = ({
  apiUrl = '',
  provider = '',
  apiFormat = '',
  protocol = '',
  model = '',
  compat = {},
} = {}) => {
  const safeUrl = String(apiUrl || '');
  const normalizedCompat = normalizeCompat(compat);
  const resolvedProtocol =
    protocol ||
    (isAnthropicUpstream(safeUrl, apiFormat || provider)
      ? 'anthropic'
      : provider === 'ollama'
      ? 'ollama'
      : 'openai');

  const ctx = { apiUrl: safeUrl, provider, apiFormat, protocol: resolvedProtocol, model };
  const matched = PROVIDER_DIALECTS.find((entry) => entry.match(ctx)) || null;

  const defaultThinking =
    typeof matched?.thinkingFormat === 'function'
      ? matched.thinkingFormat(ctx)
      : matched?.thinkingFormat || 'none';
  const defaultTokenParam =
    resolvedProtocol === 'anthropic'
      ? 'max_tokens'
      : matched?.tokenLimitParam || (usesMaxCompletionTokens(model) ? 'max_completion_tokens' : 'max_tokens');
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

/** Whether stream_options.include_usage should be included for this endpoint/profile. */
export const supportsStreamUsage = (apiUrl, compat = {}) =>
  resolveDialect({ apiUrl, compat }).streamUsage;

/** Build vendor-specific thinking control params from declarative dialect rules. */
export const buildProviderThinkParams = (
  apiUrl,
  thinkEnabled,
  reasoningEffort = 'medium',
  model = '',
  compat = {},
  meta = {}
) => {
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

/** Build sampling and token-limit params respecting model quirks and compat overrides. */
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
} = {}) => {
  const params = {};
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

/** Build HTTP headers for OpenAI-compatible or Anthropic Messages requests, honoring compat auth and extra headers. */
export const buildProviderHeaders = ({
  protocol = 'openai',
  apiKey = '',
  includeJson = true,
  directBrowser = false,
  compat = {},
} = {}) => {
  const normalizedCompat = normalizeCompat(compat);
  const extraHeaders = normalizedCompat.extraHeaders || {};
  const headers = { ...extraHeaders };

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
    // Remove any case-variant duplicate from extraHeaders so encrypted apiKey always wins cleanly.
    const lowerTarget = authHeaderName.toLowerCase();
    for (const existingKey of Object.keys(headers)) {
      if (existingKey.toLowerCase() === lowerTarget) delete headers[existingKey];
    }
    headers[authHeaderName] = authHeaderValue;
  }
  return headers;
};

const toAnthropicBlocks = (content) =>
  typeof content === 'string'
    ? content
      ? [{ type: 'text', text: content }]
      : []
    : Array.isArray(content)
    ? content
    : [];

/**
 * Convert OpenAI-style messages (including system + vision blocks) into Anthropic Messages payload.
 * Drops empty entries and leading assistant turns, and merges consecutive same-role messages.
 */
export const toAnthropicMessages = (messages = []) => {
  const systemParts = [];
  const converted = [];

  for (const msg of messages) {
    if (!msg) continue;
    if (msg.role === 'system') {
      const text = typeof msg.content === 'string' ? msg.content.trim() : '';
      if (text) systemParts.push(text);
      continue;
    }

    const role = msg.role === 'assistant' ? 'assistant' : 'user';
    let content = null;
    if (typeof msg.content === 'string') {
      if (!msg.content.trim()) continue;
      content = msg.content;
    } else if (Array.isArray(msg.content)) {
      const blocks = [];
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

    const prev = converted[converted.length - 1];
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

/** Convert OpenAI-style message (with optional vision array) to Ollama native format. */
export const toOllamaMessage = (msg) => {
  if (typeof msg?.content === 'string') return { role: msg.role, content: msg.content };
  const parts = Array.isArray(msg?.content) ? msg.content : [];
  const text = parts
    .filter((p) => p?.type === 'text' && p.text)
    .map((p) => p.text)
    .join('\n');
  const images = parts
    .filter((p) => p?.type === 'image_url')
    .map((p) => p.image_url?.url?.replace(/^data:[^,]+,/, ''))
    .filter(Boolean);
  return {
    role: msg?.role,
    content: text,
    ...(images.length ? { images } : {}),
  };
};

/** Build OpenAI-compatible chat/completions request body. */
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
} = {}) => {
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

/** Build Anthropic Messages API request body with thinking and sampling conflict guards. */
export const buildAnthropicMessagesBody = ({
  apiUrl = '',
  model = '',
  messages = [],
  stream = true,
  think = false,
  options = {},
  compat = {},
} = {}) => {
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
  const body = {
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
    // Newer Claude models reject requests specifying both temperature and top_p.
    // Prefer temperature when both are supplied; fall back to top_p only when temperature is unset.
    if (typeof options.temperature === 'number' && Number.isFinite(options.temperature)) {
      body.temperature = options.temperature;
    } else if (typeof options.topP === 'number' && Number.isFinite(options.topP)) {
      body.top_p = options.topP;
    }
  }

  return body;
};

/** Build minimal non-streaming probe body for verifying model reachability. */
export const buildProtocolProbeBody = ({
  protocol = 'openai',
  apiUrl = '',
  provider = '',
  model = '',
  compat = {},
} = {}) => {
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
];

const hasParamMention = (detail, param) =>
  new RegExp(`(?:^|[^a-z0-9_])${param}(?:$|[^a-z0-9_])`, 'i').test(detail);

const extractMaxTokenCeiling = (detail) => {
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

/**
 * Inspect an HTTP 400 error body and produce at most one safe parameter fix
 * (clamp oversized max_tokens/max_completion_tokens, swap max_tokens <-> max_completion_tokens,
 * resolve temperature/top_p conflict, or drop an unsupported optional field). Never mutates model/messages/stream.
 */
export const adaptRequestBodyOn400 = (body, status, errorDetail, { protocol = 'openai' } = {}) => {
  if (status !== 400 || !body || typeof body !== 'object') return null;
  const detail = String(errorDetail || '');
  if (!detail) return null;

  // 0. Clamp oversized token limit before attempting any field-name swap.
  for (const tokenField of ['max_tokens', 'max_completion_tokens']) {
    const sent = body[tokenField];
    if (typeof sent === 'number' && Number.isFinite(sent) && hasParamMention(detail, tokenField)) {
      const ceiling = extractMaxTokenCeiling(detail);
      if (ceiling !== null && ceiling < sent) {
        const next = { ...body, [tokenField]: ceiling };
        if (
          protocol === 'anthropic' &&
          next.thinking &&
          typeof next.thinking === 'object' &&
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

  // 1. OpenAI-compatible token limit parameter swap
  if (protocol !== 'anthropic') {
    const mentionsMaxTokens = hasParamMention(detail, 'max_tokens');
    const mentionsMaxCompletion = hasParamMention(detail, 'max_completion_tokens');

    if (mentionsMaxTokens && mentionsMaxCompletion) {
      if (body.max_tokens !== undefined) {
        const next = { ...body, max_completion_tokens: body.max_tokens };
        delete next.max_tokens;
        return { body: next, changed: true, action: 'swap:max_tokens->max_completion_tokens' };
      }
      if (body.max_completion_tokens !== undefined) {
        const next = { ...body, max_tokens: body.max_completion_tokens };
        delete next.max_completion_tokens;
        return { body: next, changed: true, action: 'swap:max_completion_tokens->max_tokens' };
      }
    } else if (mentionsMaxTokens && body.max_tokens !== undefined && INCOMPAT_PARAM_RE.test(detail)) {
      const next = { ...body, max_completion_tokens: body.max_tokens };
      delete next.max_tokens;
      return { body: next, changed: true, action: 'swap:max_tokens->max_completion_tokens' };
    } else if (
      mentionsMaxCompletion &&
      body.max_completion_tokens !== undefined &&
      INCOMPAT_PARAM_RE.test(detail)
    ) {
      const next = { ...body, max_tokens: body.max_completion_tokens };
      delete next.max_completion_tokens;
      return { body: next, changed: true, action: 'swap:max_completion_tokens->max_tokens' };
    }
  }

  // 2. stream_options rejected by gateway/model
  if (body.stream_options !== undefined && hasParamMention(detail, 'stream_options')) {
    const next = { ...body };
    delete next.stream_options;
    return { body: next, changed: true, action: 'drop:stream_options' };
  }

  // 3. temperature and top_p cannot both be specified
  if (
    body.temperature !== undefined &&
    body.top_p !== undefined &&
    hasParamMention(detail, 'temperature') &&
    hasParamMention(detail, 'top_p')
  ) {
    const next = { ...body };
    delete next.top_p;
    return { body: next, changed: true, action: 'drop:top_p' };
  }

  // 4. Unsupported optional parameter
  if (INCOMPAT_PARAM_RE.test(detail)) {
    for (const key of OPTIONAL_STRIP_ORDER) {
      if (body[key] !== undefined && hasParamMention(detail, key)) {
        const next = { ...body };
        delete next[key];
        return { body: next, changed: true, action: `drop:${key}` };
      }
    }
  }

  return null;
};

/**
 * Execute a JSON POST with bounded self-healing retries on HTTP 400 parameter errors.
 * Returns `{ response, errorDetail, body }` where `errorDetail` is populated only when
 * `!response.ok` and the error stream was already read during retry inspection.
 */
export const fetchJsonWithAdaptiveRetry = async ({
  fetchImpl,
  url,
  headers,
  body,
  signal,
  protocol = 'openai',
  readError,
  maxRetries = 3,
}) => {
  let currentBody = body;
  const seen = new Set([JSON.stringify(currentBody)]);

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
