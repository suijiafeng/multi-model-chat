import { BaseProvider } from './base';
import { ensureKeyCacheReady, getConfig } from '../../store/llmConfig';
import { createSseThinkAdapter } from './thinkTags';
import {
  buildImageGenerationBody,
  buildOpenAiChatBody,
  buildProviderHeaders,
  extractGeneratedImages,
  extractLastUserPrompt,
  fetchJsonWithAdaptiveRetry,
  isAnthropicUpstream,
  isImageGenerationModel,
  isOllamaNativeUpstream,
  normalizeOpenAiUrls,
  redactSecrets,
} from '../../../shared/llmProtocol';
import { AnthropicProvider } from './anthropic';
import { OllamaProvider } from './ollama';
import { formatHttpStatusError } from '../../utils/errorDisplay';
import i18n from '../../locales/i18n';
import type { ProviderCompleteParams, StreamCallback } from '../../types';

interface ProviderHttpError extends Error {
  status?: number;
  code?: string;
}

export class OpenAIProvider extends BaseProvider {
  async complete(
    params: ProviderCompleteParams,
    callback: StreamCallback,
    signal?: AbortSignal
  ): Promise<void> {
    const { messages, think, options = {} } = params;
    const thinkEnabled = Boolean(think);

    await ensureKeyCacheReady();
    const config = getConfig();
    const { profiles, activeProfileId } = config;
    const requestedProfileId = typeof params.profileId === 'string' ? params.profileId.trim() : '';
    const requestedProfile = requestedProfileId
      ? profiles?.find((p) => p.id === requestedProfileId)
      : null;
    if (requestedProfileId && !requestedProfile) {
      const err: ProviderHttpError = new Error(formatHttpStatusError(404, '所选模型服务商不存在或已删除'));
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
    if (isOllamaNativeUpstream(apiUrl, activeProfile?.provider || activeProfile?.apiFormat)) {
      return new OllamaProvider().complete(params, callback, signal);
    }

    const targetModel = params.model || customModel;
    const { chatUrl: url, imagesUrl } = normalizeOpenAiUrls(apiUrl);
    const headers = buildProviderHeaders({ protocol: 'openai', apiKey, compat });

    if (isImageGenerationModel(targetModel)) {
      const prompt = extractLastUserPrompt(messages);
      if (!prompt) {
        throw new Error('请输入画面描述后再生成图片');
      }
      const imageBody = buildImageGenerationBody({ model: targetModel, prompt });
      let imgRes: Response | null = null;
      let imgErrDetail = '';
      try {
        ({ response: imgRes, errorDetail: imgErrDetail } = await fetchJsonWithAdaptiveRetry({
          fetchImpl: fetch,
          url: imagesUrl,
          headers,
          body: imageBody,
          signal,
          protocol: 'openai',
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
      if (!imgRes) throw new Error(i18n.t('set.networkOrCorsError'));
      if (!imgRes.ok) {
        const errorText = redactSecrets(imgErrDetail || (await imgRes.text().catch(() => '')), apiKey);
        throw new Error(formatHttpStatusError(imgRes.status, errorText));
      }
      const payload: unknown = await imgRes.json();
      const { images, revisedPrompt } = extractGeneratedImages(payload);
      if (images.length === 0) {
        throw new Error('上游未返回图片数据');
      }
      callback(revisedPrompt, {
        generatedImages: images.map((img) => ({ name: img.name, dataUrl: img.url })),
      });
      callback('[DONE]');
      return;
    }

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

    let response: Response | null = null;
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

    const { wrappedCallback, dataParser } = createSseThinkAdapter(callback, thinkEnabled, apiKey);
    try {
      await this.parseStream(response.body, wrappedCallback, signal, dataParser);
    } catch (error: unknown) {
      if (error instanceof TypeError && !signal?.aborted) {
        throw new Error('网络中断，模型回复未完成，请重试或继续生成');
      }
      throw error;
    }
  }
}
