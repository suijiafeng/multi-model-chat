import { isPlainObject, normalizeEffort } from './compat.js';
import { buildProviderThinkParams, buildSamplingParams, resolveDialect } from './dialects.js';
import { isNativeImageChatModel } from './modelFilter.js';
import {
  THINK_BUDGET_BY_EFFORT,
  type AnthropicContentBlock,
  type AnthropicMessage,
  type CompatConfig,
  type ImageUrlContentPart,
  type OllamaMessage,
  type ProtocolMessage,
  type ProviderProtocol,
  type SamplingOptions,
  type TextContentPart,
} from './types.js';

const toAnthropicBlocks = (content: string | AnthropicContentBlock[]): AnthropicContentBlock[] =>
  typeof content === 'string'
    ? content
      ? [{ type: 'text', text: content }]
      : []
    : Array.isArray(content)
    ? content
    : [];

export const toAnthropicMessages = (
  messages: readonly (ProtocolMessage | null | undefined)[] = []
): { system: string; messages: AnthropicMessage[] } => {
  const systemParts: string[] = [];
  const converted: AnthropicMessage[] = [];

  for (const msg of messages) {
    if (!msg) continue;
    if (msg.role === 'system') {
      const text = typeof msg.content === 'string' ? msg.content.trim() : '';
      if (text) systemParts.push(text);
      continue;
    }

    const role: 'user' | 'assistant' = msg.role === 'assistant' ? 'assistant' : 'user';
    let content: string | AnthropicContentBlock[] | null = null;
    if (typeof msg.content === 'string') {
      if (!msg.content.trim()) continue;
      content = msg.content;
    } else if (Array.isArray(msg.content)) {
      const blocks: AnthropicContentBlock[] = [];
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
              source: { type: 'base64', media_type: dataMatch[1], data: dataMatch[2] },
            });
          } else {
            blocks.push({ type: 'image', source: { type: 'url', url } });
          }
        }
      }
      if (!blocks.length) continue;
      content = blocks;
    } else {
      continue;
    }

    if (converted.length === 0 && role === 'assistant') continue;

    const prev = converted.at(-1);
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

  return { system: systemParts.join('\n\n'), messages: converted };
};

export const toOllamaMessage = (msg: ProtocolMessage): OllamaMessage => {
  if (typeof msg?.content === 'string') return { role: msg.role, content: msg.content };
  const parts = Array.isArray(msg?.content) ? msg.content : [];
  const text = parts
    .filter((p): p is TextContentPart => p?.type === 'text' && Boolean(p.text))
    .map((p) => p.text)
    .join('\n');
  const images = parts
    .filter((p): p is ImageUrlContentPart => p?.type === 'image_url')
    .map((p) => p.image_url?.url?.replace(/^data:[^,]+,/, ''))
    .filter((u): u is string => Boolean(u));
  return {
    role: msg?.role,
    content: text,
    ...(images.length ? { images } : {}),
  };
};

export const buildOllamaChatBody = ({
  model = '',
  messages = [],
  stream = true,
  think = false,
  options = {},
}: {
  model?: string;
  messages?: readonly ProtocolMessage[];
  stream?: boolean;
  think?: boolean;
  options?: SamplingOptions;
} = {}): Record<string, unknown> => {
  const ollamaOptions: Record<string, number> = {};
  if (typeof options.temperature === 'number' && Number.isFinite(options.temperature)) {
    ollamaOptions.temperature = options.temperature;
  }
  if (typeof options.topP === 'number' && Number.isFinite(options.topP)) {
    ollamaOptions.top_p = options.topP;
  }
  if (typeof options.maxTokens === 'number' && Number.isFinite(options.maxTokens) && options.maxTokens > 0) {
    ollamaOptions.num_predict = Math.round(options.maxTokens);
  }
  return {
    model,
    messages: messages.map(toOllamaMessage),
    stream,
    think: Boolean(think),
    ...(Object.keys(ollamaOptions).length ? { options: ollamaOptions } : {}),
  };
};

export const buildOpenAiChatBody = ({
  apiUrl = '',
  provider = '',
  apiFormat = '',
  model = '',
  messages = [],
  stream = true,
  think = false,
  options = {},
  compat = {},
}: {
  apiUrl?: string;
  provider?: string;
  apiFormat?: string;
  model?: string;
  messages?: readonly ProtocolMessage[];
  stream?: boolean;
  think?: boolean;
  options?: SamplingOptions;
  compat?: CompatConfig;
} = {}): Record<string, unknown> => {
  const dialect = resolveDialect({
    apiUrl,
    provider,
    apiFormat,
    protocol: 'openai',
    model,
    compat,
  });
  return {
    model,
    messages: messages.map((m) => ({ role: m.role, content: m.content })),
    stream,
    ...(stream && dialect.streamUsage ? { stream_options: { include_usage: true } } : {}),
    ...(isNativeImageChatModel(model) ? { modalities: ['text', 'image'] } : {}),
    ...buildSamplingParams({
      model,
      apiUrl,
      provider,
      apiFormat,
      protocol: 'openai',
      compat,
      temperature: options.temperature,
      topP: options.topP,
      maxTokens: options.maxTokens,
    }),
    ...buildProviderThinkParams(apiUrl, Boolean(think), options.reasoningEffort, model, compat, {
      provider,
      apiFormat,
      protocol: 'openai',
    }),
  };
};

