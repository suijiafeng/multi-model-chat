import { isPlainObject, redactSecrets } from '../../../shared/llmProtocol.js';
import { UpstreamUrlError } from '../upstreamUrl.js';

export const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error ?? '');

export const getErrorName = (error: unknown): string => (error instanceof Error ? error.name : '');

/** 保留上游原始状态，不在模型层映射为站内 HTTP 状态码。 */
export class ModelHttpError extends Error {
  readonly code: 'AUTH_ERROR' | 'RATE_LIMIT' | 'INVALID_REQUEST' | 'UPSTREAM_ERROR';

  constructor(readonly status: number, detail: string) {
    super(detail);
    this.name = 'ModelHttpError';
    if (status === 401) this.code = 'AUTH_ERROR';
    else if (status === 429) this.code = 'RATE_LIMIT';
    else if (status >= 400 && status < 500) this.code = 'INVALID_REQUEST';
    else this.code = 'UPSTREAM_ERROR';
  }
}

export class ModelTransportError extends Error {
  constructor(readonly code: 'ABORTED' | 'TIMEOUT' | 'NETWORK_ERROR', detail: string) {
    super(detail);
    this.name = code === 'ABORTED' ? 'AbortError' : code === 'TIMEOUT' ? 'TimeoutError' : 'ModelTransportError';
  }
}

type StreamErrorCode =
  | 'INVALID_STREAM'
  | 'STREAM_INTERRUPTED'
  | 'UPSTREAM_ERROR'
  | 'INVALID_TOOL_CALL'
  | 'INVALID_TOOL_ARGUMENTS';

export class ModelStreamError extends Error {
  constructor(readonly code: StreamErrorCode, detail: string) {
    super(detail);
    this.name = 'ModelStreamError';
  }
}

export const normalizeTransportError = (error: unknown, apiKey: string): Error => {
  if (error instanceof ModelHttpError || error instanceof ModelTransportError) return error;
  const detail = redactSecrets(getErrorMessage(error), apiKey);
  if (error instanceof UpstreamUrlError) {
    return error.message === detail ? error : new UpstreamUrlError(detail);
  }
  const name = getErrorName(error);
  if (name === 'AbortError') return new ModelTransportError('ABORTED', detail);
  if (name === 'TimeoutError') return new ModelTransportError('TIMEOUT', detail);
  return new ModelTransportError('NETWORK_ERROR', detail);
};

const extractJsonErrorText = (node: unknown): string => {
  if (Array.isArray(node)) {
    for (const item of node) {
      const extracted = extractJsonErrorText(item);
      if (extracted) return extracted;
    }
    return '';
  }
  if (!isPlainObject(node)) return '';
  if (typeof node.error === 'string' && node.error.trim()) {
    return node.error.trim();
  }
  const errObj = isPlainObject(node.error) ? node.error : null;
  const message =
    (typeof errObj?.message === 'string' && errObj.message.trim()) ||
    (typeof node.message === 'string' && node.message.trim()) ||
    (typeof node.detail === 'string' && node.detail.trim()) ||
    '';
  const pickCode = (...vals: unknown[]): string => {
    for (const v of vals) {
      if (typeof v === 'string' && v.trim() && !/^\d+$/.test(v.trim())) return v.trim();
    }
    for (const v of vals) {
      if ((typeof v === 'string' || typeof v === 'number') && String(v).trim()) return String(v).trim();
    }
    return '';
  };
  const code = pickCode(errObj?.status, errObj?.type, errObj?.code, node.status, node.type, node.code);
  if (message && code && !message.toLowerCase().includes(code.toLowerCase())) {
    return `[${code}] ${message}`;
  }
  return message || code;
};

export const readUpstreamError = async (upstream: Response, apiKey = ''): Promise<string> => {
  const raw = (await upstream.text().catch(() => '')).trim();
  let detail = raw;
  if (raw.startsWith('{') || raw.startsWith('[')) {
    try {
      const json: unknown = JSON.parse(raw);
      const extracted = extractJsonErrorText(json);
      if (extracted) detail = extracted;
    } catch {
      detail = raw;
    }
  } else if (/^<!doctype\s+html|^<html\b/i.test(raw)) {
    const titleMatch = raw.match(/<title[^>]*>([^<]{1,120})<\/title>/i);
    detail = titleMatch ? titleMatch[1].trim() : `HTTP ${upstream.status}`;
  }
  // 截断可能切开密钥，先对完整文本脱敏。
  return redactSecrets(detail, apiKey).slice(0, 400);
};
