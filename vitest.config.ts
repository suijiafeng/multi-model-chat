import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // 仅跑前端单测；server/ 使用 node --test
    include: ['src/**/*.test.{ts,tsx}'],
    environment: 'node',
  },
});
