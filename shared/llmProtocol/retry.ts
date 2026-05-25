import { isPlainObject } from './compat.js';
import type {
  AdaptiveRetryParams,
  AdaptiveRetryResult,
  ProviderProtocol,
  RequestAdaptationResult,
} from './types.js';

const INCOMPAT_PARAM_RE =
  /unsupported|unknown|unrecognized|not\s+(?:supported|allowed|permitted|accepted|valid)|unexpected|extra\s+(?:field|param|input)|invalid\s+(?:param|temperature|top_p|max_tokens|max_completion_tokens|reasoning_effort|thinking|enable_thinking|stream_options)|does\s+not\s+support|doesn't\s+support|only\s+(?:the\s+)?(?:default|\d+(?:\.\d+)?\s+is\s+allowed)|only\s+supported\s+with|cannot\s+be\s+(?:set|used|modified|specified)|must\s+not\s+be\s+set|deprecated|not\s+enabled|incompatible|conflict|forbid|disallow/i;

const OPTIONAL_STRIP_ORDER = [
  'reasoning_effort',
  'enable_thinking',
  'thinking',
  'think',
  'modalities',
  'n',
  'top_p',
  'temperature',
] as const;

const toCamelCase = (param: string): string =>
  param.replace(/_([a-z])/g, (_, ch: string) => ch.toUpperCase());

const PARAM_MENTION_ALIASES: Partial<Record<string, readonly string[]>> = {
  think: ['thinking'],
};

const hasParamMention = (detail: string, param: string): boolean => {
  const candidates = [param];
  const camel = toCamelCase(param);
  if (camel !== param) candidates.push(camel);
  for (const alias of PARAM_MENTION_ALIASES[param] || []) {
    candidates.push(alias);
  }
  const pattern = candidates.length > 1 ? `(?:${candidates.join('|')})` : candidates[0];
  return new RegExp(`(?:^|[^a-z0-9_])${pattern}(?:$|[^a-z0-9_])`, 'i').test(detail);
};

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

export const adaptRequestBodyOn400 = (
  body: Record<string, unknown>,
  status: number,
  errorDetail: unknown,
  { protocol = 'openai' }: { protocol?: ProviderProtocol } = {}
): RequestAdaptationResult | null => {
  if (status !== 400 || !isPlainObject(body)) return null;
  const detail = String(errorDetail ?? '');
  if (!detail) return null;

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

  if (body.stream_options !== undefined && hasParamMention(detail, 'stream_options')) {
    const next: Record<string, unknown> = { ...body };
    delete next.stream_options;
    return { body: next, changed: true, action: 'drop:stream_options' };
  }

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