export const buildAnthropicMessagesBody = ({
  apiUrl = '',
  model = '',
  messages = [],
  stream = true,
  think = false,
  options = {},
  compat = {},
}: {
  apiUrl?: string;
  model?: string;
  messages?: readonly ProtocolMessage[];
  stream?: boolean;
  think?: boolean;
  options?: SamplingOptions;
  compat?: CompatConfig;
} = {}): Record<string, unknown> => {
  const thinkEnabled = Boolean(think);
  const effort = normalizeEffort(options.reasoningEffort);
  const budgetTokens = THINK_BUDGET_BY_EFFORT[effort];
  const dialect = resolveDialect({
    apiUrl,
    protocol: 'anthropic',
    apiFormat: 'anthropic',
    model,
    compat,
  });

  const requestedMaxTokens =
    typeof options.maxTokens === 'number' && Number.isFinite(options.maxTokens) && options.maxTokens > 0
      ? Math.round(options.maxTokens)
      : 4096;
  const sendThinking = thinkEnabled && dialect.thinkingFormat !== 'none';
  const useToggleOnly = dialect.thinkingFormat === 'thinking_toggle';
  const maxTokens =
    sendThinking && !useToggleOnly
      ? Math.max(requestedMaxTokens, budgetTokens + 1024)
      : requestedMaxTokens;

  const { system, messages: anthropicMessages } = toAnthropicMessages(messages);
  const body: Record<string, unknown> = {
    model,
    max_tokens: maxTokens,
    stream,
    messages: anthropicMessages,
    ...(system ? { system } : {}),
  };

  if (sendThinking) {
    body.thinking = useToggleOnly
      ? { type: 'enabled' }
      : { type: 'enabled', budget_tokens: budgetTokens };
  } else {
    // 新版 Claude 拒绝同时传 temperature 和 top_p，优先保留 temperature
    if (typeof options.temperature === 'number' && Number.isFinite(options.temperature)) {
      body.temperature = options.temperature;
    } else if (typeof options.topP === 'number' && Number.isFinite(options.topP)) {
      body.top_p = options.topP;
    }
  }

  return body;
};

export const extractLastUserPrompt = (
  messages: readonly (ProtocolMessage | null | undefined)[] = []
): string => {
  for (let i = messages.length - 1; i >= 0; i--) {
    const msg = messages[i];
    if (!msg || msg.role !== 'user') continue;
    if (typeof msg.content === 'string') {
      const trimmed = msg.content.trim();
      if (trimmed) return trimmed;
    } else if (Array.isArray(msg.content)) {
      const joined = msg.content
        .filter((p): p is TextContentPart => p?.type === 'text' && typeof p.text === 'string')
        .map((p) => p.text.trim())
        .filter(Boolean)
        .join('\n');
      if (joined) return joined;
    }
  }
  return '';
};

export const buildImageGenerationBody = ({
  model = '',
  prompt = '',
}: {
  model?: string;
  prompt?: string;
} = {}): Record<string, unknown> => ({
  model,
  prompt,
  n: 1,
});

export interface ExtractedGeneratedImage {
  url: string;
  name: string;
}

const normalizeRawImageSrc = (item: Record<string, unknown>): string => {
  if (typeof item.b64_json === 'string' && item.b64_json.trim()) {
    const raw = item.b64_json.trim();
    return raw.startsWith('data:') ? raw : `data:image/png;base64,${raw}`;
  }
  if (typeof item.url === 'string' && item.url.trim()) {
    return item.url.trim();
  }
  const imgUrl = isPlainObject(item.image_url) ? item.image_url : null;
  if (typeof imgUrl?.url === 'string' && imgUrl.url.trim()) {
    return imgUrl.url.trim();
  }
  return '';
};

export const extractGeneratedImages = (
  payload: unknown
): { images: ExtractedGeneratedImage[]; revisedPrompt: string } => {
  if (!isPlainObject(payload)) return { images: [], revisedPrompt: '' };
  const rawList = Array.isArray(payload.data)
    ? payload.data
    : Array.isArray(payload.images)
    ? payload.images
    : [];
  const images: ExtractedGeneratedImage[] = [];
  let revisedPrompt = '';
  for (let i = 0; i < rawList.length; i++) {
    const entry = rawList[i];
    if (!isPlainObject(entry)) continue;
    const url = normalizeRawImageSrc(entry);
    if (url) {
      images.push({ url, name: `generated-${i + 1}.png` });
    }
    if (!revisedPrompt && typeof entry.revised_prompt === 'string' && entry.revised_prompt.trim()) {
      revisedPrompt = entry.revised_prompt.trim();
    }
  }
  return { images, revisedPrompt };
};

export const buildProtocolProbeBody = ({
  protocol = 'openai',
  apiUrl = '',
  provider = '',
  model = '',
  compat = {},
}: {
  protocol?: ProviderProtocol;
  apiUrl?: string;
  provider?: string;
  model?: string;
  compat?: CompatConfig;
} = {}): Record<string, unknown> => {
  if (protocol === 'anthropic') {
    return buildAnthropicMessagesBody({
      apiUrl,
      model,
      messages: [{ role: 'user', content: 'Hi' }],
      stream: false,
      think: false,
      options: { maxTokens: 16 },
      compat,
    });
  }
  if (protocol === 'ollama') {
    return {
      model,
      messages: [{ role: 'user', content: 'Hi' }],
      stream: false,
      options: { num_predict: 8 },
    };
  }
  const { tokenLimitParam } = resolveDialect({
    apiUrl,
    provider,
    protocol: 'openai',
    model,
    compat,
  });
  return {
    model,
    messages: [{ role: 'user', content: 'Hi' }],
    stream: false,
    [tokenLimitParam]: tokenLimitParam === 'max_completion_tokens' ? 32 : 16,
  };
};
