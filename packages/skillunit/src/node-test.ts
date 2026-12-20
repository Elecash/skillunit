/**
 * `import { unit, ask, setup } from 'skillunit/node-test'`: each unit, question and file of the
 * skill is a test of Node's own runner, `node:test`. The body's second argument is the test's
 * context. What follows the body in `unit()` is the options of `node:test`, such as
 * `{ timeout: 1000 }`. Node counts no assertions, so a body that asserts nothing passes.
 */
import { it, type TestContext } from 'node:test';
import { createUnit, ownFile, runSteps, SKIPPED, testOf } from './unit/create.js';
import { nodeUnitOptions } from './unit/write.js';

ownFile(import.meta.url);

export const { unit, ask, setup } = createUnit<TestContext>(it as never, {
  ...nodeUnitOptions({ updateHint: 'Run `node --test --test-update-snapshots` (or set `SKILLUNIT_WRITE=1`) to update it.' }),
  isUpdate: () => process.execArgv.includes('--test-update-snapshots'),
  // Node takes the options of a test before its function.
  test: (register, title, steps, ...options) =>
    void (register as (...args: unknown[]) => unknown)(
      title,
      ...options,
      testOf(async (t: TestContext) => {
        // `t.skip()` throws nothing and its context does not say it was called, so the call is seen here.
        // Node reports the test as skipped whatever its body does next, throwing included.
        let skipped = false;
        const skip = t.skip.bind(t);
        t.skip = (message) => {
          skipped = true;
          skip(message);
        };
        await runSteps(steps(t), (thrown) => (skipped ? SKIPPED : thrown));
      }),
    ),
  isSkip: (e) => e === SKIPPED,
  // A test that timed out has its error here while its abandoned body goes on.
  failure: (t) => (t as TestContext & { error?: Error | null }).error?.message,
});

export { key } from './unit/key.js';
export { and, code, or } from './unit/text.js';
export type { AskSpec, SetupSpec, UnitContext, UnitQuestion, UnitSpec } from './unit/index.js';
