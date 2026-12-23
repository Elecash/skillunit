---
title: "Example: tinyfetch SKILL.md Built from Tests"
description: "See a complete SKILL.md agent skill compiled by SkillUnit from Vitest unit tests, including type-checked option names, live constants, code regions, and decision questions."
editUrl: "https://github.com/Elecash/skillunit/edit/main/site/src/content/docs/docs/example.md"
---

[tinyfetch](https://github.com/Elecash/skillunit/tree/main/apps/tinyfetch) is a small TypeScript HTTP client included in the SkillUnit repository. Its entire `skill/` directory (`SKILL.md` and `features/*.md`) is compiled directly from its Vitest test suite.

## 1. The test that declares a skill file

In [`src/skill/retries.test.ts`](https://github.com/Elecash/skillunit/blob/main/apps/tinyfetch/src/skill/retries.test.ts), `setup()` declares the output Markdown file and `unit()` ties an instruction to a test. This excerpt uses the project's [test helpers](https://github.com/Elecash/skillunit/blob/main/apps/tinyfetch/src/skill/helpers.ts) and fake timers to check the default retry delay and a custom delay. The code inside `#region skill:retry-delay` becomes the example in the generated file.

```ts
// #region skill:retries
import { tf } from 'tinyfetch';
// #endregion
import { key, setup, unit } from 'skillunit/vitest';
import { afterEach, expect, vi } from 'vitest';
import { calls, reset, serve } from './helpers.js';
import { DEFAULT_RETRY_DELAY, RETRY_TIMES } from '../retry.js';
import type { RequestOptions } from 'tinyfetch';

const opt = key<RequestOptions>;
const API = 'https://api.example.com/users';
afterEach(reset);

setup('retries', {
  file: 'features/retries.md',
  title: `tinyfetch — ${opt('retry')}`,
  when: `Send a request that failed again, with \`${opt('retry')}\``,
  description: `Which failed requests \`${opt('retry')}\` sends again, how often, and how long \`${opt('retryDelay')}\` waits in between.`,
});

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
```

## 2. The generated `SKILL.md` index

The [index test](https://github.com/Elecash/skillunit/blob/main/apps/tinyfetch/src/skill/index.test.ts) declares the root `SKILL.md` and its frontmatter. Running `npx skillunit proof --write` builds the index. This excerpt shows how the `when` text from each feature becomes a row in the routing table.

````markdown
---
name: tinyfetch
description: Make HTTP requests to JSON APIs with tinyfetch. Use when code calls an HTTP API through tinyfetch, or when the user asks for retries with `retry`, timeouts with `timeout` or error handling on such calls.
---

<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->

# tinyfetch

tinyfetch is a small HTTP client for JSON APIs, built on `fetch`.

```ts
import { tf } from "tinyfetch";
```

## Where to look

| Task | File |
| --- | --- |
| Make many requests to one API with a client from `create` | [features/clients.md](features/clients.md) |
| Handle a request that failed | [features/errors.md](features/errors.md) |
| Send a request: its method, path, body, headers and query | [features/requests.md](features/requests.md) |
| Send a request that failed again, with `retry` | [features/retries.md](features/retries.md) |
| Time out a request with `timeout`, or cancel it with `signal` | [features/timeouts.md](features/timeouts.md) |
````

## 3. The generated `features/retries.md`

These excerpts show the delay checked by the test and the separate rule for choosing when to retry. The full file includes the other retry cases.

````markdown
<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->

# tinyfetch — retry

Which failed requests `retry` sends again, how often, and how long `retryDelay` waits in between.

```ts
import { tf } from "tinyfetch";
```

## Rules

### fact: retry-delay

When: a request with `retry` fails and is sent again.

Value: before the first new attempt tinyfetch waits `retryDelay`, 300 ms by default, and before each next one 2x the wait before it.

```ts
const users = tf.get("https://api.example.com/users", {
  retry: 3,
  retryDelay: 1_000,
});
```

### rule: retry-idempotent-only

When: the code adds `retry` to a request.

Do: pass `retry` only to GET, HEAD, PUT and DELETE, which a server can receive twice with the same result; leave it off POST and PATCH, where a repeated request can create or change something twice. A request that leaves it off has `retry: 0`, its default.
````

## Try breaking it locally

Clone the repository and run `skillunit check --dry-run` (no API key needed):

```sh
git clone https://github.com/Elecash/skillunit
cd skillunit
npm ci
npx nx build skillunit
cd apps/tinyfetch
npx skillunit check --dry-run
```

To see the check fail, change `DEFAULT_RETRY_DELAY` in `src/retry.ts` in the clone and rerun `npx skillunit check --dry-run`. The test reads the new value and SkillUnit reports the outdated one in `features/retries.md`.

Browse the full source and generated skill on GitHub:
- [apps/tinyfetch/src/skill](https://github.com/Elecash/skillunit/tree/main/apps/tinyfetch/src/skill) — the Vitest skill tests
- [apps/tinyfetch/skill](https://github.com/Elecash/skillunit/tree/main/apps/tinyfetch/skill) — the generated `SKILL.md` folder
