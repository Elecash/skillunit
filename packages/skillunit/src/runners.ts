/**
 * The runners SkillUnit has an entry for: what `init` looks for, what the skill for agents and the
 * docs name, and what `apps/runners-e2e` and `apps/tinyfetch-e2e` run in CI. A runner is named in
 * public only if it is here.
 */
export interface Runner {
  /** Its name in a sentence. */
  name: string;
  /** Its entry: `skillunit/<entry>`. */
  entry: string;
  /** The packages that say a project uses it, in its `devDependencies`. `node:test` has none. */
  packages: readonly string[];
  /** `proof.run` on its test file, as CI runs it. */
  run: (file: string) => string;
  /** The test file of the example of `run`, where the runner looks for one. */
  file: string;
  /** Its entry counts assertions: a body that makes none fails its test. */
  counts: boolean;
}

export const RUNNERS: readonly Runner[] = [
  // Vitest takes a part of the file's name.
  { name: 'Vitest', entry: 'vitest', packages: ['vitest'], run: (f) => `npx vitest run ${f}`, file: 'skill.test', counts: true },
  { name: '`node:test`', entry: 'node-test', packages: [], run: (f) => `node --test ${f}`, file: 'skill.test.js', counts: false },
  { name: 'Jest', entry: 'jest', packages: ['jest', '@jest/globals'], run: (f) => `NODE_OPTIONS=--experimental-vm-modules npx jest ${f}`, file: 'skill.test.js', counts: true },
  { name: 'Mocha', entry: 'mocha', packages: ['mocha'], run: (f) => `npx mocha ${f}`, file: 'test/skill.test.js', counts: false },
  { name: 'Jasmine', entry: 'jasmine', packages: ['jasmine'], run: (f) => `npx jasmine ${f}`, file: 'spec/skill.test.js', counts: false },
  { name: 'Bun', entry: 'bun', packages: ['@types/bun', 'bun-types'], run: (f) => `bun test ./${f}`, file: 'skill.test.js', counts: false },
  { name: 'Playwright Test', entry: 'playwright', packages: ['@playwright/test'], run: (f) => `npx playwright test ${f}`, file: 'skill.test.js', counts: false },
  { name: 'Cypress', entry: 'cypress', packages: ['cypress'], run: (f) => `npx cypress run --spec ${f}`, file: 'cypress/e2e/skill.cy.js', counts: true },
];

/** The runners a project uses, from the `devDependencies` of its `package.json`. */
export function runnersOf(devDependencies: Record<string, unknown>): Runner[] {
  return RUNNERS.filter((r) => r.packages.some((name) => name in devDependencies));
}
