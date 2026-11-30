/**
 * `import { unit, ask, setup } from 'skillunit/mocha'`: each unit, question and file of the skill is
 * a Mocha test, registered with the global `it`. The body's second argument is Mocha's context,
 * the `this` of a test, for `ctx.skip()` and `ctx.timeout(ms)`. Mocha counts no assertions, so a
 * body that asserts nothing passes.
 */
import { createUnit, ownFile, runSteps, testOf } from './unit/create.js';
import { globalIt } from './unit/global-it.js';
import { removeUnit, writeUnit } from './unit/write.js';

ownFile(import.meta.url);

/** The part of Mocha's context that SkillUnit names; the rest is Mocha's. */
export interface MochaContext {
  skip(): never;
  timeout(ms: string | number): unknown;
  test?: { timedOut?: boolean; err?: Error };
  [key: string]: any;
}

export const { unit, ask, setup } = createUnit<MochaContext>(
  globalIt('mocha', (g) => ({ it: g.it, skip: g.it?.skip, only: g.it?.only })),
  {
    write: writeUnit,
    remove: removeUnit,
    test: (register, title, steps, ...rest) =>
      void register(
        title,
        testOf(async (ctx: MochaContext) => {
          // Mocha shares the context among the tests of a suite: by the time a body that timed out
          // ends, `ctx.test` may be the next one.
          const { test } = ctx;
          await runSteps(steps(ctx), (thrown) => (test?.timedOut ? (test.err ?? new Error('the test timed out')) : thrown));
        }),
        ...rest,
      ),
    // `this.skip()` throws this.
    isSkip: (e) => (e as { name?: unknown } | null)?.name === 'PendingError',
  },
);

export { key } from './unit/key.js';
export { and, code, or } from './unit/text.js';
export type { AskSpec, SetupSpec, UnitContext, UnitQuestion, UnitSpec } from './unit/index.js';
