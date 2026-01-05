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

// 从任意 OpenAI 兼容或 Anthropic 平台拉取模型 id 列表（浏览器直连，用于 custom 模式）。
export const fetchOpenAiModelIds = async (baseUrl, apiKey, apiFormat = '', compat = {}, abortSignal) => {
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
  let res;
  try {
    res = await fetch(modelsUrl, { headers, signal });
  } catch (error) {
    if (error instanceof TypeError && !abortSignal?.aborted) {
      throw new Error(i18n.t('set.networkOrCorsError'));
    }
    throw error;
  }
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const data = await res.json();
  return filterChatModels((data?.data || []).map((m) => m.id).filter(Boolean));
};

// 模型可用性探测（浏览器直连，custom 模式）：向所选模型发一条最小对话请求。
// 接口连通 ≠ 模型可用——模型名拼错、无权限、欠费只有真正调用一次才会暴露。
export const probeModelCompletion = async (
  baseUrl,
  apiKey,
  model,
  abortSignal,
  apiFormat = '',
  compat = {}
) => {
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

  const readProbeError = async (res) => {
    let detail = `HTTP ${res.status}`;
    try {
      const data = await res.json();
      detail = data?.error?.message || data?.message || detail;
    } catch {
      /* 上游错误体不是 JSON 时保留状态码 */
    }
    return detail;
  };

  let result;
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
  } catch (error) {
    if (error instanceof TypeError && !abortSignal?.aborted) {
      throw new Error(i18n.t('set.networkOrCorsError'));
    }
    throw error;
  }

  if (result.response.ok) {
    await result.response.json();
    return Date.now() - startedAt;
  }
  const detail = redactSecrets(result.errorDetail || (await readProbeError(result.response)), apiKey);
  throw new Error(detail);
};
