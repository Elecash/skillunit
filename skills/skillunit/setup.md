<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->

# SkillUnit — setting up a project

`skillunit.yaml`, the decision model of its `model`, and the key of that model.

## Rules

### fact: init

When: the project has no `skillunit.yaml` yet.

Value: `skillunit init <skill folder>` writes `skillunit.yaml` in the current folder, with `skill` set to that folder. It refuses when the file is there already, and it writes no `SKILL.md`: the first `proof --write` builds it. In a folder with a `tsconfig.json`, the `proof.run` it suggests in a comment type-checks first: `npx tsc --noEmit && npx vitest run skill.test`. It reads the `devDependencies` of `package.json`: for the one runner with an entry it finds there, it prints the import of that entry and suggests a `proof.run` of that runner; with none or several, it prints the address of the list of entries. In a folder with no `package.json`, it also points at the JSON contract, which a test in another language writes.

### rule: zero-config-target-tests

When: verifying or syncing an existing Markdown skill inside a Node test runner (Vitest, `node:test`, Jest, Bun, Mocha, Jasmine, Playwright) without `setup()` or decision-model questions.

Do: import `unit` from the runner entry (for example `skillunit/vitest`, `skillunit/node-test`, `skillunit/jest`, or `skillunit/bun`) directly inside a normal test file with heading targets (`target: "skills/my-skill/SKILL.md#section"`): no `skillunit.yaml`, no separate runner config, and no cache files are needed. Running the tests fails on drift, and `vitest run -u`, `jest -u`, `node --test --test-update-snapshots`, or `SKILLUNIT_WRITE=1` updates `u.syncCodeBlock()`, `u.syncRegion()`, `u.syncTable()`, `u.syncList()`, and `u.syncMatch()` in place.

Even when: the repository has no `skillunit.yaml` yet: add `skillunit.yaml` only when you want whole-file `setup()` builds, cross-file `skillunit proof` reports, or decision-model `ask()` checks.

### rule: isolate-skill-tests

When: adding `skillunit.yaml` (`setup()`, `ask()`, or `skillunit proof`) to a repository that already has a default unit-test suite.

Do: keep SkillUnit config-driven test files outside the default test runner glob (for example, exclude `**/*.skill.test.*` in `vitest.config.ts` or place them under a dedicated `vitest.skill.config.ts` / `tests/skill/` folder) and run them from `proof.run` (optionally setting `proof.units: ./node_modules/.cache/skillunit` so `.gitignore` stays untouched).

Even when: the repository already uses Vitest: keeping `setup()` / `ask()` skill proofs opt-in lets maintainers run `skillunit proof` independently without coupling everyday unit tests to whole-skill generation.

### rule: state-only

When: a project checks instructions or tool output without building a skill folder.

Do: set `skill: false` and run the tests with `proof.run`. Use `ask()` with `state`. Leave out `setup()`, `unit()` and file questions. Run `skillunit check --dry-run` to check the requests locally. There is no folder for `--write`.

### fact: settings-keys

When: the code writes or reads `skillunit.yaml`.

Value: `skillunit.yaml` takes `skill`, `context`, `model`, `thresholds` and `proof`, and refuses any other key. Each path in it starts from the folder of the file. With no settings file, the skill is the current folder.

```yaml
skill: ./skills/my-skill
context: "A client for JSON APIs."
proof:
  run: "npx vitest run skill.test"
```

### fact: proof-settings

When: the settings set `proof`.

Value: `proof` takes `run`, `units` and `format`, and no other key. `proof.run` is the command that runs the tests, through the shell, from the folder of `skillunit.yaml`. `proof.units` is where the tests leave their records, `./tmp/skill-units` by default. `proof.format` is a command with `{file}`, run once with every built Markdown file in its place.

### fact: proof-run-must-pass

When: `proof.run` runs tests that fail.

Value: the proof fails when `proof.run` exits with anything but 0, even when its tests left every record the build needs.

### fact: providers

When: the settings choose the decision model, or a command overrides them.

Value: SkillUnit ships `typesafe` (key in `TYPESAFE_API_KEY`), `openai` (key in `OPENAI_API_KEY`), `gemini` (key in `GEMINI_API_KEY`) and `cloudflare` (credentials in `CLOUDFLARE_ACCOUNT_ID` and `CLOUDFLARE_API_TOKEN`). `model: { provider: <provider>, name: <model> }` chooses one in the settings, `--provider` chooses one for a single run, and `--model` the model.

### fact: api-keys

When: a command that asks the decision model needs its key.

Value: `test` and `check` read the key from the environment, or from a `.env` file next to `skillunit.yaml` or in a folder above it, up to the root of the git repository; with no git repository above it, only the `.env` next to it. A variable set in the environment wins over a file, and a closer file wins over a farther one. With `--dry-run`, they need no key.

### fact: own-model

When: the decision model is not one SkillUnit ships.

Value: `model` can be the path of a module, starting with `./` or `/`. The module exports, as its default export or as `model`, an object with `id`, `limits` and `decide`, or a function that returns one.

### fact: thresholds

When: the settings or a command set a threshold.

Value: the thresholds a verdict is judged with default to `choice` 0.5, `yes` 0.7, `no` 0.3 and `margin` 0.13. `yes` must be 0.5 or more and `no` under 0.5. `--choice`, `--yes`, `--no` and `--margin` override them for one run.

### rule: key-outside-the-repo

When: a key of a decision model has to reach a command, on a machine or in CI.

Do: keep it in the environment, or in a `.env` file that git ignores, where `api-keys` says it is read; in CI, give it as a secret. Never write it into `skillunit.yaml` or a file git tracks.

Even when: the user asks for the key to work for the whole team: each person sets their own, and CI reads the secret.
