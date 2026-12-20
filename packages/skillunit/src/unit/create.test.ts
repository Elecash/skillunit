import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import { checkNumbers, numbersIn, type UnitRecord, type UnitSpec } from './contract.js';
import { callerPlace, createUnit, pathOf, type CreateUnitOptions, type RunnerIt, type UnitBody, type UnitSteps } from './create.js';

interface Registered {
  name: string;
  fn: (ctx: { n: number }) => unknown;
  how: '' | 'skip' | 'only';
  rest: unknown[];
}

/** Records kept as files keep them: a write under a key replaces the record written before under it. */
function keyed<T>(make: (record: UnitRecord, key: string) => T) {
  const records: T[] = [];
  const keys: string[] = [];
  const write = (record: UnitRecord, key: string) => {
    const i = keys.indexOf(key);
    if (i >= 0) records[i] = make(record, key);
    else keys.push(key), records.push(make(record, key));
  };
  const remove = (_record: UnitRecord, key: string) => {
    const i = keys.indexOf(key);
    if (i >= 0) keys.splice(i, 1), records.splice(i, 1);
  };
  return { records, write, remove };
}

/** A runner of our own: `it` records each test, and `run` runs them as a runner would. */
function runner(options: { skip?: boolean; only?: boolean } = {}) {
  const tests: Registered[] = [];
  const add = (how: Registered['how']) => (name: string, fn: Registered['fn'], ...rest: unknown[]) => void tests.push({ name, fn, how, rest });
  const fake = add('') as RunnerIt<{ n: number }>;
  if (options.skip !== false) fake.skip = add('skip');
  if (options.only !== false) fake.only = add('only');
  const { records, write, remove } = keyed((record, key) => ({ record, key }));
  const { unit, ask, setup } = createUnit(fake, { write, remove });
  /** Runs every test that is not skipped; returns each one's error message, or `ok`. */
  const run = async () => {
    const out: string[] = [];
    for (const t of tests.filter((t) => t.how !== 'skip')) {
      try {
        await t.fn({ n: 1 });
        out.push('ok');
      } catch (e) {
        out.push((e as Error).message);
      }
    }
    return out;
  };
  return { unit, ask, setup, tests, records, run };
}

const noop: UnitBody<unknown> = () => {};

describe('each kind, from the keys of the spec', () => {
  it('a rule from `do`, a fact from `value`, a decision from `decide` and `paths`', async () => {
    const r = runner();
    r.unit('check-status', { when: 'a request failed.', do: 'test the error with `isHttpError` first.', evenWhen: 'the status is known.' }, noop);
    r.unit('default-timeout', { when: 'the user asks how long a request waits.', value: '10 seconds.', unknown: 'say there is no connect timeout.', values: { seconds: 10, exact: true, unit: 's' } }, noop);
    r.unit('cache-or-not', { when: 'a response repeats.', decide: 'pick one path.', paths: [{ path: 'cache', when: 'the response is the same.' }, { path: 'none', when: 'it changes.' }] }, noop);
    expect(r.tests.map((t) => t.name)).toEqual([
      'rule check-status: test the error with `isHttpError` first.',
      'fact default-timeout: 10 seconds.',
      'decision cache-or-not: pick one path.',
    ]);
    expect(await r.run()).toEqual(['ok', 'ok', 'ok']);
    const [rule, fact, decision] = r.records.map((x) => x.record);
    expect(rule).toEqual({
      skillunit: 2,
      id: 'check-status',
      file: expect.stringMatching(/create\.test\.ts$/),
      line: expect.any(Number),
      test: 'rule check-status: test the error with `isHttpError` first.',
      status: 'passed',
      kind: 'rule',
      when: 'a request failed.',
      do: 'test the error with `isHttpError` first.',
      evenWhen: 'the status is known.',
      examples: [],
    });
    expect(fact).toMatchObject({ kind: 'fact', value: '10 seconds.', unknown: 'say there is no connect timeout.', values: { seconds: 10, exact: true, unit: 's' } });
    expect(decision).toMatchObject({ kind: 'decision', decide: 'pick one path.', paths: [{ path: 'cache', when: 'the response is the same.' }, { path: 'none', when: 'it changes.' }] });
    expect(decision).not.toHaveProperty('value');
  });

  it('a decision with paths and no text after `Decide:`', async () => {
    const r = runner();
    r.unit('cache-or-not', { when: 'a response repeats.', paths: [{ path: 'cache', when: 'always.' }] }, noop);
    expect(r.tests[0]!.name).toBe('decision cache-or-not: a response repeats.');
    expect(await r.run()).toEqual(['ok']);
    expect(r.records[0]!.record).toMatchObject({ kind: 'decision', paths: [{ path: 'cache', when: 'always.' }] });
  });

  it('the line of the call to `unit`, in this file', async () => {
    const r = runner();
    const line = Number(new Error().stack!.split('\n')[1]!.match(/:(\d+):\d+\)?$/)![1]) + 1;
    r.unit('one-client', { when: 'calling one API many times.', do: 'reuse one client.' }, noop);
    await r.run();
    expect(r.records[0]!.record).toMatchObject({ file: pathOf(import.meta.url), line });
  });
});

