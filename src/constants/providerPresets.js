// 常用模型服务商预设库（均为 OpenAI 兼容协议 /chat/completions）。
//
// 只内置基本不会变的信息：接口地址 + 少量兜底模型名。
// 真实模型列表以「填好地址/密钥后自动请求 {base}/models」为准，避免预设过时；
// fallbackModels 仅在自动拉取失败（如平台限制浏览器跨域）时作为占位提示。
//
// docs 字段是各家「获取 API Key」的入口，设置弹窗里展示为帮助链接。

export const PROVIDER_PRESETS = [
  {
    id: 'openai',
    name: 'OpenAI',
    apiUrl: 'https://api.openai.com/v1',
    fallbackModels: ['gpt-5', 'gpt-5-mini'],
    docs: 'https://platform.openai.com/api-keys',
  },
  {
    id: 'anthropic',
    name: 'Anthropic (Claude)',
    apiUrl: 'https://api.anthropic.com/v1',
    apiFormat: 'anthropic',
    fallbackModels: ['claude-sonnet-4-5', 'claude-opus-4-5', 'claude-haiku-4-5'],
    docs: 'https://console.anthropic.com/settings/keys',
  },
  {
    id: 'gemini',
    name: 'Google Gemini',
    apiUrl: 'https://generativelanguage.googleapis.com/v1beta/openai',
    fallbackModels: ['gemini-2.5-flash', 'gemini-2.5-pro'],
    docs: 'https://aistudio.google.com/apikey',
  },
  {
    id: 'deepseek',
    name: 'DeepSeek',
    apiUrl: 'https://api.deepseek.com/v1',
    fallbackModels: ['deepseek-chat', 'deepseek-reasoner'],
    docs: 'https://platform.deepseek.com/api_keys',
  },
  {
    id: 'qwen',
    name: '通义千问',
    apiUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1',
    fallbackModels: ['qwen-plus', 'qwen-max'],
    docs: 'https://bailian.console.aliyun.com/?apiKey=1',
  },
  {
    id: 'moonshot',
    name: 'Moonshot (Kimi)',
    apiUrl: 'https://api.moonshot.cn/v1',
    fallbackModels: ['kimi-k2-thinking', 'kimi-k2-0905-preview'],
    docs: 'https://platform.moonshot.cn/console/api-keys',
  },
  {
    id: 'zhipu',
    name: '智谱 AI',
    apiUrl: 'https://open.bigmodel.cn/api/paas/v4',
    fallbackModels: ['glm-4.6', 'glm-4.5-air'],
    docs: 'https://open.bigmodel.cn/usercenter/apikeys',
  },
  {
    id: 'siliconflow',
    name: '硅基流动',
    apiUrl: 'https://api.siliconflow.cn/v1',
    fallbackModels: ['deepseek-ai/DeepSeek-R1', 'deepseek-ai/DeepSeek-V3.1'],
    docs: 'https://cloud.siliconflow.cn/account/ak',
  },
  {
    id: 'openrouter',
    name: 'OpenRouter',
    apiUrl: 'https://openrouter.ai/api/v1',
    fallbackModels: ['openai/gpt-5', 'anthropic/claude-sonnet-latest'],
    docs: 'https://openrouter.ai/keys',
  },
  {
    id: 'xai',
    name: 'xAI (Grok)',
    apiUrl: 'https://api.x.ai/v1',
    fallbackModels: ['grok-4'],
    docs: 'https://console.x.ai/',
  },
  {
    id: 'groq',
    name: 'Groq',
    apiUrl: 'https://api.groq.com/openai/v1',
    fallbackModels: [],
    docs: 'https://console.groq.com/keys',
  },
  {
    id: 'ollama-local',
    name: 'Ollama 本地',
    apiUrl: 'http://localhost:11434/v1',
    fallbackModels: ['qwen3:latest', 'llama3.3:latest'],
    docs: 'https://ollama.com/download',
  },
  {
    id: 'lmstudio',
    name: 'LM Studio',
    apiUrl: 'http://localhost:1234/v1',
    fallbackModels: [],
    docs: 'https://lmstudio.ai/',
  },
];

export const getPresetById = (id) => PROVIDER_PRESETS.find((p) => p.id === id);
