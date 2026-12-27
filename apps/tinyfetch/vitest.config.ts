import { defineConfig } from 'vitest/config';

// `skillunit check` runs these tests through `run` and reads the units they leave in
// `tmp/skill-units`. It empties that folder before the run.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts'],
  },
});
