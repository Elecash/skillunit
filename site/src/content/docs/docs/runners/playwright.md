---
title: "Generate SKILL.md with Playwright Test"
description: "Use SkillUnit with Playwright Test (skillunit/playwright) to build and validate SKILL.md agent skills from your Playwright test suite."
editUrl: "https://github.com/Elecash/skillunit/edit/main/site/src/content/docs/docs/runners/playwright.md"
---

SkillUnit provides a Playwright Test entry at `skillunit/playwright` (tested with `@playwright/test` 1.65+).

## Prerequisites

- An ESM project (`"type": "module"` in `package.json`) with `@playwright/test` and `typescript` installed, and a `tsconfig.json` that includes `src/` (using `"moduleResolution": "NodeNext"` or `"Bundler"`).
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

Set `proof.run` in `skillunit.yaml`. In this example, `--config src/skill` tells Playwright where to discover tests. If you use a dedicated Playwright config file, point `--config` at that file and set its `testDir` to the skill test directory.

```yaml
# skillunit.yaml
skill: ./skills/my-skill
proof:
  run: "npx tsc --noEmit && npx playwright test --config src/skill"
```

## Writing a skill unit in Playwright Test

Create `src/skill/timeouts.spec.ts`. The root `setup()` declares `SKILL.md` and its frontmatter. The `unit()` below checks the default timeout.

```ts
// src/skill/timeouts.spec.ts
import { expect } from '@playwright/test';
import { key, setup, unit } from 'skillunit/playwright';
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

Build and verify:

```sh
npx skillunit proof --write
npx skillunit check --dry-run
```

## Playwright Test-specific behavior

- **Context & details:** The unit body receives Playwright's `testInfo` as its second argument (no `page` fixture is passed); trailing arguments accept Playwright test details (such as `{ tag: '@skill' }`).
- **Skips & soft assertions:** Automatically tracks `test.skip()`, `test.fixme()`, `expect.soft`, and timeouts.
- **Assertion counting:** Playwright's `expect` does not expose an assertion count, so a passing body proves the unit.

See the full [Proof reference](/docs/proof/) and [CI & GitHub Actions guide](/docs/ci/) for more details.
