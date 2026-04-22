import {
  VALID_AUTH_TYPES,
  VALID_THINKING_FORMATS,
  VALID_TOKEN_LIMIT_PARAMS,
  type AuthType,
  type CompatConfig,
  type ReasoningEffort,
  type ThinkingFormat,
  type TokenLimitParam,
} from './types.js';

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

export const normalizeEffort = (reasoningEffort: unknown): ReasoningEffort =>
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

const REDACT_BEARER_RE = /\b(Bearer\s+)[A-Za-z0-9._~+/*=-]{10,}/gi;
const REDACT_SK_RE = /\b(?:sk|rk|pk|xai)-[A-Za-z0-9_*.-]{8,}\b/gi;
const REDACT_GROQ_KEY_RE = /\bgsk_[A-Za-z0-9_*.-]{10,}\b/g;
const REDACT_GOOGLE_KEY_RE = /\bAIza[A-Za-z0-9_*.-]{16,}\b/g;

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
    .replace(REDACT_GROQ_KEY_RE, '[REDACTED]')
    .replace(REDACT_GOOGLE_KEY_RE, '[REDACTED]');
};

export const usesMaxCompletionTokens = (model: unknown): boolean =>
  COMPLETION_TOKENS_MODEL_RE.test(String(model ?? '').trim());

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
): { base: string; modelsUrl: string; chatUrl: string; imagesUrl: string } => {
  const { path, query } = splitUrlQuery(baseUrl);
  const base = path.replace(/\/(?:chat\/completions|images\/generations)$/i, '');
  return {
    base: base ? `${base}${query}` : '',
    modelsUrl: base ? `${base}/models${query}` : '',
    chatUrl: base ? `${base}/chat/completions${query}` : '',
    imagesUrl: base ? `${base}/images/generations${query}` : '',
  };
};

export const normalizeAnthropicUrls = (
  baseUrl: unknown
): { base: string; modelsUrl: string; messagesUrl: string } => {
  const { path, query } = splitUrlQuery(baseUrl);
  let base = path.replace(/\/messages$/i, '');
  if (/^https?:\/\/api\.anthropic\.com$/i.test(base)) {
    base = `${base}/v1`;
  }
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

export const normalizeOllamaModelsUrl = (baseUrl: unknown): string => {
  const { path, query } = splitUrlQuery(baseUrl);
  const base = path.replace(/\/(?:chat\/completions|api\/chat|api\/tags|models)$/i, '');
  if (!base) return '';
  if (/\/v1$/i.test(base)) return `${base}/models${query}`;
  if (/:11434$/i.test(base)) return `${base}/v1/models${query}`;
  return `${base}/models${query}`;
};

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