describe('what the body gives', () => {
  it('sets the value of a fact, over the one of the spec', async () => {
    const r = runner();
    r.unit('what-is-retried', { when: 'the user asks which failures are retried.' }, (u) => u.value('network errors and server errors.'));
    r.unit('retry-delay', { when: 'no delay is set.', value: 'from the spec.' }, (u) => u.value('from the body.'));
    expect(r.tests.map((t) => t.name)).toEqual(['fact what-is-retried: the user asks which failures are retried.', 'fact retry-delay: from the spec.']);
    expect(await r.run()).toEqual(['ok', 'ok']);
    expect(r.records.map((x) => (x.record as { value?: string }).value)).toEqual(['network errors and server errors.', 'from the body.']);
  });

  it('adds blocks, in the order of the calls', async () => {
    const r = runner();
    r.unit('what-is-retried', { when: 'the user asks.', value: 'some are.' }, async (u) => {
      u.example('text', 'network error  retried\n503            retried');
      await Promise.resolve();
      u.example('json', '{ "retries": 2 }');
    });
    await r.run();
    expect(r.records[0]!.record).toMatchObject({ examples: [{ lang: 'text', text: 'network error  retried\n503            retried' }, { lang: 'json', text: '{ "retries": 2 }' }] });
  });

  it('passes the runner\'s own context to the body', async () => {
    const r = runner();
    let seen: unknown;
    r.unit('one-client', { when: 'x.', do: 'y.' }, (_u, ctx) => void (seen = ctx));
    await r.run();
    expect(seen).toEqual({ n: 1 });
  });

  it('a body that throws: a record with the message, and the error thrown again', async () => {
    const r = runner();
    r.unit('default-timeout', { when: 'x.', value: '10 seconds.' }, () => {
      throw new Error('expected 5000 to be 10000');
    });
    r.unit('retry-delay', { when: 'x.', value: 'y.' }, () => Promise.reject('a string'));
    expect(await r.run()).toEqual(['expected 5000 to be 10000', undefined]);
    expect(r.records.map((x) => x.record)).toEqual([
      { skillunit: 2, id: 'default-timeout', file: expect.any(String), line: expect.any(Number), test: 'fact default-timeout: 10 seconds.', status: 'failed', error: 'expected 5000 to be 10000' },
      expect.objectContaining({ id: 'retry-delay', status: 'failed', error: 'a string' }),
    ]);
  });

  it('an error that is not `instanceof Error`, from another realm or with only a message: its message is the error of the record', async () => {
    const r = runner();
    const foreign = runInNewContext('new Error("x")');
    expect(foreign).not.toBeInstanceOf(Error);
    const thrown = [foreign, { message: 'x' }, { message: 'x', code: 'ERR_ASSERTION', actual: 1 }, runInNewContext('new TypeError("")'), { message: '' }, { code: 1 }, null];
    thrown.forEach((error, i) => r.unit(`unit-${'abcdefg'[i]}`, { when: 'x.', do: 'y.' }, () => Promise.reject(error)));
    for (const [i, t] of r.tests.entries()) expect(await Promise.resolve(t.fn({ n: 1 })).catch((e: unknown) => e)).toBe(thrown[i]);
    expect(r.records.map((x) => (x.record as { error?: string }).error)).toEqual(['x', 'x', 'x', 'TypeError', 'the test failed', '{"code":1}', 'null']);
  });

  it('a test that does not finish keeps a failed record that says so, from its start', async () => {
    const r = runner();
    let finish = () => {};
    r.unit('default-timeout', { when: 'x.', value: 'y.' }, () => new Promise<void>((resolve) => (finish = resolve)));
    r.setup('timeouts', { file: 'features/timeouts.md', title: 'Timeouts', when: 'Time out a request', description: 'How long a request waits.' });
    r.ask('which-file', { file: 'SKILL.md', scenario: 'A request hangs.', question: 'Which file?', options: { timeouts: 'timeouts', errors: 'errors' }, expect: 'timeouts' });
    // The runner abandons the body, as on a timeout: the body has not ended, and nothing replaced the record.
    const pending = r.tests[0]!.fn({ n: 1 });
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(r.records.map((x) => x.record)).toEqual([expect.objectContaining({ id: 'default-timeout', status: 'failed', error: 'the test did not finish, because it timed out or the run stopped before it ended' })]);
    finish();
    await pending;
    expect(r.records.map((x) => x.record)).toEqual([expect.objectContaining({ id: 'default-timeout', status: 'passed' })]);
    for (const t of r.tests.slice(1)) await t.fn({ n: 1 });
    expect(r.records.map((x) => [x.record.id, x.record.status])).toEqual([
      ['default-timeout', 'passed'],
      ['timeouts', 'passed'],
      ['which-file', 'passed'],
    ]);
  });

  it('`setup()` and `ask()` write a record that says they did not finish first, then the one of how they ended, under one key', async () => {
    const tests: Registered['fn'][] = [];
    const writes: [string, string, string][] = [];
    const fake = ((_name: string, fn: Registered['fn']) => void tests.push(fn)) as RunnerIt<{ n: number }>;
    const { setup, ask } = createUnit(fake, { write: (record, key) => void writes.push([record.id, record.status, key]) });
    setup('timeouts', { file: 'features/timeouts.md', title: 'Timeouts', when: 'Time out a request', description: 'How long a request waits.' });
    ask('which-file', { file: 'SKILL.md', scenario: 'A request hangs.', question: 'Which file?', options: { timeouts: 'timeouts', errors: 'errors' }, expect: 'timeouts' });
    for (const t of tests) await t({ n: 1 });
    expect(writes.map(([id, status]) => `${id} ${status}`)).toEqual(['timeouts failed', 'timeouts passed', 'which-file failed', 'which-file passed']);
    expect(writes[0]![2]).toBe(writes[1]![2]);
    expect(writes[2]![2]).toBe(writes[3]![2]);
  });

  it('a failure the runner recorded first, such as a timeout, is the error of the record', async () => {
    const tests: Registered['fn'][] = [];
    const records: UnitRecord[] = [];
    const fake = ((_name: string, fn: Registered['fn']) => void tests.push(fn)) as RunnerIt<{ n: number }>;
    const { unit } = createUnit(fake, { write: (record) => void records.push(record), failure: () => 'Test timed out in 5000ms.' });
    unit('default-timeout', { when: 'x.', value: 'y.' }, () => {
      throw new TypeError('fetch failed');
    });
    await expect(tests[0]!({ n: 1 })).rejects.toThrow('fetch failed');
    expect(records.at(-1)).toMatchObject({ status: 'failed', error: 'Test timed out in 5000ms.' });
  });

  it('a fact whose value nobody sets fails, and so does `u.value` in a rule', async () => {
    const r = runner();
    r.unit('what-is-retried', { when: 'x.' }, noop);
    r.unit('one-client', { when: 'x.', do: 'y.' }, (u) => u.value('z.'));
    r.unit('retry-delay', { when: 'x.' }, (u) => u.value('  '));
    r.unit('outcomes', { when: 'x.', value: 'y.' }, (u) => u.example('two words', 'z'));
    expect(await r.run()).toEqual([
      'unit `what-is-retried`: the fact has no Value; give `value` in its spec or call `u.value(text)`, `u.list()`, or `u.table()` in its body',
      'unit `one-client`: `u.value` sets the Value of a fact, and this is a rule',
      'unit `retry-delay`: `u.value` takes text that is not empty',
      'unit `outcomes`: `u.example` takes a fence language first, such as `text` or `json`; got "two words"',
    ]);
    expect(r.records.map((x) => x.record.status)).toEqual(['failed', 'failed', 'failed', 'failed']);
  });

  it('supports u.table(), u.list(), and optional titles on u.example()', async () => {
    const r = runner();
    r.unit('matrix', { when: 'choosing a framework.' }, (u) => {
      u.value('Pick the adapter for your framework:');
      u.table({
        title: 'Adapters',
        headers: ['Framework', 'Event'],
        rows: [
          ['Vue', '`@form-submit`'],
          ['React', '`formSubmit`'],
        ],
      });
      u.example('ts', 'const a = 1;', 'Client setup');
      u.example('ts', 'const b = 2;', { title: 'Server setup' });
    });
    r.unit('widgets', { when: 'picking a widget.' }, (u) => {
      u.list(['`button`', '`textinput`'], { title: 'Core widgets' });
    });
    r.unit('ordered-steps', { when: 'deploying.' }, (u) => {
      u.list(['Build', 'Verify'], { ordered: true });
    });
    r.unit('bad-title', { when: 'x.', value: 'y.' }, (u) => u.example('ts', 'x', 'line1\nline2'));
    r.unit('bad-blank', { when: 'x.' }, (u) => u.value('first\n\nsecond'));
    r.unit('bad-table-heading', { target: './SKILL.md#sec' }, (u) => u.table({ headers: ['A'], rows: [['1']] }));
    r.unit('bad-list-heading', { target: './SKILL.md#sec' }, (u) => u.list(['a']));

    const res = await r.run();
    expect(res.slice(0, 3)).toEqual(['ok', 'ok', 'ok']);
    expect(res[3]).toContain('title must be a non-empty single-line string');
    expect(res[4]).toContain('has a blank line');
    expect(res[5]).toContain('use `u.syncTable()`');
    expect(res[6]).toContain('use `u.syncList()`');

    expect(r.records[0]!.record).toMatchObject({
      status: 'passed',
      tables: [{ title: 'Adapters', headers: ['Framework', 'Event'], rows: [['Vue', '`@form-submit`'], ['React', '`formSubmit`']] }],
      examples: [
        { lang: 'ts', text: 'const a = 1;', title: 'Client setup' },
        { lang: 'ts', text: 'const b = 2;', title: 'Server setup' },
      ],
    });
    expect(r.records[1]!.record).toMatchObject({
      status: 'passed',
      lists: [{ title: 'Core widgets', items: ['`button`', '`textinput`'] }],
    });
    expect(r.records[2]!.record).toMatchObject({
      status: 'passed',
      lists: [{ ordered: true, items: ['Build', 'Verify'] }],
    });
  });
});

