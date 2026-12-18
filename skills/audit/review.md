<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->

# SkillUnit Audit — the review

What `audit_review` returns, and what the agent does after the user decides.

## Rules

### rule: review-once

When: every finding passed `audit_check`, or the audit found none.

Do: call `audit_review` once, at the end, with every finding and what you could not check in `notChecked`; with no finding, call it with an empty list.

### fact: review-contents

When: `audit_review` returns.

Value: The review has each finding with the lines it cites in the skill and in the code, the diff of each fix, one entry per file with its diff and the lines it adds and removes, what was not checked, and a review ID: the same findings on the same lines give the same ID. The text of the result is the same review as Markdown.

### rule: ask-in-chat

When: `audit_review` returned and the host shows no App, or the user answers in the chat.

Do: show the review, ask the user which findings to fix and whether to protect them with SkillUnit, say that only protecting checks the new text against the code, and change no file before they answer.

### fact: handoff

When: the user chose Fix only or Fix & protect, in the App or in the chat.

Value: The message carries the accepted findings whole, so it works pasted into another chat. It asks the agent to call `audit_check` with them first and to stop if one is rejected; to apply their replacements and nothing else, leaving the skipped ones; for Fix & protect, to protect each fixed passage with SkillUnit, installing the package and the skill with `npm install --save-dev skillunit` and `npx skills add https://github.com/Elecash/skillunit --skill skillunit` when the project lacks them, taking the value from the project's code, putting the tests where the project's own lint and type-check commands reach them, making `skillunit proof` pass, and saying which command would run it in CI and where, without editing a CI workflow unless the user asks; and, last, to run the project's own checks on what it changed and fix what fails, then report what it changed.
