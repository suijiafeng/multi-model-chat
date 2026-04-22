import type { Response } from 'express';
import { safeFetch, UpstreamUrlError } from '../upstreamUrl.js';
import {
  buildAnthropicMessagesBody,
  buildImageGenerationBody,
  buildOpenAiChatBody,
  buildProtocolProbeBody,
  buildProviderHeaders,
  extractChatModelIdsFromPayload,
  extractGeneratedImages,
  extractLastUserPrompt,
  fetchJsonWithAdaptiveRetry,
  isAnthropicUpstream,
  isOllamaNativeUpstream,
  normalizeAnthropicUrls,
  normalizeOllamaChatUrl,
  normalizeOllamaModelsUrl,
  normalizeOpenAiUrls,
  normalizeCompat,
  redactSecrets,
  toOllamaMessage,
  type CompatConfig,
  type ProtocolMessage,
  type ProviderProtocol,
  type SamplingOptions,
} from '../../../shared/llmProtocol.js';
import { isRecord, type LlmProfileRecord } from '../types.js';
import { forwardStream } from './llmStream.js';

export const getErrorMessage = (error: unknown): string =>
  error instanceof Error ? error.message : String(error ?? '');

export const getErrorName = (error: unknown): string => (error instanceof Error ? error.name : '');

