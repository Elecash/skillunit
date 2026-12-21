<p align="left">
  <img src="https://raw.githubusercontent.com/Elecash/skillunit/main/docs/assets/logo.svg" alt="SkillUnit" width="40" height="40" align="absmiddle" />
  &nbsp;
  <strong>SkillUnit</strong>
</p>

# Stop outdated `SKILL.md` files from breaking AI agents.

[![CI](https://github.com/Elecash/skillunit/actions/workflows/ci.yml/badge.svg)](https://github.com/Elecash/skillunit/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/skillunit)](https://www.npmjs.com/package/skillunit) [![MCP](https://img.shields.io/npm/v/%40skillunit%2Fmcp?label=%40skillunit%2Fmcp)](https://www.npmjs.com/package/@skillunit/mcp) [![Docs](https://img.shields.io/badge/docs-skillunit.dev-4ADE80)](https://skillunit.dev/docs/)

**[Website](https://skillunit.dev)** · **[10-Repo Benchmark](https://skillunit.dev/benchmarks/)** · **[Audit MCP (`@skillunit/mcp`)](https://github.com/Elecash/skillunit/tree/main/packages/mcp#readme)** · **[Docs](https://skillunit.dev/docs/)**

Stale skills scored **worse than no skill at all (15.7% vs. 17.1%)** in our study of ten active repositories (1,920 runs on Claude Opus 5.5 and Sonnet 5.5). Audit your existing `SKILL.md`, `CLAUDE.md`, or `AGENTS.md` against your source code with [`@skillunit/mcp`](https://github.com/Elecash/skillunit/tree/main/packages/mcp#readme) using zero repo dependencies, then tie sections to your unit tests so CI fails when code and docs drift.

| Condition | Drifted APIs | Overall accuracy | Avg prompt tokens |
| :--- | :---: | :---: | :---: |
| No skill | 17.1% | 21.3% | 1.2k |
| Existing `SKILL.md` (prose) | **15.7%** *(worse than no skill)* | 49.2% | 25.6k |
| **SkillUnit (`target` blocks)** | **76.2%** | **78.5%** | same prose |
| **SkillUnit (full build)** | **69.5%** | **74.6%** | **8.2k (-68%)** |

We found live contradictions on `main` in **10 of 10 active repos** (106 findings total, including `angular/angular`, `vercel-labs/ui`, `GoogleChromeLabs/webmcp-tools`, `langchain-ai/openwiki`, `heygen-com/hyperframes`, and `Tencent/BrowserSkill`). Upstream fixes merged in [`angular/angular#72624`](https://github.com/angular/angular/pull/72624), [`vercel-labs/ui#2176`](https://github.com/vercel-labs/ui/pull/2176), [`GoogleChromeLabs/webmcp-tools#721`](https://github.com/GoogleChromeLabs/webmcp-tools/pull/721), [`langchain-ai/openwiki#1263`](https://github.com/langchain-ai/openwiki/pull/1263), [`LTplus-AG/ifc-lite#13204`](https://github.com/LTplus-AG/ifc-lite/pull/13204), and [`glincker/thesvg#1789`](https://github.com/glincker/thesvg/pull/1789). [Read the full 10-repo benchmark →](https://skillunit.dev/benchmarks/)

---

## 1. Audit your existing `SKILL.md`, `CLAUDE.md`, or `AGENTS.md` (zero dependencies)

Add [`@skillunit/mcp`](https://github.com/Elecash/skillunit/tree/main/packages/mcp#readme) to your coding agent (Claude Code, Codex, Grok Build, VS Code, Gemini CLI, Antigravity, Claude Desktop, or Windsurf). Nothing is added to your repository, it works in any language, and the server only reads files (never runs code or writes):

```sh
npx add-mcp @skillunit/mcp --name skillunit-audit
```

Then ask your agent:

```text
Audit the skills in this repository against the code with SkillUnit.
```

The server verifies that every reported contradiction cites real lines in both the skill and your source code (example from [GoogleChromeLabs/webmcp-tools PR #721, merged](https://github.com/GoogleChromeLabs/webmcp-tools/pull/721/files#diff-2593d7cbec2718987d8ec3639019e592d198a9d4922aaeadd640ab202756794bR173)):

```diff
# webmcp-skills/.agents/skills/skill-creator/references/schemas.md:173
- `expectations[]`: The viewer strictly requires these exact keys.
+ `assertion_results[]`: The viewer strictly requires these exact keys.
```

At the end, `@skillunit/mcp` opens an interactive review where you accept or skip each finding and pick **Fix only** (apply the Markdown edits with zero repo dependencies) or **Fix & protect** (also add SkillUnit tests so CI catches future drift).

---

## Quick start

To lock sections of your docs in CI, install the package and the agent skill via [skills.sh](https://skills.sh):

```sh
npm install --save-dev skillunit
npx skills add https://github.com/Elecash/skillunit --skill skillunit
```

### Keep your existing Markdown in sync (no HTML comments, zero config)

Target any Markdown heading (`SKILL.md`, `CLAUDE.md`, `AGENTS.md`, or `README.md`) without adding HTML comments. Human prose stays in Markdown:

```md
## Export formats

Every command defaults to `json` output unless `--format` is passed.

| Format | Default extension | Notes |
| --- | --- | --- |
| `csv` | `.csv` | Tabular spreadsheet output |
| `json` | `.json` | Machine-readable records |
```

Check prose with `u.section`, sync inline defaults or counts with `u.syncMatch`, keep executable examples type-checked with `u.syncRegion`, and update tables, lists, or code blocks in place without touching human descriptions:

```ts
import { unit } from 'skillunit/vitest';
import { expect } from 'vitest';
import { DEFAULT_FORMAT, EXPORT_FORMATS, FORMAT_EXT } from './src/export.js';

unit('export-formats', { target: './SKILL.md#export-formats' }, (u) => {
  u.syncMatch(/defaults to `[a-z]+`/, `defaults to \`${DEFAULT_FORMAT}\``);
  expect(u.section.table().column('Format').codes()).toEqual(EXPORT_FORMATS);
  u.syncTable({ keyColumn: 'Format', column: 'Default extension', values: FORMAT_EXT });
});
```

Under Node test runners, `target` units run with no `skillunit.yaml` and no LLM API key: `npx vitest run` fails on drift, and `npx vitest run -u` (or `npx skillunit proof --write`) updates synced values in place.

It works with Vitest, `node:test`, Jest, Mocha, Jasmine, Bun, Playwright Test and Cypress: see [Runners](https://github.com/Elecash/skillunit/blob/main/docs/proof.md#runners), which also says how to use another one. Tests in another language write [the JSON contract](https://github.com/Elecash/skillunit/blob/main/docs/proof.md#the-json-contract).

---

## Test guidelines (`--baseline`) and MCP tool routing

For prose rules that unit tests cannot check, attach closed `ask()` questions and run `npx skillunit test --baseline`. SkillUnit asks each question twice in parallel (with and without your skill), reports the lift over general knowledge, and flags redundant rules that already pass without reading your skill:

```text
    retry-idempotent-only  rule
      test   ~ src/skill/retries.test.ts:149  post-no-retry  no-retry 1.00  (no-skill 0.54, lift +46%, redundant)
      test   ✓ src/skill/retries.test.ts:149  put-may-retry  retry 0.97  (no-skill 0.11, lift +86%)

  10 tests · baseline 1/10 passed without skill · avg lift +69% · 1 redundant
```

To test MCP server tool selection without executing any tool, use `inspectMcp` from `skillunit/inspect-mcp` with `ask()` (works even in repositories with [no `SKILL.md`](https://skillunit.dev/docs/configuration/#without-a-skill-folder)). See [Questions & MCP testing](https://skillunit.dev/docs/questions/).

---

## Generating a full `SKILL.md` and sharing MCP docs

If you want to generate a compact `SKILL.md` folder directly from passing tests (-68% fewer prompt tokens on average in our 10-repo benchmark, up to -85% on large skills) or share the exact same generated Markdown files between your skill and an MCP server, see:

- Walk through a complete test-to-`SKILL.md` project in [Example: tinyfetch](https://skillunit.dev/docs/example/) (also in [`apps/tinyfetch`](https://github.com/Elecash/skillunit/tree/main/apps/tinyfetch)).
- Learn the three unit kinds in [The kinds of unit](https://skillunit.dev/docs/units/) and [Proof](https://skillunit.dev/docs/proof/).

---

## Scope, compatibility, and docs

SkillUnit checks the skill itself, not whether an agent obeys it. No tool can promise that an agent will follow every instruction, but SkillUnit verifies that stated facts, defaults, and code examples match your code and that prose guidelines and MCP tool descriptions are unambiguous.

- **Audit MCP (`@skillunit/mcp`)**: any language, read-only, zero repo dependencies.
- **[Test runners](https://skillunit.dev/docs/proof/#runners)**: Vitest, `node:test`, Jest, Mocha, Jasmine, Bun, Playwright Test, Cypress, or any language via the JSON contract.
- **[Decision models](https://skillunit.dev/docs/configuration/#decision-models)** (only for `skillunit test`): TypeSafe (`jev-latest`), OpenAI (`gpt-6-luna`), Gemini (`gemini-decision-2`, `gemini-decision-1`), Cloudflare Workers AI (`clef-2`, `clef`), or a custom adapter.

### Documentation

- [Quick Start & manual setup](https://skillunit.dev/docs/)
- [10-Repo Benchmark](https://skillunit.dev/benchmarks/)
- [Proof & `target` sections](https://skillunit.dev/docs/proof/)
- [Questions & MCP tool routing](https://skillunit.dev/docs/questions/)
- [Configuration (`skillunit.yaml`)](https://skillunit.dev/docs/configuration/)
- [CLI Reference](https://skillunit.dev/docs/cli/)
- [CI & GitHub Actions](https://skillunit.dev/docs/ci/)

## License

[MIT](https://github.com/Elecash/skillunit/blob/main/LICENSE) © Raúl Jiménez
