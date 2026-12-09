---
title: "Generate SKILL.md with Jasmine"
description: "Use SkillUnit with Jasmine (skillunit/jasmine) to compile and verify SKILL.md agent skills from your Jasmine specs."
editUrl: "https://github.com/Elecash/skillunit/edit/main/site/src/content/docs/docs/runners/jasmine.md"
---

SkillUnit provides a Jasmine entry at `skillunit/jasmine` (tested with Jasmine 7.0+).

## Quick setup

Install SkillUnit and initialize `skillunit.yaml`:

```sh
npm install --save-dev skillunit
npx skillunit init skills/my-skill
```

Configure `proof.run` in `skillunit.yaml` (run Jasmine **without** `--parallel`):

```yaml
skill: ./skills/my-skill
proof:
  run: "npx jasmine 'src/skill/**/*.spec.mjs'"
```

## Writing a skill unit in Jasmine

Import `setup`, `unit`, `ask`, and helpers from `skillunit/jasmine`:

```js
import { setup, unit } from 'skillunit/jasmine';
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
- **Failures & skips:** Automatically captures failed `expect()` calls, `fail()`, `pending()`, and timeouts.

See the full [Proof reference](/docs/proof/) and [CI & GitHub Actions guide](/docs/ci/) for more details.
