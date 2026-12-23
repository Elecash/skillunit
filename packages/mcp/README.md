# @skillunit/mcp

A local MCP server that helps a coding agent audit the agent skills (`SKILL.md`) or instruction
files (`CLAUDE.md`, `AGENTS.md`) of a checkout against its code. The agent finds what the docs get
wrong; the server checks that each finding cites real lines, and shows the findings once, in an MCP
App where the user accepts or skips each one.

## Run it

Add it to your coding agent:

```bash
npx add-mcp @skillunit/mcp --name skillunit-audit
```

The same command works for every agent, Claude Desktop, Antigravity and Windsurf included. To
name the agent, add `-a <agent> -y`, as in `-a claude-desktop -y`. Or add it to your MCP client
by hand:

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

From a clone of this repository, build it with `npx nx run mcp:build` and use
`node packages/mcp/bin/skillunit-mcp.js` as the command.

## Which checkout it reads

The agent passes `root`, the absolute path of the repository it works in, to every tool. The
server decides on every call:

1. With folders you named with `--root <dir>`, repeatable, or `SKILLUNIT_MCP_ROOTS`, a
   comma-separated list: a `root` inside them is read, a Git repository or not, and a `root`
   outside them is refused. With no `root`, the one folder is read when it is a Git repository;
   otherwise the call asks the agent for `root`.
2. With no folder named, a `root` is read when it is inside a Git repository and is neither your
   home folder nor `/`.
3. With no `root`: the host's workspace root, when the host gives exactly one (`roots/list`,
   `file:` URIs only); else the folder the server starts in, with the checks of line 2. Else the
   call fails, says why, and asks the agent for `root`. The server reads no folder.

`audit_start` says who named the checkout, in `rootSource`: `user`, `agent`, `host` or `cwd`.

`--root` is optional. Use it to confine the server to some folders, or to fix one repository for
every call:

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

The agent's skill for this server is in [`skills/audit`](https://github.com/Elecash/skillunit/blob/main/skills/audit/SKILL.md), built
from the tests in `src/skill`.

## Tools

- `audit_start({ root?, hints?, paths?, exclude?, sample?, seed? })`: the head commit, whether
  the tree is dirty, the skills (`SKILL.md`) and instruction files (`CLAUDE.md`, `AGENTS.md`) with
  their reference files, how many passages of each audited file are tied by markers or build,
  statically matched by a declared `#heading` target (not run), or have unknown protection, the
  method, and hints from a **JS/TS-only** static scan, which are unverified leads (in non-JS/TS
  repositories, `hints.problems` notes that static hints do not apply so the agent audits claims by
  reading the code directly). By default the agent audits skills, or `CLAUDE.md` and `AGENTS.md` if
  the checkout has no `SKILL.md`. For partial audits or large doc sets (hundreds of linked notes),
  pass `paths` (exact files, folders, or globs like `docs/notes/**/*.md`), `exclude` (files,
  folders, or globs to leave out, e.g. recently audited notes), and/or `sample` (with optional
  `seed`) to pick `N` candidate Markdown files at random; `selection.files` lists the chosen files.
- `audit_check({ root?, findings, auditedFiles? })`: checks 1 to 50 findings against the checkout
  as it is now. Every finding cites the document and quotes its text, and can carry an optional
  `severity` for triage (`blocking`, `degraded`, or `harmless`). A `contradiction` also requires a
  code citation and quote. For `needs_runtime`, the code citation and quote are optional as a pair.
  The latter needs investigation and cannot be accepted as a fix. Pass `auditedFiles` (e.g.
  `selection.files`) when checking findings in scoped or sampled Markdown files outside standard
  entries.
- `audit_review({ root?, findings, notChecked?, auditedFiles? })`: checks the findings the same way
  and returns the review: each finding (sorted `blocking` → `degraded` → `harmless` when severities
  are set) with its lines, the diff of each fix, one entry per file, what was not checked, `stats`
  (stale-file share across audited files and counts by severity), the passage protection summary for
  the audited documents, and a review ID. The agent calls it once, at the end, also when there are
  no findings, passing the audited paths (`SKILL.md`, `CLAUDE.md`, `AGENTS.md`, or
  `selection.files`) in `auditedFiles` so clean audits, stale-file percentages, and Protect options
  stay scoped to what was audited (omitting `auditedFiles` preserves legacy inference; passing `[]`
  selects no documents). It opens the App when the host supports MCP Apps (with severity badges and
  a severity filter bar); the text result is the same review as Markdown.

