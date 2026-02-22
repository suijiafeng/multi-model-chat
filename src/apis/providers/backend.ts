import { BaseProvider } from './base';
import { WEBUI_API_BASE_URL } from '../../constants';
import { handleSessionExpired } from '../../utils/session';
import { formatHttpStatusError } from '../../utils/errorDisplay';
import { createSseThinkAdapter } from './thinkTags';
import { getConfig } from '../../store/llmConfig';
import i18n from '../../locales/i18n';
import { isRecord, type ProviderCompleteParams, type StreamCallback } from '../../types';

interface CodedError extends Error {
  code?: string;
}

export class BackendProvider extends BaseProvider {
  async complete(
    params: ProviderCompleteParams,
    callback: StreamCallback,
    signal?: AbortSignal
  ): Promise<void> {
    const { messages, model, think, options = {}, profileId } = params;
    const thinkEnabled = Boolean(think);
    const activeProfileId = profileId ?? getConfig().backendActiveProfileId;

    let response: Response;
    try {
      response = await fetch(`${WEBUI_API_BASE_URL}/llm/chat/completions`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model,
          messages: messages.map((m) => ({ role: m.role, content: m.content })),
          stream: true,
          think: thinkEnabled,
          options,
          ...(activeProfileId ? { profileId: activeProfileId } : {}),
        }),
        signal,
      });
    } catch (error: unknown) {
      if (error instanceof TypeError && !signal?.aborted) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          const offlineErr: CodedError = new Error(i18n.t('err.offline.title'));
          offlineErr.code = 'OFFLINE';
          throw offlineErr;
        }
        throw new Error('无法连接到自托管服务器，请检查网络或服务运行状态');
      }
      throw error;
    }

    if (!response.ok) {
      if (response.status === 401) handleSessionExpired();
      const rawBody = await response.text().catch(() => '');
      if (response.status === 502) {
        let code: string | undefined;
        try {
          const parsed: unknown = JSON.parse(rawBody);
          if (isRecord(parsed) && typeof parsed.code === 'string') {
            code = parsed.code;
          }
        } catch {
          // Non-JSON proxy error bodies fall back to generic HTTP formatting.
        }
        if (code === 'UPSTREAM_AUTH_FAILED') {
          const error: CodedError = new Error('模型服务鉴权失败（上游 HTTP 401），请在设置中检查 API Key');
          error.code = code;
          throw error;
        }
      }
      throw new Error(formatHttpStatusError(response.status, rawBody));
    }

    if (!response.body) {
      throw new Error('响应体为空，请检查服务端状态');
    }

    const { wrappedCallback, dataParser } = createSseThinkAdapter(callback, thinkEnabled);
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
