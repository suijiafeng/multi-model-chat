import { isStoredAuthSessionLike } from '../types';

const SESSION_KEY = 'auth_session';
const EXPIRED_FLAG = 'session_expired';
export const GUEST_USER_ID = 'guest-user-fixed-id';

export const isGuestMode = (): boolean =>
  typeof localStorage !== 'undefined' && localStorage.getItem('demo_mode') === 'true';

/** Return the active server auth user id, or null when signed out, in guest mode, or corrupt. */
export const readServerAuthUserId = (): string | null => {
  if (typeof localStorage === 'undefined' || isGuestMode()) return null;
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    return isStoredAuthSessionLike(parsed) ? parsed.id : null;
  } catch {
    return null;
  }
};

export const handleSessionExpired = (): void => {
  if (typeof window === 'undefined') return;
  const hadSession = localStorage.getItem(SESSION_KEY);
  localStorage.removeItem(SESSION_KEY);
  localStorage.removeItem('demo_mode');
  if (hadSession && !window.location.hash.startsWith('#/login')) {
    sessionStorage.setItem(EXPIRED_FLAG, '1');
    window.location.replace(`${window.location.pathname}${window.location.search}#/login`);
  }
};

export const consumeExpiredFlag = (): boolean => {
  if (typeof window === 'undefined') return false;
  const expired = sessionStorage.getItem(EXPIRED_FLAG) === '1';
  if (expired) sessionStorage.removeItem(EXPIRED_FLAG);
  return expired;
};
