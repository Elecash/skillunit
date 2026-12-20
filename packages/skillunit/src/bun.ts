/**
 * `import { unit, ask, setup } from 'skillunit/bun'`: each unit, question and file of the skill is a
 * test of `bun test`. What follows the body in `unit()` is the timeout. Bun's `expect` does not say
 * how many assertions a test made, so a body that asserts nothing passes. Bun gives a test no
 * context, and no way to skip it from inside.
 */
import { it } from 'bun:test';
import { createUnit, ownFile } from './unit/create.js';
import { nodeUnitOptions } from './unit/write.js';

ownFile(import.meta.url);

export const { unit, ask, setup } = createUnit<undefined>(
  it as never,
  nodeUnitOptions({ updateHint: 'Set `SKILLUNIT_WRITE=1` when running `bun test` to update it.' }),
);

export { key } from './unit/key.js';
export { and, code, or } from './unit/text.js';
export type { AskSpec, SetupSpec, UnitContext, UnitQuestion, UnitSpec } from './unit/index.js';
