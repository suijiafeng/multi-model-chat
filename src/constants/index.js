
// ──────────────────────────────────────────────
// 数据来源开关：支持通过环境变量配置，默认为 false（全栈自托管模式）
// false = 真实后端接口（需启动 server/）；true = 仅用于纯静态前端部署
// ──────────────────────────────────────────────
export const USE_LOCAL_DATA = import.meta.env.VITE_USE_LOCAL_DATA !== undefined
  ? import.meta.env.VITE_USE_LOCAL_DATA === 'true'
  : false;

// 使用 window 对象来检测是否在浏览器环境中
const isBrowser = typeof window !== 'undefined';

// 假设开发环境使用特定的主机名或端口，你可以根据实际情况调整这个逻辑
const isDev = isBrowser && (window.location.hostname === 'localhost' || window.location.port === '3000');

export const APP_NAME = import.meta.env.VITE_APP_NAME || 'AI Chat';

export const WEBUI_BASE_URL = import.meta.env.VITE_WEBUI_BASE_URL !== undefined
  ? import.meta.env.VITE_WEBUI_BASE_URL
  : (isBrowser && isDev ? `http://${window.location.hostname}:3000` : '');

export const WEBUI_API_BASE_URL = `${WEBUI_BASE_URL}/api/v1`;

export const OLLAMA_API_BASE_URL = `${WEBUI_BASE_URL}/ollama`;

// 免登录体验：点击即用，不需要输入邮箱密码，聊天记录与本机配置持久保留在当前浏览器中；
// 登录自托管服务器后可启用跨设备同步。
export const GUEST_ACCOUNT = {
  email: 'guest@aichat.local',
  name: '周衡',
};

export const DEFAULT_LLM_PROVIDER = import.meta.env.VITE_DEFAULT_LLM_PROVIDER || 'demo';
export const DEFAULT_LLM_MODEL = import.meta.env.VITE_DEFAULT_LLM_MODEL || 'gpt-5-mini';
