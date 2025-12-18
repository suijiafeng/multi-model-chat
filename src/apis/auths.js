import request from './config';
import { WEBUI_API_BASE_URL, USE_LOCAL_DATA } from '../constants';

const SESSION_KEY = 'auth_session';

// ──────────────────────────────────────────────
// Session helpers
// ──────────────────────────────────────────────

export const getSession = () => {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
};

export const isGuestSession = () =>
  typeof localStorage !== 'undefined' && localStorage.getItem('demo_mode') === 'true';

export const isServerSignedIn = () =>
  !USE_LOCAL_DATA && !isGuestSession() && Boolean(getSession()?.id);

const saveSession = (user) => {
  // 只存非敏感字段
  const session = {
    id: user.id,
    name: user.name,
    email: user.email,
    profile_image_url: user.profile_image_url,
  };
  localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  return session;
};

// ──────────────────────────────────────────────
// 自托管服务器注册 / 登录
// ──────────────────────────────────────────────

export const userSignUp = async ({ name, email, password, profile_image_url = '' }) => {
  const res = await request.post(`${WEBUI_API_BASE_URL}/auths/signup`, {
    name,
    email,
    password,
    profile_image_url,
  });
  return saveSession(res.data);
};

export const userSignIn = async ({ email, password }) => {
  const res = await request.post(`${WEBUI_API_BASE_URL}/auths/signin`, { email, password });
  return saveSession(res.data);
};

// ──────────────────────────────────────────────
// 个人资料
// ──────────────────────────────────────────────

// 更新昵称展示：
// - 免登录体验（demo_mode）：写 localStorage 的 demo_name，重新进入后继续沿用；
// - 服务器账号：仅更新本地 session 展示（服务端未提供改名接口）。
export const updateProfileName = async (name) => {
  const trimmed = (name || '').trim();
  if (!trimmed) throw new Error('用户名不能为空');

  if (isGuestSession()) {
    localStorage.setItem('demo_name', trimmed);
    return trimmed;
  }

  const session = getSession();
  if (session) {
    localStorage.setItem(SESSION_KEY, JSON.stringify({ ...session, name: trimmed }));
  }
  return trimmed;
};

// ──────────────────────────────────────────────
// 注销 / 退出当前身份
// ──────────────────────────────────────────────

export const userSignOut = async () => {
  // 免登录体验仅退出访客身份回到入口页，保留本机聊天记录、模型配置与昵称，
  // 便于下次免登录续用或登录自托管服务器后迁移。
  if (isGuestSession()) {
    localStorage.removeItem('demo_mode');
    return;
  }

  // 服务器账号退出时同步销毁服务端 httpOnly session cookie
  if (!USE_LOCAL_DATA) {
    request.post(`${WEBUI_API_BASE_URL}/auths/signout`).catch(() => {});
  }

  localStorage.removeItem(SESSION_KEY);
};