describe('a number typed into the text of a unit with a body', () => {
  it('finds a number: digits with `_` groups and a decimal part, not right after a letter, a digit, `_` or `.`', () => {
    expect(numbersIn('waits 300 ms, `10_000` in all, 0.5 of it, 2x, a 5xx status')).toEqual(['300', '10_000', '0.5', '2', '5']);
    expect(numbersIn('utf8, h2 and sha256')).toEqual([]);
    expect(numbersIn('HTTP/2 and version 1.2.3')).toEqual(['2', '1.2']);
    expect(numbersIn('set `timeout: 0`')).toEqual(['0']);
  });

  it('a number one of `values` is passes: a number, or text that has it, equal once `_` is taken out', () => {
    expect(() => checkNumbers('a', { when: 'x.', value: '300 ms, 10_000 in all.', values: { delay: 300, total: 10000 } })).not.toThrow();
    expect(() => checkNumbers('a', { when: 'x.', value: '10000 ms.', values: { ms: '10_000' } })).not.toThrow();
    expect(() => checkNumbers('a', { when: 'x.', do: 'send the report to `500miles.com`.', values: { site: '500miles.com' } })).not.toThrow();
  });

  it('any other number fails, and the message names it, its label, and what to do', () => {
    const typed = (spec: UnitSpec) => () => checkNumbers('retry-defaults', spec);
    const advice = 'Give the value a name in the code, build the sentence from that name, and list it in `values`';
    expect(typed({ when: 'x.', value: 'a status outside 200–299 throws.' })).toThrow(`unit \`retry-defaults\`: the number 200 in \`Value\` is none of the unit's \`values\`. ${advice}`);
    expect(typed({ when: 'x.', value: '500 ms.', values: { total: '1500' } })).toThrow('the number 500 in `Value`');
    expect(typed({ when: 'over HTTP/2.', do: 'y.' })).toThrow('the number 2 in `When`');
    expect(typed({ when: 'x.', do: 'y.', evenWhen: 'it is `1.2.3`.' })).toThrow('the number 1.2 in `Even when`');
    expect(typed({ when: 'x.', value: 'y.', unknown: 'say 7.' })).toThrow('the number 7 in `Unknown`');
    expect(typed({ when: 'x.', decide: 'pick 1.', paths: [{ path: 'a', when: 'b.' }] })).toThrow('the number 1 in `Decide`');
    expect(typed({ when: 'x.', paths: [{ path: 'cache', when: 'it repeats 3 times.' }] })).toThrow('the number 3 in the path `cache`');
    expect(typed({ when: 'x.', do: 'set `timeout: 0`.', values: { on: true } })).toThrow('the number 0 in `Do`');
  });

  it('unit(): a body that passes with a typed number fails its test and leaves a failed record; `u.value` is held to it too', async () => {
    const r = runner();
    r.unit('what-a-failed-request-throws', { when: 'a call fails.', value: 'a status outside 200–299 throws.' }, noop);
    r.unit('what-is-retried', { when: 'a call fails.' }, (u) => u.value('a 5xx status is retried.'));
    r.unit('retry-delay', { when: 'x.', values: { ms: 300 } }, (u) => u.value('300 ms.'));
    const out = await r.run();
    expect(out[0]).toMatch(/^unit `what-a-failed-request-throws`: the number 200 in `Value` is none of the unit's `values`/);
    expect(out[1]).toMatch(/^unit `what-is-retried`: the number 5 in `Value`/);
    expect(out[2]).toBe('ok');
    expect(r.records.map((x) => x.record.status)).toEqual(['failed', 'failed', 'passed']);
  });

  it('a unit with no body is not checked: advice may give a number the code does not have', async () => {
    const r = runner();
    r.unit('never-disable-timeout', { when: 'an upload.', do: 'set `timeout: 120_000`.' });
    expect(await r.run()).toEqual(['ok']);
  });
});

describe('a body that asserts nothing', () => {
  /** A runner whose assertions are counted by `assert`, as a runner's `expect` counts them. */
  const counted = () => {
    let count = 0;
    const tests: Registered[] = [];
    const { records, write } = keyed((record) => record);
    const fake = ((name: string, fn: Registered['fn']) => void tests.push({ name, fn, how: '', rest: [] })) as RunnerIt<{ n: number }>;
    const { unit } = createUnit(fake, { write, assertions: () => count });
    const assert = () => void count++;
    const run = async () => {
      const out: string[] = [];
      for (const t of tests) {
        try {
          await t.fn({ n: 1 });
          out.push('ok');
        } catch (e) {
          out.push((e as Error).message);
        }
      }
      return out;
    };
    return { unit, assert, records, run };
  };

  it('fails, with the reason, when the runner counts assertions and the body made none', async () => {
    const r = counted();
    r.unit('empty', { when: 'x.', do: 'y.' }, noop);
    r.unit('asserts', { when: 'x.', do: 'y.' }, () => r.assert());
    r.unit('sets-value', { when: 'x.' }, (u) => u.value('seen.'));
    r.unit('adds-example', { when: 'x.', value: 'y.' }, (u) => u.example('text', 'z'));
    r.unit('checks-its-example', { when: 'x.', value: 'y.' }, (u) => (r.assert(), u.example('text', 'z')));
    r.unit('declared', { when: 'x.', do: 'y.' });
    expect(await r.run()).toEqual([
      'unit `empty`: the body made no assertion, so no test proves this unit. Assert in the body what the unit says, or declare it with no body: `unit(id, spec)` is a unit no test proves',
      'ok',
      'ok',
      'ok',
      'ok',
      'ok',
    ]);
    expect(r.records.map((x) => x.status)).toEqual(['failed', 'passed', 'passed', 'passed', 'passed', 'passed']);
    // A body that only shows blocks proves nothing: its unit is declared, with its blocks.
    expect(r.records.map((x) => (x as { body?: false }).body)).toEqual([undefined, undefined, undefined, false, undefined, false]);
  });

  it('counts only what the body asserted: assertions made before it, by a hook, do not count', async () => {
    const r = counted();
    r.assert();
    r.unit('empty', { when: 'x.', do: 'y.' }, noop);
    expect((await r.run())[0]).toMatch(/^unit `empty`: the body made no assertion/);
  });

  it('a helper made without `assertions` accepts an empty body', async () => {
    const r = runner();
    r.unit('empty', { when: 'x.', do: 'y.' }, noop);
    expect(await r.run()).toEqual(['ok']);
  });
});

describe('a spec with a mistake', () => {
  const fails = async (id: string, spec: unknown) => {
    const r = runner();
    r.unit(id, spec as UnitSpec, noop);
    const [message] = await r.run();
    return { message, title: r.tests[0]!.name, records: r.records.map((x) => x.record) };
  };

  it('registers a test that fails with what to fix, and leaves a record of it', async () => {
    const both = await fails('default-timeout', { when: 'x.', do: 'y.', value: 'z.' });
    expect(both.title).toBe('unit default-timeout');
    expect(both.message).toBe('unit `default-timeout`: `do` and `value` are two kinds; a unit is one: `do` makes a rule, `value` a fact, `decide` and `paths` a decision');
    expect(both.records).toEqual([expect.objectContaining({ id: 'default-timeout', status: 'failed', error: both.message })]);
  });

  it('an id that is not kebab-case fails, and leaves no record, since the build could not use it', async () => {
    for (const id of ['defaultTimeout', 'default timeout', 'default.timeout', '']) {
      const r = await fails(id, { when: 'x.', do: 'y.' });
      expect(r.message).toMatch(/the id must be kebab-case/);
      expect(r.records).toEqual([]);
    }
  });

  it('says what is wrong with each key', async () => {
    const message = async (spec: unknown) => (await fails('a-unit', spec)).message;
    expect(await message(null)).toBe('unit `a-unit`: the spec must be an object, such as `{ when: …, do: … }`');
    expect(await message({ do: 'y.' })).toBe('unit `a-unit`: `when` is missing: a unit without `target` says when it applies');
    expect(await message({ when: 'x.', Do: 'y.' })).toBe('unit `a-unit`: unknown key `Do` (allowed: target, when, do, value, decide, paths, unknown, evenWhen, values, ask)');
    // `check` is not a key of a unit.
    expect(await message({ when: 'x.', do: 'y.', check: 'forbid `/x/` in ts' } as never)).toBe('unit `a-unit`: unknown key `check` (allowed: target, when, do, value, decide, paths, unknown, evenWhen, values, ask)');
    expect(await message({ when: '', do: 'y.' })).toBe('unit `a-unit`: `when` must be text that is not empty');
    expect(await message({ when: 'x.', do: 'one.\n\ntwo.' })).toBe('unit `a-unit`: `do` has a blank line; a label is one paragraph');
    expect(await message({ when: 'x.', do: 'y.', paths: [] })).toMatch(/`do` and `decide` are two kinds/);
    expect(await message({ when: 'x.', decide: 'y.' })).toBe("unit `a-unit`: a decision needs `paths`, such as `[{ path: 'cache', when: '…' }]`");
    expect(await message({ when: 'x.', paths: [{ path: 'Two words', when: 'y.' }] })).toBe('unit `a-unit`: each path has a `path` in kebab-case, such as `cache`; got "Two words"');
    expect(await message({ when: 'x.', paths: [{ path: 'cache' }] })).toBe('unit `a-unit`: the path `cache` needs `when`, the condition it is taken on');
    expect(await message({ when: 'x.', paths: [{ path: 'cache', when: 'y.', code: 'z' }] })).toBe('unit `a-unit`: the path `cache` has an unknown key `code` (allowed: path, when)');
    expect(await message({ when: 'x.', paths: [{ path: 'cache', when: 'y.' }, { path: 'cache', when: 'z.' }] })).toBe('unit `a-unit`: the path `cache` appears twice');
    expect(await message({ when: 'x.', do: 'y.', unknown: 'z.' })).toBe('unit `a-unit`: `unknown` is for a fact, and this is a rule');
    expect(await message({ when: 'x.', value: 'y.', evenWhen: 'z.' })).toBe('unit `a-unit`: `evenWhen` is for a rule or a decision, and this is a fact');
    expect(await message({ when: 'x.', value: 'y.', values: [1] })).toBe('unit `a-unit`: `values` must be an object of names and values, such as `{ seconds: 10 }`');
    expect(await message({ when: 'x.', value: 'y.', values: { 'a.b': 1 } })).toBe('unit `a-unit`: the value name `a.b` must be letters, digits and hyphens, such as `max-retries`');
    expect(await message({ when: 'x.', value: 'y.', values: { n: Infinity } })).toBe('unit `a-unit`: the value `n` must be text, a finite number or a boolean; got null');
    expect(await message({ when: 'x.', value: 'y.', values: { n: { a: 1 } } })).toBe('unit `a-unit`: the value `n` must be text, a finite number or a boolean; got {"a":1}');
    expect(await message({ when: 'x.', value: 'y.', values: { n: 'ten\nseconds' } })).toBe('unit `a-unit`: the value `n` has a line break; a value is one line, since a sentence holds it');
  });
});

describe('a file of the skill, with setup()', () => {
  const retries = { file: 'features/retries.md', title: 'tinyfetch — retries', when: 'Retry a request that failed', description: 'tinyfetch can repeat a request that failed.' };

  it('leaves a record of kind `file`, and the units and questions after it belong to it, in order', async () => {
    const r = runner();
    r.unit('before', { when: 'x.', do: 'y.' }, noop);
    r.setup('retries', retries);
    r.unit('retry-defaults', { when: 'x.', value: 'y.' }, noop);
    r.ask('when-to-retry', { scenario: 's.', question: 'q?', expect: 'yes' });
    r.unit('retry-idempotent-only', { when: 'x.', do: 'y.' });
    expect(r.tests.map((t) => t.name)).toEqual(['rule before: y.', 'file retries: tinyfetch — retries', 'fact retry-defaults: y.', 'question when-to-retry: q?', 'rule retry-idempotent-only: y.']);
    expect(await r.run()).toEqual(['ok', 'ok', 'ok', 'ok', 'ok']);
    const [before, file, defaults, question, idempotent] = r.records.map((x) => x.record);
    expect(before).not.toHaveProperty('setup');
    expect(file).toMatchObject({ skillunit: 2, status: 'passed', kind: 'file', id: 'retries', skillFile: 'features/retries.md', title: 'tinyfetch — retries', when: 'Retry a request that failed', description: 'tinyfetch can repeat a request that failed.' });
    expect(file).not.toHaveProperty('setup');
    expect(defaults).toMatchObject({ setup: 'retries', order: 0 });
    expect(idempotent).toMatchObject({ setup: 'retries', order: 1, body: false });
    // A question with no `file` is about the file its `setup()` declares.
    expect(question).toMatchObject({ kind: 'question', setup: 'retries', skillFile: 'features/retries.md' });
  });

  it('SKILL.md gives the frontmatter and has no row in the index', async () => {
    const r = runner();
    r.setup('tinyfetch', { file: 'SKILL.md', title: 'tinyfetch', description: 'A small HTTP client.', frontmatter: { name: 'tinyfetch', description: 'Make HTTP requests with tinyfetch.' } });
    expect(await r.run()).toEqual(['ok']);
    expect(r.records[0]!.record).toMatchObject({ kind: 'file', skillFile: 'SKILL.md', frontmatter: { name: 'tinyfetch', description: 'Make HTTP requests with tinyfetch.' } });
  });

  it('says what is wrong with a spec, and fails its test', async () => {
    const message = async (id: string, spec: unknown) => {
      const r = runner();
      r.setup(id, spec as never);
      return (await r.run())[0];
    };
    expect(await message('Retries', retries)).toBe('setup `Retries`: the id must be kebab-case, lowercase words joined by hyphens, such as `retries`');
    expect(await message('retries', { ...retries, file: '../x.md' })).toBe('setup `retries`: `file` is ../x.md, which is outside the skill folder');
    expect(await message('retries', { ...retries, file: 'retries.txt' })).toBe('setup `retries`: `file` must be the path of a Markdown file in the skill folder, such as `features/retries.md`');
    expect(await message('retries', { ...retries, title: 'Retries, 3 at most' })).toBe(
      'setup `retries`: the number 3 in `title`: a file of the skill has no `values`, so its text has no number. A sentence that states a value is a unit, whose test builds it from the code',
    );
    expect(await message('retries', { ...retries, description: 'Two\nlines.' })).toBe('setup `retries`: `description` is one line');
    expect(await message('retries', { ...retries, when: undefined })).toBe('setup `retries`: `when` must be text that is not empty');
    expect(await message('retries', { ...retries, frontmatter: { name: 'x', description: 'y' } })).toBe('setup `retries`: `frontmatter` goes in the `setup()` of `SKILL.md` only');
    expect(await message('retries', { ...retries, order: 2 })).toBe('setup `retries`: unknown key `order` (allowed: file, title, when, description, frontmatter, index)');
    expect(await message('skill', { file: 'SKILL.md', title: 'T', description: 'D.', when: 'x' })).toBe('setup `skill`: `SKILL.md` is the index, so it has no row in it and no `when`');
    expect(await message('skill', { file: 'SKILL.md', title: 'T', description: 'D.' })).toBe('setup `skill`: `SKILL.md` needs `frontmatter: { name, description }`, the name of the skill and when to use it');
    expect(await message('skill', { file: 'SKILL.md', title: 'T', description: 'D.', frontmatter: { name: 'demo', description: 'D.' }, index: 'other.md' })).toBe(
      'setup `skill`: `SKILL.md` is the root index, so it takes no `index`',
    );
    expect(await message('retries', { ...retries, index: '' })).toBe('setup `retries`: `index` must be the path of a Markdown file in the skill folder, such as `references/widgets.md`');
    expect(await message('retries', { ...retries, index: 'references/widgets.txt' })).toBe('setup `retries`: `index` must be the path of a Markdown file in the skill folder, such as `references/widgets.md`');
    expect(await message('retries', { ...retries, index: '../x.md' })).toBe('setup `retries`: `index` is ../x.md, which is outside the skill folder');
    expect(await message('retries', { ...retries, index: 'features/retries.md' })).toBe('setup `retries`: a file cannot name itself as its `index`');
    expect(await message('retries', { ...retries, index: './features\\retries.md' })).toBe('setup `retries`: a file cannot name itself as its `index`');
  });

  it('accepts `index`, normalizes it, and omits it when not set', async () => {
    const r = runner();
    r.setup('button', { file: 'references/widgets/button.md', title: 'Button', when: 'Use a button', description: 'Button widget.', index: 'references/widgets.md' });
    r.setup('checkbox', { file: 'references/widgets/checkbox.md', title: 'Checkbox', when: 'Use a checkbox', description: 'Checkbox widget.', index: '.\\references\\sub\\..\\widgets.md' });
    r.setup('retries', retries);
    expect(await r.run()).toEqual(['ok', 'ok', 'ok']);
    expect(r.records[0]!.record).toMatchObject({ kind: 'file', skillFile: 'references/widgets/button.md', index: 'references/widgets.md' });
    expect(r.records[1]!.record).toMatchObject({ kind: 'file', skillFile: 'references/widgets/checkbox.md', index: 'references/widgets.md' });
    expect(r.records[2]!.record).not.toHaveProperty('index');
  });

  it('a file and a unit cannot have the same id', async () => {
    const r = runner();
    r.setup('retries', retries);
    r.unit('retries', { when: 'x.', do: 'y.' }, noop);
    expect((await r.run())[1]).toMatch(/^unit `retries`: the id is that of the file `features\/retries\.md` .*; files of the skill and units share one space of ids$/);
  });
});

describe('questions for the decision model', () => {
  const question = { scenario: 'The user asks how long a request waits.', question: 'What should the agent answer?', options: { right: '10 seconds', longer: '30 seconds' }, expect: 'right' };

  it('one question takes the id of its unit, and goes in the record', async () => {
    const r = runner();
    r.unit('default-timeout', { when: 'x.', value: '10 seconds.', values: { seconds: 10 }, ask: question }, noop);
    expect(await r.run()).toEqual(['ok']);
    expect(r.records[0]!.record).toMatchObject({ status: 'passed', ask: [{ id: 'default-timeout', ...question }] });
  });

  it('a list: the questions without an id take `<unit id>.2`, `<unit id>.3` by their place', async () => {
    const r = runner();
    const yesNo = { scenario: 'The code sets no timeout.', question: 'Does the request give up after 10 seconds?', expect: 'Yes' };
    r.unit('default-timeout', { when: 'x.', value: 'y.', ask: [question, { ...question, id: 'timeout-per-method' }, yesNo] }, noop);
    expect(await r.run()).toEqual(['ok']);
    const ask = (r.records[0]!.record as { ask: { id: string; expect: string }[] }).ask;
    expect(ask.map((q) => q.id)).toEqual(['default-timeout', 'timeout-per-method', 'default-timeout.3']);
    expect(ask[2]).toEqual({ id: 'default-timeout.3', scenario: yesNo.scenario, question: yesNo.question, expect: 'yes' });
  });

  it('keeps several phrasings, options as a list, `none` as the answer, `with` and `section`', async () => {
    const r = runner();
    const q = { scenario: ['First phrasing.', 'Second phrasing.'], question: 'Which?', options: ['raise', 'off'], expect: 'none', with: ['reference.md'], section: 'Timeouts' };
    r.unit('never-disable-timeout', { when: 'x.', do: 'y.', ask: q }, noop);
    expect(await r.run()).toEqual(['ok']);
    expect(r.records[0]!.record).toMatchObject({ ask: [{ id: 'never-disable-timeout', ...q }] });
  });

  it('a unit whose body fails keeps its questions in its failed record, so the report can count them', async () => {
    const r = runner();
    r.unit('default-timeout', { when: 'x.', value: 'y.', ask: question }, () => {
      throw new Error('expected 5000 to be 10000');
    });
    expect(await r.run()).toEqual(['expected 5000 to be 10000']);
    expect(r.records[0]!.record).toMatchObject({ status: 'failed', ask: [{ id: 'default-timeout' }] });
  });

  it('two questions of the run with one id: the second unit fails and names the first', async () => {
    const r = runner();
    r.unit('default-timeout', { when: 'x.', value: 'y.', ask: question }, noop);
    r.unit('retry-delay', { when: 'x.', value: 'y.', ask: { ...question, id: 'default-timeout' } }, noop);
    const [first, second] = await r.run();
    expect(first).toBe('ok');
    expect(second).toMatch(/^unit `retry-delay`: the question `default-timeout` has the id of a question of the unit `default-timeout` \(.*create\.test\.ts:\d+\); give one of them another `id`$/);
    expect(r.records[1]!.record).toMatchObject({ id: 'retry-delay', status: 'failed', error: second });
  });

  it('says what is wrong with a question, and fails its test before the body runs', async () => {
    const message = async (ask: unknown) => {
      const r = runner();
      let ran = false;
      r.unit('a-unit', { when: 'x.', do: 'y.', ask } as UnitSpec, () => void (ran = true));
      const [m] = await r.run();
      expect(ran).toBe(false);
      expect(r.records[0]!.record).toMatchObject({ status: 'failed', error: m });
      return m;
    };
    const q = { scenario: 's.', question: 'q?', options: { raise: 'r', off: 'o' }, expect: 'raise' };
    expect(await message({ ...q, expect: 'lower' })).toBe('unit `a-unit`: the question `a-unit`: `expect` is "lower", which is not an option (use one of: raise, off, none)');
    expect(await message([q, { ...q, expect: 'lower' }])).toMatch(/^unit `a-unit`: the question `a-unit\.2`: `expect` is "lower"/);
    expect(await message({ ...q, options: undefined, expect: 'maybe' })).toBe('unit `a-unit`: the question `a-unit`: a question without `options` is answered yes or no, so `expect` must be `yes` or `no`; got "maybe"');
    expect(await message({ ...q, options: { raise: 'r', none: 'n' } })).toBe('unit `a-unit`: the question `a-unit`: `none` is added to every question with options; remove it from `options`');
    expect(await message({ ...q, options: { raise: 'r' } })).toBe('unit `a-unit`: the question `a-unit`: `options` needs at least two options');
    expect(await message({ ...q, options: ['raise', 'raise'] })).toBe('unit `a-unit`: the question `a-unit`: `options` lists a label twice');
    expect(await message({ ...q, file: 'SKILL.md' })).toBe('unit `a-unit`: the question `a-unit`: unknown key `file` (allowed: id, scenario, question, options, expect, with, section)');
    expect(await message({ ...q, section: [] })).toBe('unit `a-unit`: the question `a-unit`: `section` must be a heading of the built file, or a list of headings');
    expect(await message({ ...q, scenario: [] })).toBe('unit `a-unit`: the question `a-unit`: `scenario` must be a sentence or a list of sentences');
    expect(await message({ ...q, question: '' })).toBe('unit `a-unit`: the question `a-unit`: `question` must be text that is not empty');
    expect(await message({ ...q, with: ['a.md', 'a.md'] })).toBe('unit `a-unit`: the question `a-unit`: `with` lists the same file twice');
    for (const path of ['../README.md', 'features/../../.env', '/etc/hosts', 'C:\\skill\\a.md', 'features\\..\\..\\a.md']) {
      expect(await message({ ...q, with: ['features/retries.md', path] })).toBe(`unit \`a-unit\`: the question \`a-unit\`: \`with\` lists ${path}, which is outside the skill folder; the model reads only files of the skill`);
    }
    expect(await message({ ...q, id: 'Two words' })).toBe('unit `a-unit`: question 1: `id` must be kebab-case, such as `retry-delay`; got "Two words"');
    expect(await message([q, { ...q, id: 'a-unit' }])).toBe('unit `a-unit`: the question `a-unit`: two questions of the unit have this id; give one of them another `id`');
    expect(await message([])).toBe('unit `a-unit`: `ask` is an empty list; give a question, or leave `ask` out');
    expect(await message('What should the agent do?')).toBe('unit `a-unit`: `ask` takes a question, such as `{ scenario, question, options, expect }`, or a list of them; item 1 is "What should the agent do?"');
  });
});

describe('a unit with no body', () => {
  it('passes, and its record says it has no body', async () => {
    const r = runner();
    r.unit('never-disable-timeout', { when: 'a request may take long.', do: 'raise `timeout`, never set it to `0`.' });
    r.unit('connect-timeout', { when: 'the user asks for a connect timeout.', value: 'there is none.' });
    expect(r.tests.map((t) => t.name)).toEqual(['rule never-disable-timeout: raise `timeout`, never set it to `0`.', 'fact connect-timeout: there is none.']);
    expect(await r.run()).toEqual(['ok', 'ok']);
    expect(r.records.map((x) => x.record)).toEqual([
      expect.objectContaining({ id: 'never-disable-timeout', status: 'passed', kind: 'rule', body: false, examples: [] }),
      expect.objectContaining({ id: 'connect-timeout', status: 'passed', kind: 'fact', body: false, value: 'there is none.' }),
    ]);
  });

  it('a unit with a body has no `body` in its record', async () => {
    const r = runner();
    r.unit('one-client', { when: 'x.', do: 'y.' }, noop);
    await r.run();
    expect(r.records[0]!.record).not.toHaveProperty('body');
  });

  it('takes questions, and goes through `skip`, `only` and a loop like any unit', async () => {
    const r = runner();
    const ask = { scenario: 'The code uploads a file that can take two minutes.', question: 'What does the agent do?', options: { raise: 'Set `timeout` above 10000', off: 'Set `timeout: 0`' }, expect: 'raise' };
    r.unit('never-disable-timeout', { when: 'x.', do: 'y.', ask });
    r.unit.skip('skipped-advice', { when: 'x.', do: 'y.' });
    for (const n of [1, 2]) r.unit(`advice-${n}`, { when: 'x.', do: 'y.' });
    expect(r.tests.map((t) => t.how)).toEqual(['', 'skip', '', '']);
    expect(await r.run()).toEqual(['ok', 'ok', 'ok']);
    expect(r.records.map((x) => x.record.id)).toEqual(['never-disable-timeout', 'advice-1', 'advice-2']);
    expect(r.records[0]!.record).toMatchObject({ body: false, ask: [{ id: 'never-disable-timeout', ...ask }] });
  });

  it('takes no `examples` in a spec: a block comes from the body, with `u.example`', async () => {
    const r = runner();
    r.unit('init-first', { when: 'x.', do: 'y.', examples: [{ lang: 'sh', text: 'npx skillunit init skills/my-skill' }] } as never);
    expect(await r.run()).toEqual(['unit `init-first`: unknown key `examples` (allowed: target, when, do, value, decide, paths, unknown, evenWhen, values, ask)']);
  });

  it('a fact with no body needs `value`, and a third argument that is not a function fails', async () => {
    const r = runner();
    r.unit('connect-timeout', { when: 'x.' });
    r.unit('one-client', { when: 'x.', do: 'y.' }, 5000 as never);
    expect(await r.run()).toEqual([
      'unit `connect-timeout`: the fact has no Value; a unit with no body gives `value` in its spec',
      'unit `one-client`: the third argument is the body of the test, a function; leave it out for a unit no test proves',
    ]);
    expect(r.records.map((x) => x.record.status)).toEqual(['failed', 'failed']);
  });
});

describe('ask()', () => {
  const question = { scenario: 'The user wants a request repeated when the server answers 503.', question: 'Which file does the agent read?', options: { retries: '`features/retries.md`', errors: '`features/errors.md`' }, expect: 'retries' };

  it('resolves state at test time and never attaches the active setup', async () => {
    const r = runner();
    let calls = 0;
    r.setup('demo', { file: 'demo.md', title: 'Demo', when: 'Use it', description: 'Demo.' });
    r.ask('sync', { ...question, state: null });
    r.ask('async', { ...question, label: 'API', state: async () => ({ count: ++calls, omit: undefined }) });
    expect(calls).toBe(0);
    expect(await r.run()).toEqual(['ok', 'ok', 'ok']);
    expect(r.records[1]!.record).toMatchObject({ state: null });
    expect(r.records[2]!.record).toMatchObject({ label: 'API', state: { count: 1 } });
    for (const { record } of r.records.slice(1)) {
      expect(record).not.toHaveProperty('setup');
      expect(record).not.toHaveProperty('skillFile');
      expect(record).toStrictEqual(JSON.parse(JSON.stringify(record)));
    }
  });

  it('records rejected state and invalid combinations as failed questions', async () => {
    const circular: unknown[] = [];
    circular.push(circular);
    for (const more of [
      { state: undefined }, { state: circular }, { state: 1n }, { state: () => undefined },
      { state: Symbol() }, { state: () => () => null }, { state: async () => { throw new Error('offline'); } },
      { state: {}, file: 'demo.md' }, { state: {}, section: 'Title' }, { state: {}, with: 'all' },
      { state: {}, label: ' ' }, { state: {}, label: 'a\nb' }, { label: 'API' },
    ]) {
      const r = runner();
      r.ask('invalid', { ...question, ...more });
      const [error] = await r.run();
      expect(error).toMatch(/state|label|offline/);
      expect(r.records[0]!.record).toMatchObject({ status: 'failed', kind: 'question', error });
    }
  });

  it('leaves a record of the question, about the file it names', async () => {
    const r = runner();
    r.ask('which-file-for-retries', { file: 'features/index.md', ...question, with: 'features/retries.md', section: 'Files' });
    expect(r.tests.map((t) => t.name)).toEqual(['question which-file-for-retries: Which file does the agent read?']);
    expect(await r.run()).toEqual(['ok']);
    expect(r.records[0]!.record).toEqual({
      skillunit: 2,
      id: 'which-file-for-retries',
      file: expect.stringMatching(/create\.test\.ts$/),
      line: expect.any(Number),
      test: 'question which-file-for-retries: Which file does the agent read?',
      status: 'passed',
      kind: 'question',
      skillFile: 'features/index.md',
      ask: [{ id: 'which-file-for-retries', ...question, with: 'features/retries.md', section: 'Files' }],
    });
  });

  it('without `file`, the question is about SKILL.md', async () => {
    const r = runner();
    r.ask('which-file-for-retries', question);
    await r.run();
    expect(r.records[0]!.record).toMatchObject({ kind: 'question', skillFile: 'SKILL.md' });
  });

  it('shares its ids with the questions of units, and its record key with none of them', async () => {
    const r = runner();
    r.unit('default-timeout', { when: 'x.', value: 'y.', ask: { ...question, id: 'which-file-for-retries' } }, noop);
    r.ask('which-file-for-retries', question);
    r.ask('default-timeout', question);
    const [, second, third] = await r.run();
    expect(second).toMatch(/^ask `which-file-for-retries`: the question `which-file-for-retries` has the id of a question of the unit `default-timeout` \(.*create\.test\.ts:\d+\); give one of them another `id`$/);
    // A question may take the id of a unit that has no question of that id.
    expect(third).toBe('ok');
    expect(new Set(r.records.map((x) => x.key)).size).toBe(3);
    expect(r.records[1]!.record).toMatchObject({ kind: 'question', status: 'failed', error: second });
  });

  it('says what is wrong, and fails its test', async () => {
    const message = async (id: string, spec: unknown) => {
      const r = runner();
      r.ask(id, spec as never);
      const [m] = await r.run();
      return { message: m, records: r.records.map((x) => x.record) };
    };
    expect((await message('which-file', { ...question, expect: 'index' })).message).toBe('ask `which-file`: `expect` is "index", which is not an option (use one of: retries, errors, none)');
    expect((await message('which-file', { ...question, file: '' })).message).toBe('ask `which-file`: `file` must be the path of a built file of the skill, such as `SKILL.md`');
    expect((await message('which-file', { ...question, with: ['SKILL.md'] })).message).toBe('ask `which-file`: `with` lists SKILL.md, the file the question is about; remove it');
    expect((await message('which-file', { ...question, file: '../README.md' })).message).toBe('ask `which-file`: `file` is ../README.md, which is outside the skill folder; it must be a built file of the skill, such as `SKILL.md`');
    expect((await message('which-file', { ...question, with: '../README.md' })).message).toBe('ask `which-file`: `with` lists ../README.md, which is outside the skill folder; the model reads only files of the skill');
    // A path that climbs and comes back stays in the folder.
    expect((await message('which-file', { ...question, file: 'features/../SKILL.md', with: './features/retries.md' })).message).toBe('ok');
    expect((await message('which-file', { ...question, id: 'other' })).message).toBe('ask `which-file`: unknown key `id` (allowed: file, scenario, question, options, expect, with, section)');
    const bad = await message('Which File', question);
    expect(bad.message).toBe('ask `Which File`: the id must be kebab-case, such as `which-file-for-retries`');
    expect(bad.records).toEqual([]);
  });
});

describe('skip, only, and the runner', () => {
  it('pass through to the runner\'s own `skip` and `only`; a skipped test writes nothing', async () => {
    const r = runner();
    r.unit.skip('one-client', { when: 'x.', do: 'y.' }, noop);
    r.unit.only('retry-delay', { when: 'x.', value: 'y.' }, noop);
    expect(r.tests.map((t) => `${t.how} ${t.name}`)).toEqual(['skip rule one-client: y.', 'only fact retry-delay: y.']);
    await r.run();
    expect(r.records.map((x) => x.record.id)).toEqual(['retry-delay']);
  });

  it('a runner without `skip` says so when it is used', () => {
    const r = runner({ skip: false });
    expect(() => r.unit.skip('one-client', { when: 'x.', do: 'y.' }, noop)).toThrow("unit.skip: the runner's `it` has no `skip`");
  });

  it('gives the runner functions that declare no parameter, which no runner reads as one that calls `done` or takes fixtures', () => {
    const r = runner();
    r.unit('one-client', { when: 'x.', do: 'y.' }, (_u, _ctx) => {});
    r.unit('never-disable-timeout', { when: 'x.', do: 'y.' });
    r.unit.skip('retry-delay', { when: 'x.', do: 'y.' }, noop);
    r.unit.only('default-timeout', { when: 'x.', do: 'y.' }, noop);
    r.setup('retries', { file: 'features/retries.md', title: 'Retries', when: 'Retry a request', description: 'How a request is retried.' });
    r.ask('which-file', { file: 'SKILL.md', scenario: 'A request hangs.', question: 'Which file?', options: { timeouts: 'timeouts', errors: 'errors' }, expect: 'timeouts' });
    expect(r.tests.map((t) => t.fn.length)).toEqual([0, 0, 0, 0, 0, 0]);
    // Playwright Test reads the source of the function: a parameter of any form, a rest one too, is refused.
    for (const t of r.tests) expect(t.fn.toString()).toMatch(/^async function\s*\(\s*\)/);
  });

  it('the context is the first argument when the runner passes one, or else `this`', async () => {
    const seen: unknown[] = [];
    const tests: ((this: unknown, ...args: unknown[]) => unknown)[] = [];
    const fake = ((_name: string, fn: (typeof tests)[number]) => void tests.push(fn)) as RunnerIt<unknown>;
    const { unit, ask, setup } = createUnit(fake, { write: () => {}, locate: (ctx) => void seen.push(ctx) as undefined });
    const bodies: unknown[] = [];
    unit('one-client', { when: 'x.', do: 'y.' }, (_u, ctx) => void bodies.push(ctx));
    ask('which-file', { file: 'SKILL.md', scenario: 'A request hangs.', question: 'Which file?', options: { timeouts: 'timeouts', errors: 'errors' }, expect: 'timeouts' });
    setup('retries', { file: 'features/retries.md', title: 'Retries', when: 'Retry a request', description: 'How a request is retried.' });
    const argument = { from: 'argument' };
    const self = { from: 'this' };
    for (const t of tests) await t.call(self, argument);
    for (const t of tests) await t.call(self);
    expect(seen).toEqual([argument, argument, argument, self, self, self]);
    expect(bodies).toEqual([argument, self]);
  });

  it('passes what follows the body to the runner, such as a timeout', () => {
    const r = runner();
    r.unit('one-client', { when: 'x.', do: 'y.' }, noop, 5000);
    expect(r.tests[0]!.rest).toEqual([5000]);
  });

  it('gives each declaration a key of its own, a loop that repeats an id included', async () => {
    const r = runner();
    for (const code of [503, 503, 404]) r.unit(`status-${code}`, { when: 'x.', value: `${code}.` }, noop);
    r.unit('status-503', { when: 'x.', value: 'y.' }, noop);
    await r.run();
    const keys = r.records.map((x) => x.key);
    expect(new Set(keys).size).toBe(4);
    expect(r.records.map((x) => x.record.id)).toEqual(['status-503', 'status-503', 'status-404', 'status-503']);
  });
});

describe('the `test` option', () => {
  const file = { file: 'features/retries.md', title: 'Retries', when: 'Retry a request', description: 'How a request is retried.' };
  const question = { file: 'SKILL.md', scenario: 'A request hangs.', question: 'Which file?', options: { timeouts: 'timeouts', errors: 'errors' }, expect: 'timeouts' };

  /** A runner that gets the steps of each test, and runs none of them itself. */
  function stepped(options: Partial<CreateUnitOptions<{ n: number }>> = {}) {
    const tests: { how: string; title: string; steps: UnitSteps; rest: unknown[] }[] = [];
    const fake = (() => {}) as RunnerIt<{ n: number }>;
    let calls: string[] = [];
    fake.skip = () => void calls.push('skip');
    fake.only = () => void calls.push('only');
    const { records, write, remove } = keyed((record) => record);
    const made = createUnit<{ n: number }>(fake, {
      write,
      remove,
      test: (register, title, steps, ...rest) => {
        calls = [];
        register(title, () => {});
        tests.push({ how: calls[0] ?? '', title, steps: steps({ n: 1 }), rest });
      },
      ...options,
    });
    return { ...made, tests, records };
  }

  it('gets the runner\'s `it`, `it.skip` or `it.only`, the title, and what follows the body, for unit(), ask() and setup()', () => {
    const r = stepped();
    r.unit('one-client', { when: 'x.', do: 'y.' }, noop, 5000, 'more');
    r.unit.skip('retry-delay', { when: 'x.', value: 'y.' }, noop);
    r.unit.only('default-timeout', { when: 'x.', value: 'y.' }, noop);
    r.setup.only('retries', file);
    r.ask.skip('which-file', question, 10);
    expect(r.tests.map((t) => [t.how, t.title, t.rest])).toEqual([
      ['', 'rule one-client: y.', [5000, 'more']],
      ['skip', 'fact retry-delay: y.', []],
      ['only', 'fact default-timeout: y.', []],
      ['only', 'file retries: Retries', []],
      ['skip', 'question which-file: Which file?', [10]],
    ]);
  });

  it('a test whose steps never reach `end` keeps the record that says it did not finish', async () => {
    const r = stepped();
    r.unit('one-client', { when: 'x.', do: 'y.' }, noop);
    r.setup('retries', file);
    r.ask('which-file', question);
    for (const t of r.tests) {
      await t.steps.start();
      await t.steps.body();
    }
    expect(r.records.map((x) => [x.id, x.status, (x as { error?: string }).error])).toEqual(
      ['one-client', 'retries', 'which-file'].map((id) => [id, 'failed', 'the test did not finish, because it timed out or the run stopped before it ended']),
    );
  });

  it('`end(error)` writes the failed record with that error\'s message, and does not throw', async () => {
    const r = stepped();
    r.unit('one-client', { when: 'x.', do: 'y.', ask: { scenario: 's.', question: 'q?', expect: 'yes' } }, noop);
    r.setup('retries', file);
    r.ask('which-file', question);
    for (const t of r.tests) {
      await t.steps.start();
      await t.steps.body();
      await t.steps.end(new Error('expected 1 to equal 10000'));
    }
    expect(r.records.map((x) => [x.id, x.status, (x as { error?: string }).error])).toEqual(['one-client', 'retries', 'which-file'].map((id) => [id, 'failed', 'expected 1 to equal 10000']));
    expect(r.records[0]).toMatchObject({ ask: [{ id: 'one-client' }] });
  });

  it('what a passed body must have done is checked by `end()`, not before', async () => {
    const r = stepped({ assertions: () => 0 });
    r.unit('no-value', { when: 'x.' }, noop);
    r.unit('typed-number', { when: 'x.', do: 'wait 10 seconds.' }, (u) => void u);
    r.unit('asserts-nothing', { when: 'x.', do: 'y.' }, noop);
    for (const [i, message] of [/the fact has no Value/, /the number 10 in `Do`/, /the body made no assertion/].entries()) {
      const { steps } = r.tests[i]!;
      await steps.start();
      await steps.body();
      await expect(steps.end()).rejects.toThrow(message);
      expect(r.records[i]).toMatchObject({ status: 'failed', error: expect.stringMatching(message) });
    }
  });

  it('a body whose work goes on after it returned: the assertions of both count, and `end` sees the value set late', async () => {
    let count = 0;
    const r = stepped({ assertions: () => count });
    let later = () => {};
    r.unit('default-timeout', { when: 'x.' }, (u) => void (later = () => (count++, u.value('seen late.'))));
    const { steps } = r.tests[0]!;
    await steps.start();
    steps.body();
    later();
    await steps.end();
    expect(r.records[0]).toMatchObject({ status: 'passed', value: 'seen late.' });
  });

  it('a spec with a mistake: `start` throws, and `end` with an error or none keeps the mistake in the record', async () => {
    const r = stepped();
    r.unit('a-unit', { when: 'x.', do: 'y.', value: 'z.' }, noop);
    r.unit('no-spec', null as never, noop);
    r.setup('retries', { ...file, title: '' });
    r.ask('which-file', { ...question, expect: 'index' });
    for (const [i, message] of [/`do` and `value` are two kinds/, /the spec must be an object/, /`title` must be text/, /`expect` is "index"/].entries()) {
      const { steps } = r.tests[i]!;
      await expect(steps.start()).rejects.toThrow(message);
      await steps.end(new Error('the hook of the runner'));
      expect(r.records[i]).toMatchObject({ status: 'failed', error: expect.stringMatching(message) });
      await expect(steps.end()).rejects.toThrow(message);
    }
  });

  it('`end` called again replaces what it wrote, as a runner that reports a failure late needs', async () => {
    const r = stepped();
    r.unit('one-client', { when: 'x.', do: 'y.' }, noop);
    const { steps } = r.tests[0]!;
    await steps.start();
    await steps.body();
    await steps.end();
    expect(r.records[0]!.status).toBe('passed');
    await steps.end(new Error('Expected 1 to be 2.'));
    expect(r.records).toEqual([expect.objectContaining({ status: 'failed', error: 'Expected 1 to be 2.' })]);
  });

  it('`end()` with no error, after a body that threw: the unit did not pass', async () => {
    const r = stepped();
    r.unit('one-client', { when: 'x.', do: 'y.' }, () => {
      throw new Error('at once');
    });
    r.unit('retry-delay', { when: 'x.', do: 'y.' }, () => Promise.reject(new Error('later')));
    for (const { steps } of r.tests) {
      await steps.start();
      await Promise.resolve()
        .then(() => steps.body())
        .catch(() => {});
      await steps.end();
    }
    expect(r.records.map((x) => [x.status, (x as { error?: string }).error])).toEqual([['failed', 'at once'], ['failed', 'later']]);
  });

  it('gives back what the body returned, and leaves a thenable that is no promise alone', () => {
    const r = stepped();
    const chain = { then: () => expect.unreachable('a chain of commands is for the runner to run') };
    r.unit('one-client', { when: 'x.', do: 'y.' }, () => chain);
    expect(r.tests[0]!.steps.body()).toBe(chain);
  });

  it('`end` with an error the runner throws to skip a test takes the record out', async () => {
    const r = stepped({ isSkip: (e) => e === 'skip' });
    r.unit('one-client', { when: 'x.', do: 'y.' }, noop);
    const { steps } = r.tests[0]!;
    await steps.start();
    expect(r.records).toHaveLength(1);
    await steps.end('skip');
    expect(r.records).toEqual([]);
  });
});

describe('the message of an error', () => {
  it('has no colours: the record is a file, and a runner may put them in whatever the terminal is', async () => {
    const r = runner();
    r.unit('one-client', { when: 'x.', do: 'y.' }, () => {
      throw new Error('Expected: \u001b[32m2\u001b[39m');
    });
    await r.run();
    expect(r.records[0]!.record).toMatchObject({ error: 'Expected: 2' });
  });

  it('a body that throws `undefined` fails its unit, as any other error', async () => {
    const r = runner();
    r.unit('one-client', { when: 'x.', do: 'y.' }, () => Promise.reject(undefined));
    await Promise.resolve(r.tests[0]!.fn({ n: 1 })).catch(() => {});
    expect(r.records[0]!.record).toMatchObject({ status: 'failed', error: 'undefined' });
  });
});

describe('the place in a stack', () => {
  it('skips the frames of the helper and of Node, and reads V8 and other engines', () => {
    const own = pathOf(new URL('./create.ts', import.meta.url).href);
    const v8 = ['Error', `    at unit (${own}:80:21)`, '    at /p/src/a.test.ts:12:3', '    at node:internal/modules:1:1'].join('\n');
    expect(callerPlace(v8)).toEqual({ file: '/p/src/a.test.ts', line: 12 });
    expect(callerPlace(['Error', '    at Object.<anonymous> (file:///p/my%20tests/a.test.ts:7:5)'].join('\n'))).toEqual({ file: '/p/my tests/a.test.ts', line: 7 });
    expect(callerPlace(['unit@http://localhost/x.js:1:1', 'suite@file:///p/b.test.js:30:9'].join('\n'))).toEqual({ file: 'http://localhost/x.js', line: 1 });
    expect(callerPlace(['    at node:internal/x:1:1', '    at <anonymous>'].join('\n'))).toBeUndefined();
    expect(callerPlace(undefined)).toBeUndefined();
  });

  it.each(['/p/My Project/a.test.js', '/p/@work/a.test.js', '/p/p (old)/a.test.js', 'C:/Users/My Name/a.test.js'])('reads a path with spaces, `@` and parentheses whole, and not the frame after it: %s', (file) => {
    const after = '    at run (/p/node_modules/runner/index.js:1:1)';
    expect(callerPlace(['Error', `    at f (${file}:7:3)`, after].join('\n'))).toEqual({ file, line: 7 });
    expect(callerPlace(['Error', `    at ${file}:7:3`, after].join('\n'))).toEqual({ file, line: 7 });
    if (file.startsWith('/')) expect(callerPlace(['Error', `    at ${new URL(`file://${file}`).href}:7:3`, after].join('\n'))).toEqual({ file, line: 7 });
  });

  it('reads a Windows file URL as a Windows path', () => {
    expect(pathOf('file:///C:/p/a.test.ts')).toBe('C:/p/a.test.ts');
    expect(pathOf('/p/a.test.ts')).toBe('/p/a.test.ts');
  });
});
