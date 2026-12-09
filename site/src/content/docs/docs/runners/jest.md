---
title: "Generate SKILL.md with Jest"
description: "Use SkillUnit with Jest (skillunit/jest) in ESM mode to compile and verify SKILL.md agent skills from your Jest test suite."
editUrl: "https://github.com/Elecash/skillunit/edit/main/site/src/content/docs/docs/runners/jest.md"
---

SkillUnit provides a dedicated Jest entry at `skillunit/jest` (tested with Jest 30.5+).

## Quick setup

Install SkillUnit and initialize `skillunit.yaml`:

```sh
npm install --save-dev skillunit
npx skillunit init skills/my-skill
```

Jest must run in **ESM mode** so it can load `skillunit/jest`. Set `proof.run` in `skillunit.yaml`:

```yaml
skill: ./skills/my-skill
proof:
  run: "NODE_OPTIONS=--experimental-vm-modules npx jest src/skill"
```

If you write your Jest tests in TypeScript, prepend `npx tsc --noEmit &&` so renamed options and types fail the proof.

## Writing a skill unit in Jest

Import `setup`, `unit`, `ask`, and helpers from `skillunit/jest`:

```ts
import { expect } from '@jest/globals';
import { key, setup, unit } from 'skillunit/jest';
import { DEFAULT_TIMEOUT, resolveTimeout, type RequestOptions } from '../src/index.js';

const opt = key<RequestOptions>;

setup('timeouts', {
  file: 'features/timeouts.md',
  title: 'Timeouts',
  when: `Configure request timeouts with \`${opt('timeout')}\``,
  description: 'Default timeout behavior.',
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

Build and verify:

```sh
npx skillunit proof --write
npx skillunit check --dry-run
```

## Jest-specific behavior

- **ESM required:** Run Jest with `NODE_OPTIONS=--experimental-vm-modules npx jest`. CommonJS mode cannot load the package.
- **Assertion counting:** `skillunit/jest` counts assertions from Jest's own `expect` (including mismatched snapshots). A body that only asserts with `node:assert` counts zero assertions and fails—use `createUnit(it)` from `skillunit/unit` if you rely on `node:assert`.
- **Timeouts:** Jest does not report to the body that a test timed out; if a body completes after its timeout, the run still fails and Proof fails with it.

See the full [Proof reference](/docs/proof/) and [CI & GitHub Actions guide](/docs/ci/) for more details.
