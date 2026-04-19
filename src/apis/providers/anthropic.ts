import { BaseProvider } from './base';
import { ensureKeyCacheReady, getConfig } from '../../store/llmConfig';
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
import { isRecord, type ParsedStreamChunk, type ProviderCompleteParams, type StreamCallback } from '../../types';

export { ANTHROPIC_VERSION, normalizeAnthropicUrls, toAnthropicMessages };

export const isAnthropicApi = isAnthropicUpstream;

interface AnthropicStreamState {
  inputTokens: number;
}

interface ProviderHttpError extends Error {
  status?: number;
  code?: string;
}

export const parseAnthropicSseEvent = (
  parsed: unknown,
  state: AnthropicStreamState,
  thinkEnabled: boolean,
  apiKey = ''
): ParsedStreamChunk | ParsedStreamChunk[] | null => {
  if (!isRecord(parsed)) return null;

  if (parsed.type === 'error') {
    const errObj = isRecord(parsed.error) ? parsed.error : null;
    const rawMsg = typeof errObj?.message === 'string' ? errObj.message.trim() : 'Anthropic API error';
    const rawType = typeof errObj?.type === 'string' ? errObj.type.trim() : '';
    const combined =
      rawType && !rawMsg.toLowerCase().includes(rawType.toLowerCase()) ? `[${rawType}] ${rawMsg}` : rawMsg;
    const msg = redactSecrets(combined, apiKey);
    return { content: `上游返回错误：${msg}`, meta: { isError: true } };
  }

  if (parsed.type === 'message_start') {
    const msgObj = isRecord(parsed.message) ? parsed.message : null;
    const usageObj = msgObj && isRecord(msgObj.usage) ? msgObj.usage : null;
    if (typeof usageObj?.input_tokens === 'number') {
      state.inputTokens = usageObj.input_tokens;
    }
    return null;
  }

  if (parsed.type === 'content_block_delta') {
    const delta = isRecord(parsed.delta) ? parsed.delta : null;
    if (delta?.type === 'thinking_delta' && typeof delta.thinking === 'string' && delta.thinking) {
      return thinkEnabled ? { content: delta.thinking, meta: { isReasoning: true } } : null;
    }
    if (delta?.type === 'text_delta' && typeof delta.text === 'string' && delta.text) {
      return { content: delta.text };
    }
    return null;
  }

  if (parsed.type === 'message_delta') {
    const delta = isRecord(parsed.delta) ? parsed.delta : null;
    const usageObj = isRecord(parsed.usage) ? parsed.usage : null;
    const chunks: ParsedStreamChunk[] = [];
    if (typeof usageObj?.output_tokens === 'number') {
      const promptTokens = state.inputTokens || 0;
      const completionTokens = usageObj.output_tokens;
      chunks.push({
        content: '',
        meta: {
          usage: {
            promptTokens,
            completionTokens,
            totalTokens: promptTokens + completionTokens,
          },
        },
      });
    }
    if (delta?.stop_reason === 'refusal') {
      chunks.push({
        content: '本次回复因触发平台内容安全策略被中止，请调整提问后重试。',
        meta: { isError: true },
      });
    }
    if (chunks.length === 1) return chunks[0];
    if (chunks.length > 1) return chunks;
  }

  return null;
};

export class AnthropicProvider extends BaseProvider {
  async complete(
    params: ProviderCompleteParams,
    callback: StreamCallback,
    signal?: AbortSignal
  ): Promise<void> {
    const { messages, think, options = {} } = params;
    const thinkEnabled = Boolean(think);
    await ensureKeyCacheReady();
    const config = getConfig();
    const requestedProfileId = typeof params.profileId === 'string' ? params.profileId.trim() : '';
    const requestedProfile = requestedProfileId
      ? config.profiles?.find((p) => p.id === requestedProfileId)
      : null;
    if (requestedProfileId && !requestedProfile) {
      const err: ProviderHttpError = new Error(formatHttpStatusError(404, '所选模型服务商不存在或已删除'));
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

    let response: Response | null = null;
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
    } catch (error: unknown) {
      if (error instanceof TypeError && !signal?.aborted) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          const offlineErr: ProviderHttpError = new Error(i18n.t('err.offline.title'));
          offlineErr.code = 'OFFLINE';
          throw offlineErr;
        }
        throw new Error(i18n.t('set.networkOrCorsError'));
      }
      throw error;
    }

    if (!response) {
      throw new Error(i18n.t('set.networkOrCorsError'));
    }

    if (!response.ok) {
      const errorText = redactSecrets(errorDetail || (await response.text().catch(() => '')), apiKey);
      throw new Error(formatHttpStatusError(response.status, errorText));
    }

    if (!response.body) {
      throw new Error('响应体为空，请检查接口地址');
    }

    const state: AnthropicStreamState = { inputTokens: 0 };
    try {
      await this.parseStream(response.body, callback, signal, (parsed) =>
        parseAnthropicSseEvent(parsed, state, thinkEnabled, apiKey)
      );
    } catch (error: unknown) {
      if (error instanceof TypeError && !signal?.aborted) {
        throw new Error('网络中断，模型回复未完成，请重试或继续生成');
      }
      throw error;
    }
  }
}
