/**
 * Deterministic acceptance scenarios on a copy of tinyfetch: each changes tinyfetch or its skill
 * and lists the exact findings SkillUnit must report.
 */
import type { App } from './app.js';

export interface Expected {
  proof?: string[];
  proofWarnings?: string[];
}

export interface Scenario {
  name: string;
  change: string;
  apply(app: App): void | Promise<void>;
  expect: Expected;
}

const TESTS = {
  index: 'src/skill/index.test.ts',
  clients: 'src/skill/clients.test.ts',
  errors: 'src/skill/errors.test.ts',
  requests: 'src/skill/requests.test.ts',
  retries: 'src/skill/retries.test.ts',
  timeouts: 'src/skill/timeouts.test.ts',
};

const RETRY_RULE = "do: `pass \\`${opt('retry')}\\` only to ${and([verb('GET'), verb('HEAD'), verb('PUT'), verb('DELETE')])}, which a server can receive twice with the same result; leave it off ${and([verb('POST'), verb('PATCH')])}, where a repeated request can create or change something twice. A request that leaves it off has \\`${opt('retry')}: ${DEFAULT_RETRY}\\`, its default.`,";

function unitCall(text: string, id: string): { start: number; end: number } {
  const start = text.indexOf(`  unit(\n    '${id}',`) >= 0 ? text.indexOf(`  unit(\n    '${id}',`) : text.indexOf(`  unit('${id}',`);
  if (start < 0) throw new Error(`scenario edit: no unit(${id})`);
  const close = text.indexOf('\n  );\n', start);
  const short = text.indexOf('\n  });\n', start);
  const end = [close, short].filter((i) => i >= 0).sort((a, b) => a - b)[0]!;
  return { start, end: end + (end === close ? '\n  );\n'.length : '\n  });\n'.length) };
}

const usage: Scenario[] = [
  {
    name: 'ignored option',
    change: 'stop reading `retryDelay` in the code, leave its type and the skill',
    apply(app) {
      app.edit('src/request.ts', '    options.retry,\n    options.retryDelay,\n', '    options.retry,\n    undefined,\n');
      app.commit('Ignore retryDelay');
    },
    expect: { proof: ['retry-delay', 'timeout-per-attempt', 'what-is-retried', '../skillunit.yaml'] },
  },
  {
    name: 'renamed function',
    change: 'rename `create` to `createClient` in the code, leave the skill',
    apply(app) {
      app.edit('src/client.ts', 'export function create(', 'export function createClient(');
      app.edit('src/client.ts', 'export const tf: Client & { create: typeof create } = { ...create(), create };', 'export const tf: Client & { createClient: typeof createClient } = { ...createClient(), createClient };');
      app.edit('src/index.ts', 'export { create, tf,', 'export { createClient, tf,');
      app.commit('Rename create to createClient');
    },
    expect: { proof: ['../skillunit.yaml'] },
  },
  {
    name: 'removed option used by examples',
    change: 'remove the `query` option, which the examples of two units pass',
    apply(app) {
      app.edit('src/types.ts', '  /** Query parameters, encoded and appended to the path. */\n  query?: Record<string, string | number | boolean>;\n', '');
      app.edit('src/request.ts', '  for (const [key, value] of Object.entries(options.query ?? {})) url.searchParams.set(key, String(value));\n', '');
      app.commit('Drop query');
    },
    expect: { proof: ['../skillunit.yaml'] },
  },
  {
    name: 'wrong package',
    change: 'change the package name in the import of the test of a file, which is its code',
    apply(app) {
      app.edit(TESTS.timeouts, "import { tf, TimeoutError } from 'tinyfetch';", "import { tf, TimeoutError } from 'tiny-fetch';");
      app.build();
      app.commit('Typo in the package name');
    },
    expect: { proof: ['../skillunit.yaml'] },
  },
  {
    name: 'test file that throws as it loads',
    change: 'add a statement that throws to the top of the test of a file, which still type-checks',
    apply(app) {
      app.edit(TESTS.timeouts, "import { tf, TimeoutError } from 'tinyfetch';\n", "import { tf, TimeoutError } from 'tinyfetch';\n\nnew URL('not a url');\n");
      app.build();
      app.commit('A statement that throws');
    },
    expect: { proof: ['../skillunit.yaml', 'SKILL.md', 'features/timeouts.md'] },
  },
  {
    name: 'ambiguous rule, not rebuilt',
    change: 'weaken the wording of a unit with no body, and leave the skill',
    apply(app) {
      app.edit(TESTS.retries, RETRY_RULE, "do: 'think about whether `retry` suits the method before you enable it.',");
      app.commit('Soften the retry rule');
    },
    expect: { proof: ['retry-idempotent-only'] },
  },
  {
    name: 'unit declared with no body',
    change: 'declare a fact that no test proves, at the end of the test of its file',
    apply(app) {
      const unit = "\nunit('timeout-error-names-its-limit', {\n  when: 'code reads a `TimeoutError`.',\n  value: '`error.timeout` is the limit in milliseconds that the request went over.',\n});\n";
      app.write(TESTS.timeouts, app.read(TESTS.timeouts) + unit);
      app.build();
      app.commit('Add a unit about TimeoutError');
    },
    expect: {},
  },
  {
    name: 'README: renamed option',
    change: 'in `src/types.ts`, rename the option `retryDelay` to `backoff`',
    apply(app) {
      app.edit('src/types.ts', '  retryDelay?: number;', '  backoff?: number;');
      app.commit('Rename retryDelay to backoff');
    },
    expect: { proof: ['../skillunit.yaml'] },
  },
  {
    name: 'an example that breaks a rule',
    change: 'turn the example of `retry-delay` into a retried POST, against `retry-idempotent-only`',
    apply(app) {
      app.edit(TESTS.retries, "const users = tf.get('https://api.example.com/users', { retry: 3, retryDelay: 1_000 });", "const users = tf.post('https://api.example.com/orders', { item: 42 }, { retry: 3, retryDelay: 1_000 });");
      app.build();
      app.commit('Retry a POST in an example');
    },
    expect: {},
  },
  {
    name: 'README: default changed',
    change: 'in `src/timeout.ts`, change `DEFAULT_TIMEOUT` from `10_000` to `5_000`',
    apply(app) {
      app.edit('src/timeout.ts', 'export const DEFAULT_TIMEOUT = 10_000;', 'export const DEFAULT_TIMEOUT = 5_000;');
      app.commit('Lower the default timeout');
    },
    expect: { proof: ['default-timeout', 'never-disable-timeout'] },
  },
  {
    name: 'README: default changed, skill rebuilt',
    change: 'the same change, then `skillunit check --write`',
    apply(app) {
      app.edit('src/timeout.ts', 'export const DEFAULT_TIMEOUT = 10_000;', 'export const DEFAULT_TIMEOUT = 5_000;');
      app.build();
      app.commit('Lower the default timeout');
    },
    expect: {},
  },
];

