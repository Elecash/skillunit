---
title: "How well did SkillUnit work on six projects?"
description: "Compare task success with and without a skill, see which API changes failed CI and inspect the results for each repository."
---

In `figma-use`, the skill showed how to create a frame without coordinates. The CLI
required both `--x` and `--y`. We found gaps like this in all six projects we reviewed.

## Did more tasks pass?

**GPT-4.1 passed 104 of 144 runs** when SkillUnit generated the full skill from tests and
**102 of 144** when it only updated marked `target` blocks inside each project's existing
skill (keeping 80% of the original lines untouched), compared to **71 of 144** with the
existing skills alone. We gave the model one turn per run. Each project contributed eight
tasks, each repeated three times.

<figure class="bench-results" aria-label="GPT-4.1 runs passing all checks">
  <figcaption>Runs passing every check · GPT-4.1</figcaption>
  <div><span>SkillUnit (full build)</span><strong>104 / 144 · 72.2%</strong><i aria-hidden="true" style="--score:72.2%"></i></div>
  <div class="su-bar-target"><span>SkillUnit (target blocks)</span><strong>102 / 144 · 70.8%</strong><i aria-hidden="true" style="--score:70.8%"></i></div>
  <div><span>Existing skill</span><strong>71 / 144 · 49.3%</strong><i aria-hidden="true" style="--score:49.3%"></i></div>
  <div><span>No skill</span><strong>5 / 144 · 3.5%</strong><i aria-hidden="true" style="--score:3.5%"></i></div>
</figure>

