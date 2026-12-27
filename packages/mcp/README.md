# @skillunit/mcp

A local, read-only MCP server and review UI that helps a coding agent audit agent skills (`SKILL.md`) or instruction files (`CLAUDE.md`, `AGENTS.md`) against the repository's code. The agent finds where docs contradict code; the server checks that every finding cites real lines, and shows them once so you can accept or skip each one before your agent edits anything.

## Run it

Add it to your coding agent:

```bash
npx add-mcp @skillunit/mcp --name skillunit-audit
```

The same command works for Claude Code, Codex, Cursor, VS Code, Gemini CLI, Antigravity, Claude Desktop, Windsurf, and any MCP client. To target a specific client, add `-a <agent> -y` (for example `-a claude-desktop -y`). Or configure it manually:

```json
{
  "mcpServers": {
    "skillunit-audit": {
      "command": "npx",
      "args": ["-y", "@skillunit/mcp"]
    }
  }
}
```

From a clone of this repository, build with `npm run build -w @skillunit/mcp` and run `node packages/mcp/bin/skillunit-mcp.js`.

## Which checkout it reads

The agent passes `root`, the absolute path of the repository it works in, to every tool. The server decides on every call:

1. With folders named via `--root <dir>` (repeatable) or `SKILLUNIT_MCP_ROOTS` (comma-separated): any `root` inside them is read (Git repository or not), and any `root` outside them is refused. Without `root`, a single configured Git folder is used; otherwise the server asks the agent for `root`.
2. Without configured roots, a passed `root` is read when it is inside a Git repository and is neither your home folder nor `/`.
3. Without `root`: the host's single workspace root (`roots/list`, `file:` URIs only), then the working directory (if inside a Git repository and not home or `/`). Otherwise the call refuses and asks the agent for `root`.

`audit_start` reports who named the checkout in `rootSource`: `user`, `agent`, `host`, or `cwd`.

```json
{
  "mcpServers": {
    "skillunit-audit": {
      "command": "npx",
      "args": ["-y", "@skillunit/mcp", "--root", "/abs/path/to/repo"]
    }
  }
}
```

## Ask the agent

Use the `audit` prompt of the server, or write:

```
Audit the skills in this repository against the code with the SkillUnit Audit tools.
Follow the method that audit_start returns, and show me the review at the end.
```

The agent's skill for this server lives in [`skills/audit`](https://github.com/Elecash/skillunit/blob/main/skills/audit/SKILL.md), built from the tests in `src/skill`.

## Tools

- `audit_start({ root?, hints?, paths?, exclude?, sample?, seed? })`: returns the head commit, dirty status, discovered skills (`SKILL.md`) and instruction files (`CLAUDE.md`, `AGENTS.md`) with their references, passage protection counts per audited file (tied by markers or build, statically matched declared `#heading` targets, or protection unknown), the audit method, and optional leads from a JS/TS-only static scan (`import/invalid-subpath`, `import/missing-export`, `mcp/catalog-omission`, `mcp/enum-omission`). For scoped or large repositories, pass `paths`, `exclude`, or `sample` (with optional `seed`); `selection.files` lists the exact audited set with `selection.exactScope: true`, and scoped hints never inspect excluded or unsampled Markdown files.
- `audit_check({ root?, findings, auditedFiles?, exactScope? })`: checks 1 to 50 findings against the current checkout. Every finding cites and quotes the document and may set `severity` (`blocking`, `degraded`, or `harmless`). A `contradiction` also requires a code citation and quote. `needs_runtime` flags claims that require running code and cannot be accepted as a direct fix. Pass `auditedFiles` (such as `selection.files`) with `exactScope: true` for scoped audits so excluded linked files stay out of scope.
- `audit_review({ root?, findings, notChecked?, auditedFiles?, exactScope? })`: validates findings the same way and returns the review with findings sorted `blocking` → `degraded` → `harmless` when severities are set, per-file unified diffs, `notChecked`, `stats` (stale-file share and severity counts), passage protection summary, and a deterministic `reviewId`. Call it once at the end, including when there are zero findings, passing `auditedFiles` (and `exactScope: true` when forwarding `selection.files`). Opens the MCP App when the host supports it; the text output renders the same review as Markdown.

## Outcomes and Verify · Sync · Generate handoff

In the review UI, accept or skip each contradiction, then pick an outcome:

- **Fix & protect** (default): apply the accepted fixes and add SkillUnit tests for them.
- **Fix & protect all**: apply accepted fixes, then tie remaining eligible code-backed passages in the selected files to SkillUnit tests (excluding skipped findings and passages overlapping them).
- **Fix only**: apply accepted Markdown edits without adding dependencies to the repo.
- **Leave unchanged**: finish without editing any files.

Proceed sends one self-contained message to your agent (or displays it to copy if the host cannot take a follow-up message). It re-verifies citations via `audit_check`, applies only accepted edits while leaving skipped passages untouched, inspects existing tests before adding new ones, and protects passages using SkillUnit's Verify, Sync, and Generate workflow:

1. Verify hand-written prose with `#heading` targets and `u.section` assertions.
2. Sync executable `#region` examples (`u.syncRegion()`), inline values (`u.syncMatch()`), tables (`u.syncTable()`), lists (`u.syncList()`), or code blocks (`u.syncCodeBlock()`).
3. Generate code-derived `#heading` sections (`u.table()`, `u.list()`, `u.example()`, `u.markdown()`) or standalone companion reference files (`setup()`).
4. Use inline slots (`<!-- su:id -->value<!-- /su -->`) with `u.value()` when no dedicated heading exists.
5. Leave advice, design rationale, and links untied.

## What it counts (and limits of static detection)

The server splits each audited file into passages (paragraphs, top-level list items, tables, and code blocks) and reports three states without executing project code:

- **Tied by markers or build**: inside a SkillUnit block marker (`<!-- su:start/end -->` or `<!-- skillunit:start/end -->`), containing an inline `<!-- su:id -->...<!-- /su -->` slot, or in a file generated by `setup()` (`<!-- Built by SkillUnit ... -->`).
- **Declared heading target (not run)**: a bounded, read-only AST scan (up to 200 local JS/TS test files importing `unit` from a `skillunit/*` entry) found an unambiguous literal `target: "./file.md#heading"` with a specific sync, section-write (`u.value`, `u.markdown`, `u.table`, `u.list`, `u.example`), or element check matching that passage. Because the server never runs tests, this shows a declared target only; run your test suite or `skillunit check` to verify it passes.
- **Protection unknown**: no marker, build banner, or specific literal heading target was detected statically.

## What it does not do

- Never executes, imports, installs into, or writes to your checkout. Runs only read-only `git rev-parse`, `git status`, and `git ls-files` with `core.fsmonitor=false`.
- Never audits gitignored skill or instruction files (`audit_start` lists them separately).
- Never keeps state or sessions across calls.
- Never reads credential files (`.env`, private keys, `.npmrc`, etc.) or paths outside the active checkout.
- Makes no network or LLM API calls.
