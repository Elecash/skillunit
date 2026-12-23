---
title: "Generate SKILL.md with Vitest"
description: "Use SkillUnit with Vitest (skillunit/vitest) to generate type-checked SKILL.md agent skills directly from your passing unit tests."
editUrl: "https://github.com/Elecash/skillunit/edit/main/site/src/content/docs/docs/runners/vitest.md"
---

SkillUnit provides a first-class Vitest entry at `skillunit/vitest` (tested with Vitest 5.1+).

## Prerequisites

- An ESM project (`"type": "module"` in `package.json`) with `vitest` and `typescript` installed, and a `tsconfig.json` that includes `src/` (using `"moduleResolution": "NodeNext"` or `"Bundler"`).
- A module to document, for example `src/index.ts`:

```ts
// src/index.ts
export interface RequestOptions {
  timeout?: number;
}

export const DEFAULT_TIMEOUT = 10_000;

export function resolveTimeout(options: RequestOptions = {}): number {
  return options.timeout ?? DEFAULT_TIMEOUT;
}
```

## Quick setup

Install SkillUnit and initialize `skillunit.yaml` at the project root:

```sh
npm install --save-dev skillunit
npx skillunit init skills/my-skill
```

Point `proof.run` in `skillunit.yaml` at your TypeScript type-check followed by your skill test files. Running `tsc --noEmit` first ensures renamed options and types fail the proof, since Vitest strips types at runtime:

```yaml
# skillunit.yaml
skill: ./skills/my-skill
proof:
  run: "npx tsc --noEmit && npx vitest run src/skill"
```

## Writing a skill unit in Vitest

Create `src/skill/timeouts.test.ts`. The root `setup()` declares `SKILL.md` and its frontmatter. The `unit()` below checks the default timeout.

```ts
// src/skill/timeouts.test.ts
import { key, setup, unit } from 'skillunit/vitest';
import { expect } from 'vitest';
import { DEFAULT_TIMEOUT, resolveTimeout, type RequestOptions } from '../index.js';

const opt = key<RequestOptions>;

setup('my-skill', {
  file: 'SKILL.md',
  title: 'My Skill',
  description: 'Default timeout behavior for requests.',
  frontmatter: {
    name: 'my-skill',
    description: 'Use when configuring request timeouts.',
  },
});

unit(
  'default-timeout',
  {
    when: `a request sets no \`${opt('timeout')}\`.`,
    value: `the request waits ${DEFAULT_TIMEOUT / 1000} seconds by default.`,
    values: { seconds: DEFAULT_TIMEOUT / 1000 },
  },
  async () => {
    expect(resolveTimeout()).toBe(DEFAULT_TIMEOUT);
  },
);
```

Build and verify the skill:

```sh
npx skillunit proof --write
npx skillunit check --dry-run
```

## Vitest-specific behavior

- **Assertion counting:** `skillunit/vitest` counts assertions made with Vitest's `expect` (including `expect.soft` and the test context's `ctx.expect`). Assertions inside `beforeEach` do not count.
- **Context & timeout:** The unit body receives Vitest's test context as its second argument; a trailing argument sets the Vitest timeout.
- **Failure & skip detection:** Automatically handles thrown errors, `ctx.skip()`, `expect.soft`, and timeouts.
- **Using `node:assert` instead of `expect`:** If your Vitest suite asserts with `node:assert`, build a custom helper with `createUnit(it)` from `skillunit/unit` without `assertions` (see [Any other runner](/docs/proof/#any-other-runner)).

See the full [Proof reference](/docs/proof/) and [CI & GitHub Actions guide](/docs/ci/) for next steps.
