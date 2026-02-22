import {
  normalizeOpenAiUrls as normalizeOpenAiUrlsBase,
  usesMaxCompletionTokens as usesMaxCompletionTokensBase,
  maskApiKey as maskApiKeyBase,
} from '../../shared/llmProtocol';

const NON_CHAT_PREFIX_RE =
  /(?:^|\/)(?:whisper|tts(?:-|$)|dall-e|sora|omni-moderation|text-moderation|text-embedding|babbage|davinci|ada(?:-|$)|curie|gpt-image|image-generation)/i;
const NON_CHAT_SUFFIX_RE = /(?:-|\/)(?:embedding|embed|rerank|reranker|transcribe|tts)\b/i;
const REALTIME_RE = /realtime/i;

export const normalizeOpenAiUrls = normalizeOpenAiUrlsBase;

export const isNonChatModel = (id: unknown): boolean => {
  if (!id || typeof id !== 'string') return false;
  return NON_CHAT_PREFIX_RE.test(id) || NON_CHAT_SUFFIX_RE.test(id) || REALTIME_RE.test(id);
};

export const filterChatModels = (ids: readonly unknown[] | undefined | null): string[] => {
  const unique: string[] = [];
  const seen = new Set<string>();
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

export const pickProbeModel = ({
  selectedModel = '',
  enabledModels = [],
  fetchedIds = [],
  fallbackModels = [],
}: {
  selectedModel?: string;
  enabledModels?: readonly string[];
  fetchedIds?: readonly string[];
  fallbackModels?: readonly string[];
} = {}): string => {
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

export const usesMaxCompletionTokens = usesMaxCompletionTokensBase;
export const maskApiKey = maskApiKeyBase;
