import { BaseProvider } from './base';
import { getConfig } from '../../store/llmConfig';
import { createSseThinkAdapter } from './thinkTags';
import {
  buildOpenAiChatBody,
  buildProviderHeaders,
  fetchJsonWithAdaptiveRetry,
  isAnthropicUpstream,
  normalizeOpenAiUrls,
  redactSecrets,
} from '../../../shared/llmProtocol';
import { AnthropicProvider } from './anthropic';
import { formatHttpStatusError } from '../../utils/errorDisplay';
import i18n from '../../locales/i18n';

export class OpenAIProvider extends BaseProvider {
  async complete(params, callback, signal) {
    const { messages, think, options = {} } = params;
    const thinkEnabled = Boolean(think);

    // 统一从配置中心读取（内部已处理解密、默认值），
    // 不再直接摸 localStorage，避免 key 名 / 编码方式散落多处
    const config = getConfig();
    const { profiles, activeProfileId } = config;
    const requestedProfileId = typeof params.profileId === 'string' ? params.profileId.trim() : '';
    const requestedProfile = requestedProfileId
      ? profiles?.find((p) => p.id === requestedProfileId)
      : null;
    if (requestedProfileId && !requestedProfile) {
      const err = new Error(formatHttpStatusError(404, '所选模型服务商不存在或已删除'));
      err.status = 404;
      throw err;
    }
    const activeProfile = requestedProfile || profiles?.find((p) => p.id === activeProfileId);
    const apiKey = activeProfile ? activeProfile.apiKey : config.apiKey;
    const apiUrl = activeProfile ? activeProfile.apiUrl : config.apiUrl;
    const customModel = activeProfile ? activeProfile.model : config.model;
    const compat = activeProfile?.compat || {};
    if (isAnthropicUpstream(apiUrl, activeProfile?.apiFormat || activeProfile?.provider)) {
      return new AnthropicProvider().complete(params, callback, signal);
    }

    const targetModel = params.model || customModel;
    const { chatUrl: url } = normalizeOpenAiUrls(apiUrl);
    const headers = buildProviderHeaders({ protocol: 'openai', apiKey, compat });
    const body = buildOpenAiChatBody({
      apiUrl,
      provider: activeProfile?.provider || '',
      apiFormat: activeProfile?.apiFormat || '',
      model: targetModel,
      messages,
      stream: true,
      think: thinkEnabled,
      options,
      compat,
    });

    let response;
    let errorDetail = '';
    try {
      ({ response, errorDetail } = await fetchJsonWithAdaptiveRetry({
        fetchImpl: fetch,
        url,
        headers,
        body,
        signal,
        protocol: 'openai',
        readError: (res) => res.text().catch(() => ''),
      }));
    } catch (error) {
      if (error instanceof TypeError && !signal?.aborted) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          const offlineErr = new Error(i18n.t('err.offline.title'));
          offlineErr.code = 'OFFLINE';
          throw offlineErr;
        }
        throw new Error(i18n.t('set.networkOrCorsError'));
      }
      throw error;
    }

    if (!response.ok) {
      const errorText = redactSecrets(errorDetail || (await response.text().catch(() => '')), apiKey);
      throw new Error(formatHttpStatusError(response.status, errorText));
    }

    // 思考流差异（reasoning_content / reasoning / 内联 <think> 标签）由共用适配器吸收
    const { wrappedCallback, dataParser } = createSseThinkAdapter(callback, thinkEnabled, apiKey);
    try {
      await this.parseStream(response.body, wrappedCallback, signal, dataParser);
    } catch (error) {
      if (error instanceof TypeError && !signal?.aborted) {
        throw new Error('网络中断，模型回复未完成，请重试或继续生成');
      }
      throw error;
    }
  }
}
