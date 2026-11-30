import { defineConfig } from 'vitest/config';

// Each scenario copies the fixture and runs the built CLI on it, which runs the runner.
export default defineConfig({ test: { include: ['src/**/*.test.ts'], testTimeout: 300_000, hookTimeout: 300_000 } });
