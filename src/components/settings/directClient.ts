import i18n from '../../locales/i18n';
import { isAnthropicApi, normalizeAnthropicUrls } from '../../apis/providers/anthropic';
import {
  buildProtocolProbeBody,
  buildProviderHeaders,
  fetchJsonWithAdaptiveRetry,
  normalizeCompat,
  redactSecrets,
} from '../../../shared/llmProtocol';
import { normalizeOpenAiUrls, filterChatModels } from '../../utils/modelList';
import { isRecord, type CompatConfig } from '../../types';

export const fetchOpenAiModelIds = async (
  baseUrl: string,
  apiKey: string,
  apiFormat = '',
  compat: CompatConfig = {},
  abortSignal?: AbortSignal
): Promise<string[]> => {
  const isAnthropic = isAnthropicApi(baseUrl, apiFormat);
  const modelsUrl = isAnthropic
    ? normalizeAnthropicUrls(baseUrl).modelsUrl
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
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data: unknown = await res.json();
  const list = isRecord(data) && Array.isArray(data.data) ? data.data : [];
  const ids = list
    .map((m) => (isRecord(m) && typeof m.id === 'string' ? m.id : ''))
    .filter(Boolean);
  return filterChatModels(ids);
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
  const protocol = isAnthropic ? 'anthropic' : 'openai';
  const chatUrl = isAnthropic
    ? normalizeAnthropicUrls(baseUrl).messagesUrl
    : normalizeOpenAiUrls(baseUrl).chatUrl;
  const headers = buildProviderHeaders({
    protocol,
    apiKey,
    directBrowser: true,
    compat,
  });
  const body = buildProtocolProbeBody({
    protocol,
    apiUrl: baseUrl,
    model,
    compat: normalizeCompat(compat),
  });
  const startedAt = Date.now();
  const timeout = AbortSignal.timeout(30000);
  const signal = abortSignal ? AbortSignal.any([timeout, abortSignal]) : timeout;

  const readProbeError = async (res: Response): Promise<string> => {
    let detail = `HTTP ${res.status}`;
    try {
      const data: unknown = await res.json();
      if (isRecord(data)) {
        const errObj = isRecord(data.error) ? data.error : null;
        if (typeof errObj?.message === 'string' && errObj.message) detail = errObj.message;
        else if (typeof data.message === 'string' && data.message) detail = data.message;
      }
    } catch {
      // Retain HTTP status when response body is not JSON.
    }
    return detail;
  };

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