const proof: Scenario[] = [
  {
    name: 'proof 1: default changed under a fact and a table',
    change: 'in `src/retry.ts`, change `DEFAULT_RETRY_DELAY` from 300 to 500, leave the skill and the tests',
    apply(app) {
      app.edit('src/retry.ts', 'export const DEFAULT_RETRY_DELAY = 300;', 'export const DEFAULT_RETRY_DELAY = 500;');
      app.commit('Raise the retry delay');
    },
    expect: { proof: ['retry-delay'] },
  },
  {
    name: 'proof 2: a 4xx is now retried',
    change: 'in `src/retry.ts`, lower `RETRIED_STATUS` to 400, leave the skill and the tests',
    apply(app) {
      app.edit('src/retry.ts', 'export const RETRIED_STATUS = 500;', 'export const RETRIED_STATUS = 400;');
      app.commit('Retry 4xx');
    },
    expect: { proof: ['what-is-retried', 'retry-idempotent-only'] },
  },
  {
    name: 'proof 2b: one status retried by a literal',
    change: 'in `src/retry.ts`, retry a 429 too, past the constant, leave the skill and the tests',
    apply(app) {
      app.edit('src/retry.ts', '(isHttpError(error) && error.status >= RETRIED_STATUS)', '(isHttpError(error) && (error.status >= RETRIED_STATUS || error.status === 429))');
      app.commit('Retry 429');
    },
    expect: { proof: ['what-is-retried', '../skillunit.yaml'] },
  },
  {
    name: 'body that asserts nothing',
    change: 'empty the body of `response-value`, so it calls tinyfetch and asserts nothing',
    apply(app) {
      const text = app.read(TESTS.requests);
      const { start, end } = unitCall(text, 'response-value');
      const call = text.slice(start, end);
      const body = call.slice(call.indexOf('    async () => {\n'), call.lastIndexOf('    },\n'));
      app.write(TESTS.requests, text.slice(0, start) + call.replace(body, '    async () => {\n      serve({ body: { id: 1 } });\n      await tf.get(API);\n') + text.slice(end));
      app.commit('Assert nothing');
    },
    expect: { proof: ['response-value', '../skillunit.yaml'] },
  },
  {
    name: 'no value typed twice 1: the constant changes',
    change: 'in `src/retry.ts`, change `RETRY_TIMES` from 2 to 3, and edit nothing else',
    apply(app) {
      app.edit('src/retry.ts', 'export const RETRY_TIMES = 2;', 'export const RETRY_TIMES = 3;');
      app.commit('Triple the wait');
    },
    expect: { proof: ['retry-delay'] },
  },
  {
    name: 'no value typed twice 2: a number typed into a sentence',
    change: 'type a number into the Value of `cancel-with-signal`',
    apply(app) {
      app.edit(TESTS.timeouts, "no attempt starts after the abort.',", "no attempt starts after the abort, within 5 ms.',");
      app.commit('Type a number');
    },
    expect: { proof: ['cancel-with-signal', '../skillunit.yaml'] },
  },
  {
    name: 'proof 3: a unit from a test edited in skill/',
    change: 'edit the `Value` of `default-timeout` in the built skill',
    apply(app) {
      app.edit('skill/features/timeouts.md', 'waits 10 seconds', 'waits 30 seconds');
      app.commit('Say 30 seconds');
    },
    expect: { proof: ['default-timeout'] },
  },
  {
    name: 'proof 4: the test of a unit deleted, and one skipped',
    change: 'delete the `unit()` of `send-a-body`, and turn the one of `response-value` into `unit.skip`',
    apply(app) {
      const text = app.read(TESTS.requests);
      const { start, end } = unitCall(text, 'send-a-body');
      app.write(TESTS.requests, text.slice(0, start) + text.slice(end).replace(/^\n/, ''));
      app.edit(TESTS.requests, "  unit(\n    'response-value',", "  unit.skip(\n    'response-value',");
      app.edit(TESTS.requests, "import { and, code, key, or, setup, unit } from 'skillunit/vitest';", "import { and, code, key, setup, unit } from 'skillunit/vitest';");
      app.commit('Drop one test, skip another');
    },
    expect: { proof: ['send-a-body', 'response-value'] },
  },
  {
    name: 'proof 5: a body that fails',
    change: 'make the assertion of `send-a-body` expect another body',
    apply(app) {
      app.edit(TESTS.requests, "expect(calls[0]!.init.body).toBe(JSON.stringify({ name: 'Ada' }));", "expect(calls[0]!.init.body).toBe(JSON.stringify({ name: 'Bob' }));");
      app.commit('Expect Bob');
    },
    expect: { proof: ['send-a-body', '../skillunit.yaml'] },
  },
  {
    name: 'proof 10: an ordinary test fails',
    change: 'add a test that declares no unit and fails',
    apply(app) {
      app.edit(TESTS.timeouts, "  unit(\n    'cancel-with-signal',", "  it('fails on purpose', () => {\n    expect(1).toBe(2);\n  });\n\n  unit(\n    'cancel-with-signal',");
      app.edit(TESTS.timeouts, "import { afterEach, describe, expect, vi } from 'vitest';", "import { afterEach, describe, expect, it, vi } from 'vitest';");
      app.commit('A failing test');
    },
    expect: { proof: ['../skillunit.yaml'] },
  },
  {
    name: 'proof 9: a file in skill/ that no setup() declares',
    change: 'add `skill/notes.txt`',
    apply(app) {
      app.write('skill/notes.txt', 'notes\n');
      app.commit('Notes');
    },
    expect: { proof: ['notes.txt'] },
  },
  {
    name: 'setup 1: a unit with no setup()',
    change: 'add a test file that declares a unit and no file of the skill',
    apply(app) {
      app.write('src/skill/extra.test.ts', "import { unit } from 'skillunit/vitest';\nimport { expect } from 'vitest';\n\nunit('orphan', { when: 'x.', do: 'y.' }, () => {\n  expect(1).toBe(1);\n});\n");
      app.commit('A unit with no file');
    },
    expect: { proof: ['orphan'] },
  },
  {
    name: 'setup 2: two setup() for one file',
    change: 'add a test file that declares `features/clients.md` again',
    apply(app) {
      app.write('src/skill/extra.test.ts', "import { setup } from 'skillunit/vitest';\n\nsetup('more-clients', { file: 'features/clients.md', title: 'More clients', when: 'Make more clients', description: 'More clients.' });\n");
      app.commit('A second setup for clients.md');
    },
    expect: { proof: ['../src/skill/extra.test.ts'] },
  },
  {
    name: 'setup 3: a number in the description of a file',
    change: 'type a number into the description of `features/retries.md`',
    apply(app) {
      app.edit(TESTS.retries, "description: `Which failed requests \\`${opt('retry')}\\` sends again, how often, and how long \\`${opt('retryDelay')}\\` waits in between.`,", "description: 'Which failed requests tinyfetch sends again, up to 3 times.',");
      app.commit('A number in a description');
    },
    expect: { proof: ['../src/skill/retries.test.ts', '../skillunit.yaml', 'SKILL.md', 'features/retries.md'] },
  },
  {
    name: 'clean',
    change: 'no change',
    apply(app) {
      app.commit('Nothing');
    },
    expect: {},
  },
];

export const scenarios = { usage, proof };
