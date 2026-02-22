import { useSyncExternalStore } from 'react';
import { USE_LOCAL_DATA, DEFAULT_LLM_PROVIDER, DEFAULT_LLM_MODEL } from '../constants';
import { PROVIDER_PRESETS } from '../constants/providerPresets';
import { encryptString, decryptString, isEncrypted } from '../utils/keyVault';
import { maskApiKey } from '../utils/modelList';
import { isReasoningEffort, normalizeCompat } from '../../shared/llmProtocol';
import {
  isStoredAuthSessionLike,
  isStoredProfileLike,
  type ApiFormat,
  type LlmConfig,
  type LlmProfile,
  type ProfileProviderType,
  type ProviderMode,
  type ReasoningEffort,
} from '../types';

const KEYS = {
  provider: 'llm_provider',
  profiles: 'llm_profiles',
  activeProfile: 'llm_active_profile',
  apiUrl: 'llm_api_url',
  apiKey: 'llm_api_key',
  model: 'llm_model',
  models: 'llm_models',
  contextTokens: 'llm_context_tokens',
  autoCompress: 'llm_auto_compress',
  compressThreshold: 'llm_compress_threshold',
  think: 'llm_think',
  temperature: 'llm_temperature',
  topP: 'llm_top_p',
  maxTokens: 'llm_max_tokens',
  reasoningEffort: 'llm_reasoning_effort',
  backendActiveProfileId: 'llm_backend_active_profile',
  currentModel: 'currentModel',
} as const;

const DEFAULT_API_URL = 'https://api.openai.com/v1';
export const DEMO_MODELS = ['demo-assistant'];

const GUEST_USER_ID = 'guest-user-fixed-id';

const currentUserId = (): string => {
  if (localStorage.getItem('demo_mode') === 'true') return GUEST_USER_ID;
  try {
    const raw = localStorage.getItem('auth_session');
    if (!raw) return 'anon';
    const parsed: unknown = JSON.parse(raw);
    return isStoredAuthSessionLike(parsed) ? parsed.id : 'anon';
  } catch {
    return 'anon';
  }
};

const ACCOUNT_SCOPED_KEYS = new Set<string>([
  KEYS.provider,
  KEYS.profiles,
  KEYS.activeProfile,
  KEYS.model,
  KEYS.contextTokens,
  KEYS.autoCompress,
  KEYS.compressThreshold,
  KEYS.think,
  KEYS.temperature,
  KEYS.topP,
  KEYS.maxTokens,
  KEYS.reasoningEffort,
  KEYS.backendActiveProfileId,
  KEYS.currentModel,
]);

const scopedKey = (key: string): string => (ACCOUNT_SCOPED_KEYS.has(key) ? `${key}:${currentUserId()}` : key);

const clearLegacyProfiles = (): void => {
  for (const key of [KEYS.profiles, KEYS.activeProfile, KEYS.apiUrl, KEYS.apiKey, KEYS.models, KEYS.model]) {
    localStorage.removeItem(key);
  }
};

const accountScopedStorage = {
  get(key: string): string | null {
    const scopedName = scopedKey(key);
    let value = localStorage.getItem(scopedName);
    if (value === null && scopedName !== key) {
      const legacy = localStorage.getItem(key);
      if (legacy !== null) {
        localStorage.setItem(scopedName, legacy);
        localStorage.removeItem(key);
        value = legacy;
      }
    }
    return value;
  },
  set(key: string, value: string): void {
    localStorage.setItem(scopedKey(key), value);
  },
  remove(key: string): void {
    localStorage.removeItem(scopedKey(key));
  },
};

const listeners = new Set<() => void>();
let snapshot: LlmConfig | null = null;

const notify = (): void => {
  snapshot = null;
  listeners.forEach((fn) => fn());
};

export const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

const decodeLegacyKey = (stored: string): string => {
  if (!stored) return '';
  if (stored.startsWith('b64:')) {
    try {
      return atob(stored.slice(4));
    } catch {
      return stored;
    }
  }
  return stored;
};

const keyCache = new Map<string, string>();
let keyCacheEpoch = 0;
let keyCachePromise: Promise<void> | null = null;

const isSameOriginUrl = (urlA: string, urlB: string): boolean => {
  try {
    return new URL(String(urlA || '')).origin === new URL(String(urlB || '')).origin;
  } catch {
    return false;
  }
};

