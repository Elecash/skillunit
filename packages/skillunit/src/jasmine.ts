/**
 * `import { unit, ask, setup } from 'skillunit/jasmine'`: each unit, question and file of the skill
 * is a Jasmine spec, registered with the globals `it`, `xit` (as `unit.skip`) and `fit` (as
 * `unit.only`). What follows the body in `unit()` is the timeout. Jasmine tells how many
 * expectations a spec met only when it has ended, too late to fail it, so a body that expects
 * nothing passes.
 */
import { createUnit, ownFile, testOf, type UnitSteps } from './unit/create.js';
import { globalIt } from './unit/global-it.js';
import { removeUnit, writeUnit } from './unit/write.js';

ownFile(import.meta.url);

/** The `this` of a spec, which `beforeEach` may have put values in. */
export type JasmineContext = Record<string, any>;

/** The part of what Jasmine reports of a spec that ended that is read here. */
interface SpecResult {
  status: string;
  failedExpectations: { message: string }[];
}

/** The spec that is running: Jasmine runs one at a time in a process. */
let running: { steps: UnitSteps; started: boolean; failed: boolean; done: boolean } | undefined;

// A failed `expect` throws nothing, and neither does `fail()`: the spec goes on, and Jasmine says it
// failed once it has ended. It waits for this before the next spec, so the record is then replaced.
const reporter = {
  async specDone(result: SpecResult) {
    const spec = running;
    running = undefined;
    if (!spec) return;
    spec.done = true;
    if (spec.started && !spec.failed && result.status === 'failed') await spec.steps.end(new Error(result.failedExpectations[0]?.message ?? 'the spec failed'));
  },
};
const env = (globalThis as { jasmine?: { getEnv(): { addReporter(r: typeof reporter): void } } }).jasmine?.getEnv();
try {
  env?.addReporter(reporter);
} catch (e) {
  throw new Error(`skillunit/jasmine: Jasmine did not take a reporter, the only way to see an expectation that failed. Run these specs without \`--parallel\`. Jasmine says: ${(e as Error).message}`);
}

export const { unit, ask, setup } = createUnit<JasmineContext>(
  globalIt('jasmine', (g) => ({ it: g.it, skip: g.xit, only: g.fit })),
  {
    write: writeUnit,
    remove: removeUnit,
    test: (register, title, steps, ...rest) =>
      void register(
        title,
        testOf(async (ctx: JasmineContext) => {
          const spec = { steps: steps(ctx), started: false, failed: false, done: false };
          running = spec;
          try {
            await spec.steps.start();
            spec.started = true;
            await spec.steps.body();
          } catch (e) {
            spec.failed = true;
            // A body that timed out and threw after: the spec has ended, and its record is written.
            if (!spec.done && spec.started) await spec.steps.end(e);
            throw e;
          }
          if (spec.done) return;
          try {
            await spec.steps.end();
          } catch (e) {
            spec.failed = true;
            throw e;
          }
        }),
        ...rest,
      ),
    // `pending()` throws this.
    isSkip: (e) => (e as { name?: unknown } | null)?.name === 'PendingSpecException',
  },
);

export { key } from './unit/key.js';
export { and, code, or } from './unit/text.js';
export type { AskSpec, SetupSpec, UnitContext, UnitQuestion, UnitSpec } from './unit/index.js';
