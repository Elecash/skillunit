<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->

# SkillUnit — building and checking

What `skillunit check` verifies, the options it takes, and what it reports.

## Rules

### fact: options

When: an agent runs `skillunit check` with options.

Value: `check` takes `--compact`, `--write`, `--dry-run` and `--no-run` and `--config`, `--skill`, `--reporter` and `--json`. `--write` and `--dry-run` cannot be combined. Any unknown or removed option is refused with exit code 2.

### fact: check-compares

When: `check` runs.

Value: without `--write`, `check` compares all owned targets and built files with disk and reports each block that differs or file that is missing. With `--write`, it applies updates to disk instead.

### fact: dry-run

When: `check` runs with `--dry-run`.

Value: with `--dry-run`, `check` prints the exact unified Markdown diff that `--write` would apply without modifying any file, and exits with 1 on drift or 0 when clean.

### fact: stale-unit

When: a test that declares a unit is skipped or deleted.

Value: a unit the skill folder has and no test declares is reported: its test was skipped or deleted, or did not run. `--write` takes it out of the skill only when the check has no other error, such as a failed run.

### fact: failed-run

When: `run` fails, and the run left no record of a unit, a file or a row of the index that the skill has.

Value: the finding on the run comes first, with the end of its output. A unit, a file or a row of the index that the skill has and that run left no record of is reported as such, and points at the run; `--write` takes none of them out until a run passes and the check has no error, and says which files it left as they are.

### fact: run-left-no-record

When: `run` fails before any test writes a record, as when it type-checks the tests first and finds an error.

Value: the finding on the run is the only one. It shows the start of the run's output, up to 30 lines, where a type-check prints its errors; check builds and compares nothing, and `--write` writes nothing.

### fact: unfinished-test

When: the test of a unit does not finish, because it times out or the run stops.

Value: each test writes a failed record when it starts and replaces it when it ends, so a test that does not finish leaves a record whose error is "the test did not finish, because it timed out or the run stopped before it ended". Its unit is reported as a failed test, at the line of the test, and `--write` leaves its file as it is.

### fact: extra-file

When: the skill folder has a file of its own and no unit uses `target`.

Value: a file in the skill folder that no `setup()` declares is reported, whatever its name and wherever it is, in a dot folder or `node_modules` too, and `--write` leaves it there.

### fact: no-run

When: `check` runs with `--no-run`.

Value: with `--no-run`, `check` skips `run` and reads the records already left in `units`.

### fact: skill-copy

When: a command should check another folder than `skill` in the settings, such as a copy.

Value: `--skill <dir>` makes `check` compare targets and generated files against that folder instead of `skill` in `skillunit.yaml`.

### fact: exit-codes

When: a script or CI reads what `skillunit` exited with.

Value: `skillunit` exits with 0 when every check passed; with 1 when a check failed or Markdown drifted; and with 2 when the command or configuration was invalid: an unknown or removed option, a folder that is not there, a removed command or settings that are not valid.

### fact: reporters

When: a person, a script or CI reads what `skillunit` reports.

Value: `--reporter` takes `table`, `json`, `junit` and `github`; `table` is the default. `--json` is `--reporter json`: the whole report as JSON, with its `schema`, 10. `github` prints an annotation at the line of each finding, which GitHub Actions shows on the pull request.

### fact: origin

When: the check reports a line of the skill.

Value: each finding about a line of the skill names the test that declares it: in `origin`, in the JSON report and after the finding in the table.

### rule: when-a-test-fails

When: the test of a unit fails after a change to the code.

Do: find out which moved. When the code changed on purpose, change the sentence and the body to say what the code does now, then `check --write`; when it did not, fix the code. Never change the body only so that it passes.

Even when: the fix in the body is one line: a body that passes and a sentence that is false is the drift the skill is built to catch.
