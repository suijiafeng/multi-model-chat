// OpenAI 兼容接口的模型过滤、URL 规范化、探测与密钥脱敏工具。

const NON_CHAT_PREFIX_RE =
  /(?:^|\/)(?:whisper|tts(?:-|$)|dall-e|sora|omni-moderation|text-moderation|text-embedding|babbage|davinci|ada(?:-|$)|curie|gpt-image|image-generation)/i;
const NON_CHAT_SUFFIX_RE = /(?:-|\/)(?:embedding|embed|rerank|reranker|transcribe|tts)\b/i;
const REALTIME_RE = /realtime/i;
const COMPLETION_TOKENS_MODEL_RE = /(?:^|\/)(?:o[134](?:-|\b)|gpt-[5-9])/i;

/**
 * 规范化 OpenAI 兼容接口地址，自动兼容用户误把完整 /chat/completions 填进 Base URL 的情况。
 * @param {string} baseUrl
 * @returns {{ base: string, modelsUrl: string, chatUrl: string }}
 */
export const normalizeOpenAiUrls = (baseUrl) => {
  const trimmed = String(baseUrl || '').trim().replace(/\/+$/, '');
  const base = trimmed.replace(/\/chat\/completions$/i, '');
  return {
    base,
    modelsUrl: base ? `${base}/models` : '',
    chatUrl: base ? `${base}/chat/completions` : '',
  };
};

/** 判断是否为明显的非对话模型（语音、生图、向量、审核、实时音视频等） */
export const isNonChatModel = (id) => {
  if (!id || typeof id !== 'string') return false;
  return NON_CHAT_PREFIX_RE.test(id) || NON_CHAT_SUFFIX_RE.test(id) || REALTIME_RE.test(id);
};

/** 去重并过滤非对话模型；若全部被过滤则回退为去重原列表，兼容自定义网关命名 */
export const filterChatModels = (ids) => {
  const unique = [];
  const seen = new Set();
  for (const raw of ids || []) {
    if (typeof raw !== 'string') continue;
    const id = raw.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    unique.push(id);
  }
  const chatOnly = unique.filter((id) => !isNonChatModel(id));
  return chatOnly.length > 0 ? chatOnly : unique;
};

/**
 * 为「测试连接」挑选最合适的探测模型，避免随机抽到 whisper / dall-e / embedding 报错。
 */
export const pickProbeModel = ({
  selectedModel = '',
  enabledModels = [],
  fetchedIds = [],
  fallbackModels = [],
} = {}) => {
  const trimmedSelected = String(selectedModel || '').trim();
  if (trimmedSelected) return trimmedSelected;

  const firstEnabled = (enabledModels || []).map((m) => String(m || '').trim()).find(Boolean);
  if (firstEnabled) return firstEnabled;

  const fetchedSet = new Set(fetchedIds || []);
  const matchingFallback = (fallbackModels || []).find((m) => fetchedSet.has(m));
  if (matchingFallback) return matchingFallback;

  const filteredFetched = filterChatModels(fetchedIds);
  if (filteredFetched.length > 0) return filteredFetched[0];

  if (Array.isArray(fetchedIds) && fetchedIds.length > 0 && fetchedIds[0]) {
    return fetchedIds[0];
  }

  const firstFallback = (fallbackModels || []).find(Boolean);
  return firstFallback || '';
};

/** OpenAI o1/o3/o4 及 GPT-5+ 系列要求 max_completion_tokens，拒绝 max_tokens */
export const usesMaxCompletionTokens = (model) =>
  COMPLETION_TOKENS_MODEL_RE.test(String(model || '').trim());

/** 构造最小可用性探测请求体 */
export const buildProbeBody = (model, useCompletionTokens = usesMaxCompletionTokens(model)) => ({
  model,
  messages: [{ role: 'user', content: 'Hi' }],
  stream: false,
  ...(useCompletionTokens ? { max_completion_tokens: 32 } : { max_tokens: 16 }),
});

/** 是否为 token 上限参数名不兼容导致的 400 错误 */
export const isTokenLimitParamError = (status, detail) =>
  status === 400 && /max_(?:completion_)?tokens/i.test(String(detail || ''));

/** 生成不泄露主体的 API Key 尾号脱敏标识 */
export const maskApiKey = (key) => {
  const trimmed = String(key || '').trim();
  if (!trimmed) return '';
  if (trimmed.length < 8) return '••••';
  return `••••${trimmed.slice(-4)}`;
};
