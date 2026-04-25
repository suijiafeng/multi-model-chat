import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

// https://vitejs.dev/config/
export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiProxyTarget = env.VITE_API_PROXY_TARGET || 'http://localhost:3000';

  return {
    plugins: [react()],
    server: {
      proxy: {
        '/api': {
          target: apiProxyTarget,
          // 保留浏览器原始 Host，使后端同源校验在 localhost / 127.0.0.1 / 任意开发端口下均能通过
          changeOrigin: false,
          timeout: 300_000,
          proxyTimeout: 300_000,
        },
      },
    },
  };
});
