---
title: Outdated SKILL.md files performed no better than no skill at all
date: 2026-12-21
authors:
  - elecash
tags:
  - benchmarks
  - agent-skills
  - mcp
excerpt: I audited ten active open-source repositories against their source code and ran 1,920 blind evaluations on Claude Opus 5.5 and Sonnet 5.5. All ten repos had live contradictions on main, and stale skills scored no better than giving the model no skill at all (15.7% vs. 17.1% on drifted APIs).
description: I audited 10 active open-source repos against their source code and ran 1,920 blind evals on Claude 5.5. 10/10 had live drift on main, and stale SKILL.md files scored no better than no skill at all (15.7% vs. 17.1%).
---

Over the last few weeks I audited the `SKILL.md` files of ten active open-source repositories against their source code. All ten repositories had live contradictions on `main` (106 verified findings in total). Six upstream fix PRs have already been merged.

Here are three examples from the audit:

- **`GoogleChromeLabs/webmcp-tools`** ([PR #721](https://github.com/GoogleChromeLabs/webmcp-tools/pull/721), merged): `skill-creator/references/schemas.md` told agents *"The viewer strictly requires these exact keys"* and documented `expectations[]`. In `webmcp-skills/src/eval-viewer/app.ts`, the viewer reads `assertion_results[]`. Writing `expectations` produced zero visible assertions.
- **`angular/angular`** ([PR #72624](https://github.com/angular/angular/pull/72624), merged): twelve reference files in `skills/dev-skills/angular-developer/references/` had 22 mismatches against the compiler and runtime. `signal-forms.md` claimed `hidden` binds automatically to native DOM elements (`FormField.elementAcceptsNativeProperty` returns `false` and logs `RENDERED_HIDDEN_FIELD`) and marked static `value` on `<input type="checkbox">` as allowed and required (the template compiler rejects it with `NG8022`). `components.md` put a JS `//` comment inside an `@switch` HTML block (parse error). `define-routes.md` omitted `pathMatch: 'full'` on a conditional redirect to a sub-path, creating an infinite redirect loop under default `'prefix'` matching. `route-animations.md` compared `to.url === '/no-animation'` even though `to` is an `ActivatedRouteSnapshot` whose `url` is `UrlSegment[]`. `migrations.md` documented a `--project <name>` flag that none of the `@angular/core` migration schematics define in their `schema.json`.
- **`heygen-com/hyperframes`** ([PR #10427](https://github.com/heygen-com/hyperframes/pull/10427)): `cloud.md` listed a `200 MB` direct-upload limit and `POST /v3/assets`. The CLI uploaded up to `2 GiB` (`DIRECT_UPLOAD_LIMIT_BYTES = 2 ** 31`) to `POST /v3/assets/direct-uploads`.

```diff
# GoogleChromeLabs/webmcp-tools (PR #721, merged)
# webmcp-skills/.agents/skills/skill-creator/references/schemas.md:173
- `expectations[]`: The viewer strictly requires these exact keys.
+ `assertion_results[]`: The viewer strictly requires these exact keys.
```

Next I wanted to test whether those contradictions hurt a frontier model in practice, or if Claude 5.5 routes around them.

## 10 out of 10 repositories had live drift on `main`

I selected active open-source repositories with permissive licenses, 2026 agent skills, and local source code I could verify directly (nine repositories created in 2026 plus `angular/angular`'s v22 `angular-developer` skill).

| Repository | Commit | Live contradictions | Upstream fix |
| :--- | :--- | :---: | :--- |
| `heygen-com/hyperframes` | `c2c2879` | 22 | [PR #10427](https://github.com/heygen-com/hyperframes/pull/10427) |
| `angular/angular` | `ae3ba15` | 22 | [PR #72624](https://github.com/angular/angular/pull/72624) (merged) |
| `GoogleChromeLabs/webmcp-tools` | `bde826b` | 18 *(17 fixed)* | [PR #721](https://github.com/GoogleChromeLabs/webmcp-tools/pull/721) (merged) |
| `Tencent/BrowserSkill` | `e311bc6` | 12 | [PR #930](https://github.com/Tencent/BrowserSkill/pull/930) |
| `vercel-labs/ui` | `12379238` | 7 | [PR #2176](https://github.com/vercel-labs/ui/pull/2176) (merged) |
| `dannote/figma-use` | `7bfa9ba` | 7 | [PR #20](https://github.com/dannote/figma-use/pull/20) |
| `LTplus-AG/ifc-lite` | `630a20978` | 6 | [PR #13204](https://github.com/LTplus-AG/ifc-lite/pull/13204) (merged) |
| `kaltwrk/spektral` | `4acb4c5` | 5 | [PR #75](https://github.com/kaltwrk/spektral/pull/75) |
| `langchain-ai/openwiki` | `28fb4bc` | 4 | [PR #1263](https://github.com/langchain-ai/openwiki/pull/1263) (merged) |
| `glincker/thesvg` | `1294f835` | 3 | [PR #1789](https://github.com/glincker/thesvg/pull/1789) (merged) |

None of these are abandoned projects. Even teams that actively clean up their docs get bitten quickly. `LTplus-AG/ifc-lite` ran a 100-file documentation pass in PR `#11825` (`+1,896/-1,045` lines). Five hundred and nine commits later, six new contradictions were already live on `main`: `mcp-tools.md` omitted four registered `model_*` tools, `cli-reference.md` listed 12 export formats instead of 16, and `SKILL.md` told agents to pass `--json` everywhere even though `export --json` and `schedule --json` ignore `--json` and emit CSV.

Markdown has no compiler and no test runner, so every flag rename, schema change, or new default silently turns the skill into bad instructions.

## What happened across 1,920 blind runs on Claude 5.5

For each of the ten repositories, a separate agent authored eight realistic tasks (labelled `core` or `drift-check` before any runs were executed) plus a mechanical TypeScript grader verified directly against the repository's compiler, schemas, or runtime code. That author read only the source code and the original pre-fix skill, with zero access to the fixed skills or tests; likewise, all SkillUnit `target` blocks and generated builds were written from the repo source and upstream skill without ever seeing the blind tasks.

I ran every task three times per condition on both **Claude Opus 5.5** and **Claude Sonnet 5.5** via headless `claude -p` (`--effort low`, `--tools ""`, `--strict-mcp-config`, `--no-session-persistence`) from an empty temporary directory. That is 8 tasks × 3 runs × 4 conditions × 2 models × 10 repos = **1,920 single-turn runs**. Parenthesized ranges below are 95% task-level cluster bootstrap confidence intervals (counted by unique task, not by run, so repeated runs of a task are clustered together):

| Condition | Drifted APIs (`n = 35` tasks) | Core tasks (`n = 45` tasks) | Overall (`n = 80` tasks) | Avg input tokens |
| :--- | :---: | :---: | :---: | :---: |
| No skill | **17.1%** *(7.1–28.6%)* · 36/210 | 24.4% *(14.4–35.9%)* · 66/270 | 21.3% *(13.8–29.2%)* · 102/480 | 1.2k |
| Existing `SKILL.md` (prose) | **15.7%** *(5.7–27.6%)* · 33/210 | 75.2% *(63.3–86.3%)* · 203/270 | 49.2% *(38.8–59.4%)* · 236/480 | 25.6k |
| Synced sections in existing prose (SkillUnit) | **76.2%** *(61.9–89.0%)* · 160/210 | 80.4% *(68.9–90.7%)* · 217/270 | **78.5%** *(69.8–86.7%)* · 377/480 | 26.8k |
| Compact test-generated skill (SkillUnit) | **69.5%** *(54.8–82.9%)* · 146/210 | 78.5% *(66.7–89.3%)* · 212/270 | 74.6% *(65.4–83.3%)* · 358/480 | **8.2k (-68%)** |

On tasks touching outdated instructions, the existing `SKILL.md` scored **no better than giving the model no skill at all**: `15.7%` vs. `17.1%` (a −1.4 pp paired difference, 95% task-level CI: −13.8 to +11.0 pp). Syncing those sections with SkillUnit lifted accuracy by **+60.5 pp** (95% CI: +45.2 to +75.2 pp). Every per-run grade and the script to reproduce these intervals are published in [`benchmarks/claude-5.5/runs.json`](https://github.com/Elecash/skillunit/blob/main/benchmarks/claude-5.5/runs.json) and [`compute-stats.mjs`](https://github.com/Elecash/skillunit/blob/main/benchmarks/claude-5.5/compute-stats.mjs).

Two repositories make the failure mode concrete:

1. **`dannote/figma-use`:** With no skill, Claude Opus 5.5 passed `11/24 (45.8%)`. Injecting the repository's outdated `SKILL.md` dropped it to `9/24 (37.5%)` because the examples omitted required `--x` and `--y` flags and showed positional arguments for named options (`--radius`, `--id`). Fixing those sections lifted Opus 5.5 to `24/24 (100.0%)`.
2. **`angular/angular`:** The official `angular-developer` skill is 45 files and `73,001` input tokens. With no skill, Claude Sonnet 5.5 passed `14/24 (58.3%)` overall, `3/12` on drifted tasks, and `90.9%` of individual checks. Injecting the 73k-token official skill kept overall accuracy at `14/24` while dropping drifted tasks to `2/12` and checks to `87.1%`. Syncing the drifted sections lifted drifted tasks from `2/12` to `8/12` (`20/24 (83.3%)` overall), and a compact test-generated version matched `8/12` on drifted tasks and `20/24` overall (`95.5%` checks) at `10,777` tokens (`-85.2%`).

Frontier models treat instructions in context as authoritative, even when their pretraining weights know better. If a skill writes *"The viewer strictly requires `expectations[]`"* or shows `<input type="checkbox" value="foo" [formField]="...">`, the model follows the doc faithfully and ships broken code.

## Method limits and what I excluded

A benchmark run by a tool's author deserves extra skepticism, so here are the caveats up front:

- **Non-contamination gate:** Every repository in the ten-project total had to score under `60%` without a skill on both Opus 5.5 and Sonnet 5.5. Two earlier 2026 pilots (`dashersw/gea` and `teng-lin/agent-fetch`) exceeded `60%` on Opus 5.5 and were excluded from the totals above. Even there, negative transfer showed up: Opus 5.5 scored `24/24 (100.0%)` on `gea` with no skill, and injecting the outdated prose dropped it to `21/24 (87.5%)`.
- **Tests only protect what you test:** On `angular/angular`, the independent benchmark author caught three `signal-forms.md` edge cases that my own audit for PR `#72624` had missed (`required` emptiness semantics, clearing a numeric input writing `null`, and validators returning `null`). Both the synced and generated skills scored `0/3` on that task.
- **Single-turn vs. interactive sessions:** Running `claude -p --tools ""` isolates how accurately the skill guides the model on the first shot. In a real terminal session, an agent can run `ng build` or `--help`, hit a compiler error, and recover after a few retries. That still burns turns and context, and silent failures (like emitting CSV instead of JSON on `ifc-lite export --json`, or writing `expectations[]` to `grading.json`) do not throw errors at all.
- **Conflict of interest:** I built the open-source tools I used for the audits (`@skillunit/mcp`) and for the synced and generated runs (`skillunit`). Every commit hash, per-model breakdown, and upstream PR link is published in the [full 10-repo benchmark](/benchmarks/) so you can check every contradiction against the source repos yourself.

## Three practical takeaways for maintaining `SKILL.md`, `CLAUDE.md`, or `AGENTS.md`

You do not need a new framework to act on these numbers.

1. **Test your Markdown facts in CI.** If your skill lists CLI flags, JSON schema keys, defaults, or export formats, add a normal unit test that reads the Markdown file and asserts those facts against your code. A 10-line Vitest or `node:test` test stops drift before a PR merges.
2. **Keep your prose and sync only the volatile sections.** Updating targeted sections inside each repo's existing skill beat regenerating the whole skill from scratch on 8 of 10 repositories (`78.5%` vs. `74.6%`). Hand-written skills usually carry real architectural judgment and edge-case nuance that is worth keeping. Full test-driven generation made more sense when a multi-file skill had grown huge (cutting Angular from `73.0k` to `10.8k` tokens and HyperFrames from `47.9k` to `7.2k`) or when the existing skill was thin (`openwiki`).
3. **Cut rules the model already knows.** Every line you add to a skill competes for attention and costs tokens on every turn. If removing a rule does not change the model's answer, deleting it reduces noise without losing accuracy.

If you want to check whether your own `SKILL.md` contradicts your codebase without adding any dependencies to your repo, the read-only MCP auditor I used for these ten repos is MIT-licensed:

```sh
npx add-mcp @skillunit/mcp --name skillunit-audit
```

And if you want unit tests in Vitest, `node:test`, Jest, or Bun to fail on drift and update Markdown sections in place, the repo is at [github.com/Elecash/skillunit](https://github.com/Elecash/skillunit).
