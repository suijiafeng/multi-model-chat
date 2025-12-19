import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';

// node 环境没有 localStorage，用最小桩顶上；每个用例前重置模块，避免配置快照串味
const makeStorage = () => {
  const map = new Map();
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
};

const loadModule = async () => {
  vi.resetModules();
  return import('./llmConfig');
};

const putProfiles = (profiles, activeId) => {
  localStorage.setItem('llm_profiles', JSON.stringify(profiles));
  if (activeId) localStorage.setItem('llm_active_profile', activeId);
};

beforeEach(() => {
  globalThis.localStorage = makeStorage();
});

afterEach(() => {
  delete globalThis.localStorage;
});

describe('resolveProviderName：演示模式只是兜底，不是一种可选模式', () => {
  it('一个服务商都没配 → 回落 demo', async () => {
    const { resolveProviderName } = await loadModule();
    expect(resolveProviderName()).toBe('demo');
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

  it('只填了地址、一个模型都没勾 → 发不出请求，仍然兜底 demo', async () => {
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
    expect(resolveProviderName()).toBe('demo');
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
    try {
      const { resolveProviderName: resolveDev } = await loadModule();
      expect(resolveDev()).toBe('custom');
    } finally {
      vi.unstubAllEnvs();
    }

    vi.stubEnv('DEV', false);
    try {
      const { resolveProviderName: resolveProd } = await loadModule();
      expect(resolveProd()).toBe('backend');
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('免登录体验模式下不默认走 backend：未配置服务商回落 demo，有直连配置走 custom', async () => {
    localStorage.setItem('demo_mode', 'true');
    const { resolveProviderName, reloadForCurrentUser } = await loadModule();
    expect(resolveProviderName()).toBe('demo');

    localStorage.setItem(
      'llm_profiles:guest-user-fixed-id',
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
    const stored = JSON.parse(localStorage.getItem('llm_profiles:anon'));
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
});
