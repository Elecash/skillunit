/**
 * `import { unit, ask, setup } from 'skillunit/jest'`: each unit, question and file of the skill is
 * a Jest test, in ESM mode. What follows the body in `unit()` is the timeout. Jest counts the
 * assertions of its own `expect`, so a body that makes none fails its unit: one that asserts with
 * something else, such as `node:assert`, makes none. Jest has no way to skip a test from inside it.
 */
import { expect, it } from '@jest/globals';
import { createUnit, ownFile } from './unit/create.js';
import { nodeUnitOptions } from './unit/write.js';

ownFile(import.meta.url);

/** The part of the state of `expect` that is read here. */
interface ExpectState {
  assertionCalls: number;
  suppressedErrors: Error[];
  snapshotState?: { _updateSnapshot?: string };
}

export const { unit, ask, setup } = createUnit<unknown>(it as never, {
  ...nodeUnitOptions({ updateHint: 'Run `jest -u` (or set `SKILLUNIT_WRITE=1`) to update it.' }),
  isUpdate: () => (expect.getState() as ExpectState).snapshotState?._updateSnapshot === 'all',
  // The assertions of this test: Jest starts again from 0 for each.
  assertions: () => (expect.getState() as ExpectState).assertionCalls,
  // A snapshot that does not match fails the test when it ends, and throws nothing before.
  failure: () => (expect.getState() as ExpectState).suppressedErrors[0]?.message,
});

export { key } from './unit/key.js';
export { and, code, or } from './unit/text.js';
export type { AskSpec, SetupSpec, UnitContext, UnitQuestion, UnitSpec } from './unit/index.js';
