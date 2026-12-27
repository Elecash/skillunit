# 1.0.0 (2026-12-27)

### 🚀 Features

- ⚠️  release SkillUnit 1.0 architecture, hybrid authoring, and deterministic CLI ([#33](https://github.com/Elecash/skillunit/pull/33))

### 🩹 Fixes

- resolve RC0 batch safety, line-ending diffs, config forwarding, and MCP scope regressions ([#34](https://github.com/Elecash/skillunit/pull/34))
- detect orphaned generated files under .agents/skills and .claude/ski ([#35](https://github.com/Elecash/skillunit/pull/35))
- restrict nested skill exclusions to strict descendants and inspect configs at Git boundaries ([f2ad1c0](https://github.com/Elecash/skillunit/commit/f2ad1c0))
- **skillunit:** validate nested skillunit.yaml with loadConfig during hybrid orphan scans ([3cc4e62](https://github.com/Elecash/skillunit/commit/3cc4e62))

### ⚠️  Breaking Changes

- release SkillUnit 1.0 architecture, hybrid authoring, and deterministic CLI  ([#33](https://github.com/Elecash/skillunit/pull/33))
  Removed decision-model evaluation (ask(), spec.ask, skillunit test, LLM providers/flags), replaced skillunit proof with skillunit check, flattened skillunit.yaml (removed nested proof:), removed u.items() and single-comment table/list markers in favor of #heading targets with u.syncTable()/u.syncList(), bumped JSON unit contract to v3, and aligned engines.node to ^22.18.0 || >=24.11.0. See docs/migration.md."
  D	.env.example
  M	.github/workflows/ci.yml
  M	.github/workflows/release.yml
  M	.gitignore
  M	README.md
  M	RELEASING.md
  M	apps/mcp-e2e/src/mcp-stdio.e2e.test.ts
  M	apps/runners-e2e/fixture/skill.test.js
  M	apps/runners-e2e/src/docs.test.ts
  M	apps/runners-e2e/src/entries.test.ts
  M	apps/runners-e2e/src/project.ts
  M	apps/runners-e2e/src/runners.test.ts
  M	apps/runners-e2e/src/types.ts
  M	apps/tinyfetch-e2e/src/app.ts
  M	apps/tinyfetch-e2e/src/cli.test.ts
  D	apps/tinyfetch-e2e/src/model.test.ts
  M	apps/tinyfetch-e2e/src/proof.test.ts
  M	apps/tinyfetch-e2e/src/scenarios.ts
  M	apps/tinyfetch-e2e/src/test-scenarios.ts
  M	apps/tinyfetch/skillunit.yaml
  M	apps/tinyfetch/src/skill/clients.test.ts
  M	apps/tinyfetch/src/skill/errors.test.ts
  M	apps/tinyfetch/src/skill/requests.test.ts
  M	apps/tinyfetch/src/skill/retries.test.ts
  M	apps/tinyfetch/src/skill/timeouts.test.ts
  M	apps/tinyfetch/vitest.config.ts
  M	docs/ci.md
  M	docs/cli.md
  M	docs/configuration.md
  A	docs/generate.md
  M	docs/index.md
  A	docs/migration.md
  D	docs/proof.md
  D	docs/questions.md
  D	docs/style-guide.md
  A	docs/targets.md
  M	docs/units.md
  M	package-lock.json
  A	packages/markdown/package.json
  A	packages/markdown/src/blocks.ts
  A	packages/markdown/src/fences.ts
  A	packages/markdown/src/frontmatter.ts
  A	packages/markdown/src/index.ts
  A	packages/markdown/src/markdown.test.ts
  A	packages/markdown/src/markers.ts
  A	packages/markdown/src/paths.ts
  A	packages/markdown/src/sections.ts
  A	packages/markdown/tsconfig.build.json
  A	packages/markdown/tsconfig.json
  A	packages/markdown/vitest.config.ts
  M	packages/mcp/README.md
  M	packages/mcp/package.json
  M	packages/mcp/skillunit.yaml
  D	packages/mcp/src/markdown-utils.ts
  A	packages/mcp/src/markdown.ts
  M	packages/mcp/src/passages.test.ts
  M	packages/mcp/src/passages.ts
  M	packages/mcp/src/review.ts
  M	packages/mcp/src/scan/audit.test.ts
  M	packages/mcp/src/scan/auditor.ts
  M	packages/mcp/src/scan/discover.ts
  D	packages/mcp/src/scan/format.ts
  M	packages/mcp/src/scan/markdown-parser.ts
  M	packages/mcp/src/scan/repo-reader.ts
  D	packages/mcp/src/scan/retriever.ts
  M	packages/mcp/src/scan/rules.ts
  M	packages/mcp/src/scan/source-analyzer.ts
  D	packages/mcp/src/scan/ts-snippet-checker.ts
  M	packages/mcp/src/scan/types.ts
  A	packages/mcp/src/security.test.ts
  M	packages/mcp/src/security.ts
  M	packages/mcp/src/server.test.ts
  M	packages/mcp/src/skill/review.skill.test.ts
  M	packages/mcp/src/start.ts
  M	packages/mcp/src/targets/operations.ts
  M	packages/mcp/src/targets/sections.ts
  M	packages/mcp/src/targets/unit-calls.ts
  M	packages/skillunit/package.json
  A	packages/skillunit/src/build/diff.ts
  M	packages/skillunit/src/build/from-records.test.ts
  M	packages/skillunit/src/build/from-records.ts
  M	packages/skillunit/src/build/pytest-helper.test.ts
  M	packages/skillunit/src/build/records.ts
  M	packages/skillunit/src/bun.ts
  A	packages/skillunit/src/cli.test.ts
  M	packages/skillunit/src/cli.ts
  M	packages/skillunit/src/commands.ts
  M	packages/skillunit/src/config.test.ts
  M	packages/skillunit/src/config.ts
  M	packages/skillunit/src/cypress-plugin.test.ts
  M	packages/skillunit/src/cypress-plugin.ts
  M	packages/skillunit/src/cypress.ts
  D	packages/skillunit/src/env.test.ts
  D	packages/skillunit/src/env.ts
  A	packages/skillunit/src/hybrid.test.ts
  M	packages/skillunit/src/init.test.ts
  M	packages/skillunit/src/init.ts
  M	packages/skillunit/src/inspect-mcp.test.ts
  M	packages/skillunit/src/jasmine.ts
  M	packages/skillunit/src/jest.ts
  M	packages/skillunit/src/laws.test.ts
  A	packages/skillunit/src/markdown.ts
  M	packages/skillunit/src/mocha.ts
  D	packages/skillunit/src/models/cloudflare.test.ts
  D	packages/skillunit/src/models/cloudflare.ts
  D	packages/skillunit/src/models/contract.test.ts
  D	packages/skillunit/src/models/gemini.test.ts
  D	packages/skillunit/src/models/gemini.ts
  D	packages/skillunit/src/models/index.ts
  D	packages/skillunit/src/models/load.ts
  D	packages/skillunit/src/models/openai.test.ts
  D	packages/skillunit/src/models/openai.ts
  D	packages/skillunit/src/models/providers.ts
  D	packages/skillunit/src/models/types.ts
  D	packages/skillunit/src/models/typesafe.ts
  M	packages/skillunit/src/node-test.ts
  M	packages/skillunit/src/playwright.ts
  M	packages/skillunit/src/proof/layer.test.ts
  M	packages/skillunit/src/proof/layer.ts
  A	packages/skillunit/src/proof/planner.ts
  A	packages/skillunit/src/proof/sync-ops.ts
  A	packages/skillunit/src/proof/sync-table.ts
  M	packages/skillunit/src/proof/targets.ts
  M	packages/skillunit/src/quickstart-example.test.ts
  D	packages/skillunit/src/report/__snapshots__/report.test.ts.snap
  M	packages/skillunit/src/report/github.ts
  M	packages/skillunit/src/report/junit.ts
  M	packages/skillunit/src/report/report.test.ts
  M	packages/skillunit/src/report/table.ts
  M	packages/skillunit/src/report/text.ts
  M	packages/skillunit/src/report/types.ts
  M	packages/skillunit/src/report/units.test.ts
  M	packages/skillunit/src/report/units.ts
  M	packages/skillunit/src/skill/checking.skill.test.ts
  M	packages/skillunit/src/skill/helpers.ts
  M	packages/skillunit/src/skill/index.skill.test.ts
  D	packages/skillunit/src/skill/questions.skill.test.ts
  M	packages/skillunit/src/skill/setup.skill.test.ts
  M	packages/skillunit/src/skill/units.skill.test.ts
  D	packages/skillunit/src/state.test.ts
  M	packages/skillunit/src/targets.test.ts
  D	packages/skillunit/src/test/changed.ts
  D	packages/skillunit/src/test/questions.test.ts
  D	packages/skillunit/src/test/questions.ts
  D	packages/skillunit/src/test/reader.ts
  D	packages/skillunit/src/test/runner.test.ts
  D	packages/skillunit/src/test/runner.ts
  D	packages/skillunit/src/test/skill-text.test.ts
  D	packages/skillunit/src/test/skill-text.ts
  A	packages/skillunit/src/unit/context.ts
  M	packages/skillunit/src/unit/contract.ts
  M	packages/skillunit/src/unit/create.test.ts
  M	packages/skillunit/src/unit/create.ts
  M	packages/skillunit/src/unit/index.ts
  A	packages/skillunit/src/unit/lifecycle.ts
  M	packages/skillunit/src/unit/node-test.test.ts
  A	packages/skillunit/src/unit/numbers.ts
  A	packages/skillunit/src/unit/types.ts
  A	packages/skillunit/src/unit/validate.ts
  M	packages/skillunit/src/unit/vitest.test.ts
  M	packages/skillunit/src/unit/write.ts
  M	packages/skillunit/src/units/headings.ts
  M	packages/skillunit/src/units/sections.ts
  M	packages/skillunit/src/units/targets.ts
  M	packages/skillunit/src/vitest.ts
  M	packages/skillunit/vitest.config.ts
  D	packages/skillunit/vitest.contract.config.ts
  M	site/astro.config.mjs
  M	site/public/llms.txt
  M	site/scripts/sync-docs.mjs
  M	site/src/content/docs/benchmarks/index.md
  M	site/src/content/docs/blog/outdated-skills-worse-than-no-skill.md
  M	site/src/content/docs/docs/example.md
  M	site/src/content/docs/docs/runners/bun.md
  M	site/src/content/docs/docs/runners/cypress.md
  M	site/src/content/docs/docs/runners/jasmine.md
  M	site/src/content/docs/docs/runners/jest.md
  M	site/src/content/docs/docs/runners/mocha.md
  M	site/src/content/docs/docs/runners/node-test.md
  M	site/src/content/docs/docs/runners/playwright.md
  M	site/src/content/docs/docs/runners/vitest.md
  M	site/src/pages/404.astro
  M	site/src/pages/index.astro
  M	skills/audit/review.md
  M	skills/skillunit/SKILL.md
  M	skills/skillunit/checking.md
  D	skills/skillunit/questions.md
  M	skills/skillunit/setup.md
  M	skills/skillunit/units.md
  M	skillunit.yaml
  A	tools/inline-markdown.mjs
  M	tools/release-rules.mjs
  M	tools/release-rules.test.mjs
  M	tools/release.mjs

### ❤️ Thank You

- Raúl Jiménez @Elecash
- Raúl Jiménez @Elecash

## 1.0.0-rc.4 (2026-12-27)

### 🩹 Fixes

- **skillunit:** validate nested skillunit.yaml with loadConfig during hybrid orphan scans ([3cc4e62](https://github.com/Elecash/skillunit/commit/3cc4e62))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 1.0.0-rc.3 (2026-12-27)

### 🩹 Fixes

- restrict nested skill exclusions to strict descendants and inspect configs at Git boundaries ([f2ad1c0](https://github.com/Elecash/skillunit/commit/f2ad1c0))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 1.0.0-rc.2 (2026-12-27)

### 🩹 Fixes

- detect orphaned generated files under .agents/skills and .claude/ski ([#35](https://github.com/Elecash/skillunit/pull/35))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 1.0.0-rc.1 (2026-12-27)

### 🩹 Fixes

- resolve RC0 batch safety, line-ending diffs, config forwarding, and MCP scope regressions ([#34](https://github.com/Elecash/skillunit/pull/34))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 1.0.0-rc.0 (2026-12-27)

### 🚀 Features

- ⚠️  release SkillUnit 1.0 architecture, hybrid authoring, and deterministic CLI ([#33](https://github.com/Elecash/skillunit/pull/33))

### ⚠️  Breaking Changes

- release SkillUnit 1.0 architecture, hybrid authoring, and deterministic CLI  ([#33](https://github.com/Elecash/skillunit/pull/33))
  Removed decision-model evaluation (ask(), spec.ask, skillunit test, LLM providers/flags), replaced skillunit proof with skillunit check, flattened skillunit.yaml (removed nested proof:), removed u.items() and single-comment table/list markers in favor of #heading targets with u.syncTable()/u.syncList(), bumped JSON unit contract to v3, and aligned engines.node to ^22.18.0 || >=24.11.0. See docs/migration.md."
  
### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.7.12 (2026-12-23)

### 🚀 Features

- **mcp,benchmarks:** add scoping/sampling, severity triage, non-JS hints notice, and raw benchmark CIs ([#32](https://github.com/Elecash/skillunit/pull/32))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.7.11 (2026-12-23)

### 🚀 Features

- **mcp:** detect existing heading targets and respect audit scope ([#31](https://github.com/Elecash/skillunit/pull/31))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.7.10 (2026-12-21)

### 🚀 Features

- **mcp:** discover and audit CLAUDE.md and AGENTS.md instruction files ([98c36e7](https://github.com/Elecash/skillunit/commit/98c36e7))
- **skillunit:** add clef-2 and gemini-decision-2 as default decision models ([6e15f03](https://github.com/Elecash/skillunit/commit/6e15f03))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.7.9 (2026-12-20)

### 🚀 Features

- **skillunit:** support multiline lists, u.table(), u.list(), and titled u.example() in setup() units ([c0b2567](https://github.com/Elecash/skillunit/commit/c0b2567))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.7.8 (2026-12-20)

### 🚀 Features

- add --baseline ablation, pre-1.0 fixes, and MCP-first entry point ([b62976f](https://github.com/Elecash/skillunit/commit/b62976f))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.7.7 (2026-12-20)

### 🩹 Fixes

- escape GFM table pipes on syncTable writes, resolve git-root fallback, detect skill:sync hints, lock concurrent writes, and relax engines.node ([bca91d4](https://github.com/Elecash/skillunit/commit/bca91d4))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.7.6 (2026-12-20)

### 🩹 Fixes

- wire inline target verification across Node runners, broaden Vitest peer range, and preserve padded table alignment ([98658fb](https://github.com/Elecash/skillunit/commit/98658fb))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.7.5 (2026-12-19)

### 🚀 Features

- add u.syncRegion, u.syncMatch, and avoid target cache writes in direct Vitest runs ([921e9ea](https://github.com/Elecash/skillunit/commit/921e9ea))
- **mcp:** guide Fix & protect to use u.syncRegion and u.syncMatch ([d3fa6eb](https://github.com/Elecash/skillunit/commit/d3fa6eb))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.7.4 (2026-12-19)

### 🚀 Features

- add heading targets, structured sync, zero-config Vitest mode, and 1-dep core ([66c6aaf](https://github.com/Elecash/skillunit/commit/66c6aaf))
- **mcp:** prefer zero-comment heading targets and structured sync in Fix & protect ([21aa284](https://github.com/Elecash/skillunit/commit/21aa284))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.7.3 (2026-12-19)

### 🚀 Features

- add su inline slots, table column/list slots (u.items), behavior target blocks, and tighten checkNumbers ([6207664](https://github.com/Elecash/skillunit/commit/6207664))
- **mcp:** guide Fix & protect to use su inline slots, u.items(), and assertion-only blocks ([0ada200](https://github.com/Elecash/skillunit/commit/0ada200))

### 🩹 Fixes

- treat code-span columns and lists consistently when trailing prose items have no backticks ([a2c4c58](https://github.com/Elecash/skillunit/commit/a2c4c58))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.7.2 (2026-12-18)

### 🩹 Fixes

- **mcp:** discover SKILL.md outside skills/ dirs and follow backtick-referenced docs ([#29](https://github.com/Elecash/skillunit/pull/29))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.7.1 (2026-12-18)

### 🩹 Fixes

- **skill:** say that a question does not stand in for the default an advice rests on ([#28](https://github.com/Elecash/skillunit/pull/28))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.7.0 (2026-12-18)

### 🚀 Features

- ⚠️  add Fix & protect all and Protect the rest, and mark built skill files ([#27](https://github.com/Elecash/skillunit/pull/27))

### ⚠️  Breaking Changes

- add Fix & protect all and Protect the rest, and mark built skill files  ([#27](https://github.com/Elecash/skillunit/pull/27))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.6.5 (2026-12-16)

### 🩹 Fixes

- **mcp:** make Fix & protect the default, and say that Fix only leaves the new text unchecked ([#26](https://github.com/Elecash/skillunit/pull/26))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.6.4 (2026-12-16)

### 🩹 Fixes

- **mcp:** let the agent name the repository to audit ([#25](https://github.com/Elecash/skillunit/pull/25))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.6.3 (2026-12-15)

### 🩹 Fixes

- **mcp:** read only a folder the user, the host or the repository names ([#24](https://github.com/Elecash/skillunit/pull/24))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.6.2 (2026-12-15)

### 🚀 Features

- add audit mcp ([#22](https://github.com/Elecash/skillunit/pull/22))

### 🩹 Fixes

- **mcp:** leave out skill files git ignores, and ask the agent to run the project's checks ([#23](https://github.com/Elecash/skillunit/pull/23))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.6.1 (2026-12-13)

### 🩹 Fixes

- include all Markdown references in --changed for target blocks ([#20](https://github.com/Elecash/skillunit/pull/20))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.6.0 (2026-12-13)

### 🚀 Features

- ⚠️  add target blocks, state questions and mcp support ([#19](https://github.com/Elecash/skillunit/pull/19))

### ⚠️  Breaking Changes

- add target blocks, state questions and mcp support  ([#19](https://github.com/Elecash/skillunit/pull/19))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.5.5 (2026-12-11)

### 🚀 Features

- add clef support ([#18](https://github.com/Elecash/skillunit/pull/18))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.5.4 (2026-12-06)

### 🚀 Features

- add gemini decisions api support ([#17](https://github.com/Elecash/skillunit/pull/17))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.5.3 (2026-11-30)

### 🚀 Features

- add more runners ([#16](https://github.com/Elecash/skillunit/pull/16))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.5.2 (2026-11-29)

### 🩹 Fixes

- merge headers ([#14](https://github.com/Elecash/skillunit/pull/14))
- misc bugs ([#15](https://github.com/Elecash/skillunit/pull/15))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.5.1 (2026-11-27)

### 🩹 Fixes

- export names error ([#13](https://github.com/Elecash/skillunit/pull/13))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.5.0 (2026-11-26)

### 🚀 Features

- ⚠️  remove skill template ([#12](https://github.com/Elecash/skillunit/pull/12))

### 🩹 Fixes

- verdicts, thresholds, records and paths obey their laws ([#11](https://github.com/Elecash/skillunit/pull/11))

### ⚠️  Breaking Changes

- remove skill template  ([#12](https://github.com/Elecash/skillunit/pull/12))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.4.0 (2026-11-25)

### 🚀 Features

- ⚠️  remove yaml in favor of tests ([#10](https://github.com/Elecash/skillunit/pull/10))

### ⚠️  Breaking Changes

- remove yaml in favor of tests  ([#10](https://github.com/Elecash/skillunit/pull/10))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.3.0 (2026-11-25)

### 🚀 Features

- ⚠️  generate skills from tests ([#9](https://github.com/Elecash/skillunit/pull/9))

### ⚠️  Breaking Changes

- generate skills from tests  ([#9](https://github.com/Elecash/skillunit/pull/9))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.2.2 (2026-11-24)

### 🚀 Features

- report by unit ([#8](https://github.com/Elecash/skillunit/pull/8))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.2.1 (2026-11-23)

### 🚀 Features

- add OpenAI provider ([#7](https://github.com/Elecash/skillunit/pull/7))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.2.0 (2026-11-23)

### 🚀 Features

- ⚠️  **proof:** proof replaces sync, and units lose Wrong and Source ([#5](https://github.com/Elecash/skillunit/pull/5))
- ⚠️  **units:** units lose Applies ([#6](https://github.com/Elecash/skillunit/pull/6))

### ⚠️  Breaking Changes

- **units:** units lose Applies  ([#6](https://github.com/Elecash/skillunit/pull/6))
- **proof:** proof replaces sync, and units lose Wrong and Source  ([#5](https://github.com/Elecash/skillunit/pull/5))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.1.3 (2026-11-21)

### 🚀 Features

- **lint:** an example may declare what the Setup declares ([#3](https://github.com/Elecash/skillunit/pull/3))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.1.2 (2026-11-21)

### 🩹 Fixes

- pipeline stop execution ([#2](https://github.com/Elecash/skillunit/pull/2))

### ❤️ Thank You

- Raúl Jiménez @Elecash

## 0.1.1 (2026-11-21)

### 🩹 Fixes

- **lint:** report the type errors that a parse error used to hide ([#1](https://github.com/Elecash/skillunit/pull/1))

### ❤️ Thank You

- Raúl Jiménez @Elecash
