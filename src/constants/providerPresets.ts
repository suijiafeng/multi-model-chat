import type { ApiFormat, ProfileProviderType } from '../types';

export interface ProviderPreset {
  id: string;
  name: string;
  i18nKey: string;
  apiUrl: string;
  hostedApiUrl: string;
  apiFormat: ApiFormat;
  providerType: Exclude<ProfileProviderType, ''>;
  fallbackModels: string[];
  placeholder: string;
}

export type VendorGroup = 'popular' | 'gateways' | 'local';

export interface VendorPreset {
  id: string;
  name: string;
  i18nKey?: string;
  group: VendorGroup;
  apiUrl: string;
  hostedApiUrl: string;
  apiFormat: ApiFormat;
  providerType: Exclude<ProfileProviderType, ''>;
}

export const PROVIDER_PRESETS: readonly ProviderPreset[] = [
  {
    id: 'openai-compatible',
    name: 'OpenAI 兼容',
    i18nKey: 'set.openaiCompatible',
    apiUrl: 'https://api.openai.com/v1',
    hostedApiUrl: 'https://api.openai.com/v1',
    apiFormat: '',
    providerType: 'custom',
    fallbackModels: [],
    placeholder: 'https://api.openai.com/v1',
  },
  {
    id: 'anthropic',
    name: 'Anthropic 原生',
    i18nKey: 'set.anthropicNative',
    apiUrl: 'https://api.anthropic.com/v1',
    hostedApiUrl: 'https://api.anthropic.com/v1',
    apiFormat: 'anthropic',
    providerType: 'anthropic',
    fallbackModels: [],
    placeholder: 'https://api.anthropic.com/v1',
  },
  {
    id: 'ollama',
    name: 'Ollama',
    i18nKey: 'set.ollamaProvider',
    apiUrl: 'http://localhost:11434/v1',
    hostedApiUrl: 'http://localhost:11434',
    apiFormat: '',
    providerType: 'ollama',
    fallbackModels: [],
    placeholder: 'http://localhost:11434/v1',
  },
];

export const VENDOR_PRESETS: readonly VendorPreset[] = [
  {
    id: 'vendor-openai',
    name: 'OpenAI',
    group: 'popular',
    apiUrl: 'https://api.openai.com/v1',
    hostedApiUrl: 'https://api.openai.com/v1',
    apiFormat: '',
    providerType: 'custom',
  },
  {
    id: 'vendor-anthropic',
    name: 'Anthropic',
    group: 'popular',
    apiUrl: 'https://api.anthropic.com/v1',
    hostedApiUrl: 'https://api.anthropic.com/v1',
    apiFormat: 'anthropic',
    providerType: 'anthropic',
  },
  {
    id: 'vendor-gemini',
    name: 'Google Gemini',
    group: 'popular',
    apiUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    hostedApiUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    apiFormat: '',
    providerType: 'custom',
  },
  {
    id: 'vendor-deepseek',
    name: 'DeepSeek',
    group: 'popular',
    apiUrl: 'https://api.deepseek.com/v1',
    hostedApiUrl: 'https://api.deepseek.com/v1',
    apiFormat: '',
    providerType: 'custom',
  },
  {
    id: 'vendor-dashscope',
    name: '通义千问 Qwen',
    i18nKey: 'set.vendorDashscope',
    group: 'popular',
    apiUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    hostedApiUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    apiFormat: '',
    providerType: 'custom',
  },
  {
    id: 'vendor-zhipu',
    name: '智谱 GLM',
    i18nKey: 'set.vendorZhipu',
    group: 'popular',
    apiUrl: 'https://open.bigmodel.cn/api/paas/v4',
    hostedApiUrl: 'https://open.bigmodel.cn/api/paas/v4',
    apiFormat: '',
    providerType: 'custom',
  },
  {
    id: 'vendor-moonshot',
    name: 'Moonshot Kimi',
    group: 'popular',
    apiUrl: 'https://api.moonshot.cn/v1',
    hostedApiUrl: 'https://api.moonshot.cn/v1',
    apiFormat: '',
    providerType: 'custom',
  },
  {
    id: 'vendor-volcengine',
    name: '火山方舟 豆包',
    i18nKey: 'set.vendorVolcengine',
    group: 'popular',
    apiUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    hostedApiUrl: 'https://ark.cn-beijing.volces.com/api/v3',
    apiFormat: '',
    providerType: 'custom',
  },
  {
    id: 'vendor-xai',
    name: 'xAI Grok',
    group: 'popular',
    apiUrl: 'https://api.x.ai/v1',
    hostedApiUrl: 'https://api.x.ai/v1',
    apiFormat: '',
    providerType: 'custom',
  },
  {
    id: 'vendor-mistral',
    name: 'Mistral',
    group: 'popular',
    apiUrl: 'https://api.mistral.ai/v1',
    hostedApiUrl: 'https://api.mistral.ai/v1',
    apiFormat: '',
    providerType: 'custom',
  },
  {
    id: 'vendor-openrouter',
    name: 'OpenRouter',
    group: 'gateways',
    apiUrl: 'https://openrouter.ai/api/v1',
    hostedApiUrl: 'https://openrouter.ai/api/v1',
    apiFormat: '',
    providerType: 'custom',
  },
  {
    id: 'vendor-siliconflow',
    name: 'SiliconFlow',
    group: 'gateways',
    apiUrl: 'https://api.siliconflow.cn/v1',
    hostedApiUrl: 'https://api.siliconflow.cn/v1',
    apiFormat: '',
    providerType: 'custom',
  },
  {
    id: 'vendor-groq',
    name: 'Groq',
    group: 'gateways',
    apiUrl: 'https://api.groq.com/openai/v1',
    hostedApiUrl: 'https://api.groq.com/openai/v1',
    apiFormat: '',
    providerType: 'custom',
  },
  {
    id: 'vendor-ollama',
    name: 'Ollama (本机)',
    i18nKey: 'set.vendorOllama',
    group: 'local',
    apiUrl: 'http://localhost:11434/v1',
    hostedApiUrl: 'http://localhost:11434',
    apiFormat: '',
    providerType: 'ollama',
  },
  {
    id: 'vendor-lmstudio',
    name: 'LM Studio (本机)',
    i18nKey: 'set.vendorLmStudio',
    group: 'local',
    apiUrl: 'http://localhost:1234/v1',
    hostedApiUrl: 'http://localhost:1234/v1',
    apiFormat: '',
    providerType: 'custom',
  },
];

export const getPresetById = (id: string): ProviderPreset | undefined =>
  PROVIDER_PRESETS.find((p) => p.id === id);
