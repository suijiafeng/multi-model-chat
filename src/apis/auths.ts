import request from './config';
import { WEBUI_API_BASE_URL, USE_LOCAL_DATA } from '../constants';
import { isGuestMode } from '../utils/session';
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
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isStoredSessionUser(parsed) ? parsed : null;
  } catch {
    return null;
  }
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
  try {
    localStorage.setItem(SESSION_KEY, JSON.stringify(session));
  } catch {
    // Ignore storage quota/privacy restrictions after auth succeeds.
  }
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
    try {
      localStorage.setItem('demo_name', trimmed);
    } catch {
      // Ignore storage restrictions.
    }
    return trimmed;
  }

  const session = getSession();
  if (session) {
    try {
      localStorage.setItem(SESSION_KEY, JSON.stringify({ ...session, name: trimmed }));
    } catch {
      // Ignore storage restrictions.
    }
  }
  return trimmed;
};

export const userSignOut = async (): Promise<void> => {
  if (isGuestSession()) {
    try {
      localStorage.removeItem('demo_mode');
    } catch {
      // Ignore storage restrictions.
    }
    return;
  }

  if (!USE_LOCAL_DATA) {
    request.post(`${WEBUI_API_BASE_URL}/auths/signout`).catch(() => {});
  }

  try {
    localStorage.removeItem(SESSION_KEY);
  } catch {
    // Ignore storage restrictions.
  }
};
