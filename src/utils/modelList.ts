import {
  filterChatModels,
  isNonChatModel,
  isNonChatModelEntry,
  filterChatModelEntries,
  extractChatModelIdsFromPayload,
} from '../../shared/llmProtocol';

export {
  normalizeOpenAiUrls,
  usesMaxCompletionTokens,
  maskApiKey,
} from '../../shared/llmProtocol';

export {
  isNonChatModel,
  isNonChatModelEntry,
  filterChatModels,
  filterChatModelEntries,
  extractChatModelIdsFromPayload,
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
  const trimmedSelected = selectedModel.trim();
  if (trimmedSelected) return trimmedSelected;

  const firstEnabled = enabledModels.map((m) => m.trim()).find(Boolean);
  if (firstEnabled) return firstEnabled;

  const fetchedSet = new Set(fetchedIds);
  const matchingFallback = fallbackModels.find((m) => fetchedSet.has(m));
  if (matchingFallback) return matchingFallback;

  const filteredFetched = filterChatModels(fetchedIds);
  if (filteredFetched.length > 0) return filteredFetched[0];

  if (fetchedIds.length > 0 && fetchedIds[0]) {
    return fetchedIds[0];
  }

  return fallbackModels.find(Boolean) || '';
};
