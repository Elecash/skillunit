---
title: "Generate SKILL.md with node:test"
description: "Use SkillUnit with Node's built-in test runner (skillunit/node-test) to compile and verify SKILL.md agent skills with zero extra test dependencies."
editUrl: "https://github.com/Elecash/skillunit/edit/main/site/src/content/docs/docs/runners/node-test.md"
---

SkillUnit provides a built-in entry for Node.js's native test runner at `skillunit/node-test` (tested with Node 22+).

## Prerequisites

- Node.js 22+ and an ESM project (`"type": "module"` in `package.json`), with no extra test runner dependencies.
- A module to document, for example `src/index.js`:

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

Configure `proof.run` in `skillunit.yaml`:

```yaml
# skillunit.yaml
skill: ./skills/my-skill
proof:
  run: "node --test 'src/skill/**/*.test.mjs'"
```

For TypeScript tests on Node 22+, prepend `npx tsc --noEmit &&` so type errors fail the proof.

## Writing a skill unit with `node:test`

Create `src/skill/timeouts.test.mjs`. The root `setup()` declares `SKILL.md` and its frontmatter. The `unit()` below checks the default timeout.

```js
// src/skill/timeouts.test.mjs
import assert from 'node:assert/strict';
import { setup, unit } from 'skillunit/node-test';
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
    assert.equal(resolveTimeout(), DEFAULT_TIMEOUT);
  },
);
```

Build and verify:

```sh
npx skillunit proof --write
npx skillunit check --dry-run
```

## `node:test`-specific behavior

- **Context & options:** The unit body receives the `node:test` context `t` as its second argument; trailing arguments are passed as `node:test` test options.
- **Skips & timeouts:** Supports `t.skip()` and test timeouts automatically.
- **Running a single unit:** `unit.only` requires passing `--test-only` to `node --test`, matching `node:test`'s native `it.only`.
- **Assertion counting:** `node:test` does not count assertions; a passing body proves the unit.

See the full [Proof reference](/docs/proof/) and [CI & GitHub Actions guide](/docs/ci/) for more details.