interface StoredProfile {
  id: string;
  name?: string;
  provider?: string;
  apiFormat?: string;
  compat?: Record<string, unknown>;
  apiUrl: string;
  apiKey?: string;
  models?: unknown[];
  enabledModels?: unknown[];
  model?: string;
}

const initKeyCache = async ({ onlyMissing = false } = {}): Promise<void> => {
  const epoch = ++keyCacheEpoch;
  const accountId = currentUserId();
  if (accountId === 'anon' && !onlyMissing) return;
  const profiles = readStoredProfiles();

  const nextEntries: Array<[string, string]> = [];
  let needRewrite = false;
  for (const p of profiles) {
    if (!p || !p.id) continue;
    if (onlyMissing && keyCache.has(p.id)) continue;
    const rawKey = typeof p.apiKey === 'string' ? p.apiKey : '';
    if (isEncrypted(rawKey)) {
      const plain = (await decryptString(rawKey)) ?? '';
      if (epoch !== keyCacheEpoch) return;
      nextEntries.push([p.id, plain]);
    } else if (rawKey) {
      const plain = decodeLegacyKey(rawKey);
      const encrypted = await encryptString(plain);
      if (epoch !== keyCacheEpoch) return;
      nextEntries.push([p.id, plain]);
      p.apiKey = encrypted;
      needRewrite = true;
    } else {
      nextEntries.push([p.id, '']);
    }
  }
  if (epoch !== keyCacheEpoch || currentUserId() !== accountId) return;
  for (const [id, plain] of nextEntries) {
    keyCache.set(id, plain);
  }
  if (needRewrite) {
    accountScopedStorage.set(KEYS.profiles, JSON.stringify(profiles));
  }
  notify();
};

const loadKeyCache = (options?: { onlyMissing?: boolean }): Promise<void> =>
  initKeyCache(options).catch(() => console.error('API Key 解密初始化失败'));

export const ensureKeyCacheReady = (): Promise<void> => keyCachePromise || Promise.resolve();

export const wipeCurrentAccountConfig = (): void => {
  keyCacheEpoch += 1;
  keyCachePromise = null;
  ACCOUNT_SCOPED_KEYS.forEach((key) => localStorage.removeItem(scopedKey(key)));
  clearLegacyProfiles();
  keyCache.clear();
  snapshot = null;
  notify();
};

export const reloadForCurrentUser = (): void => {
  keyCacheEpoch += 1;
  keyCache.clear();
  snapshot = null;
  keyCachePromise = typeof indexedDB !== 'undefined' ? loadKeyCache() : null;
  notify();
};

const readLegacyModels = (): string[] => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(KEYS.models) || '[]');
    return Array.isArray(parsed)
      ? parsed.filter((m): m is string => typeof m === 'string' && Boolean(m.trim()))
      : [];
  } catch {
    return [];
  }
};

const migrateLegacyProfiles = (): void => {
  const legacyProfiles = localStorage.getItem(KEYS.profiles);
  const legacyUrl = localStorage.getItem(KEYS.apiUrl);
  const legacyKey = localStorage.getItem(KEYS.apiKey);
  if (legacyProfiles === null && !legacyUrl && legacyKey === null) return;
  for (let i = 0; i < localStorage.length; i++) {
    if (localStorage.key(i)?.startsWith(`${KEYS.profiles}:`)) {
      clearLegacyProfiles();
      return;
    }
  }

  if (legacyProfiles !== null) {
    accountScopedStorage.set(KEYS.profiles, legacyProfiles);
    accountScopedStorage.get(KEYS.activeProfile);
    accountScopedStorage.get(KEYS.model);
  } else if (legacyUrl) {
    const preset = PROVIDER_PRESETS.find((p) => p.apiUrl === legacyUrl);
    const legacyModels = readLegacyModels();
    const legacyModel = accountScopedStorage.get(KEYS.model) || DEFAULT_LLM_MODEL;
    const profile = {
      id: preset?.id || 'custom-1',
      name: preset?.name || '自定义服务商',
      apiUrl: legacyUrl,
      apiKey: legacyKey || '',
      models: legacyModels.length ? legacyModels : [legacyModel],
      model: legacyModel,
    };
    accountScopedStorage.set(KEYS.profiles, JSON.stringify([profile]));
    accountScopedStorage.set(KEYS.activeProfile, profile.id);
  }
  clearLegacyProfiles();
};

