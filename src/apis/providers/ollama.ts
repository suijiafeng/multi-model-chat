import { BaseProvider } from './base';
import { ensureKeyCacheReady, getConfig } from '../../store/llmConfig';
import { formatHttpStatusError } from '../../utils/errorDisplay';
import i18n from '../../locales/i18n';
import {
  buildOllamaChatBody,
  buildProviderHeaders,
  fetchJsonWithAdaptiveRetry,
  normalizeOllamaChatUrl,
  redactSecrets,
} from '../../../shared/llmProtocol';
import { isRecord, type ProviderCompleteParams, type StreamCallback } from '../../types';

interface ProviderHttpError extends Error {
  status?: number;
  code?: string;
}

export class OllamaProvider extends BaseProvider {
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
    const compat = activeProfile?.compat || {};
    const targetModel = params.model || customModel;
    const url = normalizeOllamaChatUrl(apiUrl);
    const headers = buildProviderHeaders({ protocol: 'openai', apiKey, compat });
    const body = buildOllamaChatBody({
      model: targetModel,
      messages,
      stream: true,
      think: thinkEnabled,
      options,
    });

    let response: Response | null = null;
    let errorDetail = '';
    try {
      ({ response, errorDetail } = await fetchJsonWithAdaptiveRetry({
        fetchImpl: fetch,
        url,
        headers,
        body,
        signal,
        protocol: 'ollama',
        readError: (res) => res.text().catch(() => ''),
        maxRetries: 2,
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

    const reader = response.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let finished = false;

    const handleLine = (rawLine: string) => {
      const line = rawLine.trim();
      if (!line) return;
      let chunk: unknown;
      try {
        chunk = JSON.parse(line);
      } catch {
        return;
      }
      if (!isRecord(chunk)) return;

      if (chunk.error) {
        const rawErr =
          typeof chunk.error === 'string'
            ? chunk.error
            : isRecord(chunk.error) && typeof chunk.error.message === 'string'
              ? chunk.error.message
              : JSON.stringify(chunk.error);
        callback(`上游返回错误：${redactSecrets(rawErr, apiKey)}`, { isError: true });
        finished = true;
        return;
      }

      const msg = isRecord(chunk.message) ? chunk.message : null;
      if (thinkEnabled && typeof msg?.thinking === 'string' && msg.thinking) {
        callback(msg.thinking, { isReasoning: true });
      }
      if (typeof msg?.content === 'string' && msg.content) {
        callback(msg.content);
      }
      if (chunk.done) {
        if (typeof chunk.prompt_eval_count === 'number' || typeof chunk.eval_count === 'number') {
          const promptTokens = typeof chunk.prompt_eval_count === 'number' ? chunk.prompt_eval_count : 0;
          const completionTokens = typeof chunk.eval_count === 'number' ? chunk.eval_count : 0;
          callback('', {
            usage: {
              promptTokens,
              completionTokens,
              totalTokens: promptTokens + completionTokens,
            },
          });
        }
        finished = true;
      }
    };

    try {
      while (!finished) {
        if (signal?.aborted) break;
        const { value, done } = await reader.read();
        buffer += decoder.decode(value, { stream: !done });
        const lines = buffer.split('\n');
        buffer = done ? '' : (lines.pop() ?? '');
        for (const line of lines) {
          handleLine(line);
          if (finished) break;
        }
        if (done) break;
      }
      if (finished) await reader.cancel().catch(() => {});
      if (!signal?.aborted) {
        if (!finished) {
          callback('上游连接中断，回复不完整', { isError: true });
        }
        callback('[DONE]');
      }
    } catch (error: unknown) {
      if (error instanceof TypeError && !signal?.aborted) {
        throw new Error('网络中断，模型回复未完成，请重试或继续生成');
      }
      throw error;
    } finally {
      reader.releaseLock();
    }
  }
}
