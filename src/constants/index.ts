// Data source switch: defaults to false (self-hosted server mode); true = static frontend-only build.
export const USE_LOCAL_DATA =
  import.meta.env.VITE_USE_LOCAL_DATA !== undefined
    ? import.meta.env.VITE_USE_LOCAL_DATA === 'true'
    : false;

const isBrowser = typeof window !== 'undefined';
const isDev =
  isBrowser && (window.location.hostname === 'localhost' || window.location.port === '3000');

export const APP_NAME: string = import.meta.env.VITE_APP_NAME || 'Loftroom';

export const WEBUI_BASE_URL: string =
  import.meta.env.VITE_WEBUI_BASE_URL !== undefined
    ? import.meta.env.VITE_WEBUI_BASE_URL
    : isBrowser && isDev
    ? `http://${window.location.hostname}:3000`
    : '';

export const WEBUI_API_BASE_URL = `${WEBUI_BASE_URL}/api/v1`;

export const GUEST_ACCOUNT = {
  email: 'guest@loftroom.local',
  name: '周衡',
} as const;

export const DEFAULT_LLM_PROVIDER: string = import.meta.env.VITE_DEFAULT_LLM_PROVIDER || 'demo';
export const DEFAULT_LLM_MODEL: string = import.meta.env.VITE_DEFAULT_LLM_MODEL || 'gpt-5-mini';
