import i18n from '../../locales/i18n';
import { isAnthropicApi, normalizeAnthropicUrls } from '../../apis/providers/anthropic';
import {
  buildProtocolProbeBody,
  buildProviderHeaders,
  extractChatModelIdsFromPayload,
  fetchJsonWithAdaptiveRetry,
  isOllamaNativeUpstream,
  normalizeCompat,
  normalizeOllamaChatUrl,
  normalizeOllamaModelsUrl,
  redactSecrets,
  type ProviderProtocol,
} from '../../../shared/llmProtocol';
import { normalizeOpenAiUrls } from '../../utils/modelList';
import { sanitizeErrorDetail } from '../../utils/errorDisplay';
import { type CompatConfig } from '../../types';

const readUpstreamHttpError = async (res: Response, apiKey = ''): Promise<string> => {
  const raw = (await res.text().catch(() => '')).trim();
  const detail = sanitizeErrorDetail(redactSecrets(raw, apiKey));
  return detail || `HTTP ${res.status}`;
};

export const fetchOpenAiModelIds = async (
  baseUrl: string,
  apiKey: string,
  apiFormat = '',
  compat: CompatConfig = {},
  abortSignal?: AbortSignal
): Promise<string[]> => {
  const isAnthropic = isAnthropicApi(baseUrl, apiFormat);
  const isOllama = !isAnthropic && isOllamaNativeUpstream(baseUrl, apiFormat);
  const modelsUrl = isAnthropic
    ? normalizeAnthropicUrls(baseUrl).modelsUrl
    : isOllama
    ? normalizeOllamaModelsUrl(baseUrl)
    : normalizeOpenAiUrls(baseUrl).modelsUrl;
  const headers = buildProviderHeaders({
    protocol: isAnthropic ? 'anthropic' : 'openai',
    apiKey,
    includeJson: false,
    directBrowser: true,
    compat,
  });
  const timeout = AbortSignal.timeout(10000);
  const signal = abortSignal ? AbortSignal.any([timeout, abortSignal]) : timeout;
  let res: Response;
  try {
    res = await fetch(modelsUrl, { headers, signal });
  } catch (error: unknown) {
    if (error instanceof TypeError && !abortSignal?.aborted) {
      throw new Error(i18n.t('set.networkOrCorsError'));
    }
    throw error;
  }
  if (!res.ok) {
    const detail = await readUpstreamHttpError(res, apiKey);
    throw new Error(detail === `HTTP ${res.status}` ? detail : `HTTP ${res.status}: ${detail}`);
  }
  const data: unknown = await res.json();
  return extractChatModelIdsFromPayload(data);
};

export const probeModelCompletion = async (
  baseUrl: string,
  apiKey: string,
  model: string,
  abortSignal: AbortSignal | undefined,
  apiFormat = '',
  compat: CompatConfig = {}
): Promise<number> => {
  const isAnthropic = isAnthropicApi(baseUrl, apiFormat);
  const isOllama = !isAnthropic && isOllamaNativeUpstream(baseUrl, apiFormat);
  const protocol: ProviderProtocol = isAnthropic ? 'anthropic' : isOllama ? 'ollama' : 'openai';
  const chatUrl = isAnthropic
    ? normalizeAnthropicUrls(baseUrl).messagesUrl
    : isOllama
      ? normalizeOllamaChatUrl(baseUrl)
      : normalizeOpenAiUrls(baseUrl).chatUrl;
  const headers = buildProviderHeaders({
    protocol: isAnthropic ? 'anthropic' : 'openai',
    apiKey,
    directBrowser: true,
    compat,
  });
  const body = buildProtocolProbeBody({
    protocol,
    apiUrl: baseUrl,
    provider: isOllama ? 'ollama' : '',
    model,
    compat: normalizeCompat(compat),
  });
  const startedAt = Date.now();
  const timeout = AbortSignal.timeout(30000);
  const signal = abortSignal ? AbortSignal.any([timeout, abortSignal]) : timeout;

  const readProbeError = (res: Response): Promise<string> => readUpstreamHttpError(res, apiKey);

  let result: Awaited<ReturnType<typeof fetchJsonWithAdaptiveRetry>>;
  try {
    result = await fetchJsonWithAdaptiveRetry({
      fetchImpl: fetch,
      url: chatUrl,
      headers,
      body,
      signal,
      protocol,
      readError: readProbeError,
      maxRetries: isOllama ? 2 : 3,
    });
  } catch (error: unknown) {
    if (error instanceof TypeError && !abortSignal?.aborted) {
      throw new Error(i18n.t('set.networkOrCorsError'));
    }
    throw error;
  }

  if (!result.response) {
    throw new Error(i18n.t('set.networkOrCorsError'));
  }
  if (result.response.ok) {
    await result.response.json();
    return Date.now() - startedAt;
  }
  const detail = redactSecrets(result.errorDetail || (await readProbeError(result.response)), apiKey);
  throw new Error(detail);
};
