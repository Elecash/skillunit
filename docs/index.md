# Quick Start

Write a test that keeps one sentence of `AGENTS.md` in sync with your code.

You need Vitest and Node.js 22.x from 22.18, or 24.11 and later. No config file, model API key or MCP server.

> **Already have instructions?** Find what is outdated in them first. [Audit with MCP](#audit-with-mcp)

## Write your first unit

### 1. Install SkillUnit

```sh
npm install --save-dev skillunit
```

<details>
<summary>Optional: add the skill for your coding agent</summary>

```sh
npx skills add https://github.com/Elecash/skillunit --skill skillunit
```

</details>

### 2. Start with a value and a sentence

Your code holds the value in a constant.

```js title="src/config.js"
export const MAX_RETRIES = 3;
```

Your instructions repeat it in a sentence.

```md title="AGENTS.md"
## Retries

Retry up to 3 times.
Never retry a payment automatically.
```

### 3. Connect them with a test

`target` points at the heading. `syncMatch` finds the number inside the sentence.

```ts title="retries.skill.test.ts"
import { unit } from 'skillunit/vitest';
import { MAX_RETRIES } from './src/config.js';

unit('retries', { target: './AGENTS.md#retries' }, (u) => {
  u.syncMatch(/up to \d+ times/, `up to ${MAX_RETRIES} times`);
});
```

### 4. Run it

```sh
npx vitest run
```

The test passes. Now change `MAX_RETRIES` to 5 and run it again. It fails, because `AGENTS.md` still says 3.

### 5. Update the sentence

```sh
npx vitest run -u
```

Only the number changes. The payment rule stays as you wrote it.

```diff
- Retry up to 3 times.
+ Retry up to 5 times.
  Never retry a payment automatically.
```

## Verify, Sync, Generate

Choose how much of each section your tests control. One document can use all three.

| Mode | You write | Your test |
| --- | --- | --- |
| **Verify** | Every word | Checks a claim and never edits it |
| **Sync** | The sentence around the value | Updates one value, list, table or code block |
| **Generate** | The heading, or nothing in a generated file | Writes the section body or the whole file |

The examples below use this SDK. You can [see the full document change](https://skillunit.dev/#hybrid) on the home page.

```js title="src/sdk.js"
export const DEFAULT_RETRIES = 3;

export function createClient({ retries = DEFAULT_RETRIES } = {}) {
  return { retries, async ping() { return true; } };
}

export const PUBLIC_EXPORTS = [
  ['createClient', 'function'],
  ['DEFAULT_RETRIES', 'constant'],
];
```

### Verify a claim

This test fails if `createClient()` disappears from the section “When to use the SDK”.

```ts title="Verify"
import { unit } from 'skillunit/vitest';
import { expect } from 'vitest';

unit('when-to-use', { target: './AGENTS.md#when-to-use-the-sdk' }, (u) => {
  expect(u.section.codes()).toContain('createClient()');
});
```

### Generate a section

This test writes the table under “Public API”. Each entry of `PUBLIC_EXPORTS` is a name and a kind.

```ts title="Generate"
import { unit } from 'skillunit/vitest';
import { PUBLIC_EXPORTS } from './src/sdk.js';

unit('public-api', { target: './AGENTS.md#public-api' }, (u) => {
  u.table({
    headers: ['Export', 'Kind'],
    rows: PUBLIC_EXPORTS.map(([name, kind]) => [`\`${name}\``, kind]),
  });
});
```

To generate a whole file such as `references/api.md`, use `setup()`. The [Generate guide](generate.md) covers it.

## Preview and write together

When several files depend on your tests, check them as one batch. Create `skillunit.yaml` once, if you don't have it.

```sh
npx skillunit init
```

The file it creates runs every test whose name contains `skill.test`, including the one you just wrote. If you have a `tsconfig.json`, it checks types first.

```yaml title="skillunit.yaml"
skill: .
run: "npx vitest run skill.test"
```

Preview the changes. This writes 0 files and exits with code 1 when there are differences.

```sh
npx skillunit check --dry-run
```

Write them. One validation error blocks every write in the batch.

```sh
npx skillunit check --write
```

Check in CI. No model credentials are needed.

```sh
npx skillunit check
```

## Audit with MCP

Use this path when you already have instructions and want to find what is wrong in them. The server works with any language and never edits files.

```sh
npx add-mcp @skillunit/mcp \
  --name skillunit-audit
```

Then ask your agent:

```text
Audit this repository’s skills and agent instructions against the code with SkillUnit.
```

Accept or skip each finding in the review. Your agent applies the edits you accept and can add a unit for each one.

## Next steps

- [Verify & Sync guide](targets.md)
- [Generate & Hybrid guide](generate.md)
- [CI & GitHub Actions](ci.md)
- [CLI & test runners](cli.md)
- [Units & authoring](units.md)
- [Migrating from 0.7](migration.md)
