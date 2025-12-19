import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { getSession } from '../apis/auths';
import { userStore } from '../store';
import { isDemoMode } from '../store/llmConfig';
import { handleSessionExpired } from '../utils/session';
import { WEBUI_API_BASE_URL, GUEST_ACCOUNT } from '../constants';
import request from '../apis/config';
export * from './useChat';
export * from './useNetworkStatus';

export const useLanguage = () => {
  const { t, i18n } = useTranslation();

  const changeLanguage = (lng) => {
    i18n.changeLanguage(lng);
    localStorage.setItem('appLanguage', lng);
  };

  return {
    t,
    language: i18n.language,
    changeLanguage,
  };
};

// ──────────────────────────────────────────────
// useAuth：读取本地 session 校验登录状态
// ──────────────────────────────────────────────

// 登录校验只是同步读 localStorage，因此在 useState 初始化器里一次算完。
// 之前放在 effect 里异步设置，首帧必定先渲染全屏加载动画、下一帧才换成页面，
// 刷新时正文文字（如欢迎语）会"跳"出来。
const resolveAuthState = () => {
  // Demo 快捷模式：展示身份用 GUEST_ACCOUNT，与需要登录的默认演示账号
  // （demo@aichat.local）是刻意分开的两个身份，数据不互通
  if (localStorage.getItem('demo_mode') === 'true') {
    userStore.setUser({
      email: GUEST_ACCOUNT.email,
      // 演示模式支持改昵称（存 localStorage），恢复时优先取用户改过的名字
      name: localStorage.getItem('demo_name') || GUEST_ACCOUNT.name,
      profile_image_url: '',
    });
    return true;
  }
  // 本地 session 校验
  const session = getSession();
  // 已废弃的旧版内置本地演示账号：退出登录态回到入口页，IndexedDB 存量会话保留供导出/迁移
  if (session?.id === 'demo-user-fixed-id') {
    localStorage.removeItem('auth_session');
    return false;
  }
  if (session?.id) {
    userStore.setUser(session);
    return true;
  }
  return false;
};

export const useAuth = () => {
  const [isLoggedIn] = useState(resolveAuthState);

  useEffect(() => {
    // 主动校验后端会话是否仍有效，纠正"localStorage 还在、cookie 已失效"的假登录。
    // 三重守卫缺一不可：
    //  - !isDemoMode()：静态构建(USE_LOCAL_DATA)或免登录体验(demo_mode)没有后端会话，不探测
    //  - getSession()?.id：本地本来就没登录态时无需校验（未登录本就会被路由挡去入口页）
    // 401 之外的错误（网络抖动、服务暂不可用）不动登录态，避免误伤。
    if (!isDemoMode() && getSession()?.id) {
      request.get(`${WEBUI_API_BASE_URL}/auths/me`).catch((error) => {
        if (error.response?.status === 401) handleSessionExpired();
      });
    }
  }, []);

  return { isLoggedIn };
};
