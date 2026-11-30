/**
 * The `it` of a runner whose `it` is a global. It is looked up at each call: Mocha makes a new one
 * for each test file, and the module of the entry is loaded once.
 */
import type { RunnerIt } from './create.js';

type Register = (...args: any[]) => unknown;

/** `find` gives the runner's functions, from the globals. */
export function globalIt<Ctx>(runner: string, find: (globals: any) => { it?: Register; skip?: Register; only?: Register }): RunnerIt<Ctx> {
  const call =
    (name: 'it' | 'skip' | 'only'): Register =>
    (...args) => {
      const register = find(globalThis)[name];
      if (typeof register !== 'function') throw new Error(`skillunit/${runner}: there is no global ${name === 'it' ? '`it`' : `\`it\` to ${name} with`}; run the tests with ${runner}`);
      return register(...args);
    };
  return Object.assign(call('it'), { skip: call('skip'), only: call('only') });
}