const readStoredProfiles = (): StoredProfile[] => {
  migrateLegacyProfiles();
  const raw = localStorage.getItem(scopedKey(KEYS.profiles));
  if (raw === null) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter(isStoredProfileLike).map((p) => ({
        ...p,
        id: typeof p.id === 'string' ? p.id : '',
        apiUrl: p.apiUrl,
      })) as StoredProfile[];
    }
  } catch {
    // Corrupted config falls back to empty list.
  }
  return [];
};

if (typeof window !== 'undefined' && typeof indexedDB !== 'undefined') {
  keyCachePromise = loadKeyCache();
}

const toProfileProviderType = (value: unknown): ProfileProviderType =>
  value === 'custom' || value === 'ollama' || value === 'anthropic' ? value : '';

const toApiFormat = (value: unknown): ApiFormat => (value === 'anthropic' ? 'anthropic' : '');

export const getConfig = (): LlmConfig => {
  if (snapshot) return snapshot;

  const storedProfiles = readStoredProfiles();
  const profiles: LlmProfile[] = storedProfiles.map((p) => {
    const models = Array.isArray(p.models)
      ? p.models.filter((m): m is string => typeof m === 'string' && Boolean(m.trim()))
      : [];
    const enabledModels = Array.isArray(p.enabledModels)
      ? p.enabledModels.filter((m): m is string => typeof m === 'string' && models.includes(m))
      : [];
    const rawKey = typeof p.apiKey === 'string' ? p.apiKey : '';
    const resolvedKey = keyCache.has(p.id)
      ? (keyCache.get(p.id) ?? '')
      : isEncrypted(rawKey)
        ? ''
        : decodeLegacyKey(rawKey);
    return {
      id: p.id,
      name: typeof p.name === 'string' ? p.name : '',
      provider: toProfileProviderType(p.provider),
      apiFormat: toApiFormat(p.apiFormat),
      compat: normalizeCompat(p.compat),
      apiUrl: p.apiUrl,
      apiKey: resolvedKey,
      apiKeyMask: maskApiKey(resolvedKey),
      hasApiKey: Boolean(rawKey),
      apiKeyLoaded: !isEncrypted(rawKey) || keyCache.has(p.id),
      models,
      enabledModels,
      model: typeof p.model === 'string' ? p.model : '',
    };
  });

  const storedActiveId = accountScopedStorage.get(KEYS.activeProfile);
  const active = profiles.find((p) => p.id === storedActiveId) || profiles[0] || null;

  const provider = accountScopedStorage.get(KEYS.provider) || DEFAULT_LLM_PROVIDER;
  const model = active?.model || accountScopedStorage.get(KEYS.model) || DEFAULT_LLM_MODEL;
  const activeList = active?.enabledModels;
  const models = activeList?.length ? activeList : [model];

  const rawTemp = accountScopedStorage.get(KEYS.temperature);
  const parsedTemp = rawTemp !== null && rawTemp !== '' ? parseFloat(rawTemp) : NaN;
  const rawTopP = accountScopedStorage.get(KEYS.topP);
  const parsedTopP = rawTopP !== null && rawTopP !== '' ? parseFloat(rawTopP) : NaN;
  const rawMaxTokens = accountScopedStorage.get(KEYS.maxTokens);
  const parsedMaxTokens = rawMaxTokens !== null && rawMaxTokens !== '' ? parseInt(rawMaxTokens, 10) : NaN;
  const rawEffort = accountScopedStorage.get(KEYS.reasoningEffort);
  const reasoningEffort: ReasoningEffort = isReasoningEffort(rawEffort) ? rawEffort : 'medium';

  const rawThreshold = parseFloat(accountScopedStorage.get(KEYS.compressThreshold) ?? '');
  const compressThreshold =
    Number.isFinite(rawThreshold) && rawThreshold >= 0.5 && rawThreshold <= 0.95
      ? rawThreshold
      : 0.8;

  snapshot = {
    provider,
    profiles,
    activeProfileId: active?.id || '',
    apiUrl: active?.apiUrl || DEFAULT_API_URL,
    apiKey: active?.apiKey || '',
    model,
    models,
    contextTokens: parseInt(accountScopedStorage.get(KEYS.contextTokens) ?? '', 10) || 8000,
    autoCompress: accountScopedStorage.get(KEYS.autoCompress) === 'true',
    compressThreshold,
    think: accountScopedStorage.get(KEYS.think) === 'true',
    temperature: Number.isFinite(parsedTemp) ? parsedTemp : null,
    topP: Number.isFinite(parsedTopP) ? parsedTopP : null,
    maxTokens: Number.isFinite(parsedMaxTokens) && parsedMaxTokens > 0 ? parsedMaxTokens : null,
    reasoningEffort,
    backendActiveProfileId: accountScopedStorage.get(KEYS.backendActiveProfileId) || '',
    currentModel: accountScopedStorage.get(KEYS.currentModel) || '',
  };
  return snapshot;
};

