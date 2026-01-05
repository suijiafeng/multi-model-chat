// LLM 运行配置中心：模型服务的唯一数据来源。
//
// 职责：
// 1. 统一读写 localStorage 里的 LLM 相关配置（provider、多服务商 profile、模型等）；
// 2. 提供订阅机制——设置弹窗保存后，模型选择器、聊天界面立即感知，无需刷新页面；
// 3. 收敛"当前该用哪个 provider / 是否演示模式"的判断逻辑，
//    演示代码（demo provider、mock 数据）与正式代码只在这里交汇，其余模块不再各自判断。
//
// 多服务商（profile）模型：
// - llm_profiles 存一组 OpenAI 兼容服务商配置 {id,name,apiUrl,apiKey,models,model}，
//   可同时配置多家（DeepSeek + OpenRouter + Ollama...），聊天页顶部选择器跨服务商切换；
// - llm_active_profile 指向当前生效的一家；
// - 旧版单配置（llm_api_url / llm_api_key / llm_model / llm_models）首次读取时自动迁移。

import { useSyncExternalStore } from 'react';
import { USE_LOCAL_DATA, DEFAULT_LLM_PROVIDER, DEFAULT_LLM_MODEL } from '../constants';
import { PROVIDER_PRESETS } from '../constants/providerPresets';
import { encryptString, decryptString, isEncrypted } from '../utils/keyVault';
import { maskApiKey } from '../utils/modelList';
import { normalizeCompat } from '../../shared/llmProtocol';

const KEYS = {
  provider: 'llm_provider',
  profiles: 'llm_profiles',
  activeProfile: 'llm_active_profile',
  // 旧版单服务商配置键，仅作为迁移来源保留读取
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
};

const DEFAULT_API_URL = 'https://api.openai.com/v1';
export const DEMO_MODELS = ['demo-assistant'];

// ──────────────────────────────────────────────
// 按账号隔离的存储访问层
//
// LLM 配置（服务商、密钥、参数、当前模型）属于账号私有数据：
// localStorage 键统一加当前用户 id 后缀（如 llm_profiles:xxx），
// 不同账号各存一份，互不可见。apiKey 依旧经 keyVault AES-256-GCM 加密后才落盘。
// 隔离上线前的全局存量在首次读取时迁移给当前账号（搬走即删，其他账号不再看到）。
// 与 store/db.js 的会话隔离同一套身份判定，直接读 localStorage 避免循环依赖。
// ──────────────────────────────────────────────

// 与 store/db.js 的 GUEST_USER_ID 是同一个值：免登录体验与登录默认演示账号
// （demo@aichat.local）刻意分属两个身份，配置也不共用
const GUEST_USER_ID = 'guest-user-fixed-id';

const currentUserId = () => {
  if (localStorage.getItem('demo_mode') === 'true') return GUEST_USER_ID;
  try {
    return JSON.parse(localStorage.getItem('auth_session'))?.id || 'anon';
  } catch {
    return 'anon';
  }
};

