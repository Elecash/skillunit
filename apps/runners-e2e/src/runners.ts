import { RUNNERS } from '../../../packages/skillunit/dist/runners.js';

/** A runner, and what it changes in the fixture: its entry, the name of its test file and `proof.run`. */
export interface Runner {
  name: string;
  /** The entry: `skillunit/<entry>`. */
  entry: string;
  /** The test file, in the project. */
  test: string;
  /** `proof.run` on that file. */
  run: (file: string) => string;
  /** Its assertions, for a runner whose assertions are counted or that has no `node:assert`: its test file asserts with them. */
  asserts?: Asserts;
  /** Its assertions are counted: a body that makes none fails its unit. */
  counts: boolean;
  /** A line at the top of the files that use the runner's own functions. */
  globals?: string;
  /** More files of the project, by path. */
  files?: Record<string, string>;
  /** What the runner needs on the machine that npm does not install with the workspace. */
  needs?: 'bun' | 'cypress';
}

export interface Asserts {
  /** The line that imports them; empty when they are globals. */
  import: string;
  equal: (actual: string, expected: string) => string;
}

const vitestExpect: Asserts = { import: "import { expect } from 'vitest';", equal: (a, b) => `expect(${a}).toBe(${b});` };
const jestExpect: Asserts = { import: "import { expect } from '@jest/globals';", equal: (a, b) => `expect(${a}).toBe(${b});` };
const chaiExpect: Asserts = { import: '', equal: (a, b) => `expect(${a}).to.equal(${b});` };

const CYPRESS_CONFIG = `import { defineConfig } from 'cypress';
import { skillunit } from 'skillunit/cypress/plugin';

export default defineConfig({
  video: false,
  screenshotOnRunFailure: false,
  defaultCommandTimeout: 1000,
  e2e: {
    supportFile: false,
    setupNodeEvents(on, config) {
      skillunit(on, config);
    },
  },
});
`;

/** What the fixture needs for each runner, besides what SkillUnit's own list of runners says. */
const more: Record<string, Pick<Runner, 'asserts' | 'globals' | 'files' | 'needs'>> = {
  vitest: { asserts: vitestExpect, globals: vitestExpect.import },
  jest: { asserts: jestExpect, globals: jestExpect.import },
  bun: { globals: "import { expect } from 'bun:test';", needs: 'bun' },
  playwright: { globals: "import { expect, test } from '@playwright/test';" },
  cypress: { asserts: chaiExpect, files: { 'cypress.config.js': CYPRESS_CONFIG }, needs: 'cypress' },
};

/** Every runner SkillUnit has an entry for: one added to its list runs here. */
export const runners: Runner[] = RUNNERS.map(({ name, entry, run, file, counts }) => ({ name, entry, run, test: file.endsWith('.js') ? file : `${file}.js`, counts, ...more[entry] }));

/** The runner's file called `name`, next to its test file: `entry` is `spec/entry.test.js` in Jasmine. */
export const fileOf = (runner: Runner, name: string) => runner.test.replace('skill.', `${name}.`);
