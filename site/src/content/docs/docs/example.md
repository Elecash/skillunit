---
title: "Example: tinyfetch SKILL.md Built from Tests"
description: "See a complete SKILL.md agent skill compiled by SkillUnit from Vitest unit tests, including type-checked option names, live constants, code regions, and decision questions."
editUrl: "https://github.com/Elecash/skillunit/edit/main/site/src/content/docs/docs/example.md"
---

[tinyfetch](https://github.com/Elecash/skillunit/tree/main/apps/tinyfetch) is a small TypeScript HTTP client included in the SkillUnit repository. Its entire `skill/` directory (`SKILL.md` and `features/*.md`) is compiled directly from its Vitest test suite.

## 1. The test that declares a skill file

In `src/skill/retries.test.ts`, `setup()` declares the output Markdown file and each `unit()` declares one instruction alongside the test that proves it. Notice how option names come from `key<RequestOptions>` and defaults come directly from source constants (`DEFAULT_RETRY_DELAY`, `RETRY_TIMES`):

```ts
// #region skill:retries
import { tf } from 'tinyfetch';
// #endregion
import { key, setup, unit } from 'skillunit/vitest';
import { expect } from 'vitest';
import { DEFAULT_RETRY_DELAY, RETRY_TIMES } from '../retry.js';
import type { RequestOptions } from 'tinyfetch';

const opt = key<RequestOptions>;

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
    // #region skill:retry-delay
    const users = tf.get('https://api.example.com/users', { retry: 3, retryDelay: 1_000 });
    // #endregion
    expect(1_000).not.toBe(DEFAULT_RETRY_DELAY);
    await waits(users, 1_000);
  },
);
```

## 2. The generated `SKILL.md` index

Running `npx skillunit proof --write` builds `skill/SKILL.md` with YAML frontmatter and a routing table pointing coding agents to each feature file on demand:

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

Every number, option name, and code example in the built Markdown is guaranteed to match the passing test suite:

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

Browse the full source and generated skill on GitHub:
- [apps/tinyfetch/src/skill](https://github.com/Elecash/skillunit/tree/main/apps/tinyfetch/src/skill) — the Vitest skill tests
- [apps/tinyfetch/skill](https://github.com/Elecash/skillunit/tree/main/apps/tinyfetch/skill) — the generated `SKILL.md` folder
