import { BaseProvider } from './base';
import { getConfig } from '../../store/llmConfig';
import i18n from '../../locales/i18n';

export const ANTHROPIC_VERSION = '2023-06-01';

const THINK_BUDGET_BY_EFFORT = {
  low: 2048,
  medium: 4096,
  high: 8192,
};

/** 判断是否应走 Anthropic 原生 /v1/messages 协议 */
export const isAnthropicApi = (apiUrl, apiFormat = '') =>
  apiFormat === 'anthropic' || /api\.anthropic\.com/i.test(String(apiUrl || ''));

/** 规范化 Anthropic Base URL */
export const normalizeAnthropicUrls = (baseUrl) => {
  const trimmed = String(baseUrl || '').trim().replace(/\/+$/, '');
  const base = trimmed.replace(/\/messages$/i, '');
  return {
    base,
    modelsUrl: base ? `${base}/models` : '',
    messagesUrl: base ? `${base}/messages` : '',
  };
};

const toAnthropicBlocks = (content) =>
  typeof content === 'string'
    ? content
      ? [{ type: 'text', text: content }]
      : []
    : Array.isArray(content)
    ? content
    : [];

/**
 * 将 OpenAI 风格的 messages（含 system 与 vision 图片块）转为 Anthropic Messages 请求结构。
 * 自动过滤空消息、丢弃开头的 assistant 消息并合并相邻同角色消息，避免 Anthropic API 400。
 * @returns {{ system: string, messages: Array }}
 */
export const toAnthropicMessages = (messages = []) => {
  const systemParts = [];
  const converted = [];

  for (const msg of messages) {
    if (!msg) continue;
    if (msg.role === 'system') {
      const text = typeof msg.content === 'string' ? msg.content.trim() : '';
      if (text) systemParts.push(text);
      continue;
    }

    const role = msg.role === 'assistant' ? 'assistant' : 'user';
    let content = null;
    if (typeof msg.content === 'string') {
      if (!msg.content.trim()) continue;
      content = msg.content;
    } else if (Array.isArray(msg.content)) {
      const blocks = [];
      for (const part of msg.content) {
        if (!part) continue;
        if (part.type === 'text') {
          if (part.text) blocks.push({ type: 'text', text: part.text });
        } else if (part.type === 'image_url' && part.image_url?.url) {
          const url = String(part.image_url.url);
          const dataMatch = url.match(/^data:(image\/[^;]+);base64,(.+)$/i);
          if (dataMatch) {
            blocks.push({
              type: 'image',
              source: {
                type: 'base64',
                media_type: dataMatch[1],
                data: dataMatch[2],
              },
            });
          } else {
            blocks.push({
              type: 'image',
              source: { type: 'url', url },
            });
          }
        }
      }
      if (!blocks.length) continue;
      content = blocks;
    } else {
      continue;
    }

    if (converted.length === 0 && role === 'assistant') continue;

    const prev = converted[converted.length - 1];
    if (prev && prev.role === role) {
      if (typeof prev.content === 'string' && typeof content === 'string') {
        prev.content = `${prev.content}\n\n${content}`;
      } else {
        prev.content = [...toAnthropicBlocks(prev.content), ...toAnthropicBlocks(content)];
      }
    } else {
      converted.push({ role, content });
    }
  }

  return {
    system: systemParts.join('\n\n'),
    messages: converted,
  };
};

/**
 * 解析 Anthropic SSE 事件 JSON 为统一的 provider chunk 形状。
 */
export const parseAnthropicSseEvent = (parsed, state, thinkEnabled) => {
  if (!parsed || typeof parsed !== 'object') return null;

  if (parsed.type === 'error') {
    const msg = parsed.error?.message || 'Anthropic API error';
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
    const { apiKey, apiUrl, model: customModel } = getConfig();
    const model = params.model || customModel;
    const { messagesUrl } = normalizeAnthropicUrls(apiUrl);

    const { system, messages: anthropicMessages } = toAnthropicMessages(messages);
    const effort = ['low', 'medium', 'high'].includes(options.reasoningEffort)
      ? options.reasoningEffort
      : 'medium';
    const budgetTokens = THINK_BUDGET_BY_EFFORT[effort];
    const requestedMaxTokens =
      typeof options.maxTokens === 'number' && Number.isFinite(options.maxTokens) && options.maxTokens > 0
        ? Math.round(options.maxTokens)
        : 4096;
    const maxTokens = thinkEnabled ? Math.max(requestedMaxTokens, budgetTokens + 1024) : requestedMaxTokens;

    const body = {
      model,
      max_tokens: maxTokens,
      stream: true,
      messages: anthropicMessages,
      ...(system ? { system } : {}),
    };

    if (thinkEnabled) {
      body.thinking = { type: 'enabled', budget_tokens: budgetTokens };
    } else {
      if (typeof options.temperature === 'number' && Number.isFinite(options.temperature)) {
        body.temperature = options.temperature;
      }
      if (typeof options.topP === 'number' && Number.isFinite(options.topP)) {
        body.top_p = options.topP;
      }
    }

    const headers = {
      'Content-Type': 'application/json',
      'anthropic-version': ANTHROPIC_VERSION,
      'anthropic-dangerous-direct-browser-access': 'true',
    };
    if (apiKey) {
      headers['x-api-key'] = apiKey;
    }

    let response;
    try {
      response = await fetch(messagesUrl, {
        method: 'POST',
        headers,
        body: JSON.stringify(body),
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

    const state = { inputTokens: 0 };
    await this.parseStream(response.body, callback, signal, (parsed) =>
      parseAnthropicSseEvent(parsed, state, thinkEnabled)
    );
  }
}
