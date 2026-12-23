---
title: "Generate SKILL.md with Jest"
description: "Use SkillUnit with Jest (skillunit/jest) in ESM mode to compile and verify SKILL.md agent skills from your Jest test suite."
editUrl: "https://github.com/Elecash/skillunit/edit/main/site/src/content/docs/docs/runners/jest.md"
---

SkillUnit provides a dedicated Jest entry at `skillunit/jest` (tested with Jest 30.5+).

## Prerequisites

- An ESM project (`"type": "module"` in `package.json`) with `jest` and `@jest/globals` installed.
- Plain Jest without a TypeScript transform runs native ESM JavaScript (`*.test.mjs`). Create a module to document, for example `src/index.js`:

```js
// src/index.js
export const DEFAULT_TIMEOUT = 10_000;

export function resolveTimeout(options = {}) {
  return options.timeout ?? DEFAULT_TIMEOUT;
}
```

## Quick setup

Install SkillUnit and initialize `skillunit.yaml` at the project root:

```sh
npm install --save-dev skillunit
npx skillunit init skills/my-skill
```

Jest must run in **ESM mode** so it can load `skillunit/jest`. Set `proof.run` in `skillunit.yaml`:

```yaml
# skillunit.yaml
skill: ./skills/my-skill
proof:
  run: "NODE_OPTIONS=--experimental-vm-modules npx jest src/skill"
```

If you configure a TypeScript transform for Jest and write `.ts` tests, prepend `npx tsc --noEmit &&` so renamed options and types fail the proof.

## Writing a skill unit in Jest

Create `src/skill/timeouts.test.mjs`. The root `setup()` declares `SKILL.md` and its frontmatter. The `unit()` below checks the default timeout.

```js
// src/skill/timeouts.test.mjs
import { expect } from '@jest/globals';
import { setup, unit } from 'skillunit/jest';
import { DEFAULT_TIMEOUT, resolveTimeout } from '../index.js';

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
    when: 'a request sets no `timeout`.',
    value: `the request waits ${DEFAULT_TIMEOUT / 1000} seconds by default.`,
    values: { seconds: DEFAULT_TIMEOUT / 1000 },
  },
  async () => {
    expect(resolveTimeout()).toBe(DEFAULT_TIMEOUT);
  },
);
```

Build and verify:

```sh
npx skillunit proof --write
npx skillunit check --dry-run
```

## Jest-specific behavior

- **ESM required:** Run Jest with `NODE_OPTIONS=--experimental-vm-modules npx jest` and install `@jest/globals`. CommonJS mode cannot load the package.
- **Assertion counting:** `skillunit/jest` counts assertions from Jest's own `expect` (including mismatched snapshots). A body that only asserts with `node:assert` counts zero assertions and fails—use `createUnit(it)` from `skillunit/unit` if you rely on `node:assert`.
- **Timeouts & skips:** A trailing argument after the body sets the Jest timeout. Jest has no way to skip a test from inside its body, and does not report to the body that a test timed out; if a body completes after its timeout, the run still fails and Proof fails with it.

See the full [Proof reference](/docs/proof/) and [CI & GitHub Actions guide](/docs/ci/) for more details.
