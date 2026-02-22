export type ErrorCategory =
  | 'offline'
  | 'network'
  | 'timeout'
  | 'auth'
  | 'quota'
  | 'rateLimit'
  | 'modelNotFound'
  | 'contextLength'
  | 'payloadTooLarge'
  | 'contentFilter'
  | 'emptyResponse'
  | 'server'
  | 'storage'
  | 'unknown';

export type ErrorTone = 'slate' | 'amber' | 'danger';
export type ErrorPrimaryAction = 'settings' | 'new_chat' | 'retry' | 'none';

export interface ClassifiedError {
  category: ErrorCategory;
  tone: ErrorTone;
  codeBadge: string;
  title: string;
  suggestion: string;
  primaryAction: ErrorPrimaryAction;
  showSettings: boolean;
  showSwitchModel: boolean;
  detail: string;
}

export function parseErrorDisplay(
  rawText: unknown,
  { fallbackSummary = '', timeoutSummary = '' }: { fallbackSummary?: string; timeoutSummary?: string } = {}
): { summary: string; detail: string } {
  const raw = String(rawText ?? '').trim();
  if (!raw) {
    return { summary: fallbackSummary, detail: '' };
  }

  if (/^(?:请求超时|Request timed out)[：:]\s*/i.test(raw)) {
    const summary = timeoutSummary || raw;
    return { summary, detail: raw !== summary ? raw : '' };
  }

  const wrappedMatch = raw.match(
    /^(?:请求失败[^:：]*(?:错误信息|Error)?|Request failed[^:]*Error)[：:]\s*(.+)$/is
  );
  const inner = (wrappedMatch ? wrappedMatch[1] : raw).trim();

  const httpMatch = inner.match(/^(.+?)(?:（HTTP\s*\d+）|\(HTTP\s*\d+\)|\s*\(\d{3}\))\s*[：:]\s*(.+)$/s);
  if (httpMatch) {
    const summary = httpMatch[1].trim() || fallbackSummary;
    return { summary, detail: raw !== summary ? raw : '' };
  }

  if (/^(?:上游返回错误|后端代理返回错误)/i.test(inner)) {
    const summary = fallbackSummary || inner;
    return { summary, detail: raw !== summary ? raw : '' };
  }

  if (inner.length > 90 || inner.includes('{') || inner.includes('\n')) {
    const summary = fallbackSummary || `${inner.slice(0, 80)}…`;
    return { summary, detail: raw !== summary ? raw : '' };
  }

  return { summary: inner, detail: raw !== inner ? raw : '' };
}

const CONTEXT_LENGTH_RE =
  /context_length|maximum context|too many tokens|prompt is too long|token limit|上下文长度/i;

export function formatHttpStatusError(status: number, rawBody = ''): string {
  let snippet = String(rawBody || '').trim();
  if (snippet.startsWith('{') || snippet.startsWith('[')) {
    try {
      const parsed: unknown = JSON.parse(snippet);
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        const rec = parsed as Record<string, unknown>;
        const nested =
          rec.error && typeof rec.error === 'object' && !Array.isArray(rec.error)
            ? (rec.error as Record<string, unknown>).message
            : undefined;
        const extracted = nested ?? rec.message ?? rec.detail;
        if (extracted) snippet = String(extracted).trim();
      }
    } catch {
      // Keep raw snippet if not valid JSON.
    }
  }
  snippet = snippet.slice(0, 300);

  const friendly =
    status === 400 && CONTEXT_LENGTH_RE.test(snippet)
      ? '上下文长度超出模型限制，请新建对话或缩短上下文后重试'
      : status === 400
      ? '请求参数不被当前模型支持，请检查模型配置或关闭思考/特殊参数'
      : status === 401
      ? 'API Key 无效或已过期，请到设置里检查密钥'
      : status === 402
      ? '账户余额不足，请前往平台充值'
      : status === 403
      ? '没有访问该模型的权限（Key 权限不足或余额受限）'
      : status === 404
      ? '找不到对应的模型或接口地址，请检查模型名称与 Base URL'
      : status === 413
      ? '发送内容或附件体积过大，请减少附件或精简消息后重试'
      : status === 429
      ? '请求过于频繁或配额已用尽，请稍后重试'
      : status >= 500
      ? '模型服务暂时不可用，请稍后重试'
      : 'API 响应错误';

  return `${friendly}（HTTP ${status}）${snippet ? `：${snippet}` : ''}`;
}

const PRIMARY_ACTION_BY_CATEGORY: Record<ErrorCategory, ErrorPrimaryAction> = {
  auth: 'settings',
  modelNotFound: 'settings',
  quota: 'settings',
  contextLength: 'new_chat',
  storage: 'none',
  payloadTooLarge: 'none',
  offline: 'retry',
  network: 'retry',
  timeout: 'retry',
  rateLimit: 'retry',
  server: 'retry',
  emptyResponse: 'retry',
  contentFilter: 'retry',
  unknown: 'retry',
};

const SETTINGS_CATEGORIES = new Set<ErrorCategory>(['auth', 'quota', 'modelNotFound']);

const SWITCH_MODEL_CATEGORIES = new Set<ErrorCategory>([
  'auth',
  'quota',
  'rateLimit',
  'modelNotFound',
  'server',
  'timeout',
  'contentFilter',
  'emptyResponse',
]);

