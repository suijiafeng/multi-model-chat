import { redactSecrets } from '../../shared/llmProtocol';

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
  canRetry: boolean;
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
  /context_length|maximum context|too many tokens|prompt is too long|token limit|range of input length|input length should be|上下文长度/i;

const AUTH_RE =
  /invalid.?api.?key|incorrect api key|api key not valid|api_key_invalid|invalid authentication|authentication_error|unauthorized/i;

const QUOTA_RE =
  /insufficient_quota|insufficient balance|insufficient_balance|balance is insufficient|exceeded_current_quota|credit balance is too low|arrearage|account is in good standing|requires more credits|available credits|spending limit|credit limit|billing|\b1113\b|余额不足|无可用资源包|欠费/i;

const CONTENT_FILTER_RE =
  /content_filter|content_management|data_?inspection_?failed|prohibited_content|recitation|harm_category|inappropriate content|moderation|flagged|safety|policy violation|blocked by|\b1301\b|敏感|安全限制|内容审核|内容安全策略/i;

const extractJsonSnippet = (node: unknown): string => {
  if (Array.isArray(node)) {
    for (const item of node) {
      const found = extractJsonSnippet(item);
      if (found) return found;
    }
    return '';
  }
  if (!node || typeof node !== 'object') return '';
  const rec = node as Record<string, unknown>;
  if (typeof rec.error === 'string' && rec.error.trim()) {
    return rec.error.trim();
  }
  const nested =
    rec.error && typeof rec.error === 'object' && !Array.isArray(rec.error)
      ? (rec.error as Record<string, unknown>)
      : null;
  const msg =
    (typeof nested?.message === 'string' && nested.message.trim()) ||
    (typeof rec.message === 'string' && rec.message.trim()) ||
    (typeof rec.detail === 'string' && rec.detail.trim()) ||
    '';
  const pickTag = (...vals: unknown[]): string => {
    for (const v of vals) {
      if (typeof v === 'string' && v.trim() && !/^\d+$/.test(v.trim())) return v.trim();
    }
    for (const v of vals) {
      if ((typeof v === 'string' || typeof v === 'number') && String(v).trim()) return String(v).trim();
    }
    return '';
  };
  const tag = pickTag(nested?.status, nested?.type, nested?.code, rec.status, rec.type, rec.code);
  if (msg && tag && !msg.toLowerCase().includes(tag.toLowerCase())) {
    return `[${tag}] ${msg}`;
  }
  return msg || tag;
};

export function sanitizeErrorDetail(rawText: unknown, title = ''): string {
  const raw = String(rawText ?? '').trim();
  if (!raw || raw === title) return '';

  let cleaned = raw;
  // 剥离前端/代理重复拼接的友好前缀，仅保留核心技术错误原因
  const wrapped = cleaned.match(
    /^(?:请求失败[^:：]*(?:错误信息|Error)?|Request failed[^:]*Error)[：:]\s*(.+)$/is
  );
  if (wrapped?.[1]) cleaned = wrapped[1].trim();

  const friendlyHttp = cleaned.match(
    /^.+?(?:（(?:上游\s*)?HTTP\s*\d{3}）|\((?:上游\s*)?HTTP\s*\d{3}\)|\s*\(\d{3}\))\s*[：:]\s*(.+)$/s
  );
  if (friendlyHttp?.[1]) {
    cleaned = friendlyHttp[1].trim();
  } else {
    cleaned = cleaned.replace(/^(?:上游返回错误|后端代理返回错误|模型调用失败|模型服务鉴权失败)[：:]\s*/i, '').trim();
  }

  // 若详情仍是原始 JSON 或 HTML 页面，进一步提纯
  if (cleaned.startsWith('{') || cleaned.startsWith('[')) {
    try {
      const extracted = extractJsonSnippet(JSON.parse(cleaned));
      if (extracted) cleaned = extracted;
    } catch {
    }
  } else if (/^<!doctype\s+html|^<html\b/i.test(cleaned)) {
    const titleMatch = cleaned.match(/<title[^>]*>([^<]{1,120})<\/title>/i);
    cleaned = titleMatch ? titleMatch[1].trim() : '';
  }

  cleaned = redactSecrets(cleaned).replace(/\s+/g, ' ').trim();
  if (!cleaned || cleaned === title) return '';
  return cleaned.length > 480 ? `${cleaned.slice(0, 480)}…` : cleaned;
}

