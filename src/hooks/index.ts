import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { getLocalWorkspaceProfile, getSession } from '../apis/auths';
import { userStore } from '../store';
import { handleSessionExpired } from '../utils/session';
import { writeStorage } from '../utils/storage';
import { USE_LOCAL_DATA, WEBUI_API_BASE_URL } from '../constants';
import request from '../apis/config';
import { getErrorStatus } from '../types';

export * from './useChat';
export * from './useNetworkStatus';

export const useLanguage = () => {
  const { t, i18n } = useTranslation();

  const changeLanguage = (lng: string) => {
    void i18n.changeLanguage(lng);
    writeStorage('appLanguage', lng);
  };

  return {
    t,
    language: i18n.language,
    changeLanguage,
  };
};

const resolveAuthState = (): boolean => {
  if (USE_LOCAL_DATA) {
    userStore.setUser(getLocalWorkspaceProfile());
    return true;
  }
  const session = getSession();
  if (session?.id) {
    userStore.setUser(session);
    return true;
  }
  return false;
};

export const useAuth = () => {
  const [isLoggedIn] = useState(resolveAuthState);

  useEffect(() => {
    if (!USE_LOCAL_DATA && getSession()?.id) {
      request.get(`${WEBUI_API_BASE_URL}/auths/me`).catch((error: unknown) => {
        if (getErrorStatus(error) === 401) handleSessionExpired();
      });
    }
  }, []);

  return { isLoggedIn };
};
