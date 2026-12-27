<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->

# SkillUnit — setting up a project

Zero-config runner adoption and optional `skillunit.yaml` settings for batch checks and generated files.

## Rules

### fact: init

When: the project has no `skillunit.yaml` yet.

Value: `skillunit init <skill folder>` writes `skillunit.yaml` in the current folder, with `skill` set to that folder. It refuses when the file is there already, and it writes no `SKILL.md`: the first `check --write` builds it. In a folder with a `tsconfig.json`, the `run` it suggests type-checks first: `npx tsc --noEmit && npx vitest run skill.test`. It reads the `devDependencies` of `package.json`: for the one runner with an entry it finds there, it prints the import of that entry and sets `run` for that runner; with none or several, it prints the address of the list of entries. In a folder with no `package.json`, it also points at the JSON contract, which a test in another language writes.

### rule: zero-config-target-tests

When: verifying, syncing, or generating sections in an existing Markdown file inside a Node test runner (Vitest, `node:test`, Jest, Bun, Mocha, Jasmine, Playwright) without `setup()`.

Do: import `unit` from the runner entry (for example `skillunit/vitest`, `skillunit/node-test`, `skillunit/jest`, or `skillunit/bun`) directly inside a normal test file with heading targets (`target: "AGENTS.md#section"`): no `skillunit.yaml`, no separate runner config, and no cache files are needed. Running the tests fails on drift, and `vitest run -u`, `jest -u`, `node --test --test-update-snapshots`, or `SKILLUNIT_WRITE=1` updates `u.syncCodeBlock()`, `u.syncRegion()`, `u.syncTable()`, `u.syncList()`, `u.syncMatch()`, and write-always section bodies in place.

Even when: the repository has no `skillunit.yaml` yet: add `skillunit.yaml` only when you want whole-file `setup()` generation, cross-file `skillunit check --dry-run` / `--write` batches, or formatting.

### rule: isolate-skill-tests

When: adding `skillunit.yaml` (`setup()` or `skillunit check`) to a repository that already has a default unit-test suite.

Do: keep SkillUnit config-driven test files outside the default test runner glob (for example, exclude `**/*.skill.test.*` in `vitest.config.ts` or place them under a dedicated `vitest.skill.config.ts` / `tests/skill/` folder) and run them from `run` in `skillunit.yaml` (optionally setting `units: ./node_modules/.cache/skillunit` so `.gitignore` stays untouched).

Even when: the repository already uses Vitest: keeping `setup()` skill builds opt-in lets maintainers run `skillunit check` independently without coupling everyday unit tests to whole-skill generation.

### fact: settings-keys

When: the code writes or reads `skillunit.yaml`.

Value: `skillunit.yaml` takes `skill`, `run`, `units` and `format`, and refuses any other key. Each path in it starts from the folder of the file. With no settings file, the skill is the current folder.

```yaml
skill: ./skills/my-skill
run: "npx vitest run skill.test"
```

### fact: check-settings

When: the settings configure `run`, `units`, or `format`.

Value: `run` is the command that runs the tests through the shell from the folder of `skillunit.yaml`. `units` is where tests leave their JSON records (`./tmp/skill-units` by default). `format` is a command with `{file}`, run once on fully generated `setup()` Markdown files.

### fact: run-must-pass

When: `run` runs tests that fail.

Value: the check fails when `run` exits with anything but 0, even when its tests left every record the build needs.
