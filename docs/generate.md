# Generate Files & Hybrid Reference Docs (`setup`)

Use `setup()` when an entire Markdown file should come from passing tests, either as a standalone companion reference file (such as `references/api.md`) linked from a hand-written `AGENTS.md` or `SKILL.md`, or as a full generated skill folder.

Every generated file starts with `<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->` under its optional YAML frontmatter, and every line traces back to the test that produced it.

## Hybrid mode: standalone `setup()` alongside `target`

In a hybrid project, keep your main `AGENTS.md` or `SKILL.md` hand-written (protected with `target` units) and generate complete API tables or reference files next to it with `setup()`:

```ts
// src/skill/api-ref.test.ts
import { setup, unit } from 'skillunit/vitest';
import { expect } from 'vitest';
import { PUBLIC_EXPORTS } from '../sdk.js';

setup('api-ref', {
  file: 'references/api.md',
  title: 'Acme SDK API Reference',
  description: 'Generated from public exports.',
});

unit('exported-symbols', { when: 'importing from acme-sdk.' }, (u) => {
  expect(PUBLIC_EXPORTS.length).toBeGreaterThan(0);
  u.table({
    headers: ['Export', 'Kind'],
    rows: PUBLIC_EXPORTS.map(([name, kind]) => [`\`${name}\``, kind]),
  });
});
```

Standalone generated files in hybrid projects do not need a generated `SKILL.md` index or a `when` property. Every `unit()` declared after `setup()` in the same test file belongs to that generated file in declaration order.

When you later delete a `setup()` declaration in a hybrid project (even if it was the last `setup()` in the repository), `skillunit check` still flags the leftover generated file (identified by its `Built by SkillUnit` banner) as an orphaned `extra` file and blocks `--write` until resolved. This scan covers visible folders as well as `.agents/skills/` and `.claude/skills/` beneath eligible directories, while ignoring hand-written Markdown, sibling files or caches inside `.agents/` and `.claude/`, unrelated hidden directories, symlinks, build or vendor folders, nested Git repositories or worktrees, nested `skillunit.yaml` projects, and nested independently generated `SKILL.md` skills. When a nested directory (including a nested Git repo or worktree such as `tools/`) contains a regular `skillunit.yaml`, its resolved `skill:` destination (for example `../.agents/skills/external`) is excluded only when it is a strict descendant of the active scan root, so ancestor or invalid nested configs cannot suppress outer orphan checks. Conversely, removing the last `target` unit keeps standalone `setup()` ownership scoped to generated banners rather than claiming the whole repository. Orphan detection is read-only and never deletes files; verify whether another project owns the file (for instance by running `npx skillunit check` inside `tools/`), then either restore the `setup()` declaration or manually remove a confirmed obsolete file to unblock the batch.

## Full generated skills (`SKILL.md` + `## Where to look`)

To generate an entire skill folder from scratch, declare `SKILL.md` with `frontmatter`:

```ts
setup('tinyfetch', {
  file: 'SKILL.md',
  title: 'tinyfetch',
  description: 'A small HTTP client for JSON APIs.',
  frontmatter: {
    name: 'tinyfetch',
    description: 'Make HTTP requests to JSON APIs with tinyfetch.',
  },
});
```

Every additional `setup()` file in a full skill provides a one-line `when` description. SkillUnit builds the `## Where to look` routing table in `SKILL.md`, sorted by file path:

```ts
setup('retries', {
  file: 'features/retries.md',
  title: 'tinyfetch retries',
  when: 'Send a failed request again with `retry`',
  description: 'Which failed requests `retry` repeats and how long `retryDelay` waits.',
});
```

### Nested indexes (`index`)

For large skills with dozens of components or endpoints, pass `index: 'references/widgets.md'` on leaf files so they appear in a sub-index's `## Where to look` table instead of crowding root `SKILL.md`. Links are computed relative to the parent index, and SkillUnit rejects undeclared parents or cycles.

## Executable code regions (`#region`)

Wrap executed code inside a test with `#region skill:<id>` and `#endregion`:

```ts
// #region skill:retries
import { tf } from 'tinyfetch';
// #endregion

unit('retry-delay', { when: 'configuring retries.', value: 'wait 300 ms.', values: { ms: 300 } }, async () => {
  // #region skill:retry-delay
  const res = await tf.get('https://api.example.com/users', { retry: 3, retryDelay: 1_000 });
  // #endregion
  expect(res.ok).toBe(true);
});
```

- `skill:<setup-id>` renders under the file's description.
- `skill:<unit-id>` renders as the example of a rule or fact.
- `skill:<unit-id>.<path>` renders as the example of a specific decision path.
- The fence language comes from the test file extension (`.ts`, `.js`, `.py`, etc.).

## Names from the code (`key`, `exportNames`, `code`, `and`, `or`)

Import formatting helpers from your runner entry (`skillunit/vitest`, etc.) or `skillunit/unit`:

- `key<Type>('prop')`: returns `'prop'` at runtime while TypeScript checks that `'prop'` is a real key of `Type`. Renaming the property breaks type-checking.
- `exportNames(url)`: reads the static exports of a local TypeScript file (`import { exportNames } from 'skillunit/typescript'`).
- `code(items)`: wraps each item in backticks (`['a', 'b']` → `` ['`a`', '`b`'] ``).
- `and(items)` / `or(items)`: joins English lists (`['a', 'b', 'c']` → `'a, b and c'`).

