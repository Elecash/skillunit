<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->

# SkillUnit Audit — the review

What `audit_review` returns, and what the agent does after the user decides.

## Rules

### rule: review-once

When: every finding passed `audit_check`, or the audit found none.

Do: call `audit_review` once, at the end, with every finding and what you could not check in `notChecked`; with no finding, call it with an empty list.

### fact: review-contents

When: `audit_review` returns.

Value: The review has each finding with the lines it cites in the skill and in the code, the diff of each fix, one entry per file with its diff and the lines it adds and removes, what was not checked, for each skill file in `passages` how many of its passages are tied to a test out of `total` and the lines of the others in `untied`, and a review ID: the same findings on the same lines, with the same blocks, give the same ID. The text of the result is the same review as Markdown.

### rule: ask-in-chat

When: `audit_review` returned and the host shows no App, or the user answers in the chat.

Do: show the review, ask the user which findings to fix and whether to protect them with SkillUnit, say that only protecting checks the new text against the code, say that they can ask to protect the rest when the review lists files not tied to a test, and change no file before they answer.

### fact: passages

When: the user asks which passages of a skill are tied to a test, or why a file counts as tied.

Value: A passage is a paragraph, a top-level list item with its nested items, a table or a code block, outside the front matter; headings, comments and markers are not passages. It is tied to a test when every line of it sits in one block of SkillUnit markers (`<!-- skillunit:start/end -->` or `<!-- su:start/end -->`), contains an inline `<!-- su:id -->...<!-- /su -->` slot, is a table or list marked with `<!-- su:id -->`, or when its file starts with `<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->`, under the front matter of `SKILL.md`: SkillUnit built the file from the tests. The server counts them itself, from the files it reads.

### fact: outcomes

When: the user asks what the App offers after the review.

Value: After the findings, the App offers these outcomes, in this order. Fix & protect: Apply the fixes and add SkillUnit tests, so the skill stays true to the code. Installs SkillUnit if the project lacks it. Fix & protect all: Apply the fixes, then tie every passage the code backs to a test. Takes longer. Fix only: Apply the accepted Markdown fixes with no dependencies added to your repo. Future drift will not be checked automatically. Leave unchanged: Finish without changing any file. Nothing is sent to your agent. Fix & protect is the default. Fix & protect all shows while a skill file has a passage no test ties, with a checkbox per such file. After any other outcome, Protect the rest sends one more message for the checked files; on a review with no finding, Protect all does. Advice and links stay untied.

### fact: handoff

When: the user chose Fix only, Fix & protect or Fix & protect all, in the App or in the chat.

Value: The message carries the accepted findings whole, so it works pasted into another chat. It asks the agent to call `audit_check` with them first and to stop if one is rejected; to apply their replacements and nothing else, leaving the skipped ones; for Fix & protect, to protect each fixed passage with SkillUnit, installing the package and the skill with `npm install --save-dev skillunit` and `npx skills add https://github.com/Elecash/skillunit --skill skillunit` when the project lacks them, taking the value from the project's code, putting the tests where the project's own lint and type-check commands reach them, making `skillunit proof` pass, and saying which command would run it in CI and where, without editing a CI workflow unless the user asks; for Fix & protect all, then to protect the rest of the files the user checked, as the message of Protect the rest asks; and, last, to run the project's own checks on what it changed and fix what fails, then report what it changed and, for Fix & protect all, what that message asks to report.

### fact: protect-the-rest

When: the user chose Protect the rest or Protect all, in the App or in the chat.

Value: The message names the review and lists each chosen file with how many of its passages are tied and the lines of the others, as they are once the fixes the user chose are applied. It carries no finding and asks for no `audit_check`. It asks the agent to install SkillUnit with `npm install --save-dev skillunit` and `npx skills add https://github.com/Elecash/skillunit --skill skillunit` when the project lacks it; then, for each passage, to do the first of these that fits: (a) A code example (TS/JS or any language the test executes): wrap the real executed code in `#region skill:<id>` (or `skill:<id>.<suffix>`) inside the test, assert its behavior, and call `u.syncRegion()` on its `#heading` target (`target: "./SKILL.md#section-slug"`, zero HTML comments) so the example type-checks, runs, and stays synced on `--write`. (b) A code-derived table, keyed column, list, non-executable code block, or inline count/default under a Markdown heading: target the most specific subheading (`target: "./SKILL.md#section-slug"`, zero HTML comments) and use `u.syncTable()` (whole table or `{ keyColumn, column, values }` to keep human columns untouched), `u.syncList()`, `u.syncCodeBlock()`, or `u.syncMatch(pattern, replacement)` — only for wholly code-derived values, never to mirror hand-written prose. (c) Hand-written prose or behaviour that references code values, flags, URLs, or invariants with nothing to rewrite: target its Markdown heading (`target: "./SKILL.md#section-slug"`, zero HTML comments), read the section through `u.section` (`text`, `codes()`, `urls()`, `codeBlocks()`, `table()`, `listItems()`), and assert against the real code (or turn an existing test into a `unit()` without weakening it). Pair with `ask` when prose clarity matters. (d) A single value or short list with no dedicated heading: an inline slot (`<!-- su:id -->value<!-- /su -->`) with `u.value()`, or a table/list marker (`<!-- su:id -->`) with `u.items()`, keeping surrounding prose in Markdown. (e) Behaviour no test checks yet: a unit with no body, so the proof reports it as declared, not proved. Write the test when it is short. (f) Advice, links, and facts about other tools: leave them untied. Add a question for the decision model only where an agent would choose wrong without that passage. Then: Prefer `#heading` targets (`target: "file.md#section-slug"`, zero HTML comments) over comment markers, and never mirror hand-written prose in `sync*` or `u.markdown()`. Put the tests where the project's own lint and type-check commands reach them. For Node test runners (Vitest, `node:test`, Jest, Bun, Mocha, Jasmine, Playwright) using only `target` units, zero-config mode works directly with the runner (`vitest run -u`, `jest -u`, `node --test --test-update-snapshots`, or `SKILLUNIT_WRITE=1` updates synced structures in place) without `skillunit.yaml`; when using `skillunit.yaml` (`setup()`/`ask()`/`skillunit proof`), keep SkillUnit tests outside the default unit-test glob and run them from `proof.run`. `skillunit proof` has to pass. Say which command would run it in CI and where it would go. Do not edit a CI workflow unless the user asks. Last: Before you report, run the project's own checks on what you changed (its formatter, linter, type-check and tests, whichever it has) and fix what fails. Report, for each file, how many passages were tied to a test before and after; the units declared without a test; and what stayed untied, and of which kind.
