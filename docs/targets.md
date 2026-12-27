# Verify & Sync Existing Markdown (`target`)

Target units attach deterministic checks and updates to existing Markdown documents (`AGENTS.md`, `SKILL.md`, `CLAUDE.md`, `README.md`, or any `.md` file) using your normal test runner.

## Update one block

Suppose `SKILL.md` documents CLI export formats, a table of extensions, and an example command:

````md
## Export formats

The CLI defaults to `json` and supports:

| Format | Extension | Notes |
| --- | --- | --- |
| `json` | `.json` | Pretty-printed by default |
| `csv` | `.csv` | Escapes commas |

### CLI example

```sh
mycli export --format json
```
````

Export the constants from your code:

```js
// src/export.js
export const DEFAULT_FORMAT = 'json';
export const FORMAT_EXTENSIONS = { json: '.json', csv: '.csv' };
```

Point tests at the headings (`file.md#heading-slug`) with no HTML comments:

```ts
// export.test.ts
import { expect } from 'vitest';
import { unit } from 'skillunit/vitest';
import { DEFAULT_FORMAT, FORMAT_EXTENSIONS } from './src/export.js';

unit('export-formats', { target: './SKILL.md#export-formats' }, (u) => {
  expect(u.section.table('Format')).toEqual(Object.keys(FORMAT_EXTENSIONS));
  u.syncMatch(/defaults to `[a-z]+`/, `defaults to \`${DEFAULT_FORMAT}\``);
  u.syncTable({
    keyColumn: 'Format',
    column: 'Extension',
    values: Object.fromEntries(
      Object.entries(FORMAT_EXTENSIONS).map(([k, ext]) => [k, `\`${ext}\``]),
    ),
  });
});

unit('cli-example', { target: './SKILL.md#cli-example' }, (u) => {
  u.syncCodeBlock('sh', `mycli export --format ${DEFAULT_FORMAT}`);
});
```

Run `npx vitest run`. Change `DEFAULT_FORMAT` to `'csv'` or `FORMAT_EXTENSIONS.csv` to `'.tsv'` and run again: Vitest fails on the drifted lines. Run `npx vitest run -u` to update only the synced cells, matched spans, and code block while keeping the `Notes` column and surrounding prose byte for byte.

## Zero-config mode vs. `skillunit.yaml`

You can run `target` units in two ways:

| Mode | How to check | How to update | Best for |
| --- | --- | --- | --- |
| Zero-config (Node runners) | `npx vitest run` / `npx jest` / `node --test` | `npx vitest run -u`, `npx jest -u`, `node --test --test-update-snapshots`, or `SKILLUNIT_WRITE=1` | Existing repos adopting `target` units without extra config |
| Configured batch (`skillunit.yaml`) | `npx skillunit check` | `npx skillunit check --dry-run` (preview) then `npx skillunit check --write` | Hybrid repos combining `target` + `setup()`, unified diff previews, and atomic multi-file commits |

In zero-config mode, SkillUnit resolves relative target paths from the directory containing the test file upward to the nearest Git root, stopping at the repository's `.git` boundary. File writes are serialized with a lockfile so parallel test workers do not clobber the same Markdown file.

## Heading targets (`#section-slug`)

Target any ATX heading using GitHub-style slugs (`file.md#export-formats`), including Unicode letters (`file.md#configuración`). When a document contains repeated heading names (such as multiple `### Examples` headings), disambiguate with slash-joined ancestor slugs:

```ts
unit('retries-example', { target: './AGENTS.md#retries/examples' }, (u) => {
  u.syncRegion({ lang: 'ts' });
});
```

A heading target covers lines from after the heading line up to the next heading of the same or higher level, ignoring headings inside fenced code blocks.

## Three ways to own a heading section

### 1. Verify (read-only assertions via `u.section`)

When prose is hand-written and should stay untouched by tests, inspect the section with `u.section` and make normal assertions:

- `u.section.text`: raw section Markdown body.
- `u.section.codes()`: inline backtick spans outside fenced code blocks.
- `u.section.urls()`: links and URLs found in the section.
- `u.section.codeBlocks(lang?)`: array of `{ lang, code }` fenced blocks.
- `u.section.table(column?)`: values from a GFM table column by header name or 0-based index (returns backticked tokens when present, otherwise plain cell text).
- `u.section.listItems()`: items from Markdown lists in the section.

