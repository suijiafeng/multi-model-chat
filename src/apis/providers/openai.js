import { BaseProvider } from './base';
import { getConfig } from '../../store/llmConfig';
import {
  createSseThinkAdapter,
  buildProviderThinkParams,
  buildSamplingParams,
  supportsStreamUsage,
} from './thinkTags';
import { AnthropicProvider, isAnthropicApi } from './anthropic';
import i18n from '../../locales/i18n';

// 是否 Ollama 端点（默认端口判断）。think 参数只有 Ollama 认；
// OpenAI 官方等严格校验的平台会对未知参数直接 400，不能无脑携带。
const isOllamaUrl = (url) => /:11434\b/.test(url);

export class OpenAIProvider extends BaseProvider {
  async complete(params, callback, signal) {
    const { messages, think, options = {} } = params;
    const thinkEnabled = Boolean(think);

    // 统一从配置中心读取（内部已处理解密、默认值），
    // 不再直接摸 localStorage，避免 key 名 / 编码方式散落多处
    const config = getConfig();
    const { apiKey, apiUrl, model: customModel, profiles, activeProfileId } = config;
    const activeProfile = profiles?.find((p) => p.id === activeProfileId);
    if (isAnthropicApi(apiUrl, activeProfile?.apiFormat)) {
      return new AnthropicProvider().complete(params, callback, signal);
    }

    const targetModel = params.model || customModel;
    let url = apiUrl.replace(/\/+$/, '');
    if (!url.endsWith('/chat/completions')) {
      url = `${url}/chat/completions`;
    }

    const headers = {
      'Content-Type': 'application/json',
    };
    if (apiKey) {
      headers['Authorization'] = `Bearer ${apiKey}`;
    }

    let response;
    try {
      response = await fetch(url, {
        method: 'POST',
        headers,
        body: JSON.stringify({
          model: targetModel,
          messages: messages.map(msg => ({
            role: msg.role,
            content: msg.content
          })),
          stream: true,
          ...(supportsStreamUsage(apiUrl) ? { stream_options: { include_usage: true } } : {}),
          ...buildSamplingParams({ model: targetModel, ...options }),
          // think 参数只发给 Ollama（其兼容层支持）；其他有明确开关参数的平台
          // （Anthropic / Gemini / 通义千问 / 智谱 / OpenAI 推理系）按各自字段拼装，
          // 其余平台不携带——部分平台对未知参数严格校验会直接 400
          ...(isOllamaUrl(apiUrl)
            ? { think: thinkEnabled }
            : buildProviderThinkParams(apiUrl, thinkEnabled, options.reasoningEffort, targetModel)),
        }),
        signal,
      });
    } catch (error) {
      if (error instanceof TypeError && !signal?.aborted) {
        throw new Error(i18n.t('set.networkOrCorsError'));
      }
      throw error;
    }

    if (!response.ok) {
      const errorText = await response.text();
      // 常见状态码翻译成用户能行动的提示，原始信息附在后面便于排查
      const friendly =
        response.status === 401
          ? 'API Key 无效或已过期，请到设置里检查密钥'
          : response.status === 403
          ? '没有访问该模型的权限（Key 权限不足或余额受限）'
          : response.status === 429
          ? '请求过于频繁或配额已用尽，请稍后重试'
          : response.status === 402
          ? '账户余额不足，请前往平台充值'
          : response.status >= 500
          ? '模型服务暂时不可用，请稍后重试'
          : 'API 响应错误';
      throw new Error(`${friendly}（HTTP ${response.status}）：${errorText.slice(0, 300)}`);
    }

    // 思考流差异（reasoning_content / reasoning / 内联 <think> 标签）由共用适配器吸收
    const { wrappedCallback, dataParser } = createSseThinkAdapter(callback, thinkEnabled);
    await this.parseStream(response.body, wrappedCallback, signal, dataParser);
  }
}
