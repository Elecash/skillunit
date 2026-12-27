# CI & GitHub Actions

SkillUnit 1.0 runs offline with no API keys or model credentials, so every pull request (including fork PRs) runs the same deterministic check.

## Zero-config repos (direct test runner)

If your repository uses `target` units inside your normal test suite (Vitest, Jest, `node:test`, etc.), you do not need a separate CI job. Your existing test workflow fails whenever `AGENTS.md`, `SKILL.md`, or `CLAUDE.md` drifts from the code:

```yaml
# .github/workflows/ci.yml
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npx vitest run
```

When a PR fails due to drift, run `npx vitest run -u` locally and commit the updated Markdown.

## Configured or hybrid repos (`skillunit check`)

When your repository uses `skillunit.yaml` (for hybrid `target` + `setup()` files, standalone generated references, or formatted builds), run `npx skillunit check --reporter github` in CI:

```yaml
# .github/workflows/skillunit.yml
name: SkillUnit

on:
  pull_request:
  push:
    branches: [main]

jobs:
  check:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npx skillunit check --reporter github
```

`--reporter github` emits inline PR annotations (`::error file=...,line=...::`) on the drifted Markdown lines and points to the originating test file and line.

## Reusing an existing test run (`--no-run`)

In a clean CI checkout (with no leftover `tmp/skill-units` directory), any test run in a configured project (`skillunit.yaml` present) emits records for both `target` and `setup()` units. Pass `--no-run` to validate all of them without running the test suite twice:

```yaml
      - run: npm test
      - run: npx skillunit check --no-run --reporter github
```

If your settings file is not named `skillunit.yaml`, point the test run at it with `SKILLUNIT_CONFIG`:

```yaml
      - run: SKILLUNIT_CONFIG=configs/skillunit.yaml npm test
      - run: npx skillunit check --config configs/skillunit.yaml --no-run --reporter github
```

When reusing records locally or on a cached runner, clear `tmp/skill-units` before running tests (or prefer a normal `npx skillunit check`, which clears old records automatically before executing `run` and validates the full batch atomically).

## Previewing diffs in CI logs (`--dry-run`)

To show contributors the unified Markdown patch in CI output without touching files:

```sh
npx skillunit check --dry-run
```

`--dry-run` exits `1` whenever drift exists and prints the unified diff that `npx skillunit check --write` will apply locally.