export interface SaveConfigPartial {
  provider?: string;
  model?: string;
  contextTokens?: number;
  autoCompress?: boolean;
  compressThreshold?: number;
  think?: boolean;
  temperature?: number | null | '';
  topP?: number | null | '';
  maxTokens?: number | null | '';
  reasoningEffort?: ReasoningEffort | string;
  backendActiveProfileId?: string;
  currentModel?: string;
}

export const saveConfig = (partial: SaveConfigPartial): void => {
  if (partial.provider !== undefined) accountScopedStorage.set(KEYS.provider, partial.provider);
  if (partial.model !== undefined) accountScopedStorage.set(KEYS.model, partial.model.trim());
  if (partial.contextTokens !== undefined) {
    accountScopedStorage.set(KEYS.contextTokens, String(partial.contextTokens));
  }
  if (partial.autoCompress !== undefined) {
    accountScopedStorage.set(KEYS.autoCompress, String(Boolean(partial.autoCompress)));
  }
  if (partial.compressThreshold !== undefined) {
    const n = Number(partial.compressThreshold);
    const clamped = Number.isFinite(n) ? Math.max(0.5, Math.min(0.95, n)) : 0.8;
    accountScopedStorage.set(KEYS.compressThreshold, String(clamped));
  }
  if (partial.think !== undefined) {
    accountScopedStorage.set(KEYS.think, String(Boolean(partial.think)));
  }
  if (partial.temperature !== undefined) {
    if (partial.temperature === null || partial.temperature === '') {
      accountScopedStorage.remove(KEYS.temperature);
    } else {
      accountScopedStorage.set(KEYS.temperature, String(partial.temperature));
    }
  }
  if (partial.topP !== undefined) {
    if (partial.topP === null || partial.topP === '') {
      accountScopedStorage.remove(KEYS.topP);
    } else {
      accountScopedStorage.set(KEYS.topP, String(partial.topP));
    }
  }
  if (partial.maxTokens !== undefined) {
    if (partial.maxTokens === null || partial.maxTokens === '') {
      accountScopedStorage.remove(KEYS.maxTokens);
    } else {
      accountScopedStorage.set(KEYS.maxTokens, String(partial.maxTokens));
    }
  }
  if (partial.reasoningEffort !== undefined) {
    if (!partial.reasoningEffort) accountScopedStorage.remove(KEYS.reasoningEffort);
    else accountScopedStorage.set(KEYS.reasoningEffort, String(partial.reasoningEffort));
  }
  if (partial.backendActiveProfileId !== undefined) {
    if (!partial.backendActiveProfileId) accountScopedStorage.remove(KEYS.backendActiveProfileId);
    else accountScopedStorage.set(KEYS.backendActiveProfileId, String(partial.backendActiveProfileId));
  }
  if (partial.currentModel !== undefined) {
    accountScopedStorage.set(KEYS.currentModel, partial.currentModel);
  }
  notify();
};

