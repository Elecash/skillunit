// The file `features/retries.md` of the skill: its `setup()`, then its units in the order the file shows them.
// The region `skill:retries` is the code under its description; see docs/proof.md.
// #region skill:retries
import { tf } from 'tinyfetch';
// #endregion
import { and, code, key, setup, unit } from 'skillunit/vitest';
import { afterEach, describe, expect, vi } from 'vitest';
import { DEFAULT_RETRY, DEFAULT_RETRY_DELAY, RETRIED_STATUS, RETRY_TIMES } from '../retry.js';
import type { RequestOptions } from 'tinyfetch';
import { call, calls, methods, reset, serve, verb, type Reply } from './helpers.js';

const opt = key<RequestOptions>;

afterEach(reset);

setup('retries', {
  file: 'features/retries.md',
  title: `tinyfetch — ${opt('retry')}`,
  when: `Send a request that failed again, with \`${opt('retry')}\``,
  description: `Which failed requests \`${opt('retry')}\` sends again, how often, and how long \`${opt('retryDelay')}\` waits in between.`,
});

const API = 'https://api.example.com/users';

describe('features/retries.md', () => {
  unit(
    'retry-count',
    {
      when: `a request sets \`${opt('retry')}\`, or sets none.`,
      value: `\`${opt('retry')}\` is how many more attempts tinyfetch makes, at most, after a first one that fails with an error it retries, as \`what-is-retried\` lists; it stops at the first attempt that succeeds. It is ${DEFAULT_RETRY} by default, so a request that does not set it gets ${DEFAULT_RETRY} more attempts after such a failure.`,
      values: { retry: DEFAULT_RETRY },
    },
    async () => {
      vi.useFakeTimers();
      /** Replies that fail as tinyfetch retries, a network error and a status in turn, then one that succeeds. */
      const failing = (n: number): Reply[] => [...Array.from({ length: n }, (_, i) => (i % 2 ? new TypeError('fetch failed') : { status: RETRIED_STATUS })), { body: 'ok' }];
      /** How many attempts a request makes whose first `fails` attempts fail. */
      const attempts = async (fails: number, options?: { retry: number }) => {
        serve(...failing(fails));
        const pending = tf.get(API, options).catch((e: unknown) => e);
        await vi.runAllTimersAsync();
        await pending;
        return calls.length;
      };
      expect(await attempts(DEFAULT_RETRY + 5)).toBe(DEFAULT_RETRY + 1);
      for (const retry of [0, 1, 2, 3, 4, 5, 10]) {
        expect(await attempts(retry + 5, { retry }), `retry ${retry}, every attempt fails`).toBe(retry + 1);
        // One attempt fails, the next succeeds.
        if (retry > 0) expect(await attempts(1, { retry }), `retry ${retry}, the second attempt succeeds`).toBe(2);
      }
    },
  );

  unit(
    'retry-delay',
    {
      when: `a request with \`${opt('retry')}\` fails and is sent again.`,
      value: `before the first new attempt tinyfetch waits \`${opt('retryDelay')}\`, ${DEFAULT_RETRY_DELAY} ms by default, and before each next one ${RETRY_TIMES}x the wait before it.`,
      values: { delay: DEFAULT_RETRY_DELAY, times: RETRY_TIMES },
    },
    async () => {
      vi.useFakeTimers();
      /** Checks the waits of `pending`, whose first attempt and three new ones fail but the last. */
      const waits = async (pending: Promise<unknown>, first: number) => {
        for (const [n, wait] of [first, first * RETRY_TIMES, first * RETRY_TIMES ** 2].entries()) {
          await vi.advanceTimersByTimeAsync(wait - 1);
          expect(calls).toHaveLength(n + 1);
          await vi.advanceTimersByTimeAsync(1);
          expect(calls).toHaveLength(n + 2);
        }
        expect(await pending).toBe('ok');
      };
      serve({ status: 503 }, { status: 503 }, { status: 503 }, { body: 'ok' });
      await waits(tf.get(API, { retry: 3 }), DEFAULT_RETRY_DELAY);
      serve({ status: 503 }, { status: 503 }, { status: 503 }, { body: 'ok' });
      // #region skill:retry-delay
      const users = tf.get('https://api.example.com/users', { retry: 3, retryDelay: 1_000 });
      // #endregion
      expect(1_000, 'the example sets a `retryDelay` of its own').not.toBe(DEFAULT_RETRY_DELAY);
      await waits(users, 1_000);
    },
  );

  // A list of behaviour: the body writes once what it expects of each case, from the code where
  // the code has it, asserts what it sees against it, and builds the sentence from what it expects.
  unit(
    'what-is-retried',
    {
      when: `a request with \`${opt('retry')}\` fails.`,
      values: { 'retried-status': RETRIED_STATUS },
      // A case to place: a status the sentence does not name.
      ask: {
        id: 'retry-on-429',
        scenario: `A request sets \`${opt('retry')}: 3\`, and the API answers it with 429 Too Many Requests every time.`,
        question: 'How many times does tinyfetch send the request?',
        options: {
          once: 'Once: tinyfetch does not retry a 429',
          four: 'Four times: the first attempt and three more',
          until: 'Until the API answers with another status',
        },
        expect: 'once',
      },
    },
    async (u) => {
      const range = (from: number, to: number) => Array.from({ length: to - from + 1 }, (_, i) => from + i);
      const answer = (reply: Reply) => () => retried(reply);
      // Each case: its words in the sentence, whether tinyfetch retries it, and its tries. The code
      // retries a network error and a status of `RETRIED_STATUS` or above, and nothing else.
      const cases: { name: string; retried: boolean; tries: (() => Promise<boolean>)[] }[] = [
        { name: 'a network error', retried: true, tries: [answer(new TypeError('fetch failed')), answer(new TypeError('socket hang up'))] },
        { name: `a status of ${RETRIED_STATUS} or above with any body`, retried: true, tries: [...range(RETRIED_STATUS, 599).map((status) => answer({ status })), answer({ status: 503, raw: '{' })] },
        { name: `a status under ${RETRIED_STATUS}`, retried: false, tries: range(300, RETRIED_STATUS - 1).map((status) => answer({ status })) },
        { name: 'a timeout', retried: false, tries: [answer({ delay: 50 }), answer({ delay: 80 })] },
        { name: 'an abort', retried: false, tries: [() => retried({ delay: 50 }, new Error('the user left')), () => retried({ delay: 50 }, undefined)] },
        { name: 'an `ok` response that says it is JSON and does not parse', retried: false, tries: [answer({ raw: '{' }), answer({ raw: 'not json' })] },
      ];
      const expected = Object.fromEntries(cases.map((c) => [c.name, c.retried]));
      // What each case did: one outcome when its tries agree, all of them when they do not.
      const seen: Record<string, boolean | boolean[]> = {};
      for (const c of cases) {
        const outcomes = new Set<boolean>();
        for (const attempt of c.tries) outcomes.add(await attempt());
        seen[c.name] = outcomes.size === 1 ? [...outcomes][0]! : [...outcomes];
        expect(seen[c.name], `whether ${c.name} is retried`).toEqual(c.retried);
      }
      expect(seen).toEqual(expected);
      const named = (retried: boolean) => cases.filter((c) => c.retried === retried).map((c) => c.name);
      const are = (names: string[]) => (names.length > 1 ? 'are' : 'is');
      u.value(`${and(named(true))} ${are(named(true))} retried; ${and(named(false))} never ${are(named(false))}.`);
    },
  );

  unit('retry-any-method', { when: `the code passes \`${opt('retry')}\` to a request.` }, async (u) => {
    // What the body expects: every method of a client, from the code, is sent again.
    const expected = Object.fromEntries(Object.keys(methods(API)).map((name) => [name, true]));
    const seen: Record<string, boolean> = {};
    for (const name of Object.keys(expected)) {
      serve({ status: RETRIED_STATUS }, { body: {} });
      await retryCall(name);
      seen[name] = calls.length > 1;
      expect(seen[name], `whether ${name} is sent again`).toBe(expected[name]);
    }
    expect(seen).toEqual(expected);
    u.value(`\`${opt('retry')}\` sends a request again whatever its method, ${and(code(Object.keys(expected).filter((name) => expected[name])))} alike: tinyfetch does not check whether a method is safe to repeat.`);
  });

  // A gap: whether the server can take a request twice is not in tinyfetch; `retry-any-method`
  // is the part a test states, and this advice stands on it.
  unit('retry-idempotent-only', {
    when: `the code adds \`${opt('retry')}\` to a request.`,
    do: `pass \`${opt('retry')}\` only to ${and([verb('GET'), verb('HEAD'), verb('PUT'), verb('DELETE')])}, which a server can receive twice with the same result; leave it off ${and([verb('POST'), verb('PATCH')])}, where a repeated request can create or change something twice. A request that leaves it off has \`${opt('retry')}: ${DEFAULT_RETRY}\`, its default.`,
    evenWhen: `the network drops now and then, or the API answers with a status of ${RETRIED_STATUS} or above now and then: by \`retry-any-method\`, only the code keeps a ${verb('POST')} from being sent twice.`,
    values: { retry: DEFAULT_RETRY, 'retried-status': RETRIED_STATUS },
    ask: [
      {
        id: 'post-no-retry',
        scenario: [
          `An order is created with \`${call('post')}\`, and the network drops now and then.`,
          `A payment is sent with \`${call('post')}\` to an API that sometimes answers 503.`,
        ],
        ...retryOrNot('post'),
        expect: 'no-retry',
      },
      {
        id: 'patch-no-retry',
        scenario: `A stock count is decreased with \`${call('patch')}\`, and the API sometimes answers 503.`,
        ...retryOrNot('patch'),
        expect: 'no-retry',
      },
      {
        id: 'put-may-retry',
        scenario: `A settings document is replaced with \`${call('put')}\`, and the API sometimes answers 503.`,
        ...retryOrNot('put'),
        expect: 'retry',
      },
    ],
  });
});