## Deterministic MCP server inspection (`skillunit/inspect-mcp`)

If your project ships a local stdio MCP server, import `inspectMcp` from `skillunit/inspect-mcp` inside a unit test to connect to the server, fetch its live `tools/list`, `resources/list`, and `prompts/list`, and sync or verify your skill documentation:

```ts
import { unit } from 'skillunit/vitest';
import { inspectMcp } from 'skillunit/inspect-mcp';
import { expect } from 'vitest';

unit('mcp-tools', { target: './SKILL.md#tools' }, async (u) => {
  const { tools } = await inspectMcp({
    command: process.execPath,
    args: ['dist/mcp-server.js'],
  });
  expect(tools.length).toBeGreaterThan(0);
  u.list(tools.map((t) => `\`${t.name}\`: ${t.description ?? ''}`.trim()));
});
```

`inspectMcp()` never calls any tool. It reads declared server capabilities and closes the child process.

## The JSON contract

Tests in Python, Go, Rust, or any other language can drive SkillUnit by writing one JSON file per unit or `setup()` declaration (`*.json`) into the configured `units` directory (default: `./tmp/skill-units`). The contract is at version 3 (deterministic version 2 records without removed `ask` fields remain readable).

A `setup()` file record:

```json
{
  "skillunit": 3,
  "status": "passed",
  "kind": "file",
  "id": "timeouts",
  "file": "tests/test_timeouts.py",
  "line": 12,
  "test": "test_timeouts.py::test_setup",
  "skillFile": "features/timeouts.md",
  "title": "tinyfetch timeouts",
  "description": "How long `timeout` lets a request wait.",
  "when": "Time out a request with `timeout`"
}
```

A unit record (for `setup()` files include `setup` and `order`; for targeted existing Markdown include `"target": "AGENTS.md#retries"` and omit `setup` and `order`):

```json
{
  "skillunit": 3,
  "status": "passed",
  "id": "default-timeout",
  "kind": "fact",
  "file": "tests/test_timeouts.py",
  "line": 20,
  "test": "test_timeouts.py::test_default_timeout",
  "setup": "timeouts",
  "order": 0,
  "when": "a request sets no `timeout`.",
  "value": "the request waits 10 seconds by default.",
  "values": { "seconds": 10 },
  "examples": []
}
```

A failed test writes `"status": "failed"` and `"error": "<message>"`. Write a placeholder failed record when the test starts, replace it when the test finishes, and remove it if the test is skipped so crashes or timeouts report as failures rather than missing tests.

### Python (`pytest`) starting point

SkillUnit ships no Python package; drop this fixture into `conftest.py` to emit valid records from `pytest`:

```python
import hashlib, json, pathlib
import pytest

UNITS = pathlib.Path(__file__).parent / "tmp" / "skill-units"
# The file of the skill each test file declares last with `setup`, and the place of its next unit.
CURRENT = {}


@pytest.hookimpl(hookwrapper=True)
def pytest_runtest_makereport(item, call):
    outcome = yield
    report = outcome.get_result()
    if report.when == "call":
        item.skill_report = report


def path(request, id):
    return UNITS / f"{id}.{hashlib.sha1(request.node.nodeid.encode()).hexdigest()[:8]}.json"


def write(request, record):
    UNITS.mkdir(parents=True, exist_ok=True)
    path(request, record["id"]).write_text(json.dumps(record, indent=2))


@pytest.fixture
def setup(request):
    """Declares a file of the skill: the units of the tests after this one in the file belong to it."""

    def declare(id, file, **keys):
        path, line, _ = request.node.location
        CURRENT[path] = {"setup": id, "order": 0}
        write(request, {"skillunit": 3, "status": "passed", "kind": "file", "id": id, "file": path, "line": line + 1, "test": request.node.nodeid, "skillFile": file, **keys})

    return declare


@pytest.fixture
def unit(request):
    """Declares the unit this test proves; call it once, first, with the keys of the contract."""
    spec = {}
    file, line, _ = request.node.location
    record = {"skillunit": 3, "file": file, "line": line + 1, "test": request.node.nodeid}

    def declare(id, **keys):
        if spec:
            raise RuntimeError(f"unit() is called once per test; {spec['id']} is already declared here")
        spec.update(id=id, **keys)
        record["id"] = id
        owner = CURRENT.get(file)
        if owner:
            record.update(setup=owner["setup"], order=owner["order"])
            owner["order"] += 1
        # Replaced when the test ends: a test that does not finish keeps this record.
        write(request, {**record, "status": "failed", "error": "the test did not finish, because it timed out or the run stopped before it ended"})

    yield declare
    if not spec:
        return
    spec.pop("id")
    report = getattr(request.node, "skill_report", None)
    if report is None or report.skipped:
        path(request, record["id"]).unlink(missing_ok=True)
        return
    if report.passed:
        kind = "rule" if "do" in spec else "decision" if "paths" in spec else "fact"
        record.update(status="passed", kind=kind, examples=spec.pop("examples", []), **spec)
    else:
        crash = getattr(report.longrepr, "reprcrash", None)
        record.update(status="failed", error=crash.message if crash else str(report.longrepr))
    write(request, record)
```

In Python tests, use `# #region skill:<id>` and `# #endregion` for code examples.
