<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->

# SkillUnit Audit — the review

What `audit_review` returns, and what the agent does after the user decides.

## Rules

### rule: review-once

When: every finding passed `audit_check`, or the audit found none.

Do: call `audit_review` once, at the end, with every finding, the audited entry paths in `auditedFiles`, and what you could not check in `notChecked`; with no finding, call it with an empty list and the audited entry paths.

### fact: review-contents

When: `audit_review` returns.

Value: The review has each finding with the lines it cites in the skill and in the code, the diff of each fix, one entry per file with its diff and the lines it adds and removes, what was not checked, for each audited file in `passages` how many of its passages are tied by markers or build out of `total`, how many are statically matched by declared `#heading` targets (not run) in `targeted` and `declaredTargets`, and the lines whose protection is unknown in `untied`, and a review ID: the same findings on the same lines, with the same blocks and scope, give the same ID. The text of the result is the same review as Markdown.

### rule: ask-in-chat

When: `audit_review` returned and the host shows no App, or the user answers in the chat.

Do: show the review, ask the user which findings to fix and whether to protect them with SkillUnit, say that only protecting checks the new text against the code, say that they can ask to protect the rest when the review lists files not tied to a test, and change no file before they answer.

### fact: passages

When: the user asks which passages of a skill are tied to a test, or why a file counts as tied.

Value: A passage is a paragraph, a top-level list item with its nested items, a table or a code block, outside the front matter; headings, comments and markers are not passages. It is tied to a test when every line of it sits in one block of SkillUnit markers (`<!-- skillunit:start/end -->` or `<!-- su:start/end -->`), contains an inline `<!-- su:id -->...<!-- /su -->` slot, is a table or list marked with `<!-- su:id -->`, or when its file starts with `<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->`, under the front matter of `SKILL.md`: SkillUnit built the file from the tests. For `#heading` targets without markers, a bounded read-only static scan of local SkillUnit tests recognizes unambiguous literal targets with specific sync or element checks as declared targets (not run) without overstating verification; comments, unrelated functions, dynamic targets, ambiguous duplicate headings and section-wide reads do not prove every passage, and remaining passages are reported as protection unknown.

### fact: outcomes

When: the user asks what the App offers after the review.

Value: After the findings, the App offers these outcomes, in this order. Fix & protect: Apply the fixes and add SkillUnit tests, so the skill stays true to the code. Installs SkillUnit if the project lacks it. Fix & protect all: Apply the fixes, then tie every passage the code backs to a test. Takes longer. Fix only: Apply the accepted Markdown fixes with no dependencies added to your repo. Future drift will not be checked automatically. Leave unchanged: Finish without changing any file. Nothing is sent to your agent. Fix & protect is the default. Fix & protect all shows while an audited file has an eligible passage whose protection is unknown (excluding skipped passages and declared heading targets), with a checkbox per such file. After any other outcome, Protect the rest sends one more message for the checked files; on a review with no finding, Protect all does. Advice and links stay untied.

### fact: handoff

When: the user chose Fix only, Fix & protect or Fix & protect all, in the App or in the chat.

Value: The message includes the accepted findings so it can be pasted into another chat. Call `audit_check` with them first. Stop if it rejects any finding. Apply only the accepted replacements. Where a replacement is missing, correct only the cited doc lines to match the cited code. Leave skipped passages untouched. If an accepted edit shares a passage with a skipped issue, apply only the approved edit and avoid any broader sync that would rewrite the skipped content. For Fix & protect, inspect and reuse existing tests before adding any. Install the package and skill with `npm install --save-dev skillunit` and `npx skills add https://github.com/Elecash/skillunit --skill skillunit` if missing. Protect each fixed passage with a test that reads the value from the code. Put tests where the project checks types and runs lint. Make `skillunit proof` pass and say where and how CI could run it. Edit CI only on request. For Fix & protect all, also follow the Protect the rest instructions for the remaining eligible passages in the files the user checked, excluding skipped passages. Run the project's own checks on the changes, fix failures and report what changed. For Fix & protect all, include the requested protection report.

### fact: protect-the-rest

When: the user chose Protect the rest or Protect all, in the App or in the chat.

Value: The message names the review and lists each chosen file with how many of its passages are tied and the lines of the eligible passages whose protection is unknown, as they are once the fixes the user chose are applied and with any passages overlapping skipped findings excluded. It carries no finding and asks for no `audit_check`. It asks the agent to inspect and reuse existing tests before adding any, and to install SkillUnit with `npm install --save-dev skillunit` and `npx skills add https://github.com/Elecash/skillunit --skill skillunit` when the project lacks it; then, for each passage, to do the first of these that fits: (a) A code example (TS/JS or any language the test executes): wrap the real executed code in `#region skill:<id>` (or `skill:<id>.<suffix>`) inside the test, assert its behavior, and call `u.syncRegion()` on its `#heading` target (`target: "./SKILL.md#section-slug"`, zero HTML comments) so the example type-checks, runs, and stays synced on `--write`. (b) A code-derived table, keyed column, list, non-executable code block, or inline count/default under a Markdown heading: target the most specific subheading (`target: "./SKILL.md#section-slug"`, zero HTML comments) and use `u.syncTable()` (whole table or `{ keyColumn, column, values }` to keep human columns untouched), `u.syncList()`, `u.syncCodeBlock()`, or `u.syncMatch(pattern, replacement)` — only for wholly code-derived values, never to mirror hand-written prose. (c) Hand-written prose or behaviour that references code values, flags, URLs, or invariants with nothing to rewrite: target its Markdown heading (`target: "./SKILL.md#section-slug"`, zero HTML comments), read the section through `u.section` (`text`, `codes()`, `urls()`, `codeBlocks()`, `table()`, `listItems()`), and assert against the real code (or turn an existing test into a `unit()` without weakening it). Pair with `ask` when prose clarity matters. (d) A single value or short list with no dedicated heading: an inline slot (`<!-- su:id -->value<!-- /su -->`) with `u.value()`, or a table/list marker (`<!-- su:id -->`) with `u.items()`, keeping surrounding prose in Markdown. (e) Behaviour no test checks yet: a unit with no body, so the proof reports it as declared, not proved. Write the test when it is short. (f) Advice, links, and facts about other tools: leave them untied. Add a question for the decision model only where an agent would choose wrong without that passage. Then: Prefer `#heading` targets (`target: "file.md#section-slug"`, zero HTML comments) over comment markers, and never mirror hand-written prose in `sync*` or `u.markdown()`. Put the tests where the project's own lint and type-check commands reach them. For Node test runners (Vitest, `node:test`, Jest, Bun, Mocha, Jasmine, Playwright) using only `target` units, zero-config mode works directly with the runner (`vitest run -u`, `jest -u`, `node --test --test-update-snapshots`, or `SKILLUNIT_WRITE=1` updates synced structures in place) without `skillunit.yaml`; when using `skillunit.yaml` (`setup()`/`ask()`/`skillunit proof`), keep SkillUnit tests outside the default unit-test glob and run them from `proof.run`. `skillunit proof` has to pass. Say which command would run it in CI and where it would go. Do not edit a CI workflow unless the user asks. Last: Before you report, run the project's own checks on what you changed (its formatter, linter, type-check and tests, whichever it has) and fix what fails. Report, for each file, how many passages were tied to a test before and after; the units declared without a test; and what stayed untied, and of which kind.
