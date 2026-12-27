---
name: skillunit
description: Keep AI instructions and agent skills in sync with code using SkillUnit. Use when a project has skillunit.yaml, when its tests call unit() or setup() from skillunit, or when the user asks to add SkillUnit to a project.
---

<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->

# SkillUnit

SkillUnit keeps AI instructions and generated skill references in sync with your codebase through deterministic tests.

```ts
import { setup, unit } from 'skillunit/vitest';
```

## Where to look

| Task | File |
| --- | --- |
| Check or update instructions with `check`, preview diffs with `--dry-run`, or read what a check reports | [checking.md](checking.md) |
| Add SkillUnit to a project with `skillunit init`, or change `skillunit.yaml` | [setup.md](setup.md) |
| Declare a file of the skill with `setup()`, or a unit with `unit()`, in a test | [units.md](units.md) |

## Rules

### rule: skill-folder-is-built

When: a generated line is wrong, or a unit has to change.

Do: change the test that declares the line, then run `skillunit check --write`; a built file starts with `<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->`, under the frontmatter in `SKILL.md`. Edit hand-written prose outside target blocks directly.

Even when: the change is one word: the next `check` reports the edit, and `--write` puts the built line back.

### fact: commands

When: an agent runs `skillunit`.

Value: `skillunit init` writes `skillunit.yaml`. `skillunit check` runs the configured tests, verifies target sections and generated files, and reports any drift (use `--dry-run` to preview diffs or `--write` to apply updates).
