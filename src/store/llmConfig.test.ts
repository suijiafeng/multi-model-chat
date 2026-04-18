import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

import type { LlmProfile } from '../types';

const makeStorage = (): Storage => {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear: () => map.clear(),
    key: (index) => [...map.keys()][index] ?? null,
    getItem: (k) => (map.has(k) ? map.get(k) ?? null : null),
    setItem: (k, v) => {
      map.set(k, String(v));
    },
    removeItem: (k) => {
      map.delete(k);
    },
  };
};

const loadModule = async () => {
  vi.resetModules();
  return import('./llmConfig');
};

const putProfiles = (profiles: Array<Record<string, unknown>>, activeId?: string) => {
  localStorage.setItem('llm_profiles', JSON.stringify(profiles));
  if (activeId) localStorage.setItem('llm_active_profile', activeId);
};

beforeEach(() => {
  vi.stubEnv('VITE_USE_LOCAL_DATA', 'false');
  vi.stubGlobal('localStorage', makeStorage());
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
});

describe('resolveProviderName：默认走 backend，仅在显式配置可用直连服务商时走 custom', () => {
  it('一个服务商都没配 → 回落 backend', async () => {
    const { resolveProviderName } = await loadModule();
    expect(resolveProviderName()).toBe('backend');
  });

  it('有可用服务商时走 custom —— 即使历史上存过 provider=demo', async () => {
    localStorage.setItem('llm_provider', 'demo'); // 旧版本"显式选了演示模式"的遗留值
    putProfiles(
      [
        {
          id: 'deepseek',
          name: 'DeepSeek',
          apiUrl: 'https://api.deepseek.com/v1',
          apiKey: '',
          models: ['deepseek-chat'],
          enabledModels: ['deepseek-chat'],
          model: 'deepseek-chat',
        },
      ],
      'deepseek'
    );
    const { resolveProviderName } = await loadModule();
    // 配好了却仍收到预设回复，是这次改动要修掉的行为
    expect(resolveProviderName()).toBe('custom');
  });

  it('只填了地址、一个模型都没勾 → 发不出请求，仍然兜底 backend', async () => {
    putProfiles([
      {
        id: 'custom-1',
        name: '自定义',
        apiUrl: 'https://api.example.com/v1',
        apiKey: '',
        models: [],
        enabledModels: [],
        model: '',
      },
    ]);
    const { resolveProviderName } = await loadModule();
    expect(resolveProviderName()).toBe('backend');
  });

  it('服务器托管是显式配置行为，保持尊重', async () => {
    localStorage.setItem('llm_provider', 'backend');
    const { resolveProviderName } = await loadModule();
    expect(resolveProviderName()).toBe('backend');
  });

  it('已登录自托管服务器账号时默认直接走 backend，不再要求先选直连或托管', async () => {
    localStorage.setItem('auth_session', JSON.stringify({ id: 'srv-u1', email: 'u@host.local' }));
    const { resolveProviderName } = await loadModule();
    expect(resolveProviderName()).toBe('backend');
  });

  it('已登录服务器账号且显式配置 custom：开发环境保留直连，生产部署强制走 backend', async () => {
    localStorage.setItem('auth_session', JSON.stringify({ id: 'srv-u2', email: 'u2@host.local' }));
    localStorage.setItem('llm_provider:srv-u2', 'custom');
    localStorage.setItem(
      'llm_profiles:srv-u2',
      JSON.stringify([
        {
          id: 'openai-compatible',
          name: 'OpenAI 兼容',
          apiUrl: 'https://api.openai.com/v1',
          apiKey: '',
          models: ['gpt-5'],
          enabledModels: ['gpt-5'],
          model: 'gpt-5',
        },
      ])
    );

    vi.stubEnv('DEV', true);
    const { resolveProviderName: resolveDev } = await loadModule();
    expect(resolveDev()).toBe('custom');

    vi.stubEnv('DEV', false);
    const { resolveProviderName: resolveProd } = await loadModule();
    expect(resolveProd()).toBe('backend');
  });

  it('未登录时：未配置服务商回落 backend，有直连配置走 custom', async () => {
    const { resolveProviderName, reloadForCurrentUser } = await loadModule();
    expect(resolveProviderName()).toBe('backend');

    localStorage.setItem(
      'llm_profiles',
      JSON.stringify([
        {
          id: 'openai-compatible',
          name: 'OpenAI 兼容',
          apiUrl: 'https://api.openai.com/v1',
          apiKey: '',
          models: ['gpt-5'],
          enabledModels: ['gpt-5'],
          model: 'gpt-5',
        },
      ])
    );
    reloadForCurrentUser();
    expect(resolveProviderName()).toBe('custom');
  });

  it('getConfig 为旧版存储密钥生成脱敏尾号且不泄露完整密钥', async () => {
    putProfiles([
      {
        id: 'openai',
        name: 'OpenAI',
        apiUrl: 'https://api.openai.com/v1',
        apiKey: 'b64:' + btoa('sk-secret-12345678'),
        models: ['gpt-5'],
        enabledModels: ['gpt-5'],
        model: 'gpt-5',
      },
    ]);
    const { getConfig } = await loadModule();
    const profile = getConfig().profiles[0];
    expect(profile.hasApiKey).toBe(true);
    expect(profile.apiKeyMask).toBe('••••5678');
    expect(profile.apiKeyMask).not.toContain('sk-secret');
  });

  it('setCurrentSelection 切换模型时不破坏尚未解密的 enc 密钥密文', async () => {
    putProfiles(
      [
        {
          id: 'openai',
          name: 'OpenAI',
          apiUrl: 'https://api.openai.com/v1',
          apiKey: 'enc:iv123:cipher456',
          models: ['gpt-5', 'gpt-5-mini'],
          enabledModels: ['gpt-5', 'gpt-5-mini'],
          model: 'gpt-5',
        },
      ],
      'openai'
    );
    const { setCurrentSelection, getConfig } = await loadModule();
    setCurrentSelection('openai', 'gpt-5-mini');
    const stored = JSON.parse(localStorage.getItem('llm_profiles:anon') ?? '[]');
    expect(stored[0].apiKey).toBe('enc:iv123:cipher456');
    expect(stored[0].model).toBe('gpt-5-mini');
    expect(getConfig().currentModel).toBe('gpt-5-mini');
  });

  it('saveConfig 支持保存与清空 temperature/topP/maxTokens/reasoningEffort', async () => {
    const { saveConfig, getConfig } = await loadModule();
    saveConfig({
      temperature: 0.7,
      topP: 0.9,
      maxTokens: 2048,
      reasoningEffort: 'high',
      backendActiveProfileId: 'p1',
    });
    expect(getConfig()).toMatchObject({
      temperature: 0.7,
      topP: 0.9,
      maxTokens: 2048,
      reasoningEffort: 'high',
      backendActiveProfileId: 'p1',
    });

    saveConfig({
      temperature: null,
      topP: null,
      maxTokens: null,
      reasoningEffort: '',
      backendActiveProfileId: '',
    });
    expect(getConfig()).toMatchObject({
      temperature: null,
      topP: null,
      maxTokens: null,
      reasoningEffort: 'medium',
      backendActiveProfileId: '',
    });
  });

  it('isolates KEYS.model per account and clamps autoCompress threshold', async () => {
    localStorage.setItem('auth_session', JSON.stringify({ id: 'acct-a' }));
    const mod = await loadModule();
    mod.saveConfig({
      model: 'private-model-a',
      autoCompress: true,
      compressThreshold: 1.5,
    });
    expect(mod.getConfig().model).toBe('private-model-a');
    expect(mod.getConfig().autoCompress).toBe(true);
    expect(mod.getConfig().compressThreshold).toBe(0.95);

    localStorage.setItem('auth_session', JSON.stringify({ id: 'acct-b' }));
    mod.reloadForCurrentUser();
    expect(mod.getConfig().model).not.toBe('private-model-a');
    expect(mod.getConfig().autoCompress).toBe(false);
    expect(mod.getConfig().compressThreshold).toBe(0.8);
  });

  it('旧版单服务商配置只迁移一次，清空后不恢复密钥，也不转移到下一账号', async () => {
    localStorage.setItem('auth_session', JSON.stringify({ id: 'acct-a' }));
    localStorage.setItem('llm_api_url', 'https://example.com/v1');
    localStorage.setItem('llm_api_key', 'b64:' + btoa('legacy-private-key'));
    localStorage.setItem('llm_model', 'private-model');
    localStorage.setItem('llm_models', JSON.stringify(['private-model']));
    const mod = await loadModule();
    expect(mod.getConfig()).toMatchObject({
      apiUrl: 'https://example.com/v1',
      apiKey: 'legacy-private-key',
      model: 'private-model',
    });
    for (const key of ['llm_api_url', 'llm_api_key', 'llm_model', 'llm_models']) {
      expect(localStorage.getItem(key)).toBeNull();
    }
    await mod.saveProfiles([], '');
    expect(mod.getConfig()).toMatchObject({ profiles: [], apiKey: '' });
    mod.wipeCurrentAccountConfig();
    expect(mod.getConfig()).toMatchObject({ profiles: [], apiKey: '' });
    localStorage.setItem('auth_session', JSON.stringify({ id: 'acct-b' }));
    mod.reloadForCurrentUser();
    expect(mod.getConfig()).toMatchObject({ profiles: [], apiKey: '' });
  });

  it('已有独立账号配置时，新账号不会认领残留的全局密钥，清除也不影响其他账号', async () => {
    const accountProfiles = JSON.stringify([{ id: 'p', apiUrl: 'https://a.test', apiKey: 'enc:iv:ct' }]);
    localStorage.setItem('llm_profiles:acct-a', accountProfiles);
    localStorage.setItem('auth_session', JSON.stringify({ id: 'acct-b' }));
    localStorage.setItem('llm_api_url', 'https://old.test');
    localStorage.setItem('llm_api_key', 'stale-key');
    const mod = await loadModule();
    expect(mod.getConfig()).toMatchObject({ profiles: [], apiKey: '' });
    expect(localStorage.getItem('llm_api_key')).toBeNull();
    mod.wipeCurrentAccountConfig();
    expect(localStorage.getItem('llm_profiles:acct-a')).toBe(accountProfiles);
  });

  it('显式清除密钥优先于表单残留的旧明文和保留标记', async () => {
    const profile: LlmProfile = { id: 'p', name: 'P', apiUrl: 'https://p.test', apiKey: 'old-key', compat: {}, models: [], enabledModels: [], model: '' };
    putProfiles([profile as unknown as Record<string, unknown>], 'p');
    const mod = await loadModule();
    await mod.saveProfiles([{ ...profile, clearApiKey: true, preserveApiKey: true }], 'p');
    expect(mod.getConfig().profiles[0]).toMatchObject({ apiKey: '', hasApiKey: false });
    expect(localStorage.getItem('llm_profiles:anon')).not.toContain('old-key');
  });

  it('登录页加载时不会将旧密钥提前认领给匿名账号', async () => {
    localStorage.setItem('llm_api_url', 'https://example.com/v1');
    localStorage.setItem('llm_api_key', 'legacy-credential');
    vi.stubGlobal('window', { location: { hostname: '127.0.0.1', port: '8080' } });
    vi.stubGlobal('indexedDB', {});
    vi.doMock('../utils/keyVault', () => ({
      isEncrypted: (s: string) => s.startsWith('enc:'),
      encryptString: async () => 'enc:iv:cipher',
      decryptString: vi.fn(),
    }));
    try {
      const mod = await loadModule();
      await mod.ensureKeyCacheReady();
      expect(localStorage.getItem('llm_profiles:anon')).toBeNull();
      localStorage.setItem('auth_session', JSON.stringify({ id: 'srv-migrate-1', email: 'u@company.local' }));
      mod.reloadForCurrentUser();
      await mod.ensureKeyCacheReady();
      expect(mod.getConfig().apiKey).toBe('legacy-credential');
      expect(localStorage.getItem('llm_profiles:srv-migrate-1')).toContain('enc:iv:cipher');
      expect(localStorage.getItem('llm_api_key')).toBeNull();
    } finally {
      vi.doUnmock('../utils/keyVault');
      vi.unstubAllGlobals();
    }
  });

  it('saveProfiles preserves encrypted key when preserveApiKey=true on same origin and rejects cross-origin', async () => {
    putProfiles(
      [
        {
          id: 'p-enc',
          name: 'Enc',
          provider: 'ollama',
          apiUrl: 'https://api.example.com/v1',
          apiKey: 'enc:iv123:cipher456',
          models: ['m1'],
          enabledModels: ['m1'],
          model: 'm1',
        },
      ],
      'p-enc'
    );
    const { getConfig, saveProfiles } = await loadModule();
    expect(getConfig().profiles[0].apiKeyLoaded).toBe(false);
    expect(getConfig().profiles[0].provider).toBe('ollama');

    await saveProfiles(
      [
        {
          id: 'p-enc',
          name: 'Enc Renamed',
          provider: 'ollama',
          apiUrl: 'https://api.example.com/v1',
          apiKey: '',
          preserveApiKey: true,
          clearApiKey: false,
          models: ['m1'],
          enabledModels: ['m1'],
          model: 'm1',
          compat: {},
        },
      ],
      'p-enc'
    );
    const storedAfterSameOrigin = JSON.parse(localStorage.getItem('llm_profiles:anon') ?? '[]');
    expect(storedAfterSameOrigin[0].apiKey).toBe('enc:iv123:cipher456');
    expect(storedAfterSameOrigin[0].provider).toBe('ollama');
    expect(storedAfterSameOrigin[0].name).toBe('Enc Renamed');

    await expect(
      saveProfiles(
        [
          {
            id: 'p-enc',
            name: 'Enc Evil',
            provider: 'custom',
            apiUrl: 'https://evil.example.org/v1',
            apiKey: '',
            preserveApiKey: true,
            clearApiKey: false,
            models: ['m1'],
            enabledModels: ['m1'],
            model: 'm1',
            compat: {},
          },
        ],
        'p-enc'
      )
    ).rejects.toThrow();

    await saveProfiles(
      [
        {
          id: 'p-enc',
          name: 'Enc Cleared',
          provider: 'ollama',
          apiUrl: 'https://api.example.com/v1',
          apiKey: '',
          preserveApiKey: true,
          clearApiKey: true,
          models: ['m1'],
          enabledModels: ['m1'],
          model: 'm1',
          compat: {},
        },
      ],
      'p-enc'
    );
    const storedAfterClear = JSON.parse(localStorage.getItem('llm_profiles:anon') ?? '[]');
    expect(storedAfterClear[0].apiKey).toBe('');
  });

  it('saveProfiles re-schedules initKeyCache when preserving an encrypted profile cancelled mid-decrypt', async () => {
    let releaseFirst: (() => void) | undefined;
    let decryptCalls = 0;
    const prevWindow = globalThis.window;
    const prevIdb = globalThis.indexedDB;
    globalThis.window = { location: { hostname: '127.0.0.1', port: '8080' } } as Window & typeof globalThis;
    globalThis.indexedDB = {} as IDBFactory;
    localStorage.setItem('auth_session', JSON.stringify({ id: 'srv-u3', email: 'u3@company.local' }));
    putProfiles(
      [
        {
          id: 'p-enc',
          name: 'Enc',
          provider: 'custom',
          apiUrl: 'https://api.example.com/v1',
          apiKey: 'enc:iv123:cipher456',
          models: ['m1'],
          enabledModels: ['m1'],
          model: 'm1',
        },
      ],
      'p-enc'
    );
    vi.resetModules();
    vi.doMock('../utils/keyVault', () => ({
      isEncrypted: (s: unknown) => typeof s === 'string' && s.startsWith('enc:'),
      encryptString: async (s: string) => (s ? `enc:new:${s}` : ''),
      decryptString: async (s: string) => {
        decryptCalls += 1;
        if (decryptCalls === 1) {
          await new Promise<void>((r) => {
            releaseFirst = r;
          });
          return 'sk-stale';
        }
        if (s === 'enc:iv123:cipher456') return 'sk-decrypted-after-reload';
        if (s.startsWith('enc:new:')) return s.slice('enc:new:'.length);
        return '';
      },
    }));
    try {
      const mod = await import('./llmConfig');
      expect(mod.getConfig().profiles[0].apiKeyLoaded).toBe(false);
      await mod.saveProfiles(
        [
          {
            id: 'p-enc',
            name: 'Enc Renamed',
            provider: 'custom',
            apiUrl: 'https://api.example.com/v1',
            apiKey: '',
            preserveApiKey: true,
            clearApiKey: false,
            models: ['m1'],
            enabledModels: ['m1'],
            model: 'm1',
            compat: {},
          },
          {
            id: 'p-new',
            name: 'New',
            provider: 'custom',
            apiUrl: 'https://api2.example.com/v1',
            apiKey: 'sk-new-2',
            models: ['m2'],
            enabledModels: ['m2'],
            model: 'm2',
            compat: {},
          },
        ],
        'p-new'
      );
      releaseFirst?.();
      await mod.ensureKeyCacheReady();
      const cfg = mod.getConfig();
      const encProfile = cfg.profiles.find((p) => p.id === 'p-enc');
      const newProfile = cfg.profiles.find((p) => p.id === 'p-new');
      expect(decryptCalls).toBeGreaterThanOrEqual(2);
      expect(encProfile?.apiKeyLoaded).toBe(true);
      expect(encProfile?.apiKey).toBe('sk-decrypted-after-reload');
      expect(newProfile?.apiKey).toBe('sk-new-2');
    } finally {
      vi.doUnmock('../utils/keyVault');
      if (prevWindow === undefined) delete (globalThis as { window?: Window }).window;
      else globalThis.window = prevWindow;
      if (prevIdb === undefined) delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;
      else globalThis.indexedDB = prevIdb;
    }
  });

  it('纯静态模式（VITE_USE_LOCAL_DATA=true）默认走 custom 且启动时解密本地密钥', async () => {
    vi.stubEnv('VITE_USE_LOCAL_DATA', 'true');
    const prevWindow = globalThis.window;
    const prevIdb = globalThis.indexedDB;
    try {
      globalThis.window = { location: { hostname: 'example.com', port: '' } } as unknown as Window & typeof globalThis;
      globalThis.indexedDB = {} as IDBFactory;
      vi.doMock('../utils/keyVault', () => ({
        isEncrypted: (s: unknown) => typeof s === 'string' && s.startsWith('enc:'),
        encryptString: async (s: string) => `enc:${s}`,
        decryptString: async (s: string) => s.replace(/^enc:/, ''),
      }));
      localStorage.setItem(
        'llm_profiles:anon',
        JSON.stringify([
          {
            id: 'static-openai',
            name: 'OpenAI',
            provider: 'custom',
            apiUrl: 'https://api.openai.com/v1',
            apiKey: 'enc:sk-static-local-key',
            models: ['gpt-4o'],
            enabledModels: ['gpt-4o'],
            model: 'gpt-4o',
          },
        ])
      );
      const mod = await loadModule();
      expect(mod.resolveProviderName()).toBe('custom');
      await mod.ensureKeyCacheReady();
      expect(mod.getConfig().profiles[0].apiKey).toBe('sk-static-local-key');
    } finally {
      vi.doUnmock('../utils/keyVault');
      vi.unstubAllEnvs();
      if (prevWindow === undefined) delete (globalThis as { window?: Window }).window;
      else globalThis.window = prevWindow;
      if (prevIdb === undefined) delete (globalThis as { indexedDB?: IDBFactory }).indexedDB;
      else globalThis.indexedDB = prevIdb;
    }
  });
});
