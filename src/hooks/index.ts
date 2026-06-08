import { useState, useEffect, useLayoutEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { getLocalWorkspaceProfile, getSession } from '../apis/auths';
import { userStore } from '../store';
import { handleSessionExpired } from '../utils/session';
import { writeStorage } from '../utils/storage';
import { USE_LOCAL_DATA, WEBUI_API_BASE_URL } from '../constants';
import request from '../apis/config';
import { getErrorStatus, type StoredSessionUser } from '../types';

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

const readInitialAuthUser = (): StoredSessionUser | null => {
  if (USE_LOCAL_DATA) return getLocalWorkspaceProfile();
  const session = getSession();
  return session?.id ? session : null;
};

export const useAuth = () => {
  const [initialUser] = useState(readInitialAuthUser);
  const isLoggedIn = Boolean(initialUser);

  useLayoutEffect(() => {
    if (!initialUser) return;
    const current = userStore.userProfile;
    if (
      current?.id !== initialUser.id ||
      current?.name !== initialUser.name ||
      current?.email !== initialUser.email ||
      current?.profile_image_url !== initialUser.profile_image_url
    ) {
      userStore.setUser(initialUser);
    }
  }, [initialUser]);

  useEffect(() => {
    if (!USE_LOCAL_DATA && getSession()?.id) {
      request.get(`${WEBUI_API_BASE_URL}/auths/me`).catch((error: unknown) => {
        if (getErrorStatus(error) === 401) handleSessionExpired();
      });
    }
  }, []);

  return { isLoggedIn };
};
