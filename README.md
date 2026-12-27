# <img src="https://raw.githubusercontent.com/Elecash/skillunit/main/docs/assets/logo.svg" alt="" width="32" height="32" align="absmiddle" /> SkillUnit

[![CI](https://github.com/Elecash/skillunit/actions/workflows/ci.yml/badge.svg)](https://github.com/Elecash/skillunit/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/skillunit)](https://www.npmjs.com/package/skillunit) [![MCP](https://img.shields.io/npm/v/%40skillunit%2Fmcp?label=%40skillunit%2Fmcp)](https://www.npmjs.com/package/@skillunit/mcp) [![Docs](https://img.shields.io/badge/docs-skillunit.dev-4ADE80)](https://skillunit.dev/docs/)

**Keep AI instructions in sync with your code.** Write the guidance that needs human judgment. Let your tests keep the numbers, examples, and API tables in `AGENTS.md`, `SKILL.md`, and `CLAUDE.md` up to date.

| Start here | What you get |
| --- | --- |
| [Audit with MCP](#audit-existing-instructions) · `@skillunit/mcp` | Your coding agent finds contradictions. You review each proposed fix against the source. |
| [Write your first unit](#quick-start) · `skillunit` | Your existing test runner catches drift, updates Markdown, and generates API references. CI needs no model or API key. |

Use either package independently, or turn an accepted fix into a test. [See how handwritten instructions and generated API docs work together.](#hybrid-documents-verify-sync-generate)

Both packages run locally on Node.js 22.x from 22.18, or 24.11 and later. [Migrating from 0.7 to 1.0](https://skillunit.dev/docs/migration/)

## Audit existing instructions

Add the [local, read-only MCP server](https://github.com/Elecash/skillunit/tree/main/packages/mcp#readme) to your coding agent. It works with repositories in any language and adds no project dependencies.

```sh
npx add-mcp @skillunit/mcp --name skillunit-audit
```

Try this prompt in your agent.

> Audit this repository’s skills and agent instructions against the code with SkillUnit.

1. **Review** each finding in the UI or in Markdown. The server checks the cited lines in both the instructions and the code against your checkout.
2. **Accept or skip** each change. Your agent gets a prompt to apply the fixes you accepted.
3. **Protect** a fix with a unit if you want your tests to catch the same mistake next time.

## Quick start

A unit is a test tied to a Markdown file or section. To write your first one, install SkillUnit in a project with Vitest.

```sh
npm install --save-dev skillunit
```

<details>
<summary>Optional — add the SkillUnit skill to your coding agent</summary>

```sh
npx skills add https://github.com/Elecash/skillunit --skill skillunit
```

</details>

Suppose your client reads its retry limit from `src/config.js`.

```js
// src/config.js
export const MAX_RETRIES = 3;
```

Document the default and a payment rule in `AGENTS.md`.

```md
## Retries

Retry up to 3 times.
Never retry a payment automatically.
```

In `retries.skill.test.ts`, target the heading and match only the phrase that depends on the code.

```ts
// retries.skill.test.ts
import { unit } from 'skillunit/vitest';
import { MAX_RETRIES } from './src/config.js';

unit('retries', { target: './AGENTS.md#retries' }, (u) => {
  u.syncMatch(/up to \d+ times/, `up to ${MAX_RETRIES} times`);
});
```

Run `npx vitest run`. Change `MAX_RETRIES` to `5` and run it again. The test fails because the instructions still say `3`. Run `npx vitest run -u` to update the value in place.

```diff
- Retry up to 3 times.
+ Retry up to 5 times.
  Never retry a payment automatically.
```

The payment rule stays intact. This works without a config file or markers in your Markdown. The `.skill.test.ts` filename also matches the default Vitest command if you [add the CLI later](#run-it-in-ci).

## Hybrid documents: Verify, Sync, Generate

In one test suite, use `target` to check handwritten advice and generate the **Public API** section of `AGENTS.md`. Use `setup()` to generate all of `references/api.md` from the same SDK.

Changing one SDK default from `3` to `5` updates both documents in one run.

```diff
  AGENTS.md
- Retry up to 3 times.
+ Retry up to 5 times.
  Never retry a payment automatically.

  references/api.md
  | Option | Default |
  | --- | --- |
- | retries | 3 |
+ | retries | 5 |
```

[Explore the interactive demo](https://skillunit.dev/#hybrid) or try it locally.

<details>
<summary>Copy the complete Vitest example</summary>

Use a separate Vitest project with `skillunit` installed. This example has its own `AGENTS.md` and retry test. Create the following three files. SkillUnit will generate `references/api.md`.

**`sdk.skill.test.ts`** — reuse one table for the Public API section and the standalone reference.

```ts
// sdk.skill.test.ts
import { setup, unit } from 'skillunit/vitest';
import { expect } from 'vitest';
import { createClient, DEFAULT_RETRIES, PUBLIC_EXPORTS } from './src/sdk.js';

const apiTable = {
  headers: ['Export', 'Kind'],
  rows: PUBLIC_EXPORTS.map(([name, kind]) => [`\`${name}\``, kind]),
};

unit('when-to-use', { target: './AGENTS.md#when-to-use-the-sdk' }, (u) => {
  expect(u.section.codes()).toContain('createClient()');
});

unit('retries', { target: './AGENTS.md#retries' }, (u) => {
  expect(createClient().retries).toBe(DEFAULT_RETRIES);
  u.syncMatch(/up to \d+ times/, `up to ${DEFAULT_RETRIES} times`);
});

unit('public-api', { target: './AGENTS.md#public-api' }, (u) => {
  u.table(apiTable);
});

unit('quick-example', { target: './AGENTS.md#examples' }, async (u) => {
  // #region skill:quick-example
  const client = createClient();
  await client.ping();
  // #endregion
  expect(client.retries).toBe(DEFAULT_RETRIES);
  u.syncRegion({ lang: 'ts' });
});

setup('api-ref', {
  file: 'references/api.md',
  title: 'SDK API Reference',
  description: 'Generated from SDK defaults and public exports.',
});

unit('defaults', { when: 'checking default options.' }, (u) => {
  u.table({ headers: ['Option', 'Default'], rows: [['retries', String(DEFAULT_RETRIES)]] });
});

unit('exports', { when: 'importing SDK symbols.' }, (u) => {
  u.table(apiTable);
});
```

**`src/sdk.js`** — the client, its default, and the list of public exports.

```js
// src/sdk.js
export const DEFAULT_RETRIES = 3;

export function createClient({ retries = DEFAULT_RETRIES } = {}) {
  return { retries, async ping() { return true; } };
}

export const PUBLIC_EXPORTS = [
  ['createClient', 'function'],
  ['DEFAULT_RETRIES', 'constant'],
];
```

**`AGENTS.md`** — the instructions you maintain.

````md
# Acme SDK

Use this SDK for authenticated API requests.

## When to use the SDK

Use `createClient()` for authenticated calls.

## Retries

Retry up to 3 times.
Never retry a payment automatically.

## Public API

| Export | Kind |
| --- | --- |
| `createClient` | function |
| `DEFAULT_RETRIES` | constant |

## Examples

Check that the client can reach the API.

```ts
const client = createClient();
await client.ping();
```

## Design rationale

Keep payment retries under human control to avoid duplicate charges.

See [API reference](references/api.md).
````

Create `skillunit.yaml` and generate the reference.

```sh
npx skillunit init
npx skillunit check --write
```

Change `DEFAULT_RETRIES` to `5` in `src/sdk.js` and preview the changes.

```sh
npx skillunit check --dry-run
```

The preview exits with code `1` and shows both diffs without writing. Apply the update and verify that the next check passes.

```sh
npx skillunit check --write
npx skillunit check
```

</details>

## How it works

| Intent | In the SDK example | What changes on update |
| --- | --- | --- |
| Verify | Check that the advice mentions `createClient()` with `u.section.codes()` | Nothing. A failed assertion needs your attention. |
| Sync | Use `u.syncMatch()` for retries and `u.syncRegion()` for a tested code example | Only the matched text or code block. |
| Generate a section | Call `u.table()` inside a `target` unit | The section body. You control the heading and its position. |
| Generate a file | Declare `references/api.md` with `setup()` | The entire reference, including defaults and exports. |

With `skillunit check --write`, a failed test, conflicting edits, or a formatting error blocks the batch before any Markdown is written. SkillUnit never deletes orphaned files automatically.

## Run it in CI

**Using only `target` without configuration?** Keep your existing test step, such as `npx vitest run`. A stale instruction fails the suite.

**Generating files or checking multiple documents together?** Run `npx skillunit init` once locally and commit `skillunit.yaml` and the generated Markdown. In GitHub Actions, add this step after checkout, Node.js setup, and `npm ci`.

```yaml
- name: Check AI instructions
  run: npx skillunit check --reporter github
```

The check reports drift on the pull request. Run `npx skillunit check --write` locally to review and commit the updates. [See the complete workflow.](https://skillunit.dev/docs/ci/)

## Supported test runners

[Supported runners](https://skillunit.dev/docs/cli/#runners) include Vitest, `node:test`, Jest, Mocha, Jasmine, Bun, Playwright Test and Cypress. Any other JavaScript runner works via `createUnit()` from `skillunit/unit`, and other languages can emit records via the [JSON unit contract](https://skillunit.dev/docs/generate/#the-json-contract).

## Documentation

- [Quick Start](https://skillunit.dev/docs/)
- [Verify & Sync Existing Markdown (`target`)](https://skillunit.dev/docs/targets/)
- [Generate Files & Hybrid Reference Docs (`setup`)](https://skillunit.dev/docs/generate/)
- [Units & Authoring Guide](https://skillunit.dev/docs/units/)
- [Configuration (`skillunit.yaml`)](https://skillunit.dev/docs/configuration/)
- [CLI & Test Runners](https://skillunit.dev/docs/cli/)
- [CI & GitHub Actions](https://skillunit.dev/docs/ci/)
- [Migrating from 0.7 to 1.0](https://skillunit.dev/docs/migration/)

## License

[MIT](https://github.com/Elecash/skillunit/blob/main/LICENSE) © Raúl Jiménez
