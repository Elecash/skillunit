import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  resolve: {
    // The tests of the skill import SkillUnit by its name, as a project does; this is its source.
    alias: {
      'skillunit/vitest': fileURLToPath(new URL('./src/vitest.ts', import.meta.url)),
      'skillunit/unit': fileURLToPath(new URL('./src/unit/index.ts', import.meta.url)),
      'skillunit/typescript': fileURLToPath(new URL('./src/typescript.ts', import.meta.url)),
    },
  },
  test: {
    include: ['src/**/*.test.ts'],
    testTimeout: 30_000,
  },
});
