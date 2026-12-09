---
title: "Generate SKILL.md with Playwright Test"
description: "Use SkillUnit with Playwright Test (skillunit/playwright) to build and validate SKILL.md agent skills from your Playwright test suite."
editUrl: "https://github.com/Elecash/skillunit/edit/main/site/src/content/docs/docs/runners/playwright.md"
---

SkillUnit provides a Playwright Test entry at `skillunit/playwright` (tested with `@playwright/test` 1.65+).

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
  run: "npx tsc --noEmit && npx playwright test src/skill"
```

## Writing a skill unit in Playwright Test

Import `setup`, `unit`, `ask`, and helpers from `skillunit/playwright`:

```ts
import { expect } from '@playwright/test';
import { key, setup, unit } from 'skillunit/playwright';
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

## Playwright Test-specific behavior

- **Context & details:** The unit body receives Playwright's `testInfo` as its second argument (no `page` fixture is passed); trailing arguments accept Playwright test details.
- **Skips & soft assertions:** Automatically tracks `test.skip()`, `test.fixme()`, `expect.soft`, and timeouts.

See the full [Proof reference](/docs/proof/) and [CI & GitHub Actions guide](/docs/ci/) for more details.