*SkillUnit’s author ran this study in December 2026. [How we chose the projects](#method-and-limits) · [See how the benchmark evolved on GitHub](https://github.com/Elecash/skillunit/commits/main/site/src/content/docs/benchmarks/index.md)*

Both SkillUnit modes scored higher than the existing skill on four projects and tied on Gea
and [IFC Lite](#ltplus-agifc-lite). Updating `target` blocks inside the existing prose beat
full generation on `figma-use` (`23/24` vs. `21/24`) and Spektral (`15/24` vs. `14/24`),
and tied it on Gea (`24/24`) and IFC Lite (`15/24`). Full
generation led on `agent-fetch` (`24/24` vs. `22/24`) and Vercel UI (`6/24` vs. `3/24`),
where trimming a 9-file, 20k-token skill to 4,547 tokens kept the single-turn prompt focused.

| Project | Existing skill | SkillUnit (`target`) | SkillUnit (full) |
| --- | ---: | ---: | ---: |
| [figma-use](#dannotefigma-use) | 9/24 | 23/24 | 21/24 |
| [agent-fetch](#teng-linagent-fetch) | 12/24 | 22/24 | 24/24 |
| [Spektral](#kaltwrkspektral) | 9/24 | 15/24 | 14/24 |
| [Vercel UI](#vercel-labsui) | 2/24 | 3/24 | 6/24 |
| [Gea](#dasherswgea) | 24/24 | 24/24 | 24/24 |
| [IFC Lite](#ltplus-agifc-lite) | 15/24 | 15/24 | 15/24 |

<details>
<summary>All four conditions, evaluation type and links to the fixes</summary>

| Repository | Eval Suite | No skill (24) | Prose `SKILL.md` (24) | SkillUnit `target` (24) | SkillUnit full (24) | Live Drift Found on `main` | Upstream Fix |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| [`dashersw/gea`](#dasherswgea) | Pilot | 0/24 (0.0%) | 24/24 (100.0%) | 24/24 (100.0%) | 24/24 (100.0%) | 4 live + 1 historical | [PR #249](https://github.com/dashersw/gea/pull/249) |
| [`teng-lin/agent-fetch`](#teng-linagent-fetch) | Pilot | 3/24 (12.5%) | 12/24 (50.0%) | 22/24 (91.7%) | 24/24 (100.0%) | 5 live + 37-day freeze | [PR #8](https://github.com/teng-lin/agent-fetch/pull/8) |
| [`dannote/figma-use`](#dannotefigma-use) | Author-independent blind | 0/24 (0.0%) | 9/24 (37.5%) | 23/24 (95.8%) | 21/24 (87.5%) | 7 live | [PR #20](https://github.com/dannote/figma-use/pull/20) |
| [`kaltwrk/spektral`](#kaltwrkspektral) | Author-independent blind | 2/24 (8.3%) | 9/24 (37.5%) | 15/24 (62.5%) | 14/24 (58.3%) | 5 live | [PR #75](https://github.com/kaltwrk/spektral/pull/75) |
| [`LTplus-AG/ifc-lite`](#ltplus-agifc-lite) | Author-independent blind | 0/24 (0.0%) | 15/24 (62.5%) | 15/24 (62.5%) | 15/24 (62.5%) | 6 live + PR `#11825` | [PR #13204](https://github.com/LTplus-AG/ifc-lite/pull/13204) (merged) |
| [`vercel-labs/ui`](#vercel-labsui) | Author-independent blind | 0/24 (0.0%) | 2/24 (8.3%) | 3/24 (12.5%) | 6/24 (25.0%) | 7 live + PR `#463` | [Issue #2175](https://github.com/vercel-labs/ui/issues/2175) → [PR #2176](https://github.com/vercel-labs/ui/pull/2176) |
| **6-Repo Total** | **2 pilot + 4 blind** | **5/144 (3.5%)** | **71/144 (49.3%)** | **102/144 (70.8%)** | **104/144 (72.2%)** | **6 / 6 repos** | **6 / 6 PRs** |

</details>

## Blind evaluation on four projects

For four projects, a separate agent wrote the tasks and the code that graded them.
It could read the repository but had no access to the generated skill, its tests or
the pilot tasks. We ran those tasks with GPT-4.1 and GPT-4.1 mini across all four
conditions. These figures overlap with the comparison above.

| Runs that passed | Existing skill | SkillUnit (`target`) | SkillUnit (full) |
| --- | ---: | ---: | ---: |
| Everyday tasks | 60/120 | 70/120 | 78/120 |
| Tasks involving outdated instructions | 8/72 | 32/72 | 23/72 |
| **All runs** | **68/192 (35.4%)** | **102/192 (53.1%)** | **101/192 (52.6%)** |

On the blind suite, `target` blocks passed one more run overall than full generation
(`102/192` vs. `101/192`) and led on drift-check tasks (`32/72` vs. `23/72`, compared
to `8/72` for existing prose). Keeping the hand-written workflow context avoided missing
examples on the first pass (such as IFC Lite's `georef` and `--spatial` flags or
Spektral's color pipeline), while full generation led on everyday tasks (`78/120` vs.
`70/120`) by cutting long skills down to shorter prompts. Even with SkillUnit, 40 of the
72 drift runs failed in `target` mode (49 in full mode); Vercel UI tasks often needed type
definitions the model could not look up during a single turn.

<details>
<summary>Scores by model, repository and task type</summary>

| Repo (Blind Suite) | Model | Condition | Avg Input Tokens | Core Tasks (15) | Drift Tasks (9) | Overall Tasks (24) | Overall Checks |
| :--- | :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| `dannote/figma-use` | `gpt-4.1-mini` | No skill | 174 | 0/15 (0.0%) | 0/9 (0.0%) | 0/24 (0.0%) | 27/60 (45.0%) |
| `dannote/figma-use` | `gpt-4.1-mini` | Prose `SKILL.md` | 5,449 | 6/15 (40.0%) | 0/9 (0.0%) | 6/24 (25.0%) | 117/138 (84.8%) |
| `dannote/figma-use` | `gpt-4.1-mini` | SkillUnit (`target`) | 6,900 | 10/15 (66.7%) | 3/9 (33.3%) | 13/24 (54.2%) | 137/148 (92.6%) |
| `dannote/figma-use` | `gpt-4.1-mini` | SkillUnit (full) | 4,011 | 9/15 (60.0%) | 3/9 (33.3%) | 12/24 (50.0%) | 144/156 (92.3%) |
| `dannote/figma-use` | `gpt-4.1` | No skill | 174 | 0/15 (0.0%) | 0/9 (0.0%) | 0/24 (0.0%) | 31/67 (46.3%) |
| `dannote/figma-use` | `gpt-4.1` | Prose `SKILL.md` | 5,449 | 9/15 (60.0%) | 0/9 (0.0%) | 9/24 (37.5%) | 120/138 (87.0%) |
| `dannote/figma-use` | `gpt-4.1` | SkillUnit (`target`) | 6,900 | 15/15 (100.0%) | 8/9 (88.9%) | 23/24 (95.8%) | 158/159 (99.4%) |
| `dannote/figma-use` | `gpt-4.1` | SkillUnit (full) | 4,011 | 15/15 (100.0%) | 6/9 (66.7%) | 21/24 (87.5%) | 153/156 (98.1%) |
| `kaltwrk/spektral` | `gpt-4.1-mini` | No skill | 421 | 0/15 (0.0%) | 2/9 (22.2%) | 2/24 (8.3%) | 56/142 (39.4%) |
| `kaltwrk/spektral` | `gpt-4.1-mini` | Prose `SKILL.md` | 6,076 | 5/15 (33.3%) | 4/9 (44.4%) | 9/24 (37.5%) | 99/171 (57.9%) |
| `kaltwrk/spektral` | `gpt-4.1-mini` | SkillUnit (`target`) | 7,343 | 6/15 (40.0%) | 9/9 (100.0%) | 15/24 (62.5%) | 123/171 (71.9%) |
| `kaltwrk/spektral` | `gpt-4.1-mini` | SkillUnit (full) | 4,986 | 9/15 (60.0%) | 6/9 (66.7%) | 15/24 (62.5%) | 139/171 (81.3%) |
| `kaltwrk/spektral` | `gpt-4.1` | No skill | 421 | 1/15 (6.7%) | 1/9 (11.1%) | 2/24 (8.3%) | 59/135 (43.7%) |
| `kaltwrk/spektral` | `gpt-4.1` | Prose `SKILL.md` | 6,076 | 5/15 (33.3%) | 4/9 (44.4%) | 9/24 (37.5%) | 92/159 (57.9%) |
| `kaltwrk/spektral` | `gpt-4.1` | SkillUnit (`target`) | 7,343 | 9/15 (60.0%) | 6/9 (66.7%) | 15/24 (62.5%) | 126/159 (79.2%) |
| `kaltwrk/spektral` | `gpt-4.1` | SkillUnit (full) | 4,986 | 9/15 (60.0%) | 5/9 (55.6%) | 14/24 (58.3%) | 141/159 (88.7%) |
| `LTplus-AG/ifc-lite` | `gpt-4.1-mini` | No skill | 289 | 0/15 (0.0%) | 0/9 (0.0%) | 0/24 (0.0%) | 6/108 (5.6%) |
| `LTplus-AG/ifc-lite` | `gpt-4.1-mini` | Prose (3 files) | 8,722 | 15/15 (100.0%) | 0/9 (0.0%) | 15/24 (62.5%) | 78/108 (72.2%) |
| `LTplus-AG/ifc-lite` | `gpt-4.1-mini` | SkillUnit (`target`) | 11,303 | 15/15 (100.0%) | 0/9 (0.0%) | 15/24 (62.5%) | 87/108 (80.6%) |
| `LTplus-AG/ifc-lite` | `gpt-4.1-mini` | SkillUnit (full) | 5,095 | 15/15 (100.0%) | 0/9 (0.0%) | 15/24 (62.5%) | 84/108 (77.8%) |
| `LTplus-AG/ifc-lite` | `gpt-4.1` | No skill | 289 | 0/15 (0.0%) | 0/9 (0.0%) | 0/24 (0.0%) | 6/108 (5.6%) |
| `LTplus-AG/ifc-lite` | `gpt-4.1` | Prose (3 files) | 8,722 | 15/15 (100.0%) | 0/9 (0.0%) | 15/24 (62.5%) | 78/108 (72.2%) |
| `LTplus-AG/ifc-lite` | `gpt-4.1` | SkillUnit (`target`) | 11,303 | 15/15 (100.0%) | 0/9 (0.0%) | 15/24 (62.5%) | 87/108 (80.6%) |
| `LTplus-AG/ifc-lite` | `gpt-4.1` | SkillUnit (full) | 5,095 | 15/15 (100.0%) | 0/9 (0.0%) | 15/24 (62.5%) | 87/108 (80.6%) |
| `vercel-labs/ui` | `gpt-4.1-mini` | No skill | 732 | 0/15 (0.0%) | 0/9 (0.0%) | 0/24 (0.0%) | 42/102 (41.2%) |
| `vercel-labs/ui` | `gpt-4.1-mini` | Prose (9 files) | 19,696 | 3/15 (20.0%) | 0/9 (0.0%) | 3/24 (12.5%) | 67/132 (50.8%) |
| `vercel-labs/ui` | `gpt-4.1-mini` | SkillUnit (`target`) | 20,575 | 0/15 (0.0%) | 3/9 (33.3%) | 3/24 (12.5%) | 71/117 (60.7%) |
| `vercel-labs/ui` | `gpt-4.1-mini` | SkillUnit (full) | 4,547 | 3/15 (20.0%) | 0/9 (0.0%) | 3/24 (12.5%) | 71/135 (52.6%) |
| `vercel-labs/ui` | `gpt-4.1` | No skill | 732 | 0/15 (0.0%) | 0/9 (0.0%) | 0/24 (0.0%) | 35/92 (38.0%) |
| `vercel-labs/ui` | `gpt-4.1` | Prose (9 files) | 19,696 | 2/15 (13.3%) | 0/9 (0.0%) | 2/24 (8.3%) | 60/110 (54.5%) |
| `vercel-labs/ui` | `gpt-4.1` | SkillUnit (`target`) | 20,575 | 0/15 (0.0%) | 3/9 (33.3%) | 3/24 (12.5%) | 72/114 (63.2%) |
| `vercel-labs/ui` | `gpt-4.1` | SkillUnit (full) | 4,547 | 3/15 (20.0%) | 3/9 (33.3%) | 6/24 (25.0%) | 86/141 (61.0%) |

- *`vercel-labs/ui`: Single-turn pass rates were low across every skill because `@ui-sdk/core`'s strict `definePrimitive` types normally rely on reading `node_modules/@ui-sdk/*/docs/core.md` (`300 KB+`) and `.d.ts` files. `target` blocks fixed the closed-snapshot drift (`3/3` on both models, `63.2%` / `60.7%` individual checks vs. `54.5%` / `50.8%` for prose), while full generation also tripled `gpt-4.1` task accuracy (`6/24` vs. `2/24`) by cutting input size by `76.9%` (`4,547` vs. `19,696` tokens).*

</details>

<details>
<summary>Results by task type, including runs without a skill</summary>

| Condition | Core Tasks (120) | Drift Tasks (72) | Overall Tasks (192) | `gpt-4.1-mini` (96) | `gpt-4.1` (96) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| No skill | 1/120 (0.8%) | 3/72 (4.2%) | **4/192 (2.1%)** | 2/96 (2.1%) | 2/96 (2.1%) |
| Prose `SKILL.md` | 60/120 (50.0%) | 8/72 (11.1%) | **68/192 (35.4%)** | 33/96 (34.4%) | 35/96 (36.5%) |
| SkillUnit (`target`) | 70/120 (58.3%) | 32/72 (44.4%) | **102/192 (53.1%)** | 46/96 (47.9%) | 56/96 (58.3%) |
| SkillUnit (full) | 78/120 (65.0%) | 23/72 (31.9%) | **101/192 (52.6%)** | 45/96 (46.9%) | 56/96 (58.3%) |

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

A local `skillunit proof` took **0.4 to 5.9 seconds** in full-generation mode (97 units:
91 proved, 6 declared) and **0.4 to 7.7 seconds** in `target`-blocks mode (93 units, all
proved). Neither needs a model key. A separate model check answered all 40 questions as
expected on TypeSafe `jev-1.14.0`. Those questions measure how the model reads the
instructions. The task scores above measure whether the generated code or command worked.

With full generation, average **input per run** fell from 7,681 to 4,246 tokens across the
six projects (`-44.7%`). With `target` blocks, average input rose slightly to 9,195 tokens
because the files kept 80% of the existing prose untouched while replacing drifted sections
with complete flag tables, catalogs and runnable examples. We did not measure the time a
maintainer spends writing or updating the tests.

<details>
<summary>Timings, token counts and 12 checks against older commits</summary>

We also ran the current tests against two selected older commits per repository.
All 12 comparisons detected a difference. Here the tests already reflected the
later code, so these checks answer a different question from the two forward runs above.
P means a unit with a passing test, D means a declaration.

| Repository | Commit · Stars · Runner | Units (P/D) | `proof` · `test` | Avg Input Tokens (Prose → SkillUnit) | Historical Commits Caught by `HEAD` Proof |
| :--- | :--- | :---: | :---: | :---: | :---: |
| [`vercel-labs/ui`](#vercel-labsui) | `12379238` · 8,887 ⭐ · `vitest` | 12 (11/1) | `0` (1.6s) · 7/7 | 19,696 → 4,547 (-76.9%) | 2/2 (`f14f42c7`, `63621ef6`) |
| [`dashersw/gea`](#dasherswgea) | `46609c8` · 1,265 ⭐ · `node:test` | 19 (17/2) | `0` (1.0s) · 5/5 | 4,786 → 3,484 (-27.2%) | 2/2 (`26a605b`, `45b1eb0`) |
| [`dannote/figma-use`](#dannotefigma-use) | `7bfa9ba` · 617 ⭐ · `node:test` | 13 (12/1) | `0` (1.7s) · 7/7 | 5,449 → 4,011 (-26.4%) | 2/2 (`6ffadcc`, `6835ab9`) |
| [`LTplus-AG/ifc-lite`](#ltplus-agifc-lite) | `630a20978` · 516 ⭐ · `vitest` | 19 (18/1) | `0` (5.9s) · 7/7 | 8,722 → 5,095 (-41.6%) | 2/2 (`2630abef3`, `049e59f01`) |
| [`teng-lin/agent-fetch`](#teng-linagent-fetch) | `7632d13` · 316 ⭐ · `vitest` | 16 (16/0) | `0` (0.9s) · 6/6 | 1,357 → 3,355 (+147.2%) | 2/2 (`64ce8b7`, `cc21ef1`) |
| [`kaltwrk/spektral`](#kaltwrkspektral) | `4acb4c5` · 227 ⭐ · `vitest` | 18 (17/1) | `0` (0.4s) · 8/8 | 6,076 → 4,986 (-17.9%) | 2/2 (`d5de04d`, `7191aef`) |
| **6-Repo Aggregate** | **6 repos · 97 units** | **97 (91/6)** | **6/6 · 40/40** | **7,681 → 4,246 (avg)** | **12/12 commits** |

</details>

<details>
<summary>Earlier pilot with GPT-4.1 mini and GPT-4o mini (five projects)</summary>

| Repository | No-skill Tasks (48) | Prose Tasks (48) | SkillUnit Tasks (48) |
| :--- | :---: | :---: | :---: |
| `dashersw/gea` | 5/48 (10.4%) | 42/48 (87.5%) | 48/48 (100.0%) |
| `teng-lin/agent-fetch` | 3/48 (6.3%) | 29/48 (60.4%) | 45/48 (93.8%) |
| `kaltwrk/spektral` | 0/48 (0.0%) | 11/48 (22.9%) | 36/48 (75.0%) |
| `dannote/figma-use` | 0/48 (0.0%) | 19/48 (39.6%) | 48/48 (100.0%) |
| `LTplus-AG/ifc-lite` | 0/48 (0.0%) | 24/48 (50.0%) | 48/48 (100.0%) |
| **5-Repo Pilot Total** | **8/240 (3.3%)** | **125/240 (52.1%)** | **225/240 (93.8%)** |

*Note: On `dannote/figma-use`, adding `REFERENCE.md` (`prose-full`, 10,554 avg input tokens) scored `21/48 (43.8%)` (`21/24` non-drifted, `0/24` drift-exposed).*

</details>

## Keeping an existing skill with `target` blocks

Many teams already maintain a hand-written `SKILL.md` and only want to stop flag tables,
package lists, API signatures or tool catalogs from drifting. With
[`target` blocks](/docs/proof/#update-one-block), each repository kept its own Markdown
files and wrapped only the code-backed sections in `<!-- skillunit:start <id> -->` and
`<!-- skillunit:end <id> -->`.

Across all six repositories, **93 proved `target` units** left **2,927 of 3,658 original
lines untouched (80.0%)**, ran `skillunit proof` locally in 0.4–7.7 seconds with no model
key, and lifted GPT-4.1 accuracy from `71/144 (49.3%)` to **`102/144 (70.8%)`** — matching
or beating full generation on four of six projects and edging it out on the four-project
blind suite (`102/192` vs. `101/192`).

| Repository | Files | `target` units | Original lines kept | `proof` time | GPT-4.1 (`Prose` → `target`) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| [`dashersw/gea`](#dasherswgea) | 1 | 12 | 488 / 557 (87.6%) | 1.1 s | 24/24 → 24/24 |
| [`teng-lin/agent-fetch`](#teng-linagent-fetch) | 1 | 16 | 93 / 163 (57.1%) | 1.0 s | 12/24 → 22/24 |
| [`dannote/figma-use`](#dannotefigma-use) | 1 | 14 | 554 / 675 (82.1%) | 1.7 s | 9/24 → 23/24 |
| [`kaltwrk/spektral`](#kaltwrkspektral) | 1 | 13 | 394 / 510 (77.3%) | 0.4 s | 9/24 → 15/24 |
| [`LTplus-AG/ifc-lite`](#ltplus-agifc-lite) | 3 | 17 | 448 / 611 (73.3%) | 7.7 s | 15/24 → 15/24 |
| [`vercel-labs/ui`](#vercel-labsui) | 9 | 21 | 950 / 1,142 (83.2%) | 2.4 s | 2/24 → 3/24 |
| **Total** | **16** | **93** | **2,927 / 3,658 (80.0%)** | **14.3 s** | **71/144 → 102/144** |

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

Use `target` blocks when you already have a well-written skill you want to keep; use full
generation with `setup()` when you are starting from scratch or want to compress a large
multi-file skill into a shorter prompt. Projects that ship an MCP server without Markdown
files can also test their live `initialize` instructions and `tools/list` schemas directly
with [`ask()` and `inspectMcp`](/docs/questions/#inspect-a-local-mcp-server).

## Method and limits

We selected six open-source JavaScript or TypeScript projects created in 2026 with
at least 200 stars, a published skill, a permissive license and tests we could run
locally. We excluded projects where the model already passed 60% or more of runs
without a skill. That selection favors projects where instructions can help.

For the six-project comparison we set the temperature to 0.2. The model received
the assigned skill, if any, in context and had no access to a
terminal or installed dependencies. We graded answers with the project's compiler,
runtime or CLI and reviewed failed runs with either skill against the raw responses.
An interactive agent could read more files or retry. Repeated runs of one task share
the same prompt, and the two skills sometimes covered different features.

## Findings by project

Each example describes the version we tested. Open the details for file names, code
references and the corresponding upstream changes.

### `vercel-labs/ui`

When a callback cancelled a change, `act` reported failure and stopped. The skill said the call could still report success.

<details>
<summary>What the skill said and what the code did</summary>

[`vercel-labs/ui`](https://github.com/vercel-labs/ui) (`Apache-2.0`) · commit `12379238` (`@ui-sdk/core@0.1.0-beta.25`) · created `2026-10-26` · 8,887 ⭐ · `vitest` (`jsdom`) · `packages/core/skills/ui-sdk/` (9 files, 1,133 lines, 1,039 `packages/` commits vs. 33 skill commits) · upstream report: [Issue #2175](https://github.com/vercel-labs/ui/issues/2175) → fix [PR #2176](https://github.com/vercel-labs/ui/pull/2176).

| Ref | Claim in prose `packages/core/skills/ui-sdk/` | Observed behavior at `12379238` |
| :--- | :--- | :--- |
| Live drift (since `#1106`) | `agent-ready.md` L84–92 & L111: canonical agent test filters only `!entry.offPage && entry.component !== "more"` and claims `component: "more"` comes last | `agent.ts` L3967–3983 appends a synthetic `{ ref: "closed", component: "closed", closed: [...], actions: [] }` entry (with no `label`) after `more` whenever any closed tab or accordion exists, causing the canonical test to fail (`closed closed has no name`) |
| Live drift | `agent-ready.md` L133: *"`act` can return `ok: true` while a change callback cancelled a value"* | `agent.ts` fails the step (`ok: false`, `error.step: 0`, aborting subsequent steps) when `details.cancel()` refuses a mutating change |
| Live drift | `agent-ready.md` L64: documents `agent.query({ text, within, kind })` | `agent.ts` L4201 also supports `closed: true` (to inspect closed tabs/sections) and `from` (pagination past 50 items) |
| Live drift | `patterns.md` L148–154: uses `input: slot({ attrs: ... => ({ role: "combobox", ... }) })` | Contradicts `create-component.md` L31 & `primitive-types.ts` L273 (*"Never put `role` in `attrs`"*); strict mode (`__UI_SDK_STRICT__ = true`) and `6872287d` (`#2085`) require `slot<object>({ role: "combobox", focus, keys, ... })` |
| Live drift | `create-component.md` L52–54: tells agents to write their own `"press and hold to repeat"` and `"drag to select a range"` behaviors | `bindHold`, `bindRepeat`, and `createLasso` already ship as public exports in `@ui-sdk/core` (`packages/core/src/index.ts:225,286,293`), alongside 15+ other unlisted behaviors (`createMove`, `createResize`, `createTransfer`, `createVirtualizer`, etc.) |
| Live drift | `SKILL.md` L3, L14; `agent-ready.md` L45–51; `build-interface.md` L73–79 | Lists only React, Vue, Svelte, Solid, and Web Components; omits published `@ui-sdk/angular@0.1.0-beta.25` (69 entries including `./agent` and `./primitive`) |
| Live drift | `build-interface.md` L7–58 component picker table | Omits shipped `Timeline` component (`@ui-sdk/core/timeline` and all 6 framework packages) |
| Historical (`#463`, `#990`, `#1722`, `#2076`, `#2081`, `#2040`) | Repeated manual skill-sync fixes (`dd7c5495` *"correct stale claims in the ui-sdk skill"*, `911474ee` toast region, `664ebd98` server `agentTools` import, `186f7483` unnamed actionless omission, `48900d3f` button-role Enter/Space) | Caught structurally by live `skillunit proof` (2/2 parent commits caught below) |

</details>

<details>
<summary>Build, historical checks and model scores</summary>

- **SkillUnit build:** 4 files (`SKILL.md` 30 lines + 3 topic files; 274 lines / 14.7 KB vs. prose 9 files / 1,133 lines / 83.9 KB), 12 units (11 proved, 1 declared), `proof` `exit 0` (`1.6 s`), `test` `7/7` (`0.99`–`1.00`, `7,742 in / 311 out tokens`).
- **Historical commits caught by `HEAD` proof:** `f14f42c7` (parent of `#2040` before button-role Enter/Space) → `exit 1` (`1.7 s`); `63621ef6` (parent of `#2081` before unnamed actionless omission) → `exit 1` (`1.7 s`).
- **Author-independent blind eval (8 tasks, 52 checks/run, authored before `skill-out/` existed):**
  - `gpt-4.1`: No skill `0/24` (`35/92` checks) · Prose `2/24` (`60/110` checks, `19,696` avg tokens) · SkillUnit `target` `3/24` (`72/114` checks, `20,575` avg tokens; `3/3` on `drift-agent-snapshot-closed`) · SkillUnit full `6/24` (`86/141` checks, `4,547` avg tokens; `3/3` on `drift-agent-snapshot-closed`)
  - `gpt-4.1-mini`: No skill `0/24` (`42/102` checks) · Prose `3/24` (`67/132` checks) · SkillUnit `target` `3/24` (`71/117` checks; `3/3` on `drift-agent-snapshot-closed`) · SkillUnit full `3/24` (`71/135` checks; `69.1%` vs `43.9%` on drift-check checks)

</details>

### `dashersw/gea`

The skill said `matchRoute` returned a `path`. The result contained only `pattern` and `params`.

<details>
<summary>What the skill said and what the code did</summary>

[`dashersw/gea`](https://github.com/dashersw/gea) (MIT) · commit `46609c8` (`@geajs/core@1.5.1`, `@geajs/vite-plugin@1.5.0`) · created `2026-03-18` · 1,265 ⭐ · `node:test` · `.cursor/skills/gea-framework/SKILL.md` (556 lines, 277 code commits vs. 9 skill commits) · upstream fix PR: [#249](https://github.com/dashersw/gea/pull/249).

| Ref | Claim in prose `SKILL.md` | Observed behavior at `46609c8` |
| :--- | :--- | :--- |
| [#223](https://github.com/dashersw/gea/issues/223) / [PR #227](https://github.com/dashersw/gea/pull/227) (open) | L95: *"Reassigning a primitive prop in the child updates only the child's DOM"* | `this.props` uses getter-only `Object.defineProperty`; `this.props.count = 99` throws `TypeError: Cannot set property count of #<Object> which has only a getter` |
| [#242](https://github.com/dashersw/gea/issues/242) (open) | L365, L369: native (`click`) and React-style (`onClick`) event attrs both supported + `@geajs/mobile` `longTap`, `swipeRight` | Compiler lowercases after `on`; dispatching `CustomEvent('longTap')` gives `longTap={fn}` → `1`, `onLongTap={fn}` → `0` |
| Live drift | L333: `matchRoute('/users/:id', '/users/42')` returns `{ path, pattern, params }` | Returns `{ pattern: '/users/:id', params: { id: '42' } }` (no `path` field) |
| Live drift | L421–426: 4 JSX patterns listed as build-time compiler errors (`<{DynamicTag} />`, `{() => <div />}`, `export function Foo()`, `<>{items.map(...)}</>`) | 0 of 4 throw in `@geajs/vite-plugin@1.5.0`; actual compiler errors (`#168` reassigned `let` in `template()`, `template()` decorators, namespaced/member JSX tags) are absent |
| [PR #219](https://github.com/dashersw/gea/pull/219) (`638ee01`, fixed) | Pre-`638ee01`: `<div {...props} />` listed as compiler error | HTML element spreads work since `638ee01`; component spreads dropped silently (`#198`) |

</details>

<details>
<summary>Build, historical checks and model scores</summary>

- **SkillUnit build:** 5 files (`SKILL.md` 62 lines + 4 topic files; 396 lines / 13.0 KB vs. prose 556 lines / 19.4 KB), 19 units (17 proved, 2 declared), `proof` `exit 0` (`1.0 s`), `test` `5/5` (`1.00`). Scope: `@geajs/core` + `@geajs/vite-plugin` (`@geajs/ssr`, `@geajs/ui`, `@geajs/mobile` views excluded).
- **Historical commits caught by `HEAD` proof:** `26a605b` (CSS numeric auto-units) → `exit 1` (`1.1 s`); `45b1eb0` (parent of PR `#219` HTML spread) → `exit 1` (`1.1 s`).
- **Pilot eval (8 tasks, 30 checks/run, 3 runs/task):**
  - `gpt-4.1`: No skill `0/24` · Prose `24/24` (`90/90` checks) · SkillUnit `target` `24/24` (`90/90` checks) · SkillUnit full `24/24` (`90/90` checks)
  - `gpt-4.1-mini`: No skill `3/24` · Prose `22/24` (`88/90` checks) · SkillUnit `24/24` (`90/90` checks)
  - `gpt-4o-mini`: No skill `2/24` · Prose `20/24` (`80/90` checks) · SkillUnit `24/24` (`90/90` checks)

</details>

### `teng-lin/agent-fetch`

The quick start used `npx agent-fetch`. The published package was scoped as `@teng-lin/agent-fetch`.

<details>
<summary>What the skill said and what the code did</summary>

[`teng-lin/agent-fetch`](https://github.com/teng-lin/agent-fetch) (MIT) · commit `7632d13` (`@teng-lin/agent-fetch@0.1.6`) · created `2026-02-07` · 316 ⭐ · `vitest` · `skills/agent-fetch/SKILL.md` (162 lines, 48 `src/` commits vs. 4 skill commits) · upstream fix PR: [#8](https://github.com/teng-lin/agent-fetch/pull/8).

| Ref | Claim in prose `SKILL.md` | Observed behavior at `7632d13` |
| :--- | :--- | :--- |
| Live drift | L21–24 & 21 commands: `npx agent-fetch --help` | `package.json` `"name"` is `@teng-lin/agent-fetch`; `registry.npmjs.org/agent-fetch` returns HTTP `404` while `@teng-lin%2Fagent-fetch` returns `200` |
| Live drift | L122: `crawl "<url>" --include "*/blog/*" --exclude "**/archive/**"` | `UrlFrontier` matches `picomatch` on `URL.pathname` and filters `startUrl` itself at depth `0`: root URL with `*/blog/*` crawls `0` pages, `*` misses nested `/blog/2026/...`, and repeated `--include` overwrites the prior flag |
| Live drift | L70–75 (`-q` = *"Markdown Only"*), L130–131 (`crawl --json` = *"Output as JSONL"*) | `crawl` outputs JSONL per page to stdout by default; `--json` additionally emits `CrawlSummary` (`type: "summary"`) on stdout; `-q` in `crawl` prints **URLs only**, not markdown |
| Live drift | L8: *"using 7 extraction strategies"* | `CANDIDATE_PRIORITY` has 8 DOM strategies plus 6 HTTP/API/binary strategies (14 total) |
| Live drift | L49–51 omits `--timeout`, `--proxy`, `AGENT_FETCH_COOKIE_FILE`, and programmatic API | `--timeout` (default `20000` ms), `--proxy`, SSRF checks, and 9 exported API functions exist in `src/cli.ts` and `src/index.ts` |
| Historical (`2c58f63` → `ef53d60`) | Frozen at 113 lines for 37 days (45 commits across `v0.1.1`–`v0.1.6`) | `--version`, `--timeout`, `--select`/`--remove`/PDF/`crawl`, `--proxy`/`--cookie`, and `--cookie-file` ([PR #6](https://github.com/teng-lin/agent-fetch/pull/6)) shipped before `SKILL.md` was updated |

</details>

<details>
<summary>Build, historical checks and model scores</summary>

- **SkillUnit build:** 4 files (`SKILL.md` 48 lines + 3 topic files; 207 lines / 11.2 KB vs. prose 162 lines / 4.5 KB), 16 units (16 proved, 0 declared), `proof` `exit 0` (`0.9 s`), `test` `6/6` (`1.00`).
- **Historical commits caught by `HEAD` proof:** `64ce8b7` (parent of PR `#6` `--cookie-file`) → `exit 1` (`1.0 s`); `cc21ef1` (parent of PR `#35` IPv6 SSRF fix) → `exit 1` (`1.0 s`).
- **Pilot eval (8 tasks, 31 checks/run, 3 runs/task):**
  - `gpt-4.1`: No skill `3/24` · Prose `12/24` (`75/93` checks) · SkillUnit `target` `22/24` (`91/93` checks, `9/9` drift) · SkillUnit full `24/24` (`93/93` checks)
  - `gpt-4.1-mini`: No skill `3/24` · Prose `15/24` (`78/93` checks) · SkillUnit `24/24` (`93/93` checks)
  - `gpt-4o-mini`: No skill `0/24` · Prose `14/24` (`72/93` checks) · SkillUnit `21/24` (`84/93` checks)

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

- **SkillUnit build:** 5 files (`SKILL.md` 56 lines + 4 topic files; 317 lines / 16.5 KB vs. prose 509 lines / 23.3 KB), 18 units (17 proved, 1 declared), `proof` `exit 0` (`0.4 s`), `test` `8/8` (`0.88`–`1.00`).
- **Historical commits caught by `HEAD` proof:** `d5de04d` (`0.17.1`, before texture UV flip) → `exit 1` (`0.5 s`); `7191aef` (`0.17.0`, before UV flip + React `usePointer` mount fix) → `exit 1` (`0.4 s`).
- **Author-independent blind eval (8 tasks, 57 checks/run):**
  - `gpt-4.1`: No skill `2/24` · Prose `9/24` (`92/159` checks) · SkillUnit `target` `15/24` (`126/159` checks) · SkillUnit full `14/24` (`141/159` checks)
  - `gpt-4.1-mini`: No skill `2/24` · Prose `9/24` (`99/171` checks) · SkillUnit `target` `15/24` (`123/171` checks; `9/9` drift) · SkillUnit full `15/24` (`139/171` checks)
- **Pilot eval (8 tasks, 32 checks/run):** `gpt-4.1-mini` No skill `0/24` · Prose `8/24` · SkillUnit `24/24`; `gpt-4o-mini` No skill `0/24` · Prose `3/24` · SkillUnit `12/24`.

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

- **SkillUnit build:** 5 files (`SKILL.md` 42 lines + 4 topic files; 245 lines / 12.8 KB vs. prose 674 lines / 18.7 KB), 13 units (12 proved, 1 declared), `proof` `exit 0` (`1.7 s`), `test` `7/7` (`0.90`–`1.00`). Scope: `packages/cli`, `packages/linter`, `packages/plugin` (`rpc.ts`, `query.ts`).
- **Historical commits caught by `HEAD` proof:** `6ffadcc` (`v0.13.4`, before PR `#16` custom CDP port) → `exit 1` (`1.3 s`); `6835ab9` (before pipe transport) → `exit 1` (`1.3 s`).
- **Author-independent blind eval (8 tasks, 53 checks/run):**
  - `gpt-4.1`: No skill `0/24` · Prose `9/24` (`120/138` checks) · SkillUnit `target` `23/24` (`158/159` checks) · SkillUnit full `21/24` (`153/156` checks)
  - `gpt-4.1-mini`: No skill `0/24` · Prose `6/24` (`117/138` checks) · SkillUnit `target` `13/24` (`137/148` checks) · SkillUnit full `12/24` (`144/156` checks)
- **Pilot eval (8 tasks, 30 checks/run):** `gpt-4.1-mini` No skill `0/24` · Prose `11/24` · Prose+Ref `12/24` · SkillUnit `24/24`; `gpt-4o-mini` No skill `0/24` · Prose `8/24` · Prose+Ref `9/24` · SkillUnit `24/24`.

</details>

### `LTplus-AG/ifc-lite`

The existing skill recommended `--json` everywhere. For `export` and `schedule`, the CLI
needed `--format json` to produce JSON instead of CSV, and `mcp-tools.md` omitted four
registered `model_*` tools.

All three skills passed 15/24 complete runs (`15/15` core CLI tasks and `0/9` multi-check
MCP tasks, where a single missed check fails the run) with both GPT-4.1 and GPT-4.1 mini.
On individual checks, `target` blocks led **87/108 (80.6%)** to **78/108 (72.2%)** on both
GPT-4.1 and GPT-4.1 mini, while full generation scored **87/108 (80.6%)** on GPT-4.1 and
**84/108 (77.8%)** on GPT-4.1 mini at 41.6% fewer input tokens (`5,095` vs. `8,722`).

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

- **SkillUnit build:** 4 files (`SKILL.md` 70 lines + 3 topic files; 276 lines / 16.4 KB vs. prose 608 lines / 29.8 KB), 19 units (18 proved, 1 declared), `proof` `exit 0` (`5.9 s`), `test` `7/7` (`0.93`–`1.00`). Scope: headless CLI, `@ifc-lite/create`, `@ifc-lite/sdk`, live MCP tool catalog (viewer REST/bridge, OCI, `flow`, `bsdd`, `ids` excluded).
- **Historical commits caught by `HEAD` proof:** `2630abef3` (before `model_door_topology`) → `exit 1` (`5.2 s`); `049e59f01` (before `--format geoparquet` & `props --id` guard) → `exit 1` (`3.5 s`).
- **Author-independent blind eval (8 tasks, 36 checks/run):**
  - `gpt-4.1`: No skill `0/24` (`6/108` checks) · Prose `15/24` (`78/108` checks, `72.2%`, `8,722` avg tokens) · SkillUnit `target` `15/24` (`87/108` checks, `80.6%`, `11,303` avg tokens) · SkillUnit full `15/24` (`87/108` checks, `80.6%`, `5,095` avg tokens)
  - `gpt-4.1-mini`: No skill `0/24` (`6/108` checks) · Prose `15/24` (`78/108` checks, `72.2%`, `8,722` avg tokens) · SkillUnit `target` `15/24` (`87/108` checks, `80.6%`, `11,303` avg tokens) · SkillUnit full `15/24` (`84/108` checks, `77.8%`, `5,095` avg tokens)
- **Pilot eval (8 tasks, 31 checks/run):** `gpt-4.1-mini` No skill `0/24` · Prose `12/24` · SkillUnit `24/24`; `gpt-4o-mini` No skill `0/24` · Prose `12/24` · SkillUnit `24/24`.

</details>

---
