import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    // Only run frontend unit tests; server/ tests use Node's built-in test runner (npm run test:server).
    include: ['src/**/*.test.{js,jsx,ts,tsx}'],
    environment: 'node',
  },
});
