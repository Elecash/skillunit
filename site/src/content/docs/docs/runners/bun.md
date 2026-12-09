---
title: "Generate SKILL.md with Bun Test"
description: "Use SkillUnit with Bun's built-in test runner (skillunit/bun) to build and verify type-checked SKILL.md agent skills."
editUrl: "https://github.com/Elecash/skillunit/edit/main/site/src/content/docs/docs/runners/bun.md"
---

SkillUnit provides a dedicated Bun Test entry at `skillunit/bun` (tested with Bun 1.4+).

## Quick setup

Install SkillUnit and initialize `skillunit.yaml`:

```sh
bun add --dev skillunit
bunx skillunit init skills/my-skill
```

Configure `proof.run` in `skillunit.yaml` (prepend `tsc --noEmit` to catch renamed types/options):

```yaml
skill: ./skills/my-skill
proof:
  run: "bunx tsc --noEmit && bun test src/skill"
```

## Writing a skill unit in Bun

Import `setup`, `unit`, `ask`, and helpers from `skillunit/bun`:

```ts
import { expect } from 'bun:test';
import { key, setup, unit } from 'skillunit/bun';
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
bunx skillunit proof --write
bunx skillunit check --dry-run
```

## Bun-specific behavior

- **Timeout argument:** A trailing argument after the body sets the Bun test timeout.
- **Timeouts:** Like Jest, Bun does not notify the body when a test times out; the test run still fails, and Proof fails with it.
- **Assertion counting:** `skillunit/bun` does not count assertions; any passing body proves its unit.

See the full [Proof reference](/docs/proof/) and [CI & GitHub Actions guide](/docs/ci/) for more details.
