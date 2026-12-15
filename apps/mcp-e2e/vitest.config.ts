import { defineConfig } from 'vitest/config';

// The stdio tests start built server processes and the App tests drive Chromium.
export default defineConfig({
  test: {
    include: ['src/**/*.e2e.test.ts'],
    testTimeout: 60_000,
  },
});
