import { BaseProvider } from './base';
import { getConfig } from '../../store/llmConfig';
import { formatHttpStatusError } from '../../utils/errorDisplay';
import i18n from '../../locales/i18n';

import {
  ANTHROPIC_VERSION,
  isAnthropicUpstream,
  normalizeAnthropicUrls,
  toAnthropicMessages,
  buildAnthropicMessagesBody,
  buildProviderHeaders,
  fetchJsonWithAdaptiveRetry,
  redactSecrets,
} from '../../../shared/llmProtocol';

export { ANTHROPIC_VERSION, normalizeAnthropicUrls, toAnthropicMessages };

/** 判断是否应走 Anthropic 原生 /v1/messages 协议 */
export const isAnthropicApi = isAnthropicUpstream;

/**
 * 解析 Anthropic SSE 事件 JSON 为统一的 provider chunk 形状。
 */
export const parseAnthropicSseEvent = (parsed, state, thinkEnabled, apiKey = '') => {
  if (!parsed || typeof parsed !== 'object') return null;

  if (parsed.type === 'error') {
    const msg = redactSecrets(parsed.error?.message || 'Anthropic API error', apiKey);
    return { content: `上游返回错误：${msg}`, meta: { isError: true } };
  }

  if (parsed.type === 'message_start') {
    const inputTokens = parsed.message?.usage?.input_tokens;
    if (typeof inputTokens === 'number') {
      state.inputTokens = inputTokens;
    }
    return null;
  }

  if (parsed.type === 'content_block_delta') {
    const delta = parsed.delta;
    if (delta?.type === 'thinking_delta' && delta.thinking) {
      return thinkEnabled ? { content: delta.thinking, meta: { isReasoning: true } } : null;
    }
    if (delta?.type === 'text_delta' && delta.text) {
      return { content: delta.text };
    }
    return null;
  }

  if (parsed.type === 'message_delta' && typeof parsed.usage?.output_tokens === 'number') {
    const promptTokens = state.inputTokens || 0;
    const completionTokens = parsed.usage.output_tokens;
    return {
      content: '',
      meta: {
        usage: {
          promptTokens,
          completionTokens,
          totalTokens: promptTokens + completionTokens,
        },
      },
    };
  }

  return null;
};

export class AnthropicProvider extends BaseProvider {
  async complete(params, callback, signal) {
    const { messages, think, options = {} } = params;
    const thinkEnabled = Boolean(think);
    const config = getConfig();
    const requestedProfileId = typeof params.profileId === 'string' ? params.profileId.trim() : '';
    const requestedProfile = requestedProfileId
      ? config.profiles?.find((p) => p.id === requestedProfileId)
      : null;
    if (requestedProfileId && !requestedProfile) {
      const err = new Error(formatHttpStatusError(404, '所选模型服务商不存在或已删除'));
      err.status = 404;
      throw err;
    }
    const activeProfile = requestedProfile || config.profiles?.find((p) => p.id === config.activeProfileId);
    const apiKey = activeProfile ? activeProfile.apiKey : config.apiKey;
    const apiUrl = activeProfile ? activeProfile.apiUrl : config.apiUrl;
    const customModel = activeProfile ? activeProfile.model : config.model;
    const model = params.model || customModel;
    const compat = activeProfile?.compat || {};
    const { messagesUrl } = normalizeAnthropicUrls(apiUrl);
    const body = buildAnthropicMessagesBody({
      apiUrl,
      model,
      messages,
      stream: true,
      think: thinkEnabled,
      options,
      compat,
    });
    const headers = buildProviderHeaders({
      protocol: 'anthropic',
      apiKey,
      directBrowser: true,
      compat,
    });

    let response;
    let errorDetail = '';
    try {
      ({ response, errorDetail } = await fetchJsonWithAdaptiveRetry({
        fetchImpl: fetch,
        url: messagesUrl,
        headers,
        body,
        signal,
        protocol: 'anthropic',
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

    const state = { inputTokens: 0 };
    try {
      await this.parseStream(response.body, callback, signal, (parsed) =>
        parseAnthropicSseEvent(parsed, state, thinkEnabled, apiKey)
      );
    } catch (error) {
      if (error instanceof TypeError && !signal?.aborted) {
        throw new Error('网络中断，模型回复未完成，请重试或继续生成');
      }
      throw error;
    }
  }
}