```ts
unit('when-to-use', { target: './AGENTS.md#when-to-use-the-sdk' }, (u) => {
  expect(u.section.codes()).toContain('createClient()');
  expect(u.section.urls()).toContain('https://docs.example.com/auth');
});
```

### 2. Sync (in-place structured updates via `u.sync*`)

Keep surrounding human prose intact while syncing specific code-derived elements:

- `u.syncMatch(pattern, replacement, { all? })`: matches a single-line regex or string within the section. Fails if the match is missing or ambiguous (unless `{ all: true }`), and checks that the replacement still matches `pattern` so repeated runs stay idempotent.
- `u.syncRegion({ region?, lang?, index? })`: extracts code between `// #region skill:<id>` (or `skill:<id>.<region>`) and `// #endregion` in the test file and syncs the targeted fenced code block. Because the code lives inside your test, it type-checks and runs on every test run.
- `u.syncCodeBlock(lang, code, index?)`: syncs a fenced code block (useful for non-JS blocks like `sh`, `yaml`, or `json`).
- `u.syncTable({ headers, rows, index? })`: syncs an entire GFM table in place.
- `u.syncTable({ keyColumn, column, values, index? })`: syncs one column matched by row key while preserving human-written columns such as `Notes` or `When to use`.
- `u.syncList(items, index?)`: syncs an existing bulleted or numbered list while preserving indentation and marker style (`-`, `*`, or `1.`).

### 3. Generate (own the whole section body beside manual prose)

For sections derived from code, such as a `## Public API` table, options list, or generated code examples, omit `u.section` and `u.sync*` and write the section body using `u.table()`, `u.list()`, `u.example()`, `u.markdown()`, or `u.value()`:

```ts
unit('public-api', { target: './AGENTS.md#public-api' }, (u) => {
  u.table({
    headers: ['Export', 'Kind'],
    rows: PUBLIC_EXPORTS.map(([name, kind]) => [`\`${name}\``, kind]),
  });
});
```

Only the body under `## Public API` is generated; every other section in `AGENTS.md` stays hand-written. Generated heading sections include child subheadings inside their range (`section.start..section.end`), so do not attach a second writer to a child heading inside a generated parent section.

## Inline slots and block markers (optional)

When a single value sits inside prose with no dedicated heading, use an inline slot:

```md
Supports up to <!-- su:max-batch -->50<!-- /su --> items per request.
```

```ts
unit('max-batch', { target: './AGENTS.md' }, (u) => {
  u.value(MAX_BATCH_SIZE);
});
```

For multi-line generated blocks inside a file without a dedicated heading, use paired block markers:

```md
<!-- su:start retry-rules -->
<!-- su:end retry-rules -->
```

> Legacy `<!-- skillunit:start id -->` / `<!-- skillunit:end id -->` block markers remain supported. Single-comment table and list markers (`<!-- su:id -->` without `<!-- /su -->`) were removed in 1.0; use `#heading` targets with `u.syncTable()` or `u.syncList()` instead.

## Ownership and batch safety guarantees

SkillUnit enforces strict ownership rules so writes cannot silently corrupt a file:

1. **One writer per byte range:** at most one unit may own any line range or inline character span. Parent/child `#heading` write overlaps, two units targeting the same range (even if they currently emit identical text), and combining `setup()` with `target` units on the same file all fail with both unit IDs and test locations. Read-only `u.section` assertions can inspect generated or synced content.
2. **Post-edit re-validation:** before writing, SkillUnit renders the updated document in memory, re-parses all headings and markers, and checks that no marker was broken, nested, or deleted and every targeted heading still resolves.
3. **Atomic configured batches:** under `skillunit check --write`, all targeted and `setup()` files are validated in memory before any file is written. If any file has a conflict, failed test, or formatter error, disk stays untouched. If an OS I/O error or unexpected concurrent edit happens mid-commit, earlier writes in the batch are restored on a best-effort basis and any unrecovered path is reported.
4. **Never format manual files:** `format` in `skillunit.yaml` runs only on whole files generated by `setup()`. Partial edits to targeted documents preserve manual indentation, line endings (`LF`/`CRLF`), and final newline state byte for byte.
