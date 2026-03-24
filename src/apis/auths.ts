import request from './config';
import { WEBUI_API_BASE_URL, USE_LOCAL_DATA } from '../constants';
import { isGuestMode } from '../utils/session';
import { parseJson, readStorage, removeStorage, writeStorage } from '../utils/storage';
import { isStoredSessionUser, type StoredSessionUser } from '../types';

const SESSION_KEY = 'auth_session';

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

export const isGuestSession = isGuestMode;

export const isServerSignedIn = (): boolean =>
  !USE_LOCAL_DATA && !isGuestSession() && Boolean(getSession()?.id);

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

export const updateProfileName = async (name: string): Promise<string> => {
  const trimmed = (name || '').trim();
  if (!trimmed) throw new Error('用户名不能为空');

  if (isGuestSession()) {
    writeStorage('demo_name', trimmed);
    return trimmed;
  }

  const session = getSession();
  if (session) {
    writeStorage(SESSION_KEY, JSON.stringify({ ...session, name: trimmed }));
  }
  return trimmed;
};

export const userSignOut = async (): Promise<void> => {
  if (isGuestSession()) {
    removeStorage('demo_mode');
    return;
  }

  if (!USE_LOCAL_DATA) {
    request.post(`${WEBUI_API_BASE_URL}/auths/signout`).catch(() => {});
  }

  removeStorage(SESSION_KEY);
};
