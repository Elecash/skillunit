---
name: skillunit
description: Build an agent skill from tests or check MCP instructions and tools with SkillUnit. Use when a project has skillunit.yaml, when its tests call setup(), unit() or ask() from skillunit, or when the user asks to add SkillUnit to a project.
---

<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->

# SkillUnit

SkillUnit builds an agent skill from tests and checks instructions in skill files or data from tools.

```ts
import { ask, setup, unit } from 'skillunit/vitest';
```

## Where to look

| Task | File |
| --- | --- |
| Build the skill with `proof`, check it with `check`, or read what a check reports | [checking.md](checking.md) |
| Add or fix a question for the decision model, with `ask()` or the `ask` of a unit | [questions.md](questions.md) |
| Add SkillUnit to a project with `skillunit init`, or change `skillunit.yaml` | [setup.md](setup.md) |
| Declare a file of the skill with `setup()`, or a unit with `unit()`, in a test | [units.md](units.md) |

## Rules

### rule: skill-folder-is-built

When: a generated line is wrong, or a unit has to change.

Do: change the test that declares the line, then run `skillunit proof --write`; a built file starts with `<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->`, under the frontmatter in `SKILL.md`. Edit hand-written prose outside target blocks directly.

Even when: the change is one word: the next `proof` reports the edit, and `--write` puts the built line back.

### fact: commands

When: an agent runs `skillunit`.

Value: `skillunit init` writes `skillunit.yaml`. `skillunit proof` runs the tests that declare the skill, builds the skill from what they declare and compares it with the skill folder. `skillunit test` runs those tests and asks the decision model their questions about skill files or data supplied by the tests. `skillunit check` runs `proof`, then `test`.
