# Quick Start

Keep AI instructions in sync with your code. Write the parts that need human judgment, generate the parts your code already knows, and test them together.

Start with whichever path fits your repository today. Both meet in the same test suite.

## Path 1: Audit existing instructions (`@skillunit/mcp`)

If you already have `SKILL.md`, `AGENTS.md`, or `CLAUDE.md` files, add the read-only MCP server to your coding agent:

```sh
npx add-mcp @skillunit/mcp --name skillunit-audit
```

Ask your agent:

> Audit this repository’s skills and agent instructions against the code with SkillUnit.

The server works with any programming language, adds no dependencies to your repository, and never edits files itself:

1. `audit_start` discovers your skills or instruction files (`SKILL.md`, `AGENTS.md`, `CLAUDE.md`) and reports which passages are already tied to tests.
2. Your agent reads the instructions alongside the source code and checks each finding with `audit_check`.
3. `audit_review` opens an interactive review (or Markdown fallback) where you accept or skip each contradiction, then choose **Fix & protect** to apply the edits and add regression tests.

## Path 2: Write your first unit (`skillunit`)

Install `skillunit` as a dev dependency (the second command adds the optional agent skill):

```sh
npm install --save-dev skillunit
npx skills add https://github.com/Elecash/skillunit --skill skillunit
```

Suppose `AGENTS.md` documents a retry limit:

```md
## Retries

The client retries failed requests up to 3 times.
```

Import the constant from your source code in a normal Vitest test:

```ts
// retries.test.ts
import { unit } from 'skillunit/vitest';
import { MAX_RETRIES } from './src/config.js';

unit('retries', { target: './AGENTS.md#retries' }, (u) => {
  u.syncMatch(/up to \d+ times/, `up to ${MAX_RETRIES} times`);
});
```

Run your test command:

```sh
npx vitest run
```

When `MAX_RETRIES` changes from `3` to `5`, `npx vitest run` fails and points to the line in `AGENTS.md`. Run `npx vitest run -u` to update `3` to `5` in place without touching the surrounding prose.

Zero-config `target` tests need no `skillunit.yaml`, HTML comments, or API keys.

## Hybrid documents: Verify, Sync, Generate

One document can hold hand-written prose alongside code-generated reference data, and link to standalone generated files:

- **Verify**: inspect hand-written prose without rewriting it using `u.section` (`text`, `codes()`, `urls()`, `table()`, `listItems()`, `codeBlocks()`).
- **Sync**: update code-derived values, tables, keyed columns, lists, and executed `#region` examples in place with `u.syncMatch()`, `u.syncTable()`, `u.syncList()`, `u.syncCodeBlock()`, and `u.syncRegion()`.
- **Generate**: own an entire `#heading` section body with `u.table()`, `u.list()`, `u.example()`, or `u.markdown()` beside manual sections, or generate a companion file such as `references/api.md` with `setup()`.

## Optional: configured batch checks (`skillunit.yaml`)

When you want unified diff previews (`--dry-run`), standalone `setup()` reference files, or CI reporters (`--reporter github`, `--reporter junit`, `--json`), scaffold a flat `skillunit.yaml`:

```sh
npx skillunit init
```

```yaml
skill: .
run: "npx tsc --noEmit && npx vitest run skill.test"
```

Then run:

```sh
npx skillunit check            # fail on drift or failing tests (exit 1)
npx skillunit check --dry-run  # preview unified Markdown diffs without writing
npx skillunit check --write    # apply valid updates atomically
```

## Next steps

- [Verify & Sync Existing Markdown (`target`)](targets.md): `#heading` targets, `u.section`, `u.sync*`, hybrid section generation, and ownership rules.
- [Generate Files & Hybrid Reference Docs (`setup`)](generate.md): standalone generated files, full skills, `key()`, `exportNames()`, `inspectMcp()`, and the JSON contract.
- [Units & Authoring Guide](units.md): facts, rules, decisions, the number rule, and authoring guidelines.
- [CLI & Test Runners](cli.md): commands, exit codes, reporters, and all 8 supported test runners.
- [CI & GitHub Actions](ci.md): offline PR checks without model credentials.
- [Migrating from 0.7 to 1.0](migration.md): upgrading from `skillunit proof`, nested YAML, or decision models.