// 需要按账号隔离的键（旧版单配置键仅作迁移来源，保持全局读取）
const ACCOUNT_SCOPED_KEYS = new Set([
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

const scopedKey = (key) => (ACCOUNT_SCOPED_KEYS.has(key) ? `${key}:${currentUserId()}` : key);

// 仅移除没有用户后缀的旧字段。已迁移的其他账号配置必须保留。
const clearLegacyProfiles = () => {
  for (const key of [KEYS.profiles, KEYS.activeProfile, KEYS.apiUrl, KEYS.apiKey, KEYS.models, KEYS.model]) {
    localStorage.removeItem(key);
  }
};

const accountScopedStorage = {
  get(key) {
    const scopedName = scopedKey(key);
    let value = localStorage.getItem(scopedName);
    if (value === null && scopedName !== key) {
      // 隔离前的全局存量：迁移给当前账号
      const legacy = localStorage.getItem(key);
      if (legacy !== null) {
        localStorage.setItem(scopedName, legacy);
        localStorage.removeItem(key);
        value = legacy;
      }
    }
    return value;
  },
  set(key, value) {
    localStorage.setItem(scopedKey(key), value);
  },
  remove(key) {
    localStorage.removeItem(scopedKey(key));
  },
};

// ──────────────────────────────────────────────
// 订阅机制
// ──────────────────────────────────────────────

const listeners = new Set();
// 配置快照缓存：useSyncExternalStore 要求 getSnapshot 在数据未变时返回同一引用
let snapshot = null;

const notify = () => {
  snapshot = null; // 使缓存失效，下次读取时重建
  listeners.forEach((fn) => fn());
};

export const subscribe = (listener) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

// ──────────────────────────────────────────────
// 读取
// ──────────────────────────────────────────────

// 旧版 b64 编码的解码（仅用于向加密格式迁移；新数据一律走 keyVault 加密）
const decodeLegacyKey = (stored) => {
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

// ──────────────────────────────────────────────
// API Key 内存缓存
//
// localStorage 里只存 AES-GCM 密文（keyVault），明文只存在于这份内存 Map；
// getConfig() 是同步接口，从这里取值。应用启动时异步解密填充，
// 完成后 notify() 让订阅方拿到真实 key。旧的 b64/明文存量在首次启动时自动迁移加密。
// ──────────────────────────────────────────────

const keyCache = new Map(); // profileId → 明文 key
let keyCacheEpoch = 0;
let keyCachePromise = null;

const isSameOriginUrl = (urlA, urlB) => {
  try {
    return new URL(String(urlA || '')).origin === new URL(String(urlB || '')).origin;
  } catch {
    return false;
  }
};

const initKeyCache = async ({ onlyMissing = false } = {}) => {
  const epoch = ++keyCacheEpoch;
  const accountId = currentUserId();
  // 登录页还没有选定身份，等进入访客或登录账号后再通过 reloadForCurrentUser 认领旧配置。
  if (accountId === 'anon' && !onlyMissing) return;
  const profiles = readStoredProfiles();

  const nextEntries = [];
  let needRewrite = false;
  for (const p of profiles) {
    if (!p || !p.id) continue;
    if (onlyMissing && keyCache.has(p.id)) continue;
    if (isEncrypted(p.apiKey)) {
      const plain = await decryptString(p.apiKey);
      if (epoch !== keyCacheEpoch) return;
      nextEntries.push([p.id, plain]);
    } else if (p.apiKey) {
      // 旧版 b64 / 明文存量：解出后就地升级为加密格式
      const plain = decodeLegacyKey(p.apiKey);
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
  notify(); // 让已渲染的组件拿到解密后的 key
};

const loadKeyCache = (options) =>
  initKeyCache(options).catch(() => console.error('API Key 解密初始化失败'));

/** 等待当前账号的 API Key 异步解密完成（保存或测试连接前调用，避免空密钥覆盖密文） */
export const ensureKeyCacheReady = () => keyCachePromise || Promise.resolve();

/**
 * 销毁当前账号的全部 LLM 配置及已废弃的全局配置，保留其他账号的独立配置。
 */
export const wipeCurrentAccountConfig = () => {
  keyCacheEpoch += 1;
  keyCachePromise = null;
  ACCOUNT_SCOPED_KEYS.forEach((key) => localStorage.removeItem(scopedKey(key)));
  clearLegacyProfiles();
  keyCache.clear();
  snapshot = null;
  notify();
};

/**
 * 账号切换（登录/免登录/退出）后调用：
 * 清空上一个账号的明文 key 内存缓存与配置快照，按新账号的命名空间重新解密加载。
 * 不调用的话，SPA 内切换账号会继续读到上一个账号的配置。
 */
export const reloadForCurrentUser = () => {
  keyCacheEpoch += 1;
  keyCache.clear();
  snapshot = null;
  keyCachePromise = typeof indexedDB !== 'undefined' ? loadKeyCache() : null;
  notify();
};

const readLegacyModels = () => {
  try {
    const parsed = JSON.parse(localStorage.getItem(KEYS.models) || '[]');
    return Array.isArray(parsed) ? parsed.filter((m) => typeof m === 'string' && m.trim()) : [];
  } catch {
    return [];
  }
};

// 老版本可能在迁移后留下全局密钥。只允许尚无任何分账号配置的浏览器首次认领。
const migrateLegacyProfiles = () => {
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

const readStoredProfiles = () => {
  migrateLegacyProfiles();
  const raw = localStorage.getItem(scopedKey(KEYS.profiles));
  if (raw === null) return [];
  try {
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed)) {
      return parsed.filter((p) => p && typeof p === 'object' && typeof p.apiUrl === 'string');
    }
  } catch {
    // 配置损坏时返回空列表，不回退到其他账号或旧密钥。
  }
  return [];
};

// 等旧版单配置迁移到当前账号后，再和已有配置一起升级密文或解密。
if (typeof window !== 'undefined' && typeof indexedDB !== 'undefined') {
  keyCachePromise = loadKeyCache();
}

export const getConfig = () => {
  if (snapshot) return snapshot;

  const storedProfiles = readStoredProfiles();
  // 暴露给上层时换成内存缓存里的明文 key（加密态只留在 localStorage）。
  // 缓存尚未就绪（启动解密中）时旧 b64 存量可同步解码兜底，加密存量暂为 ''，
  // 解密完成后 notify 会触发重建。
  const profiles = storedProfiles.map((p) => {
    const models = Array.isArray(p.models)
      ? p.models.filter((m) => typeof m === 'string' && m.trim())
      : [];
    // enabledModels：用户勾选"在外部选择器展示"的模型子集，一律手动勾选，
    // 不做任何默认补选；为空则该服务商不在外部列表展示
    const enabledModels = Array.isArray(p.enabledModels)
      ? p.enabledModels.filter((m) => models.includes(m))
      : [];
    const resolvedKey = keyCache.has(p.id)
      ? keyCache.get(p.id)
      : isEncrypted(p.apiKey)
      ? ''
      : decodeLegacyKey(p.apiKey);
    return {
      ...p,
      provider: p.provider || '',
      apiFormat: p.apiFormat || '',
      compat: normalizeCompat(p.compat),
      apiKey: resolvedKey,
      apiKeyMask: maskApiKey(resolvedKey),
      hasApiKey: Boolean(p.apiKey),
      apiKeyLoaded: !isEncrypted(p.apiKey) || keyCache.has(p.id),
      models,
      enabledModels,
    };
  });

  const storedActiveId = accountScopedStorage.get(KEYS.activeProfile);
  const active =
    profiles.find((p) => p.id === storedActiveId) || profiles[0] || null;

  const provider = accountScopedStorage.get(KEYS.provider) || DEFAULT_LLM_PROVIDER;
  const model = active?.model || accountScopedStorage.get(KEYS.model) || DEFAULT_LLM_MODEL;
  // 顶层 models 镜像 = 激活 profile 的启用子集（外部选择器与模型解析以它为准）；
  // 全部取消勾选时回退为当前模型单项，保证请求与头部展示仍可用
  const activeList = active?.enabledModels;
  const models = activeList?.length ? activeList : [model];

  const rawTemp = accountScopedStorage.get(KEYS.temperature);
  const parsedTemp = rawTemp !== null && rawTemp !== '' ? parseFloat(rawTemp) : NaN;
  const rawTopP = accountScopedStorage.get(KEYS.topP);
  const parsedTopP = rawTopP !== null && rawTopP !== '' ? parseFloat(rawTopP) : NaN;
  const rawMaxTokens = accountScopedStorage.get(KEYS.maxTokens);
  const parsedMaxTokens = rawMaxTokens !== null && rawMaxTokens !== '' ? parseInt(rawMaxTokens, 10) : NaN;
  const rawEffort = accountScopedStorage.get(KEYS.reasoningEffort);
  const reasoningEffort = ['low', 'medium', 'high'].includes(rawEffort) ? rawEffort : 'medium';

  const rawThreshold = parseFloat(accountScopedStorage.get(KEYS.compressThreshold));
  const compressThreshold =
    Number.isFinite(rawThreshold) && rawThreshold >= 0.5 && rawThreshold <= 0.95
      ? rawThreshold
      : 0.8;

  snapshot = {
    provider,
    profiles,
    activeProfileId: active?.id || '',
    // 以下四个字段镜像当前激活 profile，OpenAIProvider 等旧调用方直接使用
    apiUrl: active?.apiUrl || DEFAULT_API_URL,
    apiKey: active?.apiKey || '',
    model,
    models,
    contextTokens: parseInt(accountScopedStorage.get(KEYS.contextTokens), 10) || 8000,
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

// ──────────────────────────────────────────────
// 写入
// ──────────────────────────────────────────────

/** 保存配置（可部分更新），并通知所有订阅者 */
export const saveConfig = (partial) => {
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
    if (partial.temperature === null || partial.temperature === '') accountScopedStorage.remove(KEYS.temperature);
    else accountScopedStorage.set(KEYS.temperature, String(partial.temperature));
  }
  if (partial.topP !== undefined) {
    if (partial.topP === null || partial.topP === '') accountScopedStorage.remove(KEYS.topP);
    else accountScopedStorage.set(KEYS.topP, String(partial.topP));
  }
  if (partial.maxTokens !== undefined) {
    if (partial.maxTokens === null || partial.maxTokens === '') accountScopedStorage.remove(KEYS.maxTokens);
    else accountScopedStorage.set(KEYS.maxTokens, String(partial.maxTokens));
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

/**
 * 保存多服务商 profile 列表（apiKey 传入明文，这里 AES-GCM 加密后落盘）。
 * 所有密钥加密完成并写入 localStorage 后，再更新供订阅方读取的内存缓存。
 * @param {Array} profiles - [{id,name,apiUrl,apiKey,models,model}]
 * @param {string} activeId - 当前激活的 profile id
 */
export const saveProfiles = async (profiles, activeId) => {
  const epoch = ++keyCacheEpoch;
  const accountId = currentUserId();
  const prevStoredById = new Map(readStoredProfiles().map((sp) => [sp.id, sp]));
  const pendingKeys = new Map();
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
    // 此前若并发中断了启动期的 initKeyCache()，这里补一次解密，避免保留密文的配置永久停留在 apiKeyLoaded=false
    keyCachePromise = loadKeyCache({ onlyMissing: true });
  }
  notify();
};

/** 切换当前使用的模型（模型选择器调用，demo/backend 模式） */
export const setCurrentModel = (model) => {
  // 用推导结果而不是 localStorage 里存的那个值：存的可能还是历史遗留的 'demo'，
  // 而实际已经有可用服务商，此时必须走 custom 分支把模型写回激活 profile
  const provider = resolveProviderName();
  if (provider === 'custom') {
    // custom 下同步写入激活 profile 的默认模型，OpenAIProvider 请求时读取
    setCurrentSelection(getConfig().activeProfileId, model);
  } else {
    saveConfig({ currentModel: model });
  }
};

/**
 * 跨服务商切换模型：激活指定 profile 并选中其中一个模型。
 * 模型选择器里点击任意服务商分组下的模型时调用。
 * 直接更新原始存储态里的 activeProfile 与对应 profile 的 model，避免在
 * initKeyCache() 尚未完成时重走 saveProfiles() 把加密密钥覆盖成空串。
 */
export const setCurrentSelection = (profileId, model) => {
  const stored = readStoredProfiles();
  const target = stored.find((p) => p.id === profileId);
  if (!target) return;
  const updated = stored.map((p) => (p.id === profileId ? { ...p, model } : p));
  accountScopedStorage.set(KEYS.profiles, JSON.stringify(updated));
  accountScopedStorage.set(KEYS.activeProfile, profileId);
  saveConfig({ model, currentModel: model });
};

// ──────────────────────────────────────────────
// 模式判断（演示 / 正式的唯一交汇点）
// ──────────────────────────────────────────────

/** 是否处于演示数据模式：静态前端构建，或免登录体验模式 */
export const isDemoMode = () =>
  USE_LOCAL_DATA || (typeof localStorage !== 'undefined' && localStorage.getItem('demo_mode') === 'true');

/** 是否为已登录自托管服务器账号的会话（非静态模式且非免登录访客） */
export const isServerAccountSession = () => {
  if (USE_LOCAL_DATA || typeof localStorage === 'undefined') return false;
  if (localStorage.getItem('demo_mode') === 'true') return false;
  try {
    return Boolean(JSON.parse(localStorage.getItem('auth_session'))?.id);
  } catch {
    return false;
  }
};

/**
 * 解析当前应使用的 provider 名称。
 *
 * - 已登录自托管服务器账号时，默认走服务器托管模式（'backend'），免去"先选直连还是托管"的分支问题；
 *   仅当该账号下显式保存过 'custom' 且已有可用直连配置时才保留 'custom' 兼容。
 * - 未登录服务器（免登录体验 / 纯静态部署）：按 服务器托管（如已存） > 可用直连服务商 > 兜底 demo 解析。
 */
const isDevRuntime = () => Boolean(import.meta.env?.DEV);

export const resolveProviderName = () => {
  const stored = accountScopedStorage.get(KEYS.provider);
  const usable = getConfig().profiles.some(
    (p) => p.apiUrl?.trim() && (p.enabledModels?.length || p.model)
  );

  if (isServerAccountSession()) {
    // 保留开发环境显式浏览器直连调试；生产全栈登录态一律走服务端托管，避免官方 Key 暴露于浏览器端
    if (isDevRuntime() && stored === 'custom' && usable) return 'custom';
    return 'backend';
  }

  // 服务器托管仍是一次显式配置行为（配置存在服务端账号下），保持尊重
  if (stored === 'backend') return 'backend';

  if (usable) return 'custom';

  if (isDemoMode()) return 'demo';
  // 没有可用服务商、也不在演示环境：交给部署方配置的默认值
  return DEFAULT_LLM_PROVIDER === 'custom' || DEFAULT_LLM_PROVIDER === 'demo'
    ? DEFAULT_LLM_PROVIDER
    : 'demo';
};

/** 当前生效的模型显示名（模型选择器 / 发请求时用） */
export const resolveCurrentModel = () => {
  const config = getConfig();
  const provider = resolveProviderName();
  if (provider === 'demo') {
    return DEMO_MODELS.includes(config.currentModel) ? config.currentModel : DEMO_MODELS[0];
  }
  if (provider === 'backend') {
    // 服务器托管模式：模型由后端账号配置决定，不走本地 models 列表
    return config.currentModel || config.model;
  }
  // custom：优先当前选中的；不在激活 profile 列表里则回退到该 profile 默认模型
  return config.models.includes(config.currentModel) ? config.currentModel : config.model;
};

// ──────────────────────────────────────────────
// React Hook
// ──────────────────────────────────────────────

/** 订阅式读取 LLM 配置，配置变更时组件自动重渲染 */
export const useLlmConfig = () => useSyncExternalStore(subscribe, getConfig);
