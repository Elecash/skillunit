---
title: "Generate SKILL.md with Bun Test"
description: "Use SkillUnit with Bun's built-in test runner (skillunit/bun) to build and verify type-checked SKILL.md agent skills."
editUrl: "https://github.com/Elecash/skillunit/edit/main/site/src/content/docs/docs/runners/bun.md"
---

SkillUnit provides a dedicated Bun Test entry at `skillunit/bun` (tested with Bun 1.4+).

## Prerequisites

- Bun 1.4+ installed in an ESM project (`"type": "module"` in `package.json`), plus `typescript`, `bun-types`, and a `tsconfig.json` that includes `src/` (using `"moduleResolution": "NodeNext"` or `"Bundler"`) for the type check below. If you set `compilerOptions.types`, include `"bun-types"`.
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
bun add --dev skillunit typescript bun-types
bunx skillunit init skills/my-skill
```

Configure `proof.run` in `skillunit.yaml`. The type check catches renamed types and options:

```yaml
# skillunit.yaml
skill: ./skills/my-skill
proof:
  run: "bunx tsc --noEmit && bun test src/skill"
```

## Writing a skill unit in Bun

Create `src/skill/timeouts.test.ts`. The root `setup()` declares `SKILL.md` and its frontmatter. The `unit()` below checks the default timeout.

```ts
// src/skill/timeouts.test.ts
import { expect } from 'bun:test';
import { key, setup, unit } from 'skillunit/bun';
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
bunx skillunit proof --write
bunx skillunit check --dry-run
```

## Bun-specific behavior

- **Timeout argument:** A trailing argument after the body sets the Bun test timeout.
- **Timeouts & skips:** Bun provides no test context and no way to skip a test from inside its body. Like Jest, Bun does not notify the body when a test times out; the test run still fails, and Proof fails with it.
- **Assertion counting:** `skillunit/bun` does not count assertions; any passing body proves its unit.

See the full [Proof reference](/docs/proof/) and [CI & GitHub Actions guide](/docs/ci/) for more details.
