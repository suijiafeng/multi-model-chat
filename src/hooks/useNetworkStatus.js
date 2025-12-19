import { useEffect, useRef, useState } from 'react';

const RECONNECTED_BANNER_MS = 3000;

/**
 * 监听浏览器在线/离线状态。
 * - isOnline: 当前是否在线（SSR/测试环境默认 true）
 * - justReconnected: 从离线恢复在线后的短暂提示窗口（3 秒）
 */
export const useNetworkStatus = () => {
  const [isOnline, setIsOnline] = useState(() =>
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [justReconnected, setJustReconnected] = useState(false);
  const timerRef = useRef(null);
  const wasOfflineRef = useRef(!isOnline);

  useEffect(() => {
    const clearTimer = () => {
      if (timerRef.current) {
        clearTimeout(timerRef.current);
        timerRef.current = null;
      }
    };

    const handleOnline = () => {
      setIsOnline(true);
      if (wasOfflineRef.current) {
        wasOfflineRef.current = false;
        setJustReconnected(true);
        clearTimer();
        timerRef.current = setTimeout(() => {
          setJustReconnected(false);
          timerRef.current = null;
        }, RECONNECTED_BANNER_MS);
      }
    };

    const handleOffline = () => {
      wasOfflineRef.current = true;
      setIsOnline(false);
      setJustReconnected(false);
      clearTimer();
    };

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    return () => {
      clearTimer();
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
    };
  }, []);

  return { isOnline, justReconnected };
};
