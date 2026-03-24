import { useState, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { getSession } from '../apis/auths';
import { userStore } from '../store';
import { isDemoMode } from '../store/llmConfig';
import { handleSessionExpired } from '../utils/session';
import { readStorage, writeStorage } from '../utils/storage';
import { WEBUI_API_BASE_URL, GUEST_ACCOUNT } from '../constants';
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
  if (readStorage('demo_mode') === 'true') {
    userStore.setUser({
      email: GUEST_ACCOUNT.email,
      name: readStorage('demo_name') || GUEST_ACCOUNT.name,
      profile_image_url: '',
    });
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
    if (!isDemoMode() && getSession()?.id) {
      request.get(`${WEBUI_API_BASE_URL}/auths/me`).catch((error: unknown) => {
        if (getErrorStatus(error) === 401) handleSessionExpired();
      });
    }
  }, []);

  return { isLoggedIn };
};
