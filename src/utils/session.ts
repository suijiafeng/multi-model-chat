const SESSION_KEY = 'auth_session';
const EXPIRED_FLAG = 'session_expired';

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
