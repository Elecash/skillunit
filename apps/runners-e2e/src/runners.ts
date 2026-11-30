/** The runners, and what each one changes in the fixture: its entry, the name of its test file and `proof.run`. */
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
  counts?: boolean;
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

export const runners: Runner[] = [
  { name: 'node:test', entry: 'node-test', test: 'skill.test.js', run: (f) => `node --test ${f}` },
  { name: 'Jest (ESM)', entry: 'jest', test: 'skill.test.js', run: (f) => `NODE_OPTIONS=--experimental-vm-modules npx jest ${f}`, asserts: jestExpect, counts: true, globals: jestExpect.import },
  { name: 'Mocha', entry: 'mocha', test: 'test/skill.test.js', run: (f) => `npx mocha ${f}` },
  { name: 'Jasmine', entry: 'jasmine', test: 'spec/skill.test.js', run: (f) => `npx jasmine ${f}` },
  { name: 'Bun', entry: 'bun', test: 'skill.test.js', run: (f) => `bun test ./${f}`, globals: "import { expect } from 'bun:test';", needs: 'bun' },
  { name: 'Playwright Test', entry: 'playwright', test: 'skill.test.js', run: (f) => `npx playwright test ${f}`, globals: "import { expect, test } from '@playwright/test';" },
  { name: 'Cypress', entry: 'cypress', test: 'cypress/e2e/skill.cy.js', run: (f) => `npx cypress run --spec ${f}`, asserts: chaiExpect, counts: true, files: { 'cypress.config.js': CYPRESS_CONFIG }, needs: 'cypress' },
];

/** The runner's file called `name`, next to its test file: `entry` is `spec/entry.test.js` in Jasmine. */
export const fileOf = (runner: Runner, name: string) => runner.test.replace('skill.', `${name}.`);
