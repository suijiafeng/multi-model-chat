// 协议级服务商预设：仅保留需长期支持的 3 种协议起点，不再内置第三方厂商快捷列表。
// 任意符合 OpenAI 兼容协议的服务商（DeepSeek、通义、Kimi、OpenRouter 等）均可直接填入 Base URL 接入。

export const PROVIDER_PRESETS = [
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

export const getPresetById = (id) => PROVIDER_PRESETS.find((p) => p.id === id);
