# CLI & Test Runners

For zero-config `target` units, run your test runner directly (`npx vitest run` / `npx vitest run -u`). For configured or hybrid repositories, use the `skillunit` CLI.

## Commands

### `skillunit init [dir]`

Scaffolds a minimal flat `skillunit.yaml` in the current working directory pointing `skill` at `[dir]` (default: `.`). Detects installed test runners from `package.json` `devDependencies` and prefixes `run` with `npx tsc --noEmit &&` when `tsconfig.json` is present. Refuses to overwrite an existing `skillunit.yaml` (exit `2`).

### `skillunit check [options]`

Runs the configured `run` command, validates all targeted and `setup()`-generated Markdown files in memory against the recorded units, and reports any failing tests, writer conflicts, or drift.

| Flag | Description |
| --- | --- |
| `--write` | Apply valid updates to targeted and generated Markdown files atomically (aborts the batch if any test failed, conflicted, or failed formatting). Never converts a failing assertion into a pass. |
| `--dry-run` | Print unified Markdown diffs for every out-of-date or missing file without modifying disk. Exits `1` when drift is detected. Cannot be combined with `--write`. |
| `--no-run` | Skip executing `run` and reuse existing JSON records in `units`. Fails with exit `1` if no records exist. |
| `--compact` | Table reporter: print one compact line per unit. |
| `--config <file>` | Path to `skillunit.yaml` (default: `./skillunit.yaml`). |
| `--skill <dir>` | Override the `skill` directory from `skillunit.yaml`. |
| `--reporter <name>` | Output format: `table` (default), `json`, `junit`, or `github`. |
| `--json` | Shorthand for `--reporter json`. |

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Every test passed and all owned Markdown matches code (no drift). |
| `1` | A test failed, a write conflict occurred, or Markdown drifted from code. |
| `2` | Usage or configuration error (unknown command/flag, removed 0.7 command/flag, invalid `skillunit.yaml`). |

## Reporters

- **`table`** (default): human-readable report grouping findings by Markdown file, showing exact line numbers, unit IDs, test file origins, diff previews under `--dry-run`, and actionable recovery commands.
- **`json`**: machine-readable report (schema v10) containing every unit, file status, problem (with `origin` and expected/actual `lines`), and unified `diffs` under `--dry-run`.
- **`junit`**: JUnit XML for CI test summaries, with failure details including test origins.
- **`github`**: GitHub Actions workflow annotations (`::error file=...,line=...,title=...::`) pointing directly at drifted lines in pull requests.

## Runners

Each runner has a dedicated subpath entry. They export the same names: `unit`, `setup`, `key`, `and`, `or`, and `code`. The examples across these docs import from `skillunit/vitest`; on another runner, import from its entry instead.

| Import from | Runner | Tested with | Counts assertions | Besides a body that throws, it reads |
| --- | --- | --- | --- | --- |
| `skillunit/vitest` | Vitest | 5.1 | yes | `ctx.skip()`, `expect.soft`, a timeout |
| `skillunit/node-test` | `node:test` | Node 22 | no | `t.skip()`, a timeout |
| `skillunit/jest` | Jest | 30.5 | yes | a snapshot that does not match |
| `skillunit/mocha` | Mocha | 12.0 | no | `ctx.skip()`, a timeout |
| `skillunit/jasmine` | Jasmine | 7.0 | no | `pending()`, an `expect` that fails, `fail()`, a timeout |
| `skillunit/bun` | Bun | 1.4 | no | nothing more |
| `skillunit/playwright` | Playwright Test | 1.65 | no | `test.skip()`, `test.fixme()`, `expect.soft`, a timeout |
| `skillunit/cypress` | Cypress | 16.4 | yes | `ctx.skip()`, a command that fails, an error after the body, a timeout |

CI runs the same test suite on all eight runners at those versions and verifies that each produces byte-identical Markdown.

The unit body receives the runner's own context as its second argument: the test context in Vitest and `node:test`, `this` in Mocha, Jasmine, and Cypress, and `testInfo` in Playwright Test. Trailing arguments forward to the runner (timeout in Vitest, Jest, Jasmine, and Bun; test options in `node:test`; test details in Playwright Test; configuration in Cypress).

Runner notes:

- **Jest** runs in ESM mode (`NODE_OPTIONS=--experimental-vm-modules npx jest`).
- **Vitest, Jest, and Cypress** count assertions from their built-in `expect` (and `.should()`/`assert` in Cypress). If you assert with `node:assert` in Vitest or Jest, wrap `it` with `createUnit(it)` without `assertions`.
- **Jasmine** runs without `--parallel`, whose workers do not report individual expectation failures.
- **`node:test`** runs `unit.only` with `--test-only` and updates zero-config targets with `--test-update-snapshots` (or `SKILLUNIT_WRITE=1`).

#### Cypress

A browser writes no files directly, so Cypress has two halves: the spec imports `skillunit/cypress`, and `setupNodeEvents` registers the Node writer plugin:

```js
// cypress.config.js
import { defineConfig } from 'cypress';
import { skillunit } from 'skillunit/cypress/plugin';

export default defineConfig({
  e2e: {
    setupNodeEvents(on, config) {
      skillunit(on, config);
    },
  },
});
```

```js
// cypress/e2e/skill.cy.js
import { unit } from 'skillunit/cypress';

unit('default-timeout', { when: 'a request sets no `timeout`.', value: `it waits ${DEFAULT_TIMEOUT / 1000} seconds.`, values: { seconds: DEFAULT_TIMEOUT / 1000 } }, () => {
  cy.wrap(null).then(() => resolveTimeout()).should('equal', DEFAULT_TIMEOUT);
});
```

Install `skillunit` from npm in Cypress projects so the bundler resolves `skillunit/cypress` through `node_modules` without pulling in Node filesystem helpers.

#### Any other runner

`skillunit/unit` exports `createUnit(it, options)`, returning `{ unit, setup }` for any JavaScript test runner with an `it` function:

```ts
import { it } from 'some-runner';
import { createUnit } from 'skillunit/unit';

export const { unit, setup } = createUnit(it);
```

`unit.skip` and `unit.only` delegate to `it.skip` and `it.only`. Every option is optional:

| Option | Purpose |
| --- | --- |
| `write(record, key)` | Replaces the default filesystem record writer. Called at start and end with the same `key`. |
| `remove(record, key)` | Removes a pending record when a test skips dynamically from inside its body. |
| `isSkip(error)` | Identifies runner-specific skip errors. |
| `failure(ctx)` | Returns a failure message recorded without throwing (such as soft assertions). |
| `assertions(ctx)` | Returns the runner's assertion count for the current test. |
| `locate(ctx)` | Returns `{ file, line }` for the test when the runner provides it directly. |
| `test(register, title, steps, ...rest)` | Custom test registration lifecycle wrapper. |

Default `test` lifecycle implementation:

```ts
createUnit(it, {
  test: (register, title, steps, ...rest) =>
    register(
      title,
      async function () {
        const test = steps(arguments.length ? arguments[0] : this);
        await test.start();
        try {
          await test.body();
        } catch (error) {
          await test.end(error);
          throw error;
        }
        await test.end();
      },
      ...rest,
    ),
});
```

For Python, Go, Rust, or other languages, see [The JSON contract](generate.md#the-json-contract).
