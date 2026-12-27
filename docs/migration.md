# Migrating from 0.7 to 1.0

SkillUnit 1.0 narrows the public packages to two model-free tools: `@skillunit/mcp` (read-only audit and review) and `skillunit` (deterministic Verify, Sync, and Generate units for your test runner).

## Summary of changes

| 0.7 behavior | 1.0 behavior | Action to take |
| --- | --- | --- |
| `skillunit proof` / `skillunit proof --write` | `skillunit check` / `skillunit check --write` | Replace `proof` with `check` in scripts and CI workflows. Calling `skillunit proof` exits `2` with guidance. |
| `skillunit check --dry-run` (skipped model calls) | `skillunit check --dry-run` previews unified Markdown diffs and exits `1` on drift | Use `skillunit check` for normal CI checks, and `skillunit check --dry-run` when you want diff previews. |
| `skillunit test`, `ask()`, `spec.ask`, `--provider`, `--model`, `--baseline`, `--advisory`, `--changed` | Removed from public `skillunit` | Remove `ask()` / `spec.ask` calls and model CLI flags or secrets. Replace checkable behavioral claims with deterministic `unit()` tests (`u.section`, `u.sync*`, `decide` + `paths`), or run subjective LLM evaluations with an independent eval tool. |
| Nested `proof:` block in `skillunit.yaml` (`proof.run`, `proof.units`, `proof.format`) | Flat top-level keys (`skill`, `run`, `units`, `format`) | Move `run`, `units`, and `format` to top-level keys in `skillunit.yaml` and remove `proof:`, `model`, `thresholds`, `concurrency`, `timeout`, and `skill: false`. |
| `u.items()` and single-comment table/list markers (`<!-- su:id -->` without `<!-- /su -->`) | Removed | Target the section heading (`target: './SKILL.md#heading'`) and use `u.syncTable()` or `u.syncList()` instead (no HTML comments). |
| `skillunit/inspect-mcp` with `ask()` | `skillunit/inspect-mcp` remains exported for deterministic tests | Call `inspectMcp()` inside `unit()` to assert or sync live MCP tool schemas with `u.list()`, `u.table()`, `u.syncTable()`, or `u.section`. |
| JSON unit record contract v2 | Contract v3 (deterministic v2 records without `ask` or `items` remain readable) | Update custom non-JS fixtures (`conftest.py`, etc.) to `"skillunit": 3` and remove `ask` and `items` fields. |
| Whole-file `setup()` always required `SKILL.md` | Standalone `setup()` reference files (e.g. `references/api.md`) work alongside manual `target` docs without `SKILL.md` or `when` | Combine hand-written `AGENTS.md`/`SKILL.md` (`target`) with generated `references/*.md` (`setup()`) in one `skillunit.yaml`. |

## Example `skillunit.yaml` migration

Before (0.7):

```yaml
skill: ./skill
model: typesafe
proof:
  run: "npx tsc --noEmit && npx vitest run src/skill"
  units: ./tmp/skill-units
  format: "npx prettier --write {file}"
```

After (1.0):

```yaml
skill: ./skill
run: "npx tsc --noEmit && npx vitest run src/skill"
units: ./tmp/skill-units
format: "npx prettier --write {file}"
```

## Example `u.items()` migration

Before (0.7):

```md
<!-- su:formats -->
- `json`
- `csv`
```

```ts
unit('formats', { target: './SKILL.md' }, (u) => {
  u.items(EXPORT_FORMATS.map((f) => `\`${f}\``));
});
```

After (1.0):

```md
## Export formats

- `json`
- `csv`
```

```ts
unit('formats', { target: './SKILL.md#export-formats' }, (u) => {
  u.syncList(EXPORT_FORMATS.map((f) => `\`${f}\``));
});
```

## Replacing `ask()` checks

- **Code-backed rules and routing choices:** keep deterministic `unit()` with `decide` + `paths` (for `setup()` files) or `u.section` assertions (for manual prose).
- **MCP tool descriptions and schemas:** keep `inspectMcp()` from `skillunit/inspect-mcp` inside `unit()` to check tool names, descriptions, and input schemas against your Markdown docs deterministically.
- **Subjective LLM clarity or multi-turn agent evals:** use an independent eval tool suited to your models and tasks. SkillUnit 1.0 stays deterministic, fast, and credential-free.
