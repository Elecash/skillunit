---
title: "Generate SKILL.md with Jasmine"
description: "Use SkillUnit with Jasmine (skillunit/jasmine) to compile and verify SKILL.md agent skills from your Jasmine specs."
editUrl: "https://github.com/Elecash/skillunit/edit/main/site/src/content/docs/docs/runners/jasmine.md"
---

SkillUnit provides a Jasmine entry at `skillunit/jasmine` (tested with Jasmine 7.0+).

## Prerequisites

- An ESM project (`"type": "module"` in `package.json`) with `jasmine` installed.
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

Configure `proof.run` in `skillunit.yaml` (run Jasmine **without** `--parallel`):

```yaml
# skillunit.yaml
skill: ./skills/my-skill
proof:
  run: "npx jasmine 'src/skill/**/*.spec.mjs'"
```

## Writing a skill unit in Jasmine

Create `src/skill/timeouts.spec.mjs`. The root `setup()` declares `SKILL.md` and its frontmatter. The `unit()` below checks the default timeout.

```js
// src/skill/timeouts.spec.mjs
import { setup, unit } from 'skillunit/jasmine';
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

## Jasmine-specific behavior

- **No `--parallel`:** Jasmine's parallel workers do not report which expectations failed, so `skillunit/jasmine` refuses to load under `--parallel`.
- **Context & timeout:** The unit body receives Jasmine's `this` context as its second argument; a trailing argument after the body sets the spec timeout.
- **Failures & skips:** Automatically captures failed `expect()` calls, `fail()`, `pending()`, and timeouts.
- **Assertion counting:** Jasmine reports expectation counts only after a spec ends, so a passing body with no expectations still passes.

See the full [Proof reference](/docs/proof/) and [CI & GitHub Actions guide](/docs/ci/) for more details.