const extractJsonErrorText = (node: unknown): string => {
  if (Array.isArray(node)) {
    for (const item of node) {
      const extracted = extractJsonErrorText(item);
      if (extracted) return extracted;
    }
    return '';
  }
  if (!isRecord(node)) return '';
  if (typeof node.error === 'string' && node.error.trim()) {
    return node.error.trim();
  }
  const errObj = isRecord(node.error) ? node.error : null;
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

export const readUpstreamError = async (upstream: globalThis.Response, apiKey = ''): Promise<string> => {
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
  return redactSecrets(detail.slice(0, 400), apiKey);
};

export const sendUpstreamError = (
  res: Response,
  status: number,
  detail: string,
  label = '上游返回错误'
): void => {
  if (status === 401) {
    res.status(502).json({
      code: 'UPSTREAM_AUTH_FAILED',
      upstreamStatus: status,
      message: `模型服务鉴权失败，请检查 API Key（上游 HTTP 401）：${detail}`,
    });
    return;
  }
  res.status(status >= 400 ? status : 502).json({ message: `${label} (${status}): ${detail}` });
};

export const fetchUpstreamModels = async (
  apiUrl: string,
  apiKey: string,
  res: Response,
  provider = '',
  compat: CompatConfig = {}
): Promise<void> => {
  const isAnthropic = isAnthropicUpstream(apiUrl, provider);
  const isOllama = !isAnthropic && isOllamaNativeUpstream(apiUrl, provider);
  const url = isAnthropic
    ? normalizeAnthropicUrls(apiUrl).modelsUrl
    : isOllama
    ? normalizeOllamaModelsUrl(apiUrl)
    : normalizeOpenAiUrls(apiUrl.replace(/\/messages$/i, '')).modelsUrl;
  const headers = buildProviderHeaders({
    protocol: isAnthropic ? 'anthropic' : 'openai',
    apiKey,
    includeJson: false,
    compat,
  });
  try {
    const upstream = await safeFetch(url, {
      headers,
      signal: AbortSignal.timeout(10000),
    });
    if (!upstream.ok) {
      const detail = await readUpstreamError(upstream, apiKey);
      sendUpstreamError(res, upstream.status, detail);
      return;
    }
    const data: unknown = await upstream.json();
    const ids = extractChatModelIdsFromPayload(data);
    res.json({ data: ids.map((id) => ({ id })) });
  } catch (error) {
    if (error instanceof UpstreamUrlError) {
      res.status(400).json({ message: error.message });
      return;
    }
    const msg = redactSecrets(getErrorName(error) === 'TimeoutError' ? '连接超时' : getErrorMessage(error), apiKey);
    res.status(502).json({ message: `无法获取模型列表：${msg}` });
  }
};

export const probeUpstreamModel = async (
  {
    apiUrl,
    apiKey,
    model,
    provider,
    compat = {},
  }: { apiUrl: string; apiKey: string; model: string; provider: string; compat?: CompatConfig },
  res: Response
): Promise<void> => {
  const isAnthropic = isAnthropicUpstream(apiUrl, provider);
  const isOllamaNativeApi = isOllamaNativeUpstream(apiUrl, provider);
  const protocol: ProviderProtocol = isAnthropic ? 'anthropic' : isOllamaNativeApi ? 'ollama' : 'openai';
  const url = isAnthropic
    ? normalizeAnthropicUrls(apiUrl).messagesUrl
    : isOllamaNativeApi
    ? normalizeOllamaChatUrl(apiUrl)
    : normalizeOpenAiUrls(apiUrl).chatUrl;
  const body = buildProtocolProbeBody({ protocol, apiUrl, provider, model, compat });
  const headers = buildProviderHeaders({ protocol, apiKey, compat });

  const startedAt = Date.now();
  try {
    const { response: upstream, errorDetail } = await fetchJsonWithAdaptiveRetry({
      fetchImpl: safeFetch,
      url,
      headers,
      body,
      signal: AbortSignal.timeout(30000),
      protocol,
      readError: (r) => readUpstreamError(r, apiKey),
      maxRetries: isOllamaNativeApi ? 0 : 3,
    });
    if (!upstream || !upstream.ok) {
      const status = upstream?.status ?? 502;
      const errDetail = redactSecrets(
        errorDetail || (upstream ? await readUpstreamError(upstream, apiKey) : 'Upstream request failed'),
        apiKey
      );
      sendUpstreamError(res, status, errDetail, '模型调用失败');
      return;
    }
    await upstream.json();
    res.json({ modelOk: true, elapsedMs: Date.now() - startedAt });
  } catch (error) {
    if (error instanceof UpstreamUrlError) {
      res.status(400).json({ message: error.message });
      return;
    }
    const msg = redactSecrets(getErrorName(error) === 'TimeoutError' ? '连接超时' : getErrorMessage(error), apiKey);
    res.status(502).json({ message: `模型调用失败：${msg}` });
  }
};

export interface ProxyContext {
  config: LlmProfileRecord;
  apiKey: string;
  messages: ProtocolMessage[];
  model: string;
  think: boolean;
  options: SamplingOptions;
  signal: AbortSignal;
  res: Response;
}

export async function proxyOpenAiCompat({
  config,
  apiKey,
  messages,
  model,
  think,
  options,
  signal,
  res,
}: ProxyContext): Promise<void> {
  const { chatUrl: url } = normalizeOpenAiUrls(config.api_url);
  const targetModel = model || config.model;
  const compat = normalizeCompat(config.compat);
  const body = buildOpenAiChatBody({
    apiUrl: config.api_url,
    provider: config.provider || '',
    model: targetModel,
    messages,
    stream: true,
    think: Boolean(think),
    options,
    compat,
  });
  const headers = buildProviderHeaders({ protocol: 'openai', apiKey, compat });

  const { response: upstream, errorDetail } = await fetchJsonWithAdaptiveRetry({
    fetchImpl: safeFetch,
    url,
    headers,
    body,
    signal,
    protocol: 'openai',
    readError: (r) => readUpstreamError(r, apiKey),
  });

  if (!upstream || !upstream.ok || !upstream.body) {
    const status = upstream?.status ?? 502;
    const detail = redactSecrets(
      errorDetail || (upstream ? await readUpstreamError(upstream, apiKey) : 'Upstream request failed'),
      apiKey
    );
    sendUpstreamError(res, status, detail);
    return;
  }

  await forwardStream(upstream, res, apiKey, 'openai');
}

export async function proxyImageGeneration({
  config,
  apiKey,
  messages,
  model,
  signal,
  res,
}: ProxyContext): Promise<void> {
  const { imagesUrl: url } = normalizeOpenAiUrls(config.api_url);
  const targetModel = model || config.model;
  const prompt = extractLastUserPrompt(messages);
  if (!prompt) {
    res.status(400).json({ message: '请输入画面描述后再生成图片' });
    return;
  }
  const compat = normalizeCompat(config.compat);
  const headers = buildProviderHeaders({ protocol: 'openai', apiKey, compat });
  const body = buildImageGenerationBody({ model: targetModel, prompt });

  const { response: upstream, errorDetail } = await fetchJsonWithAdaptiveRetry({
    fetchImpl: safeFetch,
    url,
    headers,
    body,
    signal,
    protocol: 'openai',
    readError: (r) => readUpstreamError(r, apiKey),
  });

  if (!upstream || !upstream.ok) {
    const status = upstream?.status ?? 502;
    const detail = redactSecrets(
      errorDetail || (upstream ? await readUpstreamError(upstream, apiKey) : 'Upstream request failed'),
      apiKey
    );
    sendUpstreamError(res, status, detail);
    return;
  }

  const payload: unknown = await upstream.json();
  const { images, revisedPrompt } = extractGeneratedImages(payload);
  if (images.length === 0) {
    sendUpstreamError(res, 502, '上游未返回图片数据');
    return;
  }

  res.writeHead(200, {
    'Content-Type': 'text/event-stream',
    'Cache-Control': 'no-cache',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no',
  });
  const frame = {
    choices: [
      {
        index: 0,
        delta: {
          ...(revisedPrompt ? { content: revisedPrompt } : {}),
          images: images.map((img) => ({ type: 'image_url', image_url: { url: img.url } })),
        },
        finish_reason: 'stop',
      },
    ],
  };
  res.write(`data: ${JSON.stringify(frame)}\n\n`);
  res.end('data: [DONE]\n\n');
}

export async function proxyAnthropicNative({
  config,
  apiKey,
  messages,
  model,
  think,
  options,
  signal,
  res,
}: ProxyContext): Promise<void> {
  const { messagesUrl: url } = normalizeAnthropicUrls(config.api_url);
  const targetModel = model || config.model;
  const compat = normalizeCompat(config.compat);
  const body = buildAnthropicMessagesBody({
    apiUrl: config.api_url,
    model: targetModel,
    messages,
    stream: true,
    think: Boolean(think),
    options,
    compat,
  });
  const headers = buildProviderHeaders({ protocol: 'anthropic', apiKey, compat });

  const { response: upstream, errorDetail } = await fetchJsonWithAdaptiveRetry({
    fetchImpl: safeFetch,
    url,
    headers,
    body,
    signal,
    protocol: 'anthropic',
    readError: (r) => readUpstreamError(r, apiKey),
  });

  if (!upstream || !upstream.ok || !upstream.body) {
    const status = upstream?.status ?? 502;
    const detail = redactSecrets(
      errorDetail || (upstream ? await readUpstreamError(upstream, apiKey) : 'Upstream request failed'),
      apiKey
    );
    sendUpstreamError(res, status, detail);
    return;
  }

  await forwardStream(upstream, res, apiKey, 'anthropic');
}

export async function proxyOllamaNative({
  config,
  apiKey,
  messages,
  model,
  think,
  options,
  signal,
  res,
}: ProxyContext): Promise<void> {
  const url = normalizeOllamaChatUrl(config.api_url);
  const compat = normalizeCompat(config.compat);
  const headers = buildProviderHeaders({ protocol: 'openai', apiKey, compat });
  const ollamaOptions: Record<string, number> = {};
  if (typeof options.temperature === 'number' && Number.isFinite(options.temperature)) {
    ollamaOptions.temperature = options.temperature;
  }
  if (typeof options.topP === 'number' && Number.isFinite(options.topP)) {
    ollamaOptions.top_p = options.topP;
  }
  if (typeof options.maxTokens === 'number' && Number.isFinite(options.maxTokens) && options.maxTokens > 0) {
    ollamaOptions.num_predict = Math.round(options.maxTokens);
  }

  const upstream = await safeFetch(url, {
    method: 'POST',
    headers,
    body: JSON.stringify({
      model: model || config.model,
      messages: messages.map(toOllamaMessage),
      stream: true,
      think: Boolean(think),
      ...(Object.keys(ollamaOptions).length ? { options: ollamaOptions } : {}),
    }),
    signal,
  });

  if (!upstream.ok || !upstream.body) {
    const detail = await readUpstreamError(upstream, apiKey);
    sendUpstreamError(res, upstream.status, detail);
    return;
  }

  await forwardStream(upstream, res, apiKey, 'ollama');
}
