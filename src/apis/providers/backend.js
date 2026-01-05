import { BaseProvider } from './base';
import { WEBUI_API_BASE_URL } from '../../constants';
import { handleSessionExpired } from '../../utils/session';
import { formatHttpStatusError } from '../../utils/errorDisplay';
import { createSseThinkAdapter } from './thinkTags';
import { getConfig } from '../../store/llmConfig';
import i18n from '../../locales/i18n';

// 走自建后端转发：真实 API Key 只存在服务端，浏览器完全接触不到；
// 同时天然绕开各模型商的 CORS 限制（服务端对服务端请求不受同源策略约束）。
// 后端需要登录后的 session cookie 才认，所以这里必须 credentials: 'include'。
export class BackendProvider extends BaseProvider {
  async complete(params, callback, signal) {
    const { messages, model, think, options = {}, profileId } = params;
    const thinkEnabled = Boolean(think);
    // 空字符串表示发送时使用服务端默认配置，等待摘要期间的切换不应影响这次请求。
    const activeProfileId = profileId ?? getConfig().backendActiveProfileId;

    let response;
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
    } catch (error) {
      if (error instanceof TypeError && !signal?.aborted) {
        if (typeof navigator !== 'undefined' && navigator.onLine === false) {
          const offlineErr = new Error(i18n.t('err.offline.title'));
          offlineErr.code = 'OFFLINE';
          throw offlineErr;
        }
        throw new Error('无法连接到自托管服务器，请检查网络或服务运行状态');
      }
      throw error;
    }

    if (!response.ok) {
      // 会话失效：清理本地登录态并跳登录页（流式请求走原生 fetch，不经 axios 拦截器）
      if (response.status === 401) handleSessionExpired();
      const rawBody = await response.text().catch(() => '');
      if (response.status === 502) {
        let code;
        try {
          code = JSON.parse(rawBody)?.code;
        } catch {
          // 反向代理返回 HTML 等非 JSON 错误体时保留通用的 HTTP 错误处理。
        }
        if (code === 'UPSTREAM_AUTH_FAILED') {
          const error = new Error('模型服务鉴权失败（上游 HTTP 401），请在设置中检查 API Key');
          error.code = code;
          throw error;
        }
      }
      throw new Error(formatHttpStatusError(response.status, rawBody));
    }

    // 代理是原样透传上游 SSE 的，字段差异（reasoning_content/reasoning/<think> 标签）
    // 与 custom 模式一样由共用适配器吸收；think 关闭时丢弃思考内容不展示
    const { wrappedCallback, dataParser } = createSseThinkAdapter(callback, thinkEnabled);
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
