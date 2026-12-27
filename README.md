# <img src="https://raw.githubusercontent.com/Elecash/skillunit/main/docs/assets/logo.svg" alt="" width="32" height="32" align="absmiddle" /> SkillUnit

[![CI](https://github.com/Elecash/skillunit/actions/workflows/ci.yml/badge.svg)](https://github.com/Elecash/skillunit/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/skillunit)](https://www.npmjs.com/package/skillunit) [![MCP](https://img.shields.io/npm/v/%40skillunit%2Fmcp?label=%40skillunit%2Fmcp)](https://www.npmjs.com/package/@skillunit/mcp) [![Docs](https://img.shields.io/badge/docs-skillunit.dev-4ADE80)](https://skillunit.dev/docs/)

Keep AI instructions in sync with your code. Write the parts that need human judgment, generate the parts your code already knows, and test them together.

Two public packages ship together, both offline and without model credentials:

- [`@skillunit/mcp`](https://github.com/Elecash/skillunit/tree/main/packages/mcp#readme): a local, read-only MCP server and review UI that helps your coding agent find where `SKILL.md`, `AGENTS.md`, or `CLAUDE.md` contradict the code and lets you review fixes before applying them.
- `skillunit`: a deterministic testing layer for your existing test runner that catches drift across hand-written docs, synced sections, and generated API references.

## Audit existing instructions

Add the [read-only MCP server](https://github.com/Elecash/skillunit/tree/main/packages/mcp#readme) to your coding agent. It works on repositories in any language (optional static hints scan JS and TS only), keeps no state, and adds no dependencies to your project.

```sh
npx add-mcp @skillunit/mcp --name skillunit-audit
```

Then ask your agent:

> Audit this repository’s skills and agent instructions against the code with SkillUnit.

The server checks every doc and code citation against your checkout, shows the findings once in the review UI (or Markdown fallback) so you can accept or skip each one, and returns one prompt for your agent to apply the edits and optionally protect them with SkillUnit tests.

## Quick start

Install `skillunit` in a project that uses Vitest. The second command installs the optional skill for your coding agent:

```sh
npm install --save-dev skillunit
npx skills add https://github.com/Elecash/skillunit --skill skillunit
```

Suppose `AGENTS.md` states how often your client retries a failed request:

```md
## Retries

The client retries failed requests up to 3 times.
```

Import the same constant your code uses:

```js
// src/config.js
export const MAX_RETRIES = 3;
```

```ts
// retries.test.ts
import { unit } from 'skillunit/vitest';
import { MAX_RETRIES } from './src/config.js';

unit('retries', { target: './AGENTS.md#retries' }, (u) => {
  u.syncMatch(/up to \d+ times/, `up to ${MAX_RETRIES} times`);
});
```

Run `npx vitest run`. Change `MAX_RETRIES` to `5` and run it again to see the failure:

```diff
- The client retries failed requests up to 3 times.
+ The client retries failed requests up to 5 times.
```

Run `npx vitest run -u` to update the synced value in place. Surrounding prose stays untouched, with no HTML comments, config file, or API key.

## Hybrid documents: Verify, Sync, Generate

A single `AGENTS.md` or `SKILL.md` can mix verified prose, synced values, and generated sections, and link to standalone generated reference files owned by `setup()`:

| Section in `AGENTS.md` | What you control | What SkillUnit does |
| --- | --- | --- |
| When to use the SDK | Every word | Verifies claims with `u.section` assertions (`codes()`, `table()`, `text`) |
| Retries | Sentence and advice | Syncs the value with `u.syncMatch()` |
| Public API | Heading and position | Generates the section body with `u.table()` or `u.markdown()` |
| Examples | Explanations | Syncs a fenced code block from an executed `#region` with `u.syncRegion()` |
| Design rationale | Everything | Leaves hand-written prose untouched |
| `references/api.md` | Test declarations | Generates the companion reference file with `setup()` |

```ts
// sdk.skill.test.ts
import { setup, unit } from 'skillunit/vitest';
import { expect } from 'vitest';
import { createClient, DEFAULT_RETRIES, PUBLIC_EXPORTS } from './src/sdk.js';

// 1. Verify hand-written prose without rewriting it
unit('when-to-use', { target: './AGENTS.md#when-to-use-the-sdk' }, (u) => {
  expect(u.section.codes()).toContain('createClient()');
});

// 2. Sync one code-derived value inside a hand-written sentence
unit('default-retries', { target: './AGENTS.md#retries' }, (u) => {
  expect(createClient().retries).toBe(DEFAULT_RETRIES);
  u.syncMatch(/up to \d+ times/, `up to ${DEFAULT_RETRIES} times`);
});

// 3. Generate an entire section body from public exports
unit('public-api', { target: './AGENTS.md#public-api' }, (u) => {
  expect(PUBLIC_EXPORTS.length).toBeGreaterThan(0);
  u.table({
    headers: ['Export', 'Kind'],
    rows: PUBLIC_EXPORTS.map(([name, kind]) => [`\`${name}\``, kind]),
  });
});

// 4. Sync an executable code example from the named region below
unit('quick-example', { target: './AGENTS.md#examples' }, async (u) => {
  // #region skill:quick-example
  const client = createClient({ retries: 3 });
  await client.ping();
  // #endregion
  expect(client.retries).toBe(3);
  u.syncRegion({ lang: 'ts' });
});

// 5. Generate a companion reference file alongside manual AGENTS.md
setup('api-ref', {
  file: 'references/api.md',
  title: 'SDK API Reference',
  description: 'Generated from public exports.',
});

unit('exported-api', { when: 'importing symbols from the SDK.' }, (u) => {
  expect(PUBLIC_EXPORTS.length).toBeGreaterThan(0);
  u.table({
    headers: ['Export', 'Kind'],
    rows: PUBLIC_EXPORTS.map(([name, kind]) => [`\`${name}\``, kind]),
  });
});
```

<details>
<summary>Copyable prerequisites: <code>src/sdk.js</code> and <code>AGENTS.md</code></summary>

```js
// src/sdk.js
export const DEFAULT_RETRIES = 3;

export function createClient(opts = {}) {
  const retries = opts.retries ?? DEFAULT_RETRIES;
  return {
    retries,
    async ping() {
      return { ok: true, retries };
    },
  };
}

export const PUBLIC_EXPORTS = [
  ['createClient', 'function'],
  ['DEFAULT_RETRIES', 'constant'],
];
```

````md
# Acme SDK

## When to use the SDK

Use `createClient()` for all authenticated API calls instead of raw `fetch`.

## Retries

The client retries failed requests up to 3 times before throwing.

## Public API

| Export | Kind |
| --- | --- |
| `createClient` | function |
| `DEFAULT_RETRIES` | constant |

## Examples

Initialize a client with explicit retries:

```ts
const client = createClient({ retries: 3 });
await client.ping();
```

## Design rationale

This section holds human architectural guidance and stays untouched byte for byte.
````

</details>

Run your test runner (`npx vitest run -u`, `npx jest -u`, or `SKILLUNIT_WRITE=1`) for zero-config target units. When you also generate companion files with `setup()` or want atomic multi-file checks, scaffold `skillunit.yaml` and run the CLI:

```sh
npx skillunit init
npx skillunit check --dry-run
npx skillunit check --write
npx skillunit check
```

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