In the App, the user accepts or skips each contradiction. The available outcomes depend on the accepted fixes and remaining passages.

- **Fix & protect**, the default: apply the fixes and add SkillUnit tests for them.
- **Fix & protect all**: the same, then tie to a test every other eligible passage the code backs,
  in the audited files the user checks. Skipped findings and any passages overlapping them are
  excluded. It takes longer.
- **Fix only** applies the accepted Markdown edits. If a finding has no replacement, the agent writes the correction for the cited lines.
- **Leave unchanged**: send nothing.

Proceed sends one message to the agent: it checks the findings again with `audit_check`, applies
the accepted replacements, leaves skipped findings and their passages untouched (applying only the
approved edit if a passage also contains a skipped issue), inspects existing tests before adding
new ones, and adds the tests the outcome asks for. The server checks citations. Review the wording yourself.
With Fix & protect, the agent also checks the corrected passages against the code.

After Fix & protect, Fix only or Leave unchanged, the last screen lists the audited files with
eligible passages under **Protection unknown**, each with a checkbox, and **Protect the rest** sends
one more message for the checked ones (still excluding passages overlapping skipped findings, and
hiding the section when none remain). With no finding, the review shows the same list and
**Protect all**. Files with statically detected `#heading` targets are shown under **Declared
targets (not run)** so repeat audits avoid suggesting duplicate tests without claiming the tests
passed. For each uncovered passage, the agent inspects existing tests first, then uses a zero-comment
`#heading` target (`u.syncRegion()` for executable `#region` code examples, `u.syncTable()` /
`u.syncList()` / `u.syncCodeBlock()` / `u.syncMatch()` for wholly code-derived structures, or
`u.section` assertions for hand-written prose), an inline or table/list marker slot when there is
no dedicated heading, or a declared unit with no body when no test checks the behaviour yet; advice
and links stay untied. When the host cannot take a message, the App shows it to copy.

## What it counts (and limits of static detection)

The server splits each audited file into passages: paragraphs, top-level list items, tables and
code blocks. It reports three distinct states without running repository code:

- **Tied by markers or build**: every line of the passage sits inside a SkillUnit marker block
  (`<!-- skillunit:start id -->` … `<!-- skillunit:end id -->` or `<!-- su:start/end -->`),
  contains an inline `<!-- su:id -->...<!-- /su -->` slot, is a marked table/list slot, or sits in
  a file SkillUnit built (`<!-- Built by SkillUnit ... -->`).
- **Declared heading target (not run)**: a bounded, read-only AST scan of local JS/TS test files
  that explicitly import `unit` from a `skillunit/*` runner entry found an unambiguous literal
  `target: "./path.md#heading"` (including `#parent/child` for duplicate headings) with a specific
  sync or element check (`u.syncMatch` with a literal pattern, `u.syncCodeBlock`, `u.syncRegion`,
  `u.syncTable`, `u.syncList`, `u.section.table`, `u.section.codeBlocks`, `u.section.listItems`, or
  a write-always section unit) matching that passage. Because the server never executes tests, this
  is evidence of a declared target only — run your test suite to verify it passes.
- **Protection unknown**: no marker, build line, or specific literal heading target was detected
  statically.

The scan considers up to 200 local JS/TS test files, prioritizing paths containing `skill`.
For `u.syncMatch`, it can recognize literal text and simple patterns with a single `\d+` or
`[0-9]+` between literal strings. More complex patterns can leave protection unknown even
when a test exists.

Comments, unrelated `unit()` functions without a `skillunit/*` import,
`unit.skip`, dynamic targets (template interpolations or variables), ambiguous duplicate headings,
and tests outside the bounded local JS/TS scan are ignored. Section-wide reads (`u.section.text`,
`u.section.codes()`, `u.section.urls()`) are surfaced in **Declared targets (not run)** so the
agent inspects and reuses the existing test, without marking every passage in the section as
protected.

## What it does not do

- It does not run, import, install in or write to the checkout. It reads files and runs
  `git rev-parse`, `git status` and `git ls-files`, with the repository's fsmonitor hook off.
- It does not audit skill files git ignores: `audit_start` lists them apart, since a fix or a test
  there would not reach a clean clone.
- It keeps nothing between calls: no sessions. The same findings give the same review in any
  server process.
- It reads no credential files (`.env`, keys, `.npmrc` and the like), and no folder but the
  checkout it decides on each call, as above.
- It makes no network or model calls. Your agent's host may send tool results to its own model.
- It does not edit files, write tests or decide what to fix. The agent does, after the user
  chooses.
