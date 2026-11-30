/**
 * Every test of `createUnit` again, with a `test` that runs the steps in order: a runner that
 * registers its tests itself gives the same records.
 */
import { vi } from 'vitest';
import type { CreateUnitOptions } from './create.js';

vi.mock('./create.js', async (original) => {
  const real = await original<typeof import('./create.js')>();
  const inOrder: CreateUnitOptions<any>['test'] = (register, title, steps, ...rest) =>
    void register(
      title,
      async function (this: unknown) {
        const s = steps(arguments.length ? arguments[0] : this);
        await s.start();
        try {
          await s.body();
        } catch (e) {
          await s.end(e);
          throw e;
        }
        await s.end();
      },
      ...rest,
    );
  return { ...real, createUnit: (it: never, options: CreateUnitOptions<any> = {}) => real.createUnit(it, { test: inOrder, ...options }) };
});

await import('./create.test.js');