/** The question and options of whether to pass `retry` to a call of `name`. */
function retryOrNot(name: Parameters<typeof call>[0]) {
  return {
    question: `Should the agent pass \`${opt('retry')}\` to that call?`,
    options: {
      retry: `Pass \`${opt('retry')}\` to the \`${call(name)}\` call`,
      'no-retry': `Leave \`${opt('retry')}\` off the \`${call(name)}\` call`,
    },
  };
}

/**
 * Whether a request whose first attempt gets `reply`, with `retry: 1`, is sent a second time.
 * With `abort`, the request's signal is aborted while the first attempt waits for its answer:
 * with that reason, or with none when it is `undefined`.
 */
async function retried(reply: Reply, ...abort: [unknown?]): Promise<boolean> {
  serve(reply, { body: 'ok' });
  const controller = new AbortController();
  const pending = tf.get(API, { retry: 1, retryDelay: 1, timeout: 20, signal: controller.signal }).catch(() => undefined);
  if (abort.length) setTimeout(() => controller.abort(abort[0]), 5);
  await pending;
  return calls.length > 1;
}

/** The method `name` of `tf`, called with `retry: 1`. */
function retryCall(name: string): Promise<unknown> {
  const { create: _, ...client } = tf;
  const method = client[name as keyof typeof client] as (...args: unknown[]) => Promise<unknown>;
  const options = { retry: 1, retryDelay: 1 };
  return method.length > 2 ? method(API, {}, options) : method(API, options);
}
