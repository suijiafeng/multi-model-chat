import i18n from '../locales/i18n';
import request from './config';
import { WEBUI_API_BASE_URL, USE_LOCAL_DATA } from '../constants';
import { parseJson, readStorage, removeStorage, writeStorage } from '../utils/storage';
import { isStoredSessionUser, type StoredSessionUser } from '../types';

const SESSION_KEY = 'auth_session';
const LOCAL_PROFILE_KEY = 'local_workspace_profile';

export const getLocalWorkspaceProfile = (): StoredSessionUser => {
  const parsed = parseJson(readStorage(LOCAL_PROFILE_KEY));
  if (isStoredSessionUser(parsed)) {
    return {
      id: parsed.id || 'local',
      name: parsed.name || i18n.t('defaultUser'),
      email: parsed.email || '',
      profile_image_url: parsed.profile_image_url || '',
    };
  }
  return {
    id: 'local',
    name: i18n.t('defaultUser'),
    email: '',
    profile_image_url: '',
  };
};

export interface SignUpPayload {
  name: string;
  email: string;
  password: string;
  profile_image_url?: string;
}

export interface SignInPayload {
  email: string;
  password: string;
}

export const getSession = (): StoredSessionUser | null => {
  const parsed = parseJson(readStorage(SESSION_KEY));
  return isStoredSessionUser(parsed) ? parsed : null;
};

export interface AuthConfig {
  allowSignup: boolean;
}

export const getAuthConfig = async (): Promise<AuthConfig> => {
  const res = await request.get<AuthConfig>(`${WEBUI_API_BASE_URL}/auths/config`);
  return { allowSignup: res.data?.allowSignup === true };
};

export const isServerSignedIn = (): boolean =>
  !USE_LOCAL_DATA && Boolean(getSession()?.id);

const saveSession = (user: StoredSessionUser): StoredSessionUser => {
  const session: StoredSessionUser = {
    id: user.id,
    name: user.name,
    email: user.email,
    profile_image_url: user.profile_image_url,
  };
  writeStorage(SESSION_KEY, JSON.stringify(session));
  return session;
};

export const userSignUp = async ({
  name,
  email,
  password,
  profile_image_url = '',
}: SignUpPayload): Promise<StoredSessionUser> => {
  const res = await request.post<StoredSessionUser>(`${WEBUI_API_BASE_URL}/auths/signup`, {
    name,
    email,
    password,
    profile_image_url,
  });
  return saveSession(res.data);
};

export const userSignIn = async ({ email, password }: SignInPayload): Promise<StoredSessionUser> => {
  const res = await request.post<StoredSessionUser>(`${WEBUI_API_BASE_URL}/auths/signin`, { email, password });
  return saveSession(res.data);
};

export interface ChangePasswordPayload {
  currentPassword: string;
  newPassword: string;
}

export const changePassword = async ({
  currentPassword,
  newPassword,
}: ChangePasswordPayload): Promise<{ ok: boolean; revokedSessions: number }> => {
  const res = await request.post<{ ok: boolean; revokedSessions: number }>(
    `${WEBUI_API_BASE_URL}/auths/password`,
    { currentPassword, newPassword }
  );
  return res.data;
};

export const updateProfileName = async (name: string): Promise<string> => {
  const trimmed = (name || '').trim();
  if (!trimmed) throw new Error('用户名不能为空');

  if (USE_LOCAL_DATA) {
    const localProfile = getLocalWorkspaceProfile();
    writeStorage(LOCAL_PROFILE_KEY, JSON.stringify({ ...localProfile, name: trimmed }));
    return trimmed;
  }

  await request.patch(`${WEBUI_API_BASE_URL}/auths/me`, { name: trimmed });

  const session = getSession();
  if (session) {
    writeStorage(SESSION_KEY, JSON.stringify({ ...session, name: trimmed }));
  }
  return trimmed;
};

export const userSignOut = async (): Promise<void> => {
  if (!USE_LOCAL_DATA) {
    request.post(`${WEBUI_API_BASE_URL}/auths/signout`).catch(() => {});
  }

  removeStorage(SESSION_KEY);
};
