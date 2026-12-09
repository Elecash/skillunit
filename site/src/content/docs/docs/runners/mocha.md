---
title: "Generate SKILL.md with Mocha"
description: "Use SkillUnit with Mocha (skillunit/mocha) to generate and check SKILL.md agent skills from your Mocha test suite."
editUrl: "https://github.com/Elecash/skillunit/edit/main/site/src/content/docs/docs/runners/mocha.md"
---

SkillUnit provides a Mocha entry at `skillunit/mocha` (tested with Mocha 12.0+).

## Quick setup

Install SkillUnit and initialize `skillunit.yaml`:

```sh
npm install --save-dev skillunit
npx skillunit init skills/my-skill
```

Configure `proof.run` in `skillunit.yaml`:

```yaml
skill: ./skills/my-skill
proof:
  run: "npx mocha 'src/skill/**/*.test.mjs'"
```

## Writing a skill unit in Mocha

Import `setup`, `unit`, `ask`, and helpers from `skillunit/mocha`:

```js
import assert from 'node:assert/strict';
import { setup, unit } from 'skillunit/mocha';
import { DEFAULT_TIMEOUT, resolveTimeout } from '../src/index.js';

setup('timeouts', {
  file: 'features/timeouts.md',
  title: 'Timeouts',
  when: 'Configure request timeouts',
  description: 'Default timeout behavior.',
});

unit(
  'default-timeout',
  {
    when: 'a request sets no `timeout`.',
    value: `the request waits ${DEFAULT_TIMEOUT / 1000} seconds by default.`,
    values: { seconds: DEFAULT_TIMEOUT / 1000 },
  },
  async (_u, ctx) => {
    ctx.timeout(5_000);
    assert.equal(resolveTimeout(), DEFAULT_TIMEOUT);
  },
);
```

Build and verify:

```sh
npx skillunit proof --write
npx skillunit check --dry-run
```

## Mocha-specific behavior

- **Context & timeouts:** The unit body receives Mocha's `this` context as its second argument (`ctx`). Set timeouts via `ctx.timeout(ms)` rather than a trailing argument.
- **Skips & timeouts:** Automatically reads `ctx.skip()` and test timeouts.

See the full [Proof reference](/docs/proof/) and [CI & GitHub Actions guide](/docs/ci/) for more details.
