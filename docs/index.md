# Quick Start

SkillUnit is made to be used by your coding agent. Get your first test-backed skill running in three steps, or [set up by hand](#setting-up-by-hand) below.

Already have a `SKILL.md`, `CLAUDE.md`, or `AGENTS.md`? You can [audit it against your code](https://github.com/Elecash/skillunit/tree/main/packages/mcp) before installing SkillUnit in your project.

## 1. Install the package and its skill

Install SkillUnit and add its own skill with [skills.sh](https://skills.sh) so your coding agent knows how to write units:

```sh
npm install --save-dev skillunit
npx skills add https://github.com/Elecash/skillunit --skill skillunit
```

## 2. Ask your coding agent

```text
Add SkillUnit to this project and write a skill for it in skills/<my-skill>. Start from the source code: list what an agent that writes code with this library needs to know and can get wrong, and show me the list before you write any unit.
```

The list is the content of your skill, so read it before the agent goes on. From there it writes each row as a unit in a test that checks it, builds the skill, and adds questions for what no test can state.

## 3. Check the result yourself

```sh
npx skillunit check --dry-run   # no key: runs proof and lists questions
npx skillunit check             # asks the decision model
```

The first command runs **Proof** (compiles your skill from passing unit tests and verifies there is no drift) with no API key. The second also runs **Test**, which needs a [decision model](configuration.md#decision-models) and its API key—TypeSafe by default, OpenAI Decisions, Gemini Decisions, Cloudflare Workers AI (Clef), or a custom adapter.

## Setting up by hand

Already have a README or skill? [Generate one block](proof.md#update-one-block) and keep the rest of the document as it is.

To configure a project yourself without an agent:

```sh
npm install --save-dev skillunit
npx skillunit init skills/my-skill
```

`init` writes `skillunit.yaml`. Proof builds the skill from the files and units your tests declare: declare each file with `setup()` and each unit with `unit()`, from the entry of your [runner](proof.md#runners), such as `skillunit/vitest`, around the test that checks what it says, or with no body for advice no test can check. Set `proof.run` to the command that type-checks those tests and runs them, build the skill, and commit it:

```yaml
skill: ./skills/my-skill
proof:
  run: "npx tsc --noEmit && npx vitest run skill.test"   # the type-check, then the test files that declare the skill: *.skill.test.ts
```

```sh
npx skillunit proof --write
```

The questions for the decision model go with their unit, in its `ask`, and a question about the prose of a file goes in `ask()`. Then run both layers:

```sh
npx skillunit check --dry-run   # needs no key
npx skillunit check
```

## Documentation

- [Writing the tests of a skill](style-guide.md): the list from the code, a unit and its body, a unit with no body and its reason, and when a unit gets a question.
- [The kinds of unit](units.md): a fact, a rule and a decision, each with what it is for, its keys, a test that declares one and the Markdown it becomes.
- [Proof](proof.md): the files of the skill declared with `setup()`, units declared in the project's tests with `unit()`, the runners it works with, the units no test proves, names from the code with `key()` and `exportNames()`, which tests `proof.run` runs, the JSON a test in another language writes, and what proof does not do.
- [Questions](questions.md): when to ask, where the questions for the decision model go, their fields, `with`, how to write one, and how to fix a skill when an agent got something wrong.
- [Configuration](configuration.md): every key of `skillunit.yaml`, where the API key is read from, and the decision models.
- [Command line](cli.md): commands, options, reporters, exit codes, dry runs and borderline verdicts.
- [CI](ci.md): the GitHub Actions workflow, pull requests from forks, and what a run costs.

[tinyfetch](https://github.com/Elecash/skillunit/tree/main/apps/tinyfetch) is a complete example: a small library, its skill, and the tests that declare its units and their questions.