const TONE_BY_CATEGORY: Record<ErrorCategory, ErrorTone> = {
  offline: 'slate',
  network: 'slate',
  timeout: 'slate',
  quota: 'amber',
  rateLimit: 'amber',
  contextLength: 'amber',
  contentFilter: 'amber',
  emptyResponse: 'amber',
  auth: 'danger',
  modelNotFound: 'danger',
  server: 'danger',
  storage: 'danger',
  payloadTooLarge: 'danger',
  unknown: 'danger',
};

const CODE_BADGE_BY_CATEGORY: Partial<Record<ErrorCategory, string>> = {
  offline: 'OFFLINE',
  network: 'NETWORK',
  timeout: 'TIMEOUT',
  contextLength: 'CONTEXT',
  contentFilter: 'SAFETY',
  storage: 'STORAGE',
  emptyResponse: 'EMPTY',
};

const extractErrorCodeBadge = (raw: string, category: ErrorCategory): string => {
  const httpMatch = String(raw || '').match(/HTTP\s*(\d{3})|\((\d{3})\)/i);
  const code = httpMatch?.[1] || httpMatch?.[2];
  if (code) return `HTTP ${code}`;
  return CODE_BADGE_BY_CATEGORY[category] || '';
};

interface ErrorLike {
  name?: string;
  code?: string;
  message?: string;
}

export function classifyError(
  input: string | ErrorLike | unknown,
  t: (key: string) => string = (k) => k
): ClassifiedError {
  const errObj = input && typeof input === 'object' ? (input as ErrorLike) : null;
  const errName = errObj?.name || '';
  const errCode = errObj?.code || '';
  const raw = String(typeof input === 'string' ? input : errObj?.message || '').trim();
  const isBrowserOffline = typeof navigator !== 'undefined' && navigator.onLine === false;

  let category: ErrorCategory = 'unknown';
  if (
    errCode === 'OFFLINE' ||
    /离线|offline|网络已断开/i.test(raw) ||
    (isBrowserOffline && /failed to fetch|load failed|network/i.test(raw))
  ) {
    category = 'offline';
  } else if (
    errName === 'TimeoutError' ||
    /请求超时|timed out|timeout|长时间无响应|ECONNABORTED/i.test(raw)
  ) {
    category = 'timeout';
  } else if (
    /HTTP\s*40[13]|\(40[13]\)|invalid.?api.?key|incorrect api key|unauthorized|authentication|密钥无效|权限不足|没有访问该模型的权限/i.test(
      raw
    )
  ) {
    category = 'auth';
  } else if (
    /HTTP\s*402|\(402\)|insufficient_quota|billing|余额不足|欠费/i.test(raw) ||
    (!/HTTP\s*429|\(429\)|rate.?limit|too many requests|过于频繁/i.test(raw) && /配额已用尽/i.test(raw))
  ) {
    category = 'quota';
  } else if (/HTTP\s*429|\(429\)|rate.?limit|too many requests|过于频繁/i.test(raw)) {
    category = 'rateLimit';
  } else if (CONTEXT_LENGTH_RE.test(raw)) {
    category = 'contextLength';
  } else if (/HTTP\s*413|\(413\)|payload too large|entity\.too\.large|体积过大|请求体过大/i.test(raw)) {
    category = 'payloadTooLarge';
  } else if (/HTTP\s*404|\(404\)|model_not_found|does not exist|找不到对应的模型|未配置模型/i.test(raw)) {
    category = 'modelNotFound';
  } else if (/content_filter|content_management|safety|policy violation|blocked by|敏感|安全限制|内容审核/i.test(raw)) {
    category = 'contentFilter';
  } else if (/未返回任何内容|empty response/i.test(raw)) {
    category = 'emptyResponse';
  } else if (
    errName === 'QuotaExceededError' ||
    errName === 'WebCryptoUnavailableError' ||
    /QuotaExceededError|IndexedDB|存储空间不足|本地加密存储/i.test(raw)
  ) {
    category = 'storage';
  } else if (
    /failed to fetch|load failed|networkerror|network.?error|econnrefused|cors|无法连接|网络中断|流式连接中断/i.test(
      raw
    )
  ) {
    category = 'network';
  } else if (
    /HTTP\s*5\d{2}|\(5\d{2}\)|bad gateway|service unavailable|overloaded|暂时不可用|上游返回错误|后端代理返回错误|流式格式/i.test(
      raw
    )
  ) {
    category = 'server';
  }

  const title = t(`err.${category}.title`);
  const suggestion = t(`err.${category}.suggestion`);
  const primaryAction = PRIMARY_ACTION_BY_CATEGORY[category];
  const showSettings = SETTINGS_CATEGORIES.has(category);
  const showSwitchModel = SWITCH_MODEL_CATEGORIES.has(category);
  const tone = TONE_BY_CATEGORY[category];
  const codeBadge = extractErrorCodeBadge(raw, category);
  const detail = raw && raw !== title ? raw : '';

  return {
    category,
    tone,
    codeBadge,
    title,
    suggestion,
    primaryAction,
    showSettings,
    showSwitchModel,
    detail,
  };
}
