import {
  buildProviderHeaders,
  fetchJsonWithAdaptiveRetry,
  normalizeAnthropicUrls,
  normalizeOllamaChatUrl,
  normalizeOllamaModelsUrl,
  normalizeOpenAiUrls,
  type CompatConfig,
  type ProviderProtocol,
} from '../../../shared/llmProtocol.js';
import { safeFetch } from '../upstreamUrl.js';
import { ModelHttpError, normalizeTransportError, readUpstreamError } from './errors.js';

interface ModelConnection {
  apiUrl: string;
  protocol: ProviderProtocol;
  apiKey: string;
  compat?: CompatConfig;
  signal: AbortSignal;
}

interface ModelRequest extends ModelConnection {
  body: Record<string, unknown>;
  endpoint?: 'chat' | 'images';
}

export async function requestModelList({
  apiUrl,
  protocol,
  apiKey,
  compat,
  signal,
}: ModelConnection): Promise<Response> {
  try {
    signal.throwIfAborted();
    const url = protocol === 'anthropic'
      ? normalizeAnthropicUrls(apiUrl).modelsUrl
      : protocol === 'ollama'
      ? normalizeOllamaModelsUrl(apiUrl)
      : normalizeOpenAiUrls(apiUrl.replace(/\/messages$/i, '')).modelsUrl;
    const headers = buildProviderHeaders({ protocol, apiKey, includeJson: false, compat });
    const response = await safeFetch(url, { headers, signal });
    if (!response.ok) {
      throw new ModelHttpError(response.status, await readUpstreamError(response, apiKey));
    }
    return response;
  } catch (error) {
    throw normalizeTransportError(error, apiKey);
  }
}

/** 成功时保留原始响应体，由调用方读取 JSON 或消费流。 */
export async function requestModel({
  apiUrl,
  protocol,
  apiKey,
  compat,
  body,
  signal,
  endpoint = 'chat',
}: ModelRequest): Promise<Response> {
  try {
    signal.throwIfAborted();
    const url = endpoint === 'images'
      ? normalizeOpenAiUrls(apiUrl).imagesUrl
      : protocol === 'anthropic'
      ? normalizeAnthropicUrls(apiUrl).messagesUrl
      : protocol === 'ollama'
      ? normalizeOllamaChatUrl(apiUrl)
      : normalizeOpenAiUrls(apiUrl).chatUrl;
    const { response, errorDetail } = await fetchJsonWithAdaptiveRetry({
      fetchImpl: safeFetch,
      url,
      headers: buildProviderHeaders({ protocol, apiKey, compat }),
      body,
      signal,
      protocol,
      readError: (res) => readUpstreamError(res, apiKey),
      maxRetries: protocol === 'ollama' ? 2 : 3,
    });
    if (!response) throw new ModelHttpError(502, 'Upstream request failed');
    if (!response.ok || (body.stream === true && !response.body)) {
      // 自适应重试可能已读过 400 响应，即使其错误正文为空也不能重复消费。
      const detail = response.bodyUsed ? errorDetail : await readUpstreamError(response, apiKey);
      throw new ModelHttpError(response.status, detail);
    }
    return response;
  } catch (error) {
    throw normalizeTransportError(error, apiKey);
  }
}
