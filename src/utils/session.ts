import { isStoredAuthSessionLike } from '../types';
import { parseJson, readStorage } from './storage';

const SESSION_KEY = 'auth_session';
const EXPIRED_FLAG = 'session_expired';
export const GUEST_USER_ID = 'guest-user-fixed-id';

export const isGuestMode = (): boolean => readStorage('demo_mode') === 'true';

export const readServerAuthUserId = (): string | null => {
  if (isGuestMode()) return null;
  const parsed = parseJson(readStorage(SESSION_KEY));
  return isStoredAuthSessionLike(parsed) ? parsed.id : null;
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
