---
title: "How well did SkillUnit work on ten projects?"
description: "Author-independent blind benchmark on Claude Opus 5.5 and Sonnet 5.5 (1,920 runs) across ten active repositories, plus CI drift checks and upstream fixes."
---

In `figma-use`, the skill showed how to create a frame without coordinates. The CLI
required both `--x` and `--y`. In `heygen-com/hyperframes`, `cloud.md` cited a 200 MB
upload limit and `POST /v3/assets`, while the CLI uploaded up to 2 GiB to
`POST /v3/assets/direct-uploads`. In `angular/angular`, twelve reference files in
`angular-developer` contradicted the compiler and runtime (including Signal Forms `NG8022`
rules, `onViewTransitionCreated` URL checks, and an infinite redirect loop). We found live
drift like this in every repository we audited. Six upstream fix PRs from the blind
benchmark have been merged —
[`angular/angular#72624`](https://github.com/angular/angular/pull/72624),
[`vercel-labs/ui#2176`](https://github.com/vercel-labs/ui/pull/2176),
[`GoogleChromeLabs/webmcp-tools#721`](https://github.com/GoogleChromeLabs/webmcp-tools/pull/721),
[`LTplus-AG/ifc-lite#13204`](https://github.com/LTplus-AG/ifc-lite/pull/13204),
[`langchain-ai/openwiki#1263`](https://github.com/langchain-ai/openwiki/pull/1263),
and [`glincker/thesvg#1789`](https://github.com/glincker/thesvg/pull/1789) — and two
more from the latest batch are open on
[`heygen-com/hyperframes#10427`](https://github.com/heygen-com/hyperframes/pull/10427)
and [`Tencent/BrowserSkill#930`](https://github.com/Tencent/BrowserSkill/pull/930).

## Did more tasks pass?

Across **10 author-independent blind projects** (1,920 single-turn runs on **Claude Opus 5.5**
and **Claude Sonnet 5.5**, `--effort low`, 8 tasks per repo × 3 runs × 4 conditions),
updating marked `target` blocks inside each project's existing skill lifted accuracy from
**49.2% (236/480)** to **78.5% (377/480)** — **+29.3 percentage points** — while full
SkillUnit generation reached **74.6% (358/480)** at **68.0% fewer input tokens**
(`8,200` vs. `25,630` avg tokens).

<figure class="bench-results" aria-label="Claude Opus 5.5 and Sonnet 5.5 runs passing all checks">
  <figcaption>Runs passing every check · Claude Opus 5.5 + Sonnet 5.5 (10 blind repos)</figcaption>
  <div class="su-bar-target"><span>SkillUnit (target blocks)</span><strong>377 / 480 · 78.5%</strong><i aria-hidden="true" style="--score:78.5%"></i></div>
  <div><span>SkillUnit (full build)</span><strong>358 / 480 · 74.6%</strong><i aria-hidden="true" style="--score:74.6%"></i></div>
  <div><span>Existing skill (prose)</span><strong>236 / 480 · 49.2%</strong><i aria-hidden="true" style="--score:49.2%"></i></div>
  <div><span>No skill</span><strong>102 / 480 · 21.3%</strong><i aria-hidden="true" style="--score:21.3%"></i></div>
</figure>

*SkillUnit's author ran this study in December 2026. [How we chose the projects](#method-and-limits) · [See how the benchmark evolved on GitHub](https://github.com/Elecash/skillunit/commits/main/site/src/content/docs/benchmarks/index.md)*

On **tasks touching outdated instructions** (`n = 35` tasks, 210 runs per condition),
stale prose scored **15.7% (33/210, 95% task-level CI: 5.7%–27.6%)** — **no better than
providing no skill at all (17.1%, 36/210, 95% CI: 7.1%–28.6%; paired difference −1.4 pp,
95% CI: −13.8 to +11.0 pp)** — because frontier models trust instructions in context even
when those instructions contradict the current API.
SkillUnit `target` blocks raised those drifted tasks to **76.2% (160/210, 95% CI: 61.9%–89.0%,
paired +60.5 pp, 95% CI: +45.2 to +75.2 pp)**, and full builds reached **69.5% (146/210,
95% CI: 54.8%–82.9%)**. On `figma-use`, injecting the outdated prose
skill dropped Claude Opus 5.5 from `11/24 (45.8%)` with no skill down to
`9/24 (37.5%)`, while `target` blocks hit **`24/24 (100.0%)`**. On `angular/angular`,
injecting the 73k-token official prose skill dropped Claude Sonnet 5.5 on drifted tasks
from `3/12` with no skill down to `2/12` (`87.1%` vs. `90.9%` checks), while SkillUnit
lifted it to **`20/24 (83.3%)`** (and cut input tokens by **-85.2%** in the full build).

| Project | Claude Opus 5.5: Existing | `target` | Full build | Avg tokens (Prose → Full) |
| --- | ---: | ---: | ---: | ---: |
| [HyperFrames](#heygen-comhyperframes) | 9/24 | **20/24** | 18/24 | 47.9k → 7.2k (-85%) |
| [Angular](#angularangular) | 15/24 | **21/24** | 19/24 | 73.0k → 10.8k (-85%) |
| [WebMCP Tools](#googlechromelabswebmcp-tools) | 14/24 | **24/24** | 23/24 | 22.2k → 6.6k (-70%) |
| [figma-use](#dannotefigma-use) | 9/24 | **24/24** | 21/24 | 8.8k → 6.6k (-25%) |
| [BrowserSkill](#tencentbrowserskill) | 15/24 | **21/24** | **21/24** | 36.6k → 8.8k (-76%) |
| [theSVG](#glinckerthesvg) | 18/24 | **21/24** | 18/24 | 5.7k → 8.7k (+53%) |
| [Spektral](#kaltwrkspektral) | 14/24 | **20/24** | 17/24 | 10.8k → 8.6k (-21%) |
| [OpenWiki](#langchain-aiopenwiki) | 6/24 | 12/24 | **18/24** | 6.6k → 8.6k (+31%) |
| [IFC Lite](#ltplus-agifc-lite) | 15/24 | **18/24** | 15/24 | 14.2k → 8.3k (-42%) |
| [Vercel UI](#vercel-labsui) | 8/24 | **9/24** | 8/24 | 30.6k → 8.0k (-74%) |
| **10-Repo Total (Opus 5.5)** | **123/240 (51.2%)** | **190/240 (79.2%)** | **178/240 (74.2%)** | **25.6k → 8.2k (-68.0%)** |

<details>
<summary>All four conditions (Claude Opus 5.5), live drift found, and upstream PR links</summary>

| Repository | No skill (24) | Prose `SKILL.md` (24) | SkillUnit `target` (24) | SkillUnit full (24) | Live Drift Found on `main` | Upstream Fix |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| [`heygen-com/hyperframes`](#heygen-comhyperframes) | 1/24 (4.2%) | 9/24 (37.5%) | 20/24 (83.3%) | 18/24 (75.0%) | 22 live | [PR #10427](https://github.com/heygen-com/hyperframes/pull/10427) |
| [`angular/angular`](#angularangular) | 11/24 (45.8%) | 15/24 (62.5%) | 21/24 (87.5%) | 19/24 (79.2%) | 22 live | [PR #72624](https://github.com/angular/angular/pull/72624) (merged) |
| [`vercel-labs/ui`](#vercel-labsui) | 0/24 (0.0%) | 8/24 (33.3%) | 9/24 (37.5%) | 8/24 (33.3%) | 7 live + PR `#463` | [Issue #2175](https://github.com/vercel-labs/ui/issues/2175) → [PR #2176](https://github.com/vercel-labs/ui/pull/2176) (merged) |
| [`langchain-ai/openwiki`](#langchain-aiopenwiki) | 0/24 (0.0%) | 6/24 (25.0%) | 12/24 (50.0%) | 18/24 (75.0%) | 4 live | [PR #1263](https://github.com/langchain-ai/openwiki/pull/1263) (merged) |
| [`GoogleChromeLabs/webmcp-tools`](#googlechromelabswebmcp-tools) | 3/24 (12.5%) | 14/24 (58.3%) | 24/24 (100.0%) | 23/24 (95.8%) | 18 live (17 fixed) | [PR #721](https://github.com/GoogleChromeLabs/webmcp-tools/pull/721) (merged) |
| [`Tencent/BrowserSkill`](#tencentbrowserskill) | 0/24 (0.0%) | 15/24 (62.5%) | 21/24 (87.5%) | 21/24 (87.5%) | 12 live | [PR #930](https://github.com/Tencent/BrowserSkill/pull/930) |
| [`LTplus-AG/ifc-lite`](#ltplus-agifc-lite) | 12/24 (50.0%) | 15/24 (62.5%) | 18/24 (75.0%) | 15/24 (62.5%) | 6 live + PR `#11825` | [PR #13204](https://github.com/LTplus-AG/ifc-lite/pull/13204) (merged) |
| [`glincker/thesvg`](#glinckerthesvg) | 9/24 (37.5%) | 18/24 (75.0%) | 21/24 (87.5%) | 18/24 (75.0%) | 3 live | [PR #1789](https://github.com/glincker/thesvg/pull/1789) (merged) |
| [`dannote/figma-use`](#dannotefigma-use) | 11/24 (45.8%) | 9/24 (37.5%) | 24/24 (100.0%) | 21/24 (87.5%) | 7 live | [PR #20](https://github.com/dannote/figma-use/pull/20) |
| [`kaltwrk/spektral`](#kaltwrkspektral) | 11/24 (45.8%) | 14/24 (58.3%) | 20/24 (83.3%) | 17/24 (70.8%) | 5 live | [PR #75](https://github.com/kaltwrk/spektral/pull/75) |
| **10-Repo Blind Total (Opus 5.5)** | **58/240 (24.2%)** | **123/240 (51.2%)** | **190/240 (79.2%)** | **178/240 (74.2%)** | **10 / 10 repos (106 live)** | **10 PRs (6 merged)** |

</details>

## Breakdown by task type and model

For every one of the ten repositories above, a separate agent authored the eight tasks and
mechanical graders from the repository source and upstream skill, with zero access to our
generated SkillUnit files or tests. Every repository passed the `<60%` non-contamination
gate without a skill on both Claude Opus 5.5 (`0.0%`–`50.0%`) and Claude Sonnet 5.5
(`0.0%`–`58.3%`).

| Condition | Core Tasks (`n = 45` · 270 runs) | Drift Tasks (`n = 35` · 210 runs) | Overall Tasks (`n = 80` · 480 runs) | Claude Opus 5.5 (240) | Claude Sonnet 5.5 (240) | Individual Checks |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| No skill | 24.4% *(14.4–35.9%)* · 66/270 | 17.1% *(7.1–28.6%)* · 36/210 | **21.3%** *(13.8–29.2%)* · 102/480 | 58/240 (24.2%) | 44/240 (18.3%) | 1,568/2,608 (60.1%) |
| Prose `SKILL.md` | 75.2% *(63.3–86.3%)* · 203/270 | 15.7% *(5.7–27.6%)* · 33/210 | **49.2%** *(38.8–59.4%)* · 236/480 | 123/240 (51.2%) | 113/240 (47.1%) | 2,065/2,708 (76.3%) |
| SkillUnit (`target`) | 80.4% *(68.9–90.7%)* · 217/270 | 76.2% *(61.9–89.0%)* · 160/210 | **78.5%** *(69.8–86.7%)* · 377/480 | 190/240 (79.2%) | 187/240 (77.9%) | 2,543/2,760 (92.1%) |
| SkillUnit (full) | 78.5% *(66.7–89.3%)* · 212/270 | 69.5% *(54.8–82.9%)* · 146/210 | **74.6%** *(65.4–83.3%)* · 358/480 | 178/240 (74.2%) | 180/240 (75.0%) | 2,483/2,716 (91.4%) |

*Parenthesized ranges are 95% task-level cluster bootstrap confidence intervals (20,000 resamples across unique tasks, so repeated runs of the same task are clustered rather than treated as independent). Paired task-level differences vs. prose: `target` +29.4 pp (+19.4 to +39.8 pp) overall and +60.5 pp (+45.2 to +75.2 pp) on drift; `full` +25.4 pp (+13.5 to +37.5 pp) overall and +53.8 pp (+35.2 to +71.0 pp) on drift; `prose` vs. `no-skill` on drift is −1.4 pp (−13.8 to +11.0 pp). Raw per-run records and the script to reproduce every figure are published in [`benchmarks/claude-5.5/runs.json`](https://github.com/Elecash/skillunit/blob/main/benchmarks/claude-5.5/runs.json) and [`compute-stats.mjs`](https://github.com/Elecash/skillunit/blob/main/benchmarks/claude-5.5/compute-stats.mjs).*

Updating `target` blocks inside the existing prose led overall (`377/480` vs. `358/480`)
and on every repo where the original skill already carried rich edge-case nuance
(`hyperframes`, `angular`, `webmcp-tools`, `figma-use`, `thesvg`, `spektral`, `ifc-lite`,
`vercel-ui`). Full SkillUnit generation led on `openwiki` (`39/48` vs. `25/48` combined)
and tied or edged out `target` on `BrowserSkill` (`42/48` vs. `40/48`) while cutting average
prompt tokens by **68.0%** overall — and **70% to 85%** on large multi-file skills
(`angular`, `hyperframes`, `BrowserSkill`, `vercel-ui`, `webmcp-tools`).

<details>
<summary>All 80 condition runs by repository, model, and task type (1,920 runs)</summary>

| Repo (Blind Suite) | Model | Condition | Avg Input Tokens | Core Tasks | Drift Tasks | Overall Tasks (24) | Overall Checks |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `heygen-com/hyperframes` | `claude-sonnet-5-5` | No skill | 1,257 | 0/12 (0.0%) | 0/12 (0.0%) | 0/24 (0.0%) | 68/126 (54.0%) |
| `heygen-com/hyperframes` | `claude-sonnet-5-5` | Prose `SKILL.md` | 47,920 | 9/12 (75.0%) | 0/12 (0.0%) | 9/24 (37.5%) | 81/126 (64.3%) |
| `heygen-com/hyperframes` | `claude-sonnet-5-5` | SkillUnit (`target`) | 48,051 | 9/12 (75.0%) | 12/12 (100.0%) | 21/24 (87.5%) | 123/126 (97.6%) |
| `heygen-com/hyperframes` | `claude-sonnet-5-5` | SkillUnit (full) | 7,190 | 9/12 (75.0%) | 9/12 (75.0%) | 18/24 (75.0%) | 120/126 (95.2%) |
| `heygen-com/hyperframes` | `claude-opus-5-5` | No skill | 1,253 | 0/12 (0.0%) | 1/12 (8.3%) | 1/24 (4.2%) | 78/126 (61.9%) |
| `heygen-com/hyperframes` | `claude-opus-5-5` | Prose `SKILL.md` | 47,916 | 9/12 (75.0%) | 0/12 (0.0%) | 9/24 (37.5%) | 78/126 (61.9%) |
| `heygen-com/hyperframes` | `claude-opus-5-5` | SkillUnit (`target`) | 48,047 | 9/12 (75.0%) | 11/12 (91.7%) | 20/24 (83.3%) | 122/126 (96.8%) |
| `heygen-com/hyperframes` | `claude-opus-5-5` | SkillUnit (full) | 7,186 | 9/12 (75.0%) | 9/12 (75.0%) | 18/24 (75.0%) | 120/126 (95.2%) |
| `angular/angular` | `claude-sonnet-5-5` | No skill | 1,295 | 11/12 (91.7%) | 3/12 (25.0%) | 14/24 (58.3%) | 120/132 (90.9%) |
| `angular/angular` | `claude-sonnet-5-5` | Prose `SKILL.md` | 73,001 | 12/12 (100.0%) | 2/12 (16.7%) | 14/24 (58.3%) | 115/132 (87.1%) |
| `angular/angular` | `claude-sonnet-5-5` | SkillUnit (`target`) | 73,881 | 12/12 (100.0%) | 8/12 (66.7%) | 20/24 (83.3%) | 124/132 (93.9%) |
| `angular/angular` | `claude-sonnet-5-5` | SkillUnit (full) | 10,777 | 12/12 (100.0%) | 8/12 (66.7%) | 20/24 (83.3%) | 126/132 (95.5%) |
| `angular/angular` | `claude-opus-5-5` | No skill | 1,291 | 11/12 (91.7%) | 0/12 (0.0%) | 11/24 (45.8%) | 116/132 (87.9%) |
| `angular/angular` | `claude-opus-5-5` | Prose `SKILL.md` | 72,997 | 12/12 (100.0%) | 3/12 (25.0%) | 15/24 (62.5%) | 118/132 (89.4%) |
| `angular/angular` | `claude-opus-5-5` | SkillUnit (`target`) | 73,877 | 12/12 (100.0%) | 9/12 (75.0%) | 21/24 (87.5%) | 125/132 (94.7%) |
| `angular/angular` | `claude-opus-5-5` | SkillUnit (full) | 10,773 | 12/12 (100.0%) | 7/12 (58.3%) | 19/24 (79.2%) | 126/132 (95.5%) |
| `vercel-labs/ui` | `claude-sonnet-5-5` | No skill | 1,756 | 3/15 (20.0%) | 0/9 (0.0%) | 3/24 (12.5%) | 57/99 (57.6%) |
| `vercel-labs/ui` | `claude-sonnet-5-5` | Prose `SKILL.md` | 30,601 | 7/15 (46.7%) | 0/9 (0.0%) | 7/24 (29.2%) | 123/151 (81.5%) |
| `vercel-labs/ui` | `claude-sonnet-5-5` | SkillUnit (`target`) | 32,336 | 9/15 (60.0%) | 3/9 (33.3%) | 12/24 (50.0%) | 130/156 (83.3%) |
| `vercel-labs/ui` | `claude-sonnet-5-5` | SkillUnit (full) | 8,011 | 6/15 (40.0%) | 2/9 (22.2%) | 8/24 (33.3%) | 87/135 (64.4%) |
| `vercel-labs/ui` | `claude-opus-5-5` | No skill | 1,752 | 0/15 (0.0%) | 0/9 (0.0%) | 0/24 (0.0%) | 53/102 (52.0%) |
| `vercel-labs/ui` | `claude-opus-5-5` | Prose `SKILL.md` | 30,597 | 6/15 (40.0%) | 2/9 (22.2%) | 8/24 (33.3%) | 113/151 (74.8%) |
| `vercel-labs/ui` | `claude-opus-5-5` | SkillUnit (`target`) | 32,332 | 7/15 (46.7%) | 2/9 (22.2%) | 9/24 (37.5%) | 121/156 (77.6%) |
| `vercel-labs/ui` | `claude-opus-5-5` | SkillUnit (full) | 8,007 | 5/15 (33.3%) | 3/9 (33.3%) | 8/24 (33.3%) | 88/139 (63.3%) |
| `langchain-ai/openwiki` | `claude-sonnet-5-5` | No skill | 1,280 | 0/12 (0.0%) | 0/12 (0.0%) | 0/24 (0.0%) | 63/141 (44.7%) |
| `langchain-ai/openwiki` | `claude-sonnet-5-5` | Prose `SKILL.md` | 6,555 | 6/12 (50.0%) | 0/12 (0.0%) | 6/24 (25.0%) | 97/141 (68.8%) |
| `langchain-ai/openwiki` | `claude-sonnet-5-5` | SkillUnit (`target`) | 6,806 | 6/12 (50.0%) | 7/12 (58.3%) | 13/24 (54.2%) | 121/141 (85.8%) |
| `langchain-ai/openwiki` | `claude-sonnet-5-5` | SkillUnit (full) | 8,569 | 9/12 (75.0%) | 12/12 (100.0%) | 21/24 (87.5%) | 135/141 (95.7%) |
| `langchain-ai/openwiki` | `claude-opus-5-5` | No skill | 1,276 | 0/12 (0.0%) | 0/12 (0.0%) | 0/24 (0.0%) | 60/141 (42.6%) |
| `langchain-ai/openwiki` | `claude-opus-5-5` | Prose `SKILL.md` | 6,551 | 6/12 (50.0%) | 0/12 (0.0%) | 6/24 (25.0%) | 93/141 (66.0%) |
| `langchain-ai/openwiki` | `claude-opus-5-5` | SkillUnit (`target`) | 6,802 | 6/12 (50.0%) | 6/12 (50.0%) | 12/24 (50.0%) | 117/141 (83.0%) |
| `langchain-ai/openwiki` | `claude-opus-5-5` | SkillUnit (full) | 8,565 | 9/12 (75.0%) | 9/12 (75.0%) | 18/24 (75.0%) | 130/141 (92.2%) |
| `GoogleChromeLabs/webmcp-tools` | `claude-sonnet-5-5` | No skill | 1,162 | 0/15 (0.0%) | 0/9 (0.0%) | 0/24 (0.0%) | 67/129 (51.9%) |
| `GoogleChromeLabs/webmcp-tools` | `claude-sonnet-5-5` | Prose `SKILL.md` | 22,221 | 9/15 (60.0%) | 0/9 (0.0%) | 9/24 (37.5%) | 75/129 (58.1%) |
| `GoogleChromeLabs/webmcp-tools` | `claude-sonnet-5-5` | SkillUnit (`target`) | 22,099 | 12/15 (80.0%) | 9/9 (100.0%) | 21/24 (87.5%) | 120/129 (93.0%) |
| `GoogleChromeLabs/webmcp-tools` | `claude-sonnet-5-5` | SkillUnit (full) | 6,598 | 13/15 (86.7%) | 7/9 (77.8%) | 20/24 (83.3%) | 123/129 (95.3%) |
| `GoogleChromeLabs/webmcp-tools` | `claude-opus-5-5` | No skill | 1,158 | 3/15 (20.0%) | 0/9 (0.0%) | 3/24 (12.5%) | 60/129 (46.5%) |
| `GoogleChromeLabs/webmcp-tools` | `claude-opus-5-5` | Prose `SKILL.md` | 22,217 | 14/15 (93.3%) | 0/9 (0.0%) | 14/24 (58.3%) | 92/129 (71.3%) |
| `GoogleChromeLabs/webmcp-tools` | `claude-opus-5-5` | SkillUnit (`target`) | 22,095 | 15/15 (100.0%) | 9/9 (100.0%) | 24/24 (100.0%) | 129/129 (100.0%) |
| `GoogleChromeLabs/webmcp-tools` | `claude-opus-5-5` | SkillUnit (full) | 6,594 | 15/15 (100.0%) | 8/9 (88.9%) | 23/24 (95.8%) | 128/129 (99.2%) |
| `Tencent/BrowserSkill` | `claude-sonnet-5-5` | No skill | 1,121 | 0/12 (0.0%) | 3/12 (25.0%) | 3/24 (12.5%) | 63/126 (50.0%) |
| `Tencent/BrowserSkill` | `claude-sonnet-5-5` | Prose `SKILL.md` | 36,567 | 11/12 (91.7%) | 3/12 (25.0%) | 14/24 (58.3%) | 99/126 (78.6%) |
| `Tencent/BrowserSkill` | `claude-sonnet-5-5` | SkillUnit (`target`) | 36,627 | 10/12 (83.3%) | 9/12 (75.0%) | 19/24 (79.2%) | 118/126 (93.7%) |
| `Tencent/BrowserSkill` | `claude-sonnet-5-5` | SkillUnit (full) | 8,779 | 9/12 (75.0%) | 12/12 (100.0%) | 21/24 (87.5%) | 122/126 (96.8%) |
| `Tencent/BrowserSkill` | `claude-opus-5-5` | No skill | 1,117 | 0/12 (0.0%) | 0/12 (0.0%) | 0/24 (0.0%) | 50/126 (39.7%) |
| `Tencent/BrowserSkill` | `claude-opus-5-5` | Prose `SKILL.md` | 36,563 | 12/12 (100.0%) | 3/12 (25.0%) | 15/24 (62.5%) | 100/126 (79.4%) |
| `Tencent/BrowserSkill` | `claude-opus-5-5` | SkillUnit (`target`) | 36,623 | 12/12 (100.0%) | 9/12 (75.0%) | 21/24 (87.5%) | 120/126 (95.2%) |
| `Tencent/BrowserSkill` | `claude-opus-5-5` | SkillUnit (full) | 8,775 | 9/12 (75.0%) | 12/12 (100.0%) | 21/24 (87.5%) | 121/126 (96.0%) |
| `LTplus-AG/ifc-lite` | `claude-sonnet-5-5` | No skill | 1,030 | 1/15 (6.7%) | 3/9 (33.3%) | 4/24 (16.7%) | 40/108 (37.0%) |
| `LTplus-AG/ifc-lite` | `claude-sonnet-5-5` | Prose `SKILL.md` | 14,170 | 15/15 (100.0%) | 0/9 (0.0%) | 15/24 (62.5%) | 78/108 (72.2%) |
| `LTplus-AG/ifc-lite` | `claude-sonnet-5-5` | SkillUnit (`target`) | 18,278 | 15/15 (100.0%) | 3/9 (33.3%) | 18/24 (75.0%) | 91/108 (84.3%) |
| `LTplus-AG/ifc-lite` | `claude-sonnet-5-5` | SkillUnit (full) | 8,263 | 15/15 (100.0%) | 0/9 (0.0%) | 15/24 (62.5%) | 88/108 (81.5%) |
| `LTplus-AG/ifc-lite` | `claude-opus-5-5` | No skill | 1,026 | 9/15 (60.0%) | 3/9 (33.3%) | 12/24 (50.0%) | 70/108 (64.8%) |
| `LTplus-AG/ifc-lite` | `claude-opus-5-5` | Prose `SKILL.md` | 14,166 | 15/15 (100.0%) | 0/9 (0.0%) | 15/24 (62.5%) | 78/108 (72.2%) |
| `LTplus-AG/ifc-lite` | `claude-opus-5-5` | SkillUnit (`target`) | 18,274 | 15/15 (100.0%) | 3/9 (33.3%) | 18/24 (75.0%) | 90/108 (83.3%) |
| `LTplus-AG/ifc-lite` | `claude-opus-5-5` | SkillUnit (full) | 8,259 | 15/15 (100.0%) | 0/9 (0.0%) | 15/24 (62.5%) | 86/108 (79.6%) |
| `glincker/thesvg` | `claude-sonnet-5-5` | No skill | 1,264 | 0/12 (0.0%) | 8/12 (66.7%) | 8/24 (33.3%) | 75/132 (56.8%) |
| `glincker/thesvg` | `claude-sonnet-5-5` | Prose `SKILL.md` | 5,683 | 12/12 (100.0%) | 3/12 (25.0%) | 15/24 (62.5%) | 111/132 (84.1%) |
| `glincker/thesvg` | `claude-sonnet-5-5` | SkillUnit (`target`) | 6,057 | 9/12 (75.0%) | 12/12 (100.0%) | 21/24 (87.5%) | 129/132 (97.7%) |
| `glincker/thesvg` | `claude-sonnet-5-5` | SkillUnit (full) | 8,682 | 8/12 (66.7%) | 12/12 (100.0%) | 20/24 (83.3%) | 125/132 (94.7%) |
| `glincker/thesvg` | `claude-opus-5-5` | No skill | 1,260 | 0/12 (0.0%) | 9/12 (75.0%) | 9/24 (37.5%) | 78/132 (59.1%) |
| `glincker/thesvg` | `claude-opus-5-5` | Prose `SKILL.md` | 5,679 | 12/12 (100.0%) | 6/12 (50.0%) | 18/24 (75.0%) | 120/132 (90.9%) |
| `glincker/thesvg` | `claude-opus-5-5` | SkillUnit (`target`) | 6,053 | 9/12 (75.0%) | 12/12 (100.0%) | 21/24 (87.5%) | 129/132 (97.7%) |
| `glincker/thesvg` | `claude-opus-5-5` | SkillUnit (full) | 8,678 | 6/12 (50.0%) | 12/12 (100.0%) | 18/24 (75.0%) | 126/132 (95.5%) |
| `dannote/figma-use` | `claude-sonnet-5-5` | No skill | 838 | 7/15 (46.7%) | 0/9 (0.0%) | 7/24 (29.2%) | 115/147 (78.2%) |
| `dannote/figma-use` | `claude-sonnet-5-5` | Prose `SKILL.md` | 8,842 | 12/15 (80.0%) | 0/9 (0.0%) | 12/24 (50.0%) | 123/138 (89.1%) |
| `dannote/figma-use` | `claude-sonnet-5-5` | SkillUnit (`target`) | 11,083 | 15/15 (100.0%) | 9/9 (100.0%) | 24/24 (100.0%) | 159/159 (100.0%) |
| `dannote/figma-use` | `claude-sonnet-5-5` | SkillUnit (full) | 6,601 | 15/15 (100.0%) | 6/9 (66.7%) | 21/24 (87.5%) | 153/156 (98.1%) |
| `dannote/figma-use` | `claude-opus-5-5` | No skill | 834 | 10/15 (66.7%) | 1/9 (11.1%) | 11/24 (45.8%) | 114/138 (82.6%) |
| `dannote/figma-use` | `claude-opus-5-5` | Prose `SKILL.md` | 8,838 | 9/15 (60.0%) | 0/9 (0.0%) | 9/24 (37.5%) | 120/138 (87.0%) |
| `dannote/figma-use` | `claude-opus-5-5` | SkillUnit (`target`) | 11,079 | 15/15 (100.0%) | 9/9 (100.0%) | 24/24 (100.0%) | 159/159 (100.0%) |
| `dannote/figma-use` | `claude-opus-5-5` | SkillUnit (full) | 6,597 | 15/15 (100.0%) | 6/9 (66.7%) | 21/24 (87.5%) | 153/156 (98.1%) |
| `kaltwrk/spektral` | `claude-sonnet-5-5` | No skill | 1,232 | 3/15 (20.0%) | 2/9 (22.2%) | 5/24 (20.8%) | 95/163 (58.3%) |
| `kaltwrk/spektral` | `claude-sonnet-5-5` | Prose `SKILL.md` | 10,759 | 6/15 (40.0%) | 6/9 (66.7%) | 12/24 (50.0%) | 118/171 (69.0%) |
| `kaltwrk/spektral` | `claude-sonnet-5-5` | SkillUnit (`target`) | 12,919 | 9/15 (60.0%) | 9/9 (100.0%) | 18/24 (75.0%) | 150/171 (87.7%) |
| `kaltwrk/spektral` | `claude-sonnet-5-5` | SkillUnit (full) | 8,554 | 10/15 (66.7%) | 6/9 (66.7%) | 16/24 (66.7%) | 163/171 (95.3%) |
| `kaltwrk/spektral` | `claude-opus-5-5` | No skill | 1,228 | 8/15 (53.3%) | 3/9 (33.3%) | 11/24 (45.8%) | 126/171 (73.7%) |
| `kaltwrk/spektral` | `claude-opus-5-5` | Prose `SKILL.md` | 10,755 | 9/15 (60.0%) | 5/9 (55.6%) | 14/24 (58.3%) | 133/171 (77.8%) |
| `kaltwrk/spektral` | `claude-opus-5-5` | SkillUnit (`target`) | 12,915 | 11/15 (73.3%) | 9/9 (100.0%) | 20/24 (83.3%) | 166/171 (97.1%) |
| `kaltwrk/spektral` | `claude-opus-5-5` | SkillUnit (full) | 8,550 | 11/15 (73.3%) | 6/9 (66.7%) | 17/24 (70.8%) | 163/171 (95.3%) |

</details>

### What happened to the two earlier pilot projects (`gea` and `agent-fetch`)?

When we re-evaluated our two earlier 2026 pilot suites on **Claude Opus 5.5**, both crossed
our `<60%` non-contamination gate without a skill — `dashersw/gea` scored **24/24 (100.0%)**
with no skill (`20/24 = 83.3%` on Sonnet 5.5) and `teng-lin/agent-fetch` scored **18/24
(75.0%)** with no skill on Opus 5.5 (`6/24 = 25.0%` on Sonnet 5.5). Both are therefore
excluded from the 10-repo Claude 5.5 headline totals above.

Even so, `dashersw/gea` produced a notable negative-transfer result: when Claude Opus 5.5
already passed **24/24 (100.0%)** from training data alone, injecting the repo's outdated
prose `SKILL.md` **dropped Opus 5.5 to 21/24 (87.5%)**, while both SkillUnit (`target`) and
SkillUnit (full) kept it at **24/24 (100.0%)**. On Sonnet 5.5, `agent-fetch` jumped from
`6/24 (25.0%)` (no skill) and `15/24 (62.5%)` (prose) to `23/24 (95.8%)` (`target`) and
**`24/24 (100.0%)`** (full).

<details>
<summary>Earlier GPT-4.1 & GPT-4.1 mini benchmark archive (7 projects: 2 pilots + 5 blind)</summary>

Before migrating the benchmark to Claude Opus 5.5 and Sonnet 5.5, we evaluated the first
seven projects (`gea`, `agent-fetch`, `figma-use`, `spektral`, `ifc-lite`, `vercel-ui`,
`webmcp-tools`) on OpenAI `gpt-4.1` and `gpt-4.1-mini` (`temperature: 0.2`, 3 runs/task).

| Repository | Eval Suite | `gpt-4.1` No skill | `gpt-4.1` Prose | `gpt-4.1` `target` | `gpt-4.1` Full |
| :--- | :--- | :---: | :---: | :---: | :---: |
| `dashersw/gea` | Pilot | 0/24 (0.0%) | 24/24 (100.0%) | 24/24 (100.0%) | 24/24 (100.0%) |
| `teng-lin/agent-fetch` | Pilot | 3/24 (12.5%) | 12/24 (50.0%) | 22/24 (91.7%) | 24/24 (100.0%) |
| `dannote/figma-use` | Blind | 0/24 (0.0%) | 9/24 (37.5%) | 23/24 (95.8%) | 21/24 (87.5%) |
| `kaltwrk/spektral` | Blind | 2/24 (8.3%) | 9/24 (37.5%) | 15/24 (62.5%) | 14/24 (58.3%) |
| `LTplus-AG/ifc-lite` | Blind | 0/24 (0.0%) | 15/24 (62.5%) | 15/24 (62.5%) | 15/24 (62.5%) |
| `vercel-labs/ui` | Blind | 0/24 (0.0%) | 2/24 (8.3%) | 3/24 (12.5%) | 6/24 (25.0%) |
| `GoogleChromeLabs/webmcp-tools` | Blind | 0/24 (0.0%) | 5/24 (20.8%) | 16/24 (66.7%) | 12/24 (50.0%) |
| **7-Repo Total (`gpt-4.1`)** | **2 pilot + 5 blind** | **5/168 (3.0%)** | **76/168 (45.2%)** | **118/168 (70.2%)** | **116/168 (69.0%)** |

On the 5-repo blind subset across `gpt-4.1` + `gpt-4.1-mini` (`240` runs/condition): No skill
`4/240 (1.7%)`, Prose `79/240 (32.9%)` (`8/90` drift), `target` `129/240 (53.8%)` (`44/90`
drift), Full `131/240 (54.6%)` (`35/90` drift).

</details>

## Would CI catch a later API change?

We took an old copy of each of two projects and removed its Git history. An agent
built tests using only the code available at that point. We kept the tests unchanged
and ran them against later commits.

- **Gea** passed at `8112b6b` in April. At `28bbc72` in September, five checks
  failed, including the ones for JSX events and inline styles.
- **agent-fetch** passed at `2c58f63`. Three days later, five CLI and logging checks
  failed. The following day the type checker caught two removed exports.

This works for behavior the tests cover. A new feature with no corresponding test can
remain undocumented. For example, the Gea suite missed a new restriction on reassigning
`let` in `template()`.

<details>
<summary>Starting commits, first failures and affected tests</summary>

| Repository | `T0` Snapshot | Blind `T0` Build | Live `T0` Prose Bugs Found Organically | First Future Commit Caught (`T1`) | What Tripped `skillunit proof` |
| :--- | :--- | :--- | :---: | :--- | :--- |
| [`dashersw/gea`](#dasherswgea) | `8112b6b` (`2026-04-13`) | 28 units (28 proved) · `18/18` test (`1.9 s`) | 15 (incl. `#223` & `matchRoute`) | `28bbc72` (`2026-09-24`) → `exit 1` | 5 units (`function-component-syntax`, `jsx-delegated-events`, `jsx-inline-styles`, `jsx-unsupported-patterns`, `store-singleton-export`) |
| [`teng-lin/agent-fetch`](#teng-linagent-fetch) | `2c58f63` (`2026-02-04`) | 22 units (22 proved) · `11/11` test (`2.2 s`) | 10 (incl. `npx` 404 & Pino stdout) | `cc21ef1` (`2026-02-07`, +3 days) → `exit 1` · `10d9f8d` (`2026-02-08`, +4 days) → `exit 2` (`0.8 s`) | 5 CLI/logging units at `cc21ef1`; `tsc --noEmit` caught removed `httpRequest`/`quickValidate` exports via `key<T>()` at `10d9f8d` |

</details>

## What does a check cost?

A local `skillunit proof` runs in seconds with no LLM API key or network call — compiling
proved units directly from Vitest / `node:test` assertions. Across the ten blind
repositories, full SkillUnit builds averaged **8,200 input tokens per run** compared to
**25,630** for the existing prose skills (**-68.0%**), with reductions of **-70% to -85%**
on large multi-reference skills (`angular/angular`, `heygen-com/hyperframes`,
`Tencent/BrowserSkill`, `vercel-labs/ui`, and `GoogleChromeLabs/webmcp-tools`). With
`target` blocks, average input stayed close to the original prose (**26,812 tokens**)
because existing files kept ~80% of their original lines untouched while updating only the
code-backed sections. We did not measure the time a maintainer spends writing or updating
the tests.

<details>
<summary>Unit counts, token changes, and historical commit checks</summary>

P means a unit with a passing test, D means a declaration.

| Repository | Commit · Stars · Runner | Units (P/D) | Avg Input Tokens (Prose → Full) | Upstream Fix PR |
| :--- | :--- | :---: | :---: | :---: |
| [`heygen-com/hyperframes`](#heygen-comhyperframes) | `c2c2879` · 109.9k ⭐ · `vitest` | 21 (21/0) | 47,916 → 7,186 (-85.0%) | [PR #10427](https://github.com/heygen-com/hyperframes/pull/10427) |
| [`angular/angular`](#angularangular) | `ae3ba15` · 101.6k ⭐ · `vitest` | 19 (19/0) | 72,997 → 10,773 (-85.2%) | [PR #72624](https://github.com/angular/angular/pull/72624) (merged) |
| [`vercel-labs/ui`](#vercel-labsui) | `12379238` · 20.1k ⭐ · `vitest` | 12 (11/1) | 30,597 → 8,007 (-73.8%) | [PR #2176](https://github.com/vercel-labs/ui/pull/2176) (merged) |
| [`langchain-ai/openwiki`](#langchain-aiopenwiki) | `28fb4bc` · 18.4k ⭐ · `vitest` | 20 (20/0) | 6,551 → 8,565 (+30.7%) | [PR #1263](https://github.com/langchain-ai/openwiki/pull/1263) (merged) |
| [`Tencent/BrowserSkill`](#tencentbrowserskill) | `e311bc6` · 11.1k ⭐ · `vitest` | 20 (20/0) | 36,563 → 8,775 (-76.0%) | [PR #930](https://github.com/Tencent/BrowserSkill/pull/930) |
| [`glincker/thesvg`](#glinckerthesvg) | `1294f835` · 3.4k ⭐ · `vitest` | 13 (13/0) | 5,679 → 8,678 (+52.8%) | [PR #1789](https://github.com/glincker/thesvg/pull/1789) (merged) |
| [`GoogleChromeLabs/webmcp-tools`](#googlechromelabswebmcp-tools) | `bde826b` · 836 ⭐ · `vitest` | 14 (13/1) | 22,217 → 6,594 (-70.3%) | [PR #721](https://github.com/GoogleChromeLabs/webmcp-tools/pull/721) (merged) |
| [`dannote/figma-use`](#dannotefigma-use) | `7bfa9ba` · 617 ⭐ · `node:test` | 13 (12/1) | 8,838 → 6,597 (-25.4%) | [PR #20](https://github.com/dannote/figma-use/pull/20) |
| [`LTplus-AG/ifc-lite`](#ltplus-agifc-lite) | `630a20978` · 516 ⭐ · `vitest` | 19 (18/1) | 14,166 → 8,259 (-41.7%) | [PR #13204](https://github.com/LTplus-AG/ifc-lite/pull/13204) (merged) |
| [`kaltwrk/spektral`](#kaltwrkspektral) | `4acb4c5` · 227 ⭐ · `vitest` | 18 (17/1) | 10,755 → 8,550 (-20.5%) | [PR #75](https://github.com/kaltwrk/spektral/pull/75) |
| **10-Repo Blind Aggregate** | **10 repos · 169 units** | **169 (164/5)** | **25,628 → 8,198 (-68.0%)** | **10 PRs (6 merged)** |

</details>

## Keeping an existing skill with `target` blocks

Many teams already maintain a hand-written `SKILL.md` and only want to stop flag tables,
package lists, API signatures or tool catalogs from drifting. With
[`target` sections](/docs/proof/#update-one-block), each repository keeps its own Markdown
files and ties specific sections to unit tests.

Across the ten blind repositories, `target` blocks lifted combined Claude Opus 5.5 +
Sonnet 5.5 accuracy from `49.2%` to **`78.5%`**, matching or beating full generation on
eight of ten projects while preserving the existing author voice and structure. Use
`target` blocks when you already have a well-written skill you want to keep; use full
generation with `setup()` when you are starting from scratch or want to compress a large
multi-file skill into a shorter prompt.

For example, in IFC Lite (`630a20978`), wrapping the Models line of `mcp-tools.md` in
`<!-- skillunit:start model-tools -->` caught the four missing `model_*` tools directly from
`buildDefaultToolRegistry().list()` and updated that line without touching the rest of the file:

```js
import assert from 'node:assert/strict';
import { unit } from 'skillunit/node-test';
import { buildDefaultToolRegistry } from './packages/mcp/dist/index.js';

unit('model-tools', { target: './mcp-tools.md' }, (u) => {
  const tools = buildDefaultToolRegistry()
    .list()
    .filter((t) => t.name.startsWith('model_'))
    .filter((t) => t.scope !== 'export')
    .map((t) => '`' + t.name + '`')
    .sort();
  assert.ok(tools.includes('`model_stats`'));
  u.value('Models: ' + tools.join(', ') + '.');
});
```

## Method and limits

We selected active open-source repositories with 2026 agent skills, a permissive license,
and source code we could verify locally (nine repositories created in 2026 plus
`angular/angular`'s 2026 v22 `angular-developer` skill). Every repository in the primary
10-project aggregate passed a `<60%` non-contamination gate without a skill on both Claude
Opus 5.5 and Claude Sonnet 5.5; two earlier 2026 pilots (`dashersw/gea` and
`teng-lin/agent-fetch`) exceeded that threshold on Opus 5.5 and are reported separately above.

- **Two-way blind isolation:** For each repository, an independent agent authored the eight
  evaluation tasks and mechanical graders from the repository source and upstream skill,
  with zero access to our SkillUnit tests, `target` blocks, or generated skills. Conversely,
  all SkillUnit `target` blocks and full builds were authored from the repository source and
  upstream skill **before** seeing the blind evaluation tasks or graders (for example, on
  `angular/angular` the independent author tested three `signal-forms.md` edge cases that our
  own audit had missed, and both SkillUnit conditions scored `0/3` on that task).
- **Pre-run `core` vs. `drift-check` labelling:** The independent task author assigned each
  task's `core` or `drift-check` category when creating the suite — before any model runs
  were executed — based on whether the task touched an area where the upstream skill
  contradicted the repository source.
- **Confidence intervals and raw data:** Repeated runs of the same task (3 runs × 2 models)
  are correlated, so all 95% confidence intervals above are computed by task-level cluster
  bootstrap (20,000 resamples across unique tasks: `n = 80` overall, `n = 45` core, `n = 35`
  drift). Every per-run grade, mechanical check result, and token count (all 1,920 primary
  runs plus the 312 excluded pilot runs) is published in
  [`benchmarks/claude-5.5/runs.json`](https://github.com/Elecash/skillunit/blob/main/benchmarks/claude-5.5/runs.json),
  along with [`compute-stats.mjs`](https://github.com/Elecash/skillunit/blob/main/benchmarks/claude-5.5/compute-stats.mjs)
  to reproduce every aggregate figure.
- **Single-turn harness:** We executed single-turn evaluations via headless `claude -p`
  (`claude-opus-5-5` and `claude-sonnet-5-5`, `--effort low`, `--tools ""`,
  `--strict-mcp-config`, `--disable-slash-commands`, `--setting-sources ""`) from an empty
  temporary directory so the model had no access to files, tools, or a terminal. Answers
  were graded mechanically against each repository's compiler, schemas, CLI parser, or
  runtime constants. An interactive agent with terminal access could read more files or
  retry, though stale instructions still waste turns and tokens.

## Findings by project

Each example describes the version we tested. Open the details for file names, code
references and the corresponding upstream changes.

### `heygen-com/hyperframes`

The CLI reference documented a `200 MB` direct-upload limit and legacy `POST /v3/assets`,
a `3000 / 10000` ms `check --timeout` default, and `lambda --chrome-source chrome-headless-shell`
even though the CLI uploads up to `2 GiB` to `POST /v3/assets/direct-uploads`, defaults
`check --timeout` to `45000` ms, and rejects any `--chrome-source` other than `sparticuz`.

<details>
<summary>What the skill said and what the code did</summary>

[`heygen-com/hyperframes`](https://github.com/heygen-com/hyperframes) (`Apache-2.0`) · commit `c2c2879` · 109.9k ⭐ · audited with [`@skillunit/mcp`](https://github.com/Elecash/skillunit/tree/main/packages/mcp#readme), benchmarked on `skills/hyperframes-cli/` + `skills/hyperframes-registry/` (15 files, 143.5 KB) · upstream fix PR: [#10427](https://github.com/heygen-com/hyperframes/pull/10427) (22 fixes across 15 files).

| Ref | Claim in prose `skills/hyperframes*/` | Observed behavior at `c2c2879` |
| :--- | :--- | :--- |
| Live drift | `cloud.md` L51–59 & `conventions.md` L16: direct-upload limit is `200 MB`; `cloud.md` L157 cites `POST /v3/assets`; L17 & L87 say `--fps` defaults to `30` | `cloudArchive.ts` sets `DIRECT_UPLOAD_LIMIT_BYTES = 2 ** 31` (**2 GiB**); `upload.ts` calls `POST /v3/assets/direct-uploads`; local dirs auto-detect whole-integer root `data-fps` before falling back to `30` |
| Live drift | `hyperframes-cli/SKILL.md` L37: *"While a lint error remains the layout and contrast audits don't run"* | `checkPipeline.ts` runs browser audits alongside lint errors unless an error leaves no composition to load (`root_missing_composition_id`, setting `browserSkipped: true`) |
| Live drift | `lint-validate-inspect.md` L39: `check --timeout` defaults `3000 / 10000` ms; `doctor-browser.md` L68: `ok` includes optional tools | `check --timeout` defaults to `45000` ms (`10000` ms navigation floor); `doctor --json` top-level `ok` checks required tools only (`optional: true` failures go to `warnings`) |
| Live drift | `lambda.md` L58–59, L94–95, L110: `--concurrency` defaults to `8`, `--chrome-source` accepts `chrome-headless-shell`, `--chunk-size` defaults to `240`, `--width 3840 --height 2160` silently outputs 1080p | `--concurrency` defaults to unset; `--chrome-source` throws unless `sparticuz`; `--chunk-size` is auto-sized by the planner; larger matching-aspect `--width`/`--height` auto-maps to `outputResolution: "landscape-4k"` |
| Live drift | `hyperframes-registry/SKILL.md` L16 & L25: *"no `hyperframes registry` command"*; `add <tag>` installs every block | `projectShortcut.ts` aliases `hyperframes registry` / `registry search` to `catalog`; `resolveItemsByTag` installs both blocks and components |
| Live drift | `upgrade-info-misc.md` L21, `beats.md` L15, `compare-and-batch.md` L103, `reverse-any-video/SKILL.md` L36 | `upgrade --yes` executes the detected install; `beats` exits `0` with `{ ok: true, file: null, count: 0, bpm: null }` when no beat exists; `render --batch --json` emits a single `batch-complete` JSON document; detached renders require `HYPERFRAMES_RENDER_DETACHED=1` |

</details>

<details>
<summary>Build and model scores</summary>

- **SkillUnit build:** 6 files (`14.3 KB` vs. prose 15 files / `143.5 KB`), 21 units (21 proved), `proof` `exit 0`.
- **Author-independent blind eval (8 tasks, 42 checks/run):**
  - `claude-opus-5-5`: No skill `1/24` · Prose `9/24` (`0/12` drift, `47,916` avg tokens) · SkillUnit `target` `20/24` (`11/12` drift) · SkillUnit full `18/24` (`9/12` drift, `7,186` avg tokens, `-85.0%`)
  - `claude-sonnet-5-5`: No skill `0/24` · Prose `9/24` (`0/12` drift) · SkillUnit `target` `21/24` (`12/12` drift) · SkillUnit full `18/24` (`9/12` drift)

</details>

### `angular/angular`

Twelve reference files in `skills/dev-skills/angular-developer/references/` contained 22
verified contradictions against Angular's compiler and runtime source code, including
Signal Forms `NG8022` rules, inverted host vs. template binding precedence, a broken
`onViewTransitionCreated` URL check, an infinite redirect loop, and a nonexistent
`--project` migration flag.

<details>
<summary>What the skill said and what the code did</summary>

[`angular/angular`](https://github.com/angular/angular) (`MIT`) · commit `ae3ba15` (`2026-12-17`) · 101.6k ⭐ · `vitest` · audited with [`@skillunit/mcp`](https://github.com/Elecash/skillunit/tree/main/packages/mcp#readme), benchmarked on `skills/dev-skills/angular-developer/` (45 files, 5,427 lines / 188.9 KB) · upstream fix PR: [#72624](https://github.com/angular/angular/pull/72624) (merged, 22 fixes across 12 reference files).

| Ref | Claim in prose `angular-developer/references/` | Observed behavior at `ae3ba15` |
| :--- | :--- | :--- |
| Live drift | `signal-forms.md`: calls `FieldTree` `FormField`; claims `hidden` auto-binds to native DOM elements; marks static `value` on `<input type="checkbox">` allowed and required; forbids `min`/`max` unconditionally; marks `RootFieldContext` fields writable; binds `taxForm.invalid()`; says `<select>` only supports `string` | `form()` returns `FieldTree`; `FormField.elementAcceptsNativeProperty` returns `false` for `hidden` and logs `RENDERED_HIDDEN_FIELD`; `TcbNativeFieldOp` forbids `value` on all native `[formField]` inputs except radio (`NG8022`) and permits `min`/`max` on date/time inputs; `RootFieldContext` fields are read-only; `<select>` supports `string` or `number \| null` |
| Live drift | `angular-aria.md`: Section 10 omits `FormField` from `@angular/forms/signals` imports while using `[formField]`, and reads `myForm.city.value()` | `FormField` must be imported; `FieldTree` nodes must be called first (`myForm.city().value()`) |
| Live drift | `route-animations.md`, `define-routes.md`, `router-lifecycle.md`: compares `to.url === '/no-animation'`; omits `pathMatch: 'full'` on a conditional redirect to a sub-path; lists `canMatch` under `GuardsCheckStart`/`End` | `to` is `ActivatedRouteSnapshot` (`to.url` is `UrlSegment[]`, empty on root); default `'prefix'` matching loops infinitely without `pathMatch: 'full'`; `canMatch` runs earlier during route recognition before `RoutesRecognized` |
| Live drift | `components.md`, `host-elements.md`, `component-styling.md`: puts a JS `//` comment inside an `@switch` HTML template block; says component host bindings win over template bindings; claims all `<link>` stylesheets are un-encapsulated | `validateSwitchBlock` rejects non-HTML text inside `@switch`; Ivy styling precedence puts template bindings above directive and component host bindings; relative `<link rel="stylesheet" href="./...">` resolves via `isStyleUrlResolvable` into `styleUrls` with emulated encapsulation |
| Live drift | `hierarchical-injectors.md`, `effects.md`, `testing-fundamentals.md`, `migrations.md`: claims `@Directive()` supports `viewProviders` and `self`/`skipSelf` are `ElementInjector`-only; says `afterRenderEffect` forces phase separation; tells `TestBed` to `declare` components; documents `--project <name>` on `@angular/core` migrations | Only `@Component()` defines `viewProviders`; `self`/`skipSelf` work on `EnvironmentInjector` too (only `host` is element-only); `afterRenderEffect` has a single-callback `mixedReadWrite` overload and does not enforce phases at runtime; standalone components must go in `imports` (throw in `declarations`); no `@angular/core` migration `schema.json` defines `--project` (only `--path`) |

</details>

<details>
<summary>Build and model scores</summary>

- **SkillUnit full build:** 6 files (`SKILL.md` 28 lines + 5 topic files; 171 lines / 22.7 KB vs. prose 45 files / 5,427 lines / 188.9 KB), 19 units (19 proved, 0 declared), `proof` `exit 0` (`0.3 s`).
- **SkillUnit `target` suite:** 17 heading-targeted units across all 12 updated reference files (`proof` `exit 0` in `0.2 s` on `target-skill`; fails `17/17` on unmodified `ae3ba15` prose).
- **Author-independent blind eval (8 tasks, 44 checks/run):**
  - `claude-opus-5-5`: No skill `11/24` (`45.8%`, `0/12` drift) · Prose `15/24` (`3/12` drift, `72,997` avg tokens) · SkillUnit `target` **`21/24`** (`87.5%`, `9/12` drift, `94.7%` checks) · SkillUnit full **`19/24`** (`79.2%`, `7/12` drift, `95.5%` checks, `10,773` avg tokens, **`-85.2%`**)
  - `claude-sonnet-5-5`: No skill `14/24` (`58.3%`, `3/12` drift, `90.9%` checks) · Prose `14/24` (`58.3%`, **`2/12` drift**, `87.1%` checks — *worse than no skill on drift and checks*) · SkillUnit `target` **`20/24`** (`83.3%`, `8/12` drift, `93.9%` checks) · SkillUnit full **`20/24`** (`83.3%`, `8/12` drift, `95.5%` checks, `10,777` avg tokens, **`-85.2%`**)
  - *Honesty note:* The independent benchmark author also uncovered three additional `signal-forms.md` edge-case discrepancies (`required` emptiness semantics, clearing a numeric input writing `null`, and validators returning `null`) that were outside our initial PR `#72624` audit; both `target` and full SkillUnit scored `0/3` on that task, demonstrating strict blind isolation and confirming that SkillUnit protects exactly the behaviors covered by tests.

</details>

### `langchain-ai/openwiki`

`write-connector/SKILL.md` omitted the required `mode` field on `ConnectorRuntime` and three
exhaustive registration sites (breaking `tsc --strict`), while `integrations/openwiki/SKILL.md`
described a plan-invalidation error on source drift instead of `openwiki_finish` returning
`{ status: "complete", sourceChanged: true }`.

<details>
<summary>What the skill said and what the code did</summary>

[`langchain-ai/openwiki`](https://github.com/langchain-ai/openwiki) (`MIT`) · commit `28fb4bc` · 18.4k ⭐ · `vitest` · audited with [`@skillunit/mcp`](https://github.com/Elecash/skillunit/tree/main/packages/mcp#readme), benchmarked on `integrations/openwiki/SKILL.md` + `skills/write-connector/SKILL.md` (2 files, 14.8 KB) · upstream fix PR: [#1263](https://github.com/langchain-ai/openwiki/pull/1263) (merged).

| Ref | Claim in prose skills | Observed behavior at `28fb4bc` |
| :--- | :--- | :--- |
| Live drift | `write-connector/SKILL.md` L24: lists `ConnectorRuntime` fields without `mode` | `src/connectors/types.ts` requires `mode: "code" \| "personal"` (`TS2322` without it) |
| Live drift | `write-connector/SKILL.md` L22: *"Add the connector to `src/connectors/types.ts` and `src/connectors/registry.ts`."* | `createConnectorSynthesisGuidance()` (`src/ingestion/ingestion.ts`) has an exhaustive `switch` over `connector.id`; `src/connectors/tools.ts` and `src/setup/onboarding.ts` also hardcode `ConnectorId` lists |
| Live drift | `write-connector/SKILL.md` L42: git/local repos should let the agent inspect the local repo directly | In personal mode, direct host inspection is unavailable (`src/agent/prompts/personal.ts:41`, shell disabled in `docs-only-backend.ts`); the agent reads compact manifests via `openwiki_read_raw_item` |
| Live drift | `integrations/openwiki/SKILL.md` L122–124: lifecycle calls report plan invalidation on source drift, requiring another `openwiki_begin` | `src/generation/repository-run.ts`: `openwiki_begin` clears the plan directly into `phase: "planning"` on resume; `openwiki_finish` completes with `{ status: "complete", sourceChanged: true }` and leaves `.last-update.json` marked `"interrupted"` |

</details>

<details>
<summary>Build and model scores</summary>

- **SkillUnit build:** 4 files (`18.7 KB` vs. prose 2 files / `14.8 KB`), 20 units (20 proved), `proof` `exit 0`.
- **Author-independent blind eval (8 tasks, 47 checks/run incl. `tsc --strict`):**
  - `claude-opus-5-5`: No skill `0/24` · Prose `6/24` (`0/12` drift) · SkillUnit `target` `12/24` (`6/12` drift) · SkillUnit full `18/24` (`9/12` drift, `92.2%` checks)
  - `claude-sonnet-5-5`: No skill `0/24` · Prose `6/24` (`0/12` drift) · SkillUnit `target` `13/24` (`7/12` drift) · SkillUnit full `21/24` (`12/12` drift, `95.7%` checks)

</details>

### `Tencent/BrowserSkill`

The main CLI skill showed `bsk wheel @eN 600` (which fails clap parsing because `--delta-y`
is a named flag), listed three nonexistent actions on MCP `bsk_record`, and stated a `3s`
sync frame budget and `3s` hidden-child timeout where the extension uses `8s` and `1s`.

<details>
<summary>What the skill said and what the code did</summary>

[`Tencent/BrowserSkill`](https://github.com/Tencent/BrowserSkill) (`MIT`) · commit `e311bc6` · 11.1k ⭐ · audited with [`@skillunit/mcp`](https://github.com/Elecash/skillunit/tree/main/packages/mcp#readme), benchmarked on `crates/bsk-cli/skill/` (14 files, 100.4 KB) · upstream fix PR: [#930](https://github.com/Tencent/BrowserSkill/pull/930) (12 fixes across 6 files, including `browserskill-release-test/`).

| Ref | Claim in prose `crates/bsk-cli/skill/` | Observed behavior at `e311bc6` |
| :--- | :--- | :--- |
| Live drift | `SKILL.md` L19: standalone shortcut `wheel @eN 600` | `crates/bsk-cli/src/cli/wheel.rs` takes only `target` positionally and requires `--delta-y 600` |
| Live drift | `references/video.md` L73: MCP `bsk_record` supports `start`, `stop`, `export`, `inspect`, `status` | `RecordAction` in `crates/bsk-cli/src/cli/mcp/tools.rs` defines only `Start` and `Stop` |
| Live drift | `references/interaction-details.md` L229–232: `3s` default sync frame budget and `3s` hidden-child retirement | `controller.ts` sets `DEFAULT_SYNC_FRAME_REPLY_MS = 8_000` (`8s`); `browser-bridge.ts` sets `EARLY_HIDDEN_PROBE_MS = 1_000` (`1s`) |
| Live drift | `references/interaction-details.md` L38–39: `--dx`/`--dy` drags always require `--observation` under target policy | `controller.ts` (`privateDeltaDrag`) authorizes unshared Agent Window DOM-anchored delta drags with `--context` only |

</details>

<details>
<summary>Build and model scores</summary>

- **SkillUnit build:** 5 files (`17.5 KB` vs. prose 14 files / `100.4 KB`), 20 units (20 proved), `proof` `exit 0`.
- **Author-independent blind eval (8 tasks, 42 checks/run):**
  - `claude-opus-5-5`: No skill `0/24` · Prose `15/24` (`3/12` drift, `36,563` avg tokens) · SkillUnit `target` `21/24` (`9/12` drift) · SkillUnit full `21/24` (`12/12` drift, `8,775` avg tokens, `-76.0%`)
  - `claude-sonnet-5-5`: No skill `3/24` · Prose `14/24` (`3/12` drift) · SkillUnit `target` `19/24` (`9/12` drift) · SkillUnit full `21/24` (`12/12` drift)

</details>

### `glincker/thesvg`

`skills/thesvg/SKILL.md` told agents to interpolate variant keys like `wordmarkDark` directly
into `{variant}.svg` URLs (causing 404s on >155 icons stored as `wordmark-dark.svg`), treated
`src/data/icons.json` and `/api/registry.json` as identical schemas, and stated that the
entire codebase is MIT despite separate licenses for the site and UI icons.

<details>
<summary>What the skill said and what the code did</summary>

[`glincker/thesvg`](https://github.com/glincker/thesvg) (`MIT` packages/registry; site & UI exceptions in `LICENSING.md`) · commit `1294f835` · 3.4k ⭐ · `vitest` · audited with [`@skillunit/mcp`](https://github.com/Elecash/skillunit/tree/main/packages/mcp#readme), benchmarked on `skills/thesvg/` (2 files, 10.5 KB) · upstream fix PR: [#1789](https://github.com/glincker/thesvg/pull/1789) (merged).

| Ref | Claim in prose `skills/thesvg/SKILL.md` | Observed behavior at `1294f835` |
| :--- | :--- | :--- |
| Live drift | L47: `{variant}` is `wordmarkLight`/`wordmarkDark`/etc. interpolated into `/{variant}.svg`; `default` is always present | `src/lib/variant-url.ts` documents that file names are not derivable from keys (`wordmark-dark.svg`, `color.svg`); 23 icons have no `default.svg` on disk — callers must read `icon.variants[key]` |
| Live drift | L61–68: `src/data/icons.json` and `/api/registry.json` share the same primary/alternate schema | `src/scripts/generate-api.ts`: `icons.json` (and `/api/icons-full.json`) is `IconEntry[]` with `variants: Record<string, string>`, while `/api/registry.json` returns `{ total, icons }` with `variants: string[]` |
| Live drift | L112: *"theSVG codebase is MIT."* | `LICENSING.md` excludes the website (`LicenseRef-thesvg-site`) and UI icons (`@thesvg/ui*`, CC BY 4.0) from MIT |

</details>

<details>
<summary>Build and model scores</summary>

- **SkillUnit build:** 1 file (`17.3 KB` vs. prose 2 files / `10.5 KB`), 13 units (13 proved), `proof` `exit 0`.
- **Author-independent blind eval (8 tasks, 44 checks/run):**
  - `claude-opus-5-5`: No skill `9/24` · Prose `18/24` (`6/12` drift) · SkillUnit `target` `21/24` (`12/12` drift, `97.7%` checks) · SkillUnit full `18/24` (`12/12` drift, `95.5%` checks)
  - `claude-sonnet-5-5`: No skill `8/24` · Prose `15/24` (`3/12` drift) · SkillUnit `target` `21/24` (`12/12` drift, `97.7%` checks) · SkillUnit full `20/24` (`12/12` drift, `94.7%` checks)

</details>

### `vercel-labs/ui`

When a callback cancelled a change, `act` reported failure and stopped. The skill said the call could still report success.

<details>
<summary>What the skill said and what the code did</summary>

[`vercel-labs/ui`](https://github.com/vercel-labs/ui) (`Apache-2.0`) · commit `12379238` (`@ui-sdk/core@0.1.0-beta.25`) · created `2026-10-26` · 20.1k ⭐ · `vitest` (`jsdom`) · `packages/core/skills/ui-sdk/` (9 files, 1,133 lines, 1,039 `packages/` commits vs. 33 skill commits) · upstream report: [Issue #2175](https://github.com/vercel-labs/ui/issues/2175) → fix [PR #2176](https://github.com/vercel-labs/ui/pull/2176) (merged).

| Ref | Claim in prose `packages/core/skills/ui-sdk/` | Observed behavior at `12379238` |
| :--- | :--- | :--- |
| Live drift (since `#1106`) | `agent-ready.md` L84–92 & L111: canonical agent test filters only `!entry.offPage && entry.component !== "more"` and claims `component: "more"` comes last | `agent.ts` L3967–3983 appends a synthetic `{ ref: "closed", component: "closed", closed: [...], actions: [] }` entry (with no `label`) after `more` whenever any closed tab or accordion exists, causing the canonical test to fail (`closed closed has no name`) |
| Live drift | `agent-ready.md` L133: *"`act` can return `ok: true` while a change callback cancelled a value"* | `agent.ts` fails the step (`ok: false`, `error.step: 0`, aborting subsequent steps) when `details.cancel()` refuses a mutating change |
| Live drift | `agent-ready.md` L64: documents `agent.query({ text, within, kind })` | `agent.ts` L4201 also supports `closed: true` (to inspect closed tabs/sections) and `from` (pagination past 50 items) |
| Live drift | `patterns.md` L148–154: uses `input: slot({ attrs: ... => ({ role: "combobox", ... }) })` | Contradicts `create-component.md` L31 & `primitive-types.ts` L273 (*"Never put `role` in `attrs`"*); strict mode (`__UI_SDK_STRICT__ = true`) and `6872287d` (`#2085`) require `slot<object>({ role: "combobox", focus, keys, ... })` |
| Live drift | `create-component.md` L52–54: tells agents to write their own `"press and hold to repeat"` and `"drag to select a range"` behaviors | `bindHold`, `bindRepeat`, and `createLasso` already ship as public exports in `@ui-sdk/core` (`packages/core/src/index.ts:225,286,293`), alongside 15+ other unlisted behaviors (`createMove`, `createResize`, `createTransfer`, `createVirtualizer`, etc.) |
| Live drift | `SKILL.md` L3, L14; `agent-ready.md` L45–51; `build-interface.md` L73–79 | Lists only React, Vue, Svelte, Solid, and Web Components; omits published `@ui-sdk/angular@0.1.0-beta.25` (69 entries including `./agent` and `./primitive`) |
| Live drift | `build-interface.md` L7–58 component picker table | Omits shipped `Timeline` component (`@ui-sdk/core/timeline` and all 6 framework packages) |
| Historical (`#463`, `#990`, `#1722`, `#2076`, `#2081`, `#2040`) | Repeated manual skill-sync fixes (`dd7c5495`, `911474ee`, `664ebd98`, `186f7483`, `48900d3f`) | Caught structurally by live `skillunit proof` (2/2 parent commits caught below) |

</details>

<details>
<summary>Build, historical checks and model scores</summary>

- **SkillUnit build:** 4 files (`SKILL.md` 30 lines + 3 topic files; 274 lines / 14.7 KB vs. prose 9 files / 1,133 lines / 83.9 KB), 12 units (11 proved, 1 declared), `proof` `exit 0` (`1.6 s`), `test` `7/7`.
- **Historical commits caught by `HEAD` proof:** `f14f42c7` → `exit 1`; `63621ef6` → `exit 1`.
- **Author-independent blind eval (8 tasks):**
  - `claude-opus-5-5`: No skill `0/24` · Prose `8/24` (`74.8%` checks, `30,597` avg tokens) · SkillUnit `target` `9/24` (`77.6%` checks) · SkillUnit full `8/24` (`8,007` avg tokens, `-73.8%`)
  - `claude-sonnet-5-5`: No skill `3/24` · Prose `7/24` (`81.5%` checks) · SkillUnit `target` `12/24` (`83.3%` checks) · SkillUnit full `8/24`

</details>

### `GoogleChromeLabs/webmcp-tools`

In `skill-creator`, `schemas.md` and `grader-rubric.md` required `expectations` in `grading.json`, a `runs[]` array with string deltas in `benchmark.json`, and a `reviews` array in `feedback.json`, while the Vite eval viewer and aggregator read `assertion_results`, `eval_results`, numeric deltas, `diagnostics`, and a flat `Record<string, string>` map.

<details>
<summary>What the skill said and what the code did</summary>

[`GoogleChromeLabs/webmcp-tools`](https://github.com/GoogleChromeLabs/webmcp-tools) (`Apache-2.0`) · commit `bde826b` (`webmcp-evals@0.2.1`) · created `2026-01-29` · 836 ⭐ · `vitest` · audited with [`@skillunit/mcp`](https://github.com/Elecash/skillunit/tree/main/packages/mcp#readme) across 3 skills (19 reference files), benchmarked on `webmcp-skills/.agents/skills/skill-creator/` (5 files, 1,432 lines) · upstream fix PR: [#721](https://github.com/GoogleChromeLabs/webmcp-tools/pull/721) (merged, 17 fixes across 5 files).

| Ref | Claim in prose `webmcp-skills/` | Observed behavior at `bde826b` |
| :--- | :--- | :--- |
| Live drift | `schemas.md` L107, L173 & `grader-rubric.md` L133: `grading.json` uses `expectations[]` (*"The viewer strictly requires these exact keys"*) | `types.ts` (`GradingOutput`) and `eval-viewer/app.ts` read `grading.assertion_results`; writing `expectations` renders zero assertions in the viewer |
| Live drift | `schemas.md` L240–291 & `analyzer-guide.md` L172, L198: `benchmark.json` uses `runs[]` (`configuration`/`result`), string `delta` (`"+0.56"`), and `notes[]` | `aggregate-benchmark.ts` writes and `app.ts` reads `eval_results[]` (keyed by `id`), numeric `run_summary.delta`, and `diagnostics[]` |
| Live drift | `SKILL.md` L274–288 & `schemas.md` L377–393: `feedback.json` stores `{ "reviews": [...], "status": "complete" }` | `eval-viewer/server.ts` writes a flat `FeedbackMap` (`Record<string, string>`, `{ "<eval_id>": "<feedback>" }`) |
| Live drift | `SKILL.md` L199: baseline outputs for existing-skill improvements go in `old_skill/outputs/` | `eval-viewer/server.ts` only loads `with_skill` and `without_skill`, ignoring `old_skill/outputs/` |
| Live drift | `SKILL.md` L245–249, L262–270: `npm run eval:full` aggregates prior runs into `benchmark.json` + `benchmark.md`; viewer has two tabs ("Outputs" / "Benchmark"), auto-save, and "Submit All Reviews" | `eval:full` runs a new 3-run comparison benchmark and writes `benchmark.json` only (no `benchmark.md`); viewer is a single page (`#benchmarkStats` + `#evalsContainer`) with per-eval "Save Feedback" buttons |
| Live drift | `schemas.md` L45 (`evals[].id` string or integer), `SKILL.md` L351 (`60/40` holdout), `SKILL.md` L374 (`npm run skill:package`) | `loader.ts` rejects integer IDs; `trigger-loop.ts` defaults to `holdout: 0.3` (70/30 split); `npm run skill:package` only packages two hardcoded repo skills (`npm run eval -- --package skills/<name>` packages any skill) |
| Live drift | `build-webmcp-tools/references/evals-format.md` L309–313: recommends `-b gemini` for chained multi-step `mockOutput` eval suites | `webmcp-evals/src/backends/gemini.ts` is single-step (`llmSteps: 1`) and never invokes `MockResolver` / `mockOutput`; multi-step suites require the default `vercel` backend |

</details>

<details>
<summary>Build, historical checks and model scores</summary>

- **SkillUnit build:** 4 files (`SKILL.md` 30 lines + 3 topic files; 263 lines / 12.7 KB vs. prose 5 files / 1,432 lines), 14 units (13 proved, 1 declared), `proof` `exit 0` (`0.3 s`), `test` `9/9`.
- **Historical commits caught by `HEAD` proof:** `97d75bab` → `exit 1`; `8d4de17` → `exit 1`.
- **Author-independent blind eval (8 tasks, 43 checks/run):**
  - `claude-opus-5-5`: No skill `3/24` · Prose `14/24` (`0/9` drift, `22,217` avg tokens) · SkillUnit `target` `24/24` (`100.0%`, `9/9` drift) · SkillUnit full `23/24` (`95.8%`, `8/9` drift, `6,594` avg tokens, `-70.3%`)
  - `claude-sonnet-5-5`: No skill `0/24` · Prose `9/24` (`0/9` drift) · SkillUnit `target` `21/24` (`9/9` drift) · SkillUnit full `20/24` (`7/9` drift)

</details>

### `dannote/figma-use`

The CLI required coordinates for creation commands. Several examples omitted both `--x` and `--y`.

<details>
<summary>What the skill said and what the code did</summary>

[`dannote/figma-use`](https://github.com/dannote/figma-use) (MIT) · commit `7bfa9ba` (`figma-use@0.13.5`) · created `2026-01-17` · 617 ⭐ · `node:test` via `tsx` · `SKILL.md` (674 lines + `REFERENCE.md` 494 lines, 220 `packages/` commits vs. 66 `SKILL.md` commits) · upstream fix PR: [#20](https://github.com/dannote/figma-use/pull/20).

| Ref | Claim in prose `SKILL.md` / `REFERENCE.md` | Observed behavior at `7bfa9ba` |
| :--- | :--- | :--- |
| Live drift | `SKILL.md` L12, L58, L218, L409–411, L653: `create frame`/`rect`/`text`/`vector` examples omit `--x` and `--y` | `commands/create/*.ts` mark `x` and `y` `required: true`; examples fail immediately with `ERROR Missing required argument: --x` |
| Live drift | `SKILL.md` L427 & `REFERENCE.md` L77: `figma-use set radius <id> 12` (positional radius) | `commands/set/radius.ts` defines `--radius` as a named option; positional `12` leaves `args.radius === undefined` and sends `cornerRadius: 0` |
| Live drift | `SKILL.md` L478 & `REFERENCE.md` L336: `figma-use analyze snapshot <id> -i` (positional node ID) | `commands/analyze/snapshot.ts` defines `--id` as a named option; positional `<id>` leaves `args.id === undefined` and snapshots the whole selection/page |
| Live drift | `SKILL.md` L92–100: lists `Star`, `Polygon`, `Vector`, `Group`, `Instance` as JSX elements and shows `<Instance component="59763:10626" />` | `render-from-string.ts` omits `Instance`/`Star`/`Polygon`/`Vector` (`ReferenceError`), and `rpc.ts` `TYPE_MAP` rejects `<star>`/`<polygon>`/`<vector>`/`<group>` |
| Live drift | `SKILL.md` L286–294 & L431: JSX CSS Grid props (`display="grid"`, `cols`, `rows`, `colGap`) and `set layout --mode GRID --gap 16` | `StyleProps` and `create-from-jsx` do not support CSS Grid; `set layout --gap` sets `itemSpacing` while grid spacing requires `--col-gap` / `--row-gap` |
| Live drift | `SKILL.md` L359–366: unified diff example omits `@@ -1,3 +1,3 @@` hunk header | `parseFigmaPatch()` throws `Error: Unknown line 3 " type: FRAME"` without a valid hunk header |
| Live drift | `SKILL.md` L134: `export jsx` minified by default; `REFERENCE.md`: `create star --outer-radius`, `create polygon --radius`, `set rotation <id> 45`, `node move --dx`, `find --exact`, `variable bind <node-id>` | `export/jsx.ts` defaults to `pretty: true`; `create star`/`polygon` require `--size`; `set rotation` requires `--angle`; `variable bind` requires `--node`; `find --exact` and `node move --dx` do not exist |

</details>

<details>
<summary>Build, historical checks and model scores</summary>

- **SkillUnit build:** 5 files (`SKILL.md` 42 lines + 4 topic files; 245 lines / 12.8 KB vs. prose 674 lines / 18.7 KB), 13 units (12 proved, 1 declared), `proof` `exit 0` (`1.7 s`), `test` `7/7`.
- **Historical commits caught by `HEAD` proof:** `6ffadcc` → `exit 1`; `6835ab9` → `exit 1`.
- **Author-independent blind eval (8 tasks, 53 checks/run):**
  - `claude-opus-5-5`: No skill `11/24` (`45.8%`) · Prose `9/24` (`37.5%`, `0/9` drift) · SkillUnit `target` `24/24` (`100.0%`, `159/159` checks) · SkillUnit full `21/24` (`87.5%`, `6,597` avg tokens, `-25.4%`)
  - `claude-sonnet-5-5`: No skill `7/24` · Prose `12/24` (`0/9` drift) · SkillUnit `target` `24/24` (`100.0%`, `159/159` checks) · SkillUnit full `21/24` (`87.5%`)

</details>

### `kaltwrk/spektral`

The shader example omitted a required input, `@builtin(global_invocation_id)`. The runtime checks for it.

<details>
<summary>What the skill said and what the code did</summary>

[`kaltwrk/spektral`](https://github.com/kaltwrk/spektral) (MIT) · commit `4acb4c5` (`spektral@0.17.2`) · created `2026-02-28` · 227 ⭐ · `vitest` (headless Node, no physical GPU) · `SKILL.md` (509 lines, 280 `packages/` commits vs. 13 skill commits) · upstream fix PR: [#75](https://github.com/kaltwrk/spektral/pull/75).

| Ref | Claim in prose `SKILL.md` | Observed behavior at `4acb4c5` |
| :--- | :--- | :--- |
| [PR #35](https://github.com/kaltwrk/spektral/pull/35) (`a520031`, live) | L364, L366: *"Storage buffers are bound at group(1) in compute shaders; storage textures at group(2)."* (`ComputePass.resources` omitted) | Material storage resources are never auto-injected into compute shaders; every resource must be declared in `ComputePass({ resources })` in a single `@group(1)` (`@group(2)` does not exist) |
| Live drift | L196 (under *Put in material*): *"`color` pipeline options for output encoding, tone mapping, HDR/SDR presentation..."* | `FragMaterialInput` has no `color` property (`TS2353`), and `defineMaterial` strips extra keys; `color?: ColorPipelineOptions` exists only on `<FragCanvas color={...} />` |
| [PR #50](https://github.com/kaltwrk/spektral/pull/50) (`54fee5d`, live) | L131, L331: *"Keep `profilingWindow` finite and `> 0`."* | `applySchedulerPreset` / `frame-registry.ts` enforce `Number.isSafeInteger(value) && value >= 1 && value <= 10_000`; `120.5` or `10001` throws |
| Live drift | L123: *"`ComputePass` shader must contain `@compute`, `@workgroup_size(...)`, and a `fn compute(...)` entrypoint."* | `assertComputeContract` also requires `@builtin(global_invocation_id)` in `fn compute(...)` |
| [PR #62](https://github.com/kaltwrk/spektral/pull/62) (`8b5c4e1`, live) | L49: docs path `apps/web/src/lib/content/docs`; L65–77: canvas attr forwarding listed only under Vue | Docs moved to `apps/web/src/lib/site/content/docs/`; React and Svelte also forward native canvas attrs and block `width`/`height` |

</details>

<details>
<summary>Build, historical checks and model scores</summary>

- **SkillUnit build:** 5 files (`SKILL.md` 56 lines + 4 topic files; 317 lines / 16.5 KB vs. prose 509 lines / 23.3 KB), 18 units (17 proved, 1 declared), `proof` `exit 0` (`0.4 s`), `test` `8/8`.
- **Historical commits caught by `HEAD` proof:** `d5de04d` → `exit 1`; `7191aef` → `exit 1`.
- **Author-independent blind eval (8 tasks, 57 checks/run):**
  - `claude-opus-5-5`: No skill `11/24` · Prose `14/24` (`5/9` drift) · SkillUnit `target` `20/24` (`9/9` drift, `97.1%` checks) · SkillUnit full `17/24` (`95.3%` checks, `-20.5%` tokens)
  - `claude-sonnet-5-5`: No skill `5/24` · Prose `12/24` (`6/9` drift) · SkillUnit `target` `18/24` (`9/9` drift) · SkillUnit full `16/24` (`95.3%` checks)

</details>

### `LTplus-AG/ifc-lite`

The existing skill recommended `--json` everywhere. For `export` and `schedule`, the CLI
needed `--format json` to produce JSON instead of CSV, and `mcp-tools.md` omitted four
registered `model_*` tools.

<details>
<summary>What the skill said and what the code did</summary>

[`LTplus-AG/ifc-lite`](https://github.com/LTplus-AG/ifc-lite) (`MPL-2.0`) · commit `630a20978` (`@ifc-lite/cli@0.51.2`, `@ifc-lite/sdk@11.2.0`, `@ifc-lite/create@6.3.0`, `@ifc-lite/mcp@0.38.0`) · created `2026-01-10` · 516 ⭐ · `vitest` + `tsc --noEmit` · `.claude/skills/use-ifclite/` (3 files, 608 lines, 812 package commits vs. 19 skill commits; 509 commits since PR `#11825`) · upstream fix PR: [#13204](https://github.com/LTplus-AG/ifc-lite/pull/13204) (merged).

| Ref | Claim in prose `.claude/skills/use-ifclite/` | Observed behavior at `630a20978` |
| :--- | :--- | :--- |
| Live drift (`#11622`, `#12569`) | `mcp-tools.md` lists 7 **Models** tools | `buildDefaultToolRegistry().list()` registers **162** tools including 4 model-visible **Models** tools omitted from `mcp-tools.md`: `model_stats`, `model_diagnose_geometry`, `model_delivery`, `model_door_topology` |
| Live drift (`#12231`) | `cli-reference.md` L17 `export` overview table lists 12 formats | `export` supports **16** formats including `step`, `cityjsonseq`, and `geoparquet` |
| Live drift | `SKILL.md` L107: *"1. Always pass `--json`; pipe to `jq` for filtering."* | `export ... --json` and `schedule ... --json` ignore `--json` and emit **CSV**; JSON requires `--format json` |
| Live drift (`#5528`, `#12143`) | No mention of `--out` refusal guard on read/report commands | Passing `--out` to `query`, `info`, `props`, `schedule`, `validate`, `eval` exits `1` |
| Live drift (`#12268`) | `query`/`props`/`mutate` do not document ID incompatibility | `props --id` and `mutate --id` reject GlobalIds (`exit 1`); `query --json` omits `expressId` (must resolve via `eval ... ref.expressId`) |
| Live drift | `cli-reference.md` L199: `create wall --from-json` without casing note; `help.ts` lists 28 element types | `ELEMENT_TYPES` has **29** types; `--from-json` reads PascalCase keys and silently falls back to defaults on camelCase |
| [PR #11825](https://github.com/LTplus-AG/ifc-lite/pull/11825) (`3e4871d2d`, fixed `2026-11-28`) | Pre-`3e4871d2d`: *"every command takes `--json`"*, *"~70 tools"*, 23 of 45 commands listed | Multi-agent docs pass edited 100 files (+1,896/-1,045 lines); 509 subsequent commits introduced the 6 live drifts above |

</details>

<details>
<summary>Build, historical checks and model scores</summary>

- **SkillUnit build:** 4 files (`SKILL.md` 70 lines + 3 topic files; 276 lines / 16.4 KB vs. prose 608 lines / 29.8 KB), 19 units (18 proved, 1 declared), `proof` `exit 0` (`5.9 s`), `test` `7/7`.
- **Historical commits caught by `HEAD` proof:** `2630abef3` → `exit 1`; `049e59f01` → `exit 1`.
- **Author-independent blind eval (8 tasks, 36 checks/run):**
  - `claude-opus-5-5`: No skill `12/24` · Prose `15/24` (`72.2%` checks, `14,166` avg tokens) · SkillUnit `target` `18/24` (`75.0%`, `83.3%` checks) · SkillUnit full `15/24` (`79.6%` checks, `8,259` avg tokens, `-41.7%`)
  - `claude-sonnet-5-5`: No skill `4/24` · Prose `15/24` (`72.2%` checks) · SkillUnit `target` `18/24` (`75.0%`, `84.3%` checks) · SkillUnit full `15/24` (`81.5%` checks)

</details>

### `dashersw/gea`

*Earlier pilot excluded from the Claude 5.5 aggregate.*

The skill said `matchRoute` returned a `path`. The result contained only `pattern` and `params`.

<details>
<summary>What the skill said, what the code did, and scores</summary>

[`dashersw/gea`](https://github.com/dashersw/gea) (MIT) · commit `46609c8` (`@geajs/core@1.5.1`, `@geajs/vite-plugin@1.5.0`) · created `2026-03-18` · 1,265 ⭐ · `node:test` · `.cursor/skills/gea-framework/SKILL.md` (556 lines) · upstream fix PR: [#249](https://github.com/dashersw/gea/pull/249) (merged).

- **Live drift found:** `this.props` is getter-only (reassignment throws `TypeError`, `#223`); compiler lowercases `on*` event attrs (`#242`); `matchRoute` returns `{ pattern, params }` with no `path`; 4 JSX patterns listed as compiler errors no longer throw in `1.5.0`.
- **Claude 5.5 note (failed `<60%` no-skill gate):** `claude-opus-5-5`: No skill `24/24 (100.0%)` · Prose `21/24 (87.5%)` *(outdated prose degraded a 100% baseline)* · SkillUnit `target` `24/24 (100.0%)` · SkillUnit full `24/24 (100.0%)`. `claude-sonnet-5-5`: No skill `20/24 (83.3%)` · Prose `21/24 (87.5%)` · SkillUnit `target` `24/24 (100.0%)` · SkillUnit full `22/24 (91.7%)`.

</details>

### `teng-lin/agent-fetch`

*Earlier pilot excluded from the Claude 5.5 aggregate.*

The quick start used `npx agent-fetch`. The published package was scoped as `@teng-lin/agent-fetch`.

<details>
<summary>What the skill said, what the code did, and scores</summary>

[`teng-lin/agent-fetch`](https://github.com/teng-lin/agent-fetch) (MIT) · commit `7632d13` (`@teng-lin/agent-fetch@0.1.6`) · created `2026-02-07` · 316 ⭐ · `vitest` · `skills/agent-fetch/SKILL.md` (162 lines) · upstream fix PR: [#8](https://github.com/teng-lin/agent-fetch/pull/8).

- **Live drift found:** `npx agent-fetch` returns npm `404` (package is `@teng-lin/agent-fetch`); `crawl --include "*/blog/*"` matches `URL.pathname` and filters `startUrl` at depth 0; `crawl -q` prints URLs only (not Markdown); 14 extraction strategies vs. 7 listed.
- **Claude 5.5 note (failed `<60%` no-skill gate on Opus 5.5):** `claude-opus-5-5` No skill scored `18/24 (75.0%)`. `claude-sonnet-5-5`: No skill `6/24 (25.0%)` · Prose `15/24 (62.5%)` · SkillUnit `target` `23/24 (95.8%)` · SkillUnit full `24/24 (100.0%)`.

</details>

---