export const saveProfiles = async (profiles: LlmProfile[], activeId?: string): Promise<void> => {
  const epoch = ++keyCacheEpoch;
  const accountId = currentUserId();
  const prevStoredById = new Map(readStoredProfiles().map((sp) => [sp.id, sp]));
  const pendingKeys = new Map<string, string>();
  let needsKeyCacheReload = false;
  const stored = await Promise.all(
    profiles.map(async (p) => {
      const apiUrl = (p.apiUrl || '').trim();
      const plain = p.clearApiKey === true ? '' : (p.apiKey || '').trim();
      let apiKeyStored = '';
      if (plain) {
        apiKeyStored = await encryptString(plain);
        pendingKeys.set(p.id, plain);
      } else if (p.preserveApiKey === true && p.clearApiKey !== true) {
        const prev = prevStoredById.get(p.id);
        if (prev?.apiKey && isSameOriginUrl(apiUrl, prev.apiUrl)) {
          apiKeyStored = prev.apiKey;
          if (isEncrypted(apiKeyStored) && !keyCache.has(p.id)) {
            needsKeyCacheReload = true;
          }
        } else if (prev?.apiKey) {
          throw new Error('接口地址已变更，请重新输入或清除 API Key 后再保存');
        } else {
          pendingKeys.set(p.id, '');
        }
      } else {
        pendingKeys.set(p.id, '');
      }
      const models = (p.models || []).map((m) => m.trim()).filter(Boolean);
      return {
        id: p.id,
        name: p.name,
        provider: p.provider || '',
        apiFormat: p.apiFormat || '',
        compat: normalizeCompat(p.compat),
        apiUrl,
        apiKey: apiKeyStored,
        models,
        enabledModels: (p.enabledModels || []).filter((m) => models.includes(m)),
        model: (p.model || '').trim(),
      };
    })
  );
  if (epoch !== keyCacheEpoch || currentUserId() !== accountId) return;
  accountScopedStorage.set(KEYS.profiles, JSON.stringify(stored));
  if (activeId !== undefined) accountScopedStorage.set(KEYS.activeProfile, activeId);
  const savedIds = new Set(stored.map((p) => p.id));
  for (const id of keyCache.keys()) {
    if (!savedIds.has(id)) keyCache.delete(id);
  }
  for (const [id, key] of pendingKeys) keyCache.set(id, key);
  if (needsKeyCacheReload && typeof indexedDB !== 'undefined') {
    keyCachePromise = loadKeyCache({ onlyMissing: true });
  }
  notify();
};

export const setCurrentModel = (model: string): void => {
  const provider = resolveProviderName();
  if (provider === 'custom') {
    setCurrentSelection(getConfig().activeProfileId, model);
  } else {
    saveConfig({ currentModel: model });
  }
};

export const setCurrentSelection = (profileId: string, model: string): void => {
  const stored = readStoredProfiles();
  const target = stored.find((p) => p.id === profileId);
  if (!target) return;
  const updated = stored.map((p) => (p.id === profileId ? { ...p, model } : p));
  accountScopedStorage.set(KEYS.profiles, JSON.stringify(updated));
  accountScopedStorage.set(KEYS.activeProfile, profileId);
  saveConfig({ model, currentModel: model });
};

export const isDemoMode = (): boolean =>
  USE_LOCAL_DATA || (typeof localStorage !== 'undefined' && localStorage.getItem('demo_mode') === 'true');

export const isServerAccountSession = (): boolean => {
  if (USE_LOCAL_DATA || typeof localStorage === 'undefined') return false;
  if (localStorage.getItem('demo_mode') === 'true') return false;
  try {
    const raw = localStorage.getItem('auth_session');
    if (!raw) return false;
    const parsed: unknown = JSON.parse(raw);
    return isStoredAuthSessionLike(parsed);
  } catch {
    return false;
  }
};

const isDevRuntime = (): boolean => Boolean(import.meta.env?.DEV);

export const resolveProviderName = (): ProviderMode => {
  const stored = accountScopedStorage.get(KEYS.provider);
  const usable = getConfig().profiles.some(
    (p) => p.apiUrl?.trim() && (p.enabledModels?.length || p.model)
  );

  if (isServerAccountSession()) {
    if (isDevRuntime() && stored === 'custom' && usable) return 'custom';
    return 'backend';
  }

  if (stored === 'backend') return 'backend';
  if (usable) return 'custom';
  if (isDemoMode()) return 'demo';

  return DEFAULT_LLM_PROVIDER === 'custom' || DEFAULT_LLM_PROVIDER === 'demo'
    ? DEFAULT_LLM_PROVIDER
    : 'demo';
};

export const resolveCurrentModel = (): string => {
  const config = getConfig();
  const provider = resolveProviderName();
  if (provider === 'demo') {
    return DEMO_MODELS.includes(config.currentModel) ? config.currentModel : DEMO_MODELS[0];
  }
  if (provider === 'backend') {
    return config.currentModel || config.model;
  }
  return config.models.includes(config.currentModel) ? config.currentModel : config.model;
};

export const useLlmConfig = (): LlmConfig => useSyncExternalStore(subscribe, getConfig);