export function formatHttpStatusError(status: number, rawBody = ''): string {
  let snippet = String(rawBody || '').trim();
  if (snippet.startsWith('{') || snippet.startsWith('[')) {
    try {
      const extracted = extractJsonSnippet(JSON.parse(snippet));
      if (extracted) snippet = extracted;
    } catch {
    }
  } else if (/^<!doctype\s+html|^<html\b/i.test(snippet)) {
    const titleMatch = snippet.match(/<title[^>]*>([^<]{1,120})<\/title>/i);
    snippet = titleMatch ? titleMatch[1].trim() : '';
  }
  snippet = redactSecrets(snippet).slice(0, 320);

  const friendly =
    status === 400 && CONTEXT_LENGTH_RE.test(snippet)
      ? '上下文长度超出模型限制，请新建对话或缩短上下文后重试'
      : status === 400 && QUOTA_RE.test(snippet)
      ? '账户余额不足，请前往平台充值'
      : status === 400 && CONTENT_FILTER_RE.test(snippet)
      ? '内容触发模型安全策略限制'
      : status === 400 && AUTH_RE.test(snippet)
      ? 'API Key 无效或已过期，请到设置里检查密钥'
      : status === 400 && /model_decommissioned|has been decommissioned/i.test(snippet)
      ? '该模型已下线或不可用，请在设置中切换其他模型'
      : status === 400
      ? '请求参数不被当前模型支持，请检查模型配置或关闭思考/特殊参数'
      : status === 401
      ? 'API Key 无效或已过期，请到设置里检查密钥'
      : status === 402
      ? '账户余额不足，请前往平台充值'
      : status === 403 && CONTENT_FILTER_RE.test(snippet)
      ? '内容触发模型安全策略限制'
      : status === 403 && QUOTA_RE.test(snippet)
      ? '账户余额或状态受限，请前往平台检查'
      : status === 403
      ? '没有访问该模型的权限（Key 权限不足或余额受限）'
      : status === 404
      ? '找不到对应的模型或接口地址，请检查模型名称与 Base URL'
      : status === 413
      ? '发送内容或附件体积过大，请减少附件或精简消息后重试'
      : status === 429 && QUOTA_RE.test(snippet)
      ? '账户余额或配额不足，请检查配额后重试'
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

const NON_RETRYABLE_CATEGORIES = new Set<ErrorCategory>(['contextLength', 'payloadTooLarge', 'storage']);

const SWITCH_MODEL_CATEGORIES = new Set<ErrorCategory>(['auth', 'quota', 'rateLimit', 'modelNotFound', 'server', 'timeout', 'contentFilter', 'emptyResponse']);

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
  const httpMatch = String(raw || '').match(/HTTP\s*(\d{3})|\((\d{3})\)|\[(\d{3})\]/i);
  const code = httpMatch?.[1] || httpMatch?.[2] || httpMatch?.[3];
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
  } else if (CONTENT_FILTER_RE.test(raw)) {
    category = 'contentFilter';
  } else if (
    /HTTP\s*402|\(402\)|\[402\]/i.test(raw) ||
    QUOTA_RE.test(raw) ||
    (!/HTTP\s*429|\(429\)|rate.?limit|too many requests|过于频繁/i.test(raw) && /配额已用尽/i.test(raw))
  ) {
    category = 'quota';
  } else if (CONTEXT_LENGTH_RE.test(raw)) {
    category = 'contextLength';
  } else if (/HTTP\s*413|\(413\)|payload too large|entity\.too\.large|体积过大|请求体过大/i.test(raw)) {
    category = 'payloadTooLarge';
  } else if (
    /HTTP\s*40[13]|\(40[13]\)|invalid.?api.?key|incorrect api key|api key not valid|api_key_invalid|unauthorized|authentication|permission_denied|密钥无效|权限不足|没有访问该模型的权限|鉴权失败/i.test(
      raw
    )
  ) {
    category = 'auth';
  } else if (/HTTP\s*429|\(429\)|\[429\]|rate.?limit|too many requests|resource_exhausted|过于频繁/i.test(raw)) {
    category = 'rateLimit';
  } else if (
    /HTTP\s*404|\(404\)|model_not_found|model_decommissioned|has been decommissioned|not_found_error|does not exist|try pulling it first|no endpoints found|is not found|找不到对应的模型|未配置模型|已下线/i.test(
      raw
    )
  ) {
    category = 'modelNotFound';
  } else if (/未返回任何内容|empty response/i.test(raw)) {
    category = 'emptyResponse';
  } else if (
    errName === 'QuotaExceededError' ||
    errName === 'WebCryptoUnavailableError' ||
    /QuotaExceededError|IndexedDB|存储空间不足|本地加密存储/i.test(raw)
  ) {
    category = 'storage';
  } else if (
    /failed to fetch|load failed|networkerror|network.?error|econnrefused|cors|无法连接|网络中断|流式连接中断|上游连接中断/i.test(
      raw
    )
  ) {
    category = 'network';
  } else if (
    /HTTP\s*5\d{2}|\(5\d{2}\)|\[5\d{2}\]|bad gateway|service unavailable|overloaded|engine_overloaded|system memory|暂时不可用|上游返回错误|后端代理返回错误|流式格式|流式响应/i.test(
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
  const canRetry = !NON_RETRYABLE_CATEGORIES.has(category);
  const tone = TONE_BY_CATEGORY[category];
  const codeBadge = extractErrorCodeBadge(raw, category);
  const detail = sanitizeErrorDetail(raw, title);

  return {
    category,
    tone,
    codeBadge,
    title,
    suggestion,
    primaryAction,
    showSettings,
    showSwitchModel,
    canRetry,
    detail,
  };
}
