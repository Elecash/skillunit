/**
 * `import { unit, ask, setup } from 'skillunit/playwright'`: each unit, question and file of the
 * skill is a test of Playwright Test. The body's second argument is `testInfo`; it gets no fixture,
 * so no `page`. What follows the body in `unit()` is the details of the test, such as
 * `{ tag: '@skill' }`. Playwright's `expect` does not say how many assertions a test made, so a body
 * that asserts nothing passes.
 */
import { test as it, type TestInfo } from '@playwright/test';
import { createUnit, ownFile, runSteps, SKIPPED } from './unit/create.js';
import { removeUnit, writeUnit } from './unit/write.js';

ownFile(import.meta.url);

export const { unit, ask, setup } = createUnit<TestInfo>(it as never, {
  write: writeUnit,
  remove: removeUnit,
  // Playwright takes the details of a test before its function, whose first parameter must be a
  // destructuring pattern: it says which fixtures the test needs, and this one needs none.
  test: (register, title, steps, ...details) =>
    void (register as (...args: unknown[]) => unknown)(title, ...details, async ({}: object, info: TestInfo) => {
      // `test.skip()` and `test.fixme()` in the body throw, and set this.
      await runSteps(steps(info), (thrown) => (thrown !== undefined && info.expectedStatus === 'skipped' ? SKIPPED : thrown));
    }),
  isSkip: (e) => e === SKIPPED,
  // `expect.soft` fails the test without throwing.
  failure: (info) => info.errors[0]?.message,
});

export { key } from './unit/key.js';
export { and, code, or } from './unit/text.js';
export type { AskSpec, SetupSpec, UnitContext, UnitQuestion, UnitSpec } from './unit/index.js';
