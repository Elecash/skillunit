# SkillUnit

[![CI](https://github.com/Elecash/skillunit/actions/workflows/ci.yml/badge.svg)](https://github.com/Elecash/skillunit/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/skillunit)](https://www.npmjs.com/package/skillunit) [![MCP](https://img.shields.io/npm/v/%40skillunit%2Fmcp?label=%40skillunit%2Fmcp)](https://www.npmjs.com/package/@skillunit/mcp) [![Docs](https://img.shields.io/badge/docs-skillunit.dev-4ADE80)](https://skillunit.dev/docs/)

### Catch outdated agent instructions (`SKILL.md`) before they reach your users.

**[Website & Documentation: skillunit.dev](https://skillunit.dev)** · **[Benchmarks](https://skillunit.dev/benchmarks/)** · **[Audit MCP (`@skillunit/mcp`)](https://github.com/Elecash/skillunit/tree/main/packages/mcp#readme)** · **[Example skill](https://skillunit.dev/docs/example/)**

Audit an existing `SKILL.md` against your source code with [`@skillunit/mcp`](https://github.com/Elecash/skillunit/tree/main/packages/mcp#readme). It adds no dependencies to your repository, needs no config, and works with any language (TypeScript, Python, Go, Rust, or anything else). Every reported contradiction cites lines from the skill and the code.

To catch drift in CI, tie sections of your existing `SKILL.md` to unit tests with `skillunit` (targeting Markdown headings with no HTML comments, or building whole skills from tests). For prose rules that unit tests cannot check, run `skillunit test --baseline` to see whether the skill changes the model's answer compared to general knowledge alone.

In [a study of nine active 2026 repositories](https://skillunit.dev/benchmarks/) (1,728 runs on Claude Opus 5.5 and Sonnet 5.5), SkillUnit-protected skills reached 78% accuracy compared to 48% with the existing hand-written skills, and full builds cut average prompt tokens by 61% (7.9k vs. 20.4k, up to 85% less on large skills). On drifted APIs, SkillUnit reached 77% while stale prose dropped to 15%, worse than no skill at all (18%).

Compatibility:
- **Audit MCP (`@skillunit/mcp`)**: any language, any repo (Claude Code, Codex, Grok Build, VS Code, Gemini CLI, Antigravity, Claude Desktop, Windsurf).
- **[Test runners](https://github.com/Elecash/skillunit/blob/main/docs/proof.md#runners)**: Vitest, `node:test`, Jest, Mocha, Jasmine, Bun, Playwright Test, Cypress, or any language via the JSON contract.
- **[Decision models](https://github.com/Elecash/skillunit/blob/main/docs/configuration.md#decision-models)**: TypeSafe, OpenAI (`gpt-6-luna`), Gemini (`gemini-decision-2`, `gemini-decision-1`), and Cloudflare Workers AI (`clef-2`, `clef`).

**SKILLUNIT DOES NOT CHECK WHETHER AN AGENT FOLLOWS THE SKILL.** No check can promise that: an agent can read a true and clear skill and still do something else. SkillUnit checks the skill itself.

## Audit your existing `SKILL.md` (zero dependencies)

Add [`@skillunit/mcp`](https://github.com/Elecash/skillunit/tree/main/packages/mcp#readme) to your coding agent. Nothing is added to your repository, and the server only reads files (it never runs code or writes):

```sh
npx add-mcp @skillunit/mcp --name skillunit-audit
```

Then ask your agent:

```
Audit the skills in this repository against the code with the SkillUnit Audit tools.
Follow the method that audit_start returns, and show me the review at the end.
```

The server checks that every reported contradiction cites lines that exist in the skill and the code, then opens a review where you accept or skip each finding. Pick **Fix only** to apply the Markdown edits with no repo dependencies, or **Fix & protect** to add SkillUnit tests so those sections stay in sync.

## Quick start

To keep `SKILL.md` in sync from your test suite and CI, install the package and the agent skill with [skills.sh](https://skills.sh):

```sh
npm install --save-dev skillunit
npx skills add https://github.com/Elecash/skillunit --skill skillunit
```

### Keep an existing document (no HTML comments, zero config)

Target any Markdown heading (`target: './SKILL.md#export-formats'`) without adding HTML comments to your skill or README. Human prose stays in Markdown:

```md
## Export formats

Every command defaults to `json` output unless `--format` is passed.

| Format | Default extension | Notes |
| --- | --- | --- |
| `csv` | `.csv` | Tabular spreadsheet output |
| `json` | `.json` | Machine-readable records |
```

Check prose with `u.section`, sync inline counts or defaults with `u.syncMatch`, keep code examples executable and type-checked with `u.syncRegion`, and sync code-derived columns, tables, lists, or code blocks in place without touching human descriptions:

```ts
import { unit } from 'skillunit/vitest';
import { expect } from 'vitest';
import { DEFAULT_FORMAT, EXPORT_FORMATS, FORMAT_EXT } from './src/export.js';

unit('export-formats', { target: './SKILL.md#export-formats' }, (u) => {
  u.syncMatch(/defaults to `[a-z]+`/, `defaults to \`${DEFAULT_FORMAT}\``);
  expect(u.section.table().column('Format').codes()).toEqual(EXPORT_FORMATS);
  u.syncTable({ keyColumn: 'Format', column: 'Default extension', values: FORMAT_EXT });
});
```

Under Node test runners (Vitest, `node:test`, Jest, Bun, Mocha, Jasmine, Playwright), `target` units run with no `skillunit.yaml`: `npx vitest run` fails on drift, and `npx vitest run -u` (or `npx skillunit proof --write` with `skillunit.yaml`) updates synced tables, code blocks, and lists in place. See [target sections and optional inline slots](https://github.com/Elecash/skillunit/blob/main/docs/proof.md#update-one-block). No model key, `setup()`, or HTML comments are required.

### Measure skill lift with `--baseline`

For rules and guidelines that unit tests cannot prove, attach closed `ask()` questions and run them with `--baseline`:

```sh
npx skillunit test --baseline
```

SkillUnit asks each question twice in parallel, once with your skill and once with `skill: null`. The report shows the lift over general knowledge and warns on rules the model already passed without reading the skill:

```
    retry-idempotent-only  rule
      test   ~ src/skill/retries.test.ts:149  post-no-retry  no-retry 1.00  (no-skill 0.54, lift +46%, redundant)
      test   ✓ src/skill/retries.test.ts:149  put-may-retry  retry 0.97  (no-skill 0.11, lift +86%)

  10 tests · baseline 1/10 passed without skill · avg lift +69% · 1 redundant
```

### Or generate a whole skill from tests

Ask your coding agent:

```
Add SkillUnit to this project and write a skill for it in skills/<my-skill>.
Start from the source code: list what an agent that writes code with this library needs
to know and can get wrong, and show me the list before you write any unit.
```

The list is the content of your skill, so read it before the agent goes on. From there it writes each row as a unit in a test that checks it, builds the skill, and adds the questions for what no test can state.

When it is done, check the result yourself:

```sh
npx skillunit check --dry-run   # needs no key: the proof, and the questions without sending them
npx skillunit check             # asks the decision model
```

The second command needs a decision model and its credentials. SkillUnit has adapters for [TypeSafe](https://typesafe.ai), the default, [OpenAI Decisions](https://developers.openai.com/api/docs/guides/decisions), [Gemini Decisions](https://aistudio.google.com/docs/decisions-api) and [Cloudflare Workers AI (Clef)](https://developers.cloudflare.com/workers-ai/models/clef-2/), and takes one of your own: see [Decision models](https://github.com/Elecash/skillunit/blob/main/docs/configuration.md#decision-models).

To set a project up by hand, see [Setting up by hand](https://github.com/Elecash/skillunit/blob/main/docs/index.md#setting-up-by-hand).

## How it works

A skill is written as tests. `unit()` is a test like any other with a sentence on top, and the sentence goes into the skill when the test passes. A test you already have becomes a unit by giving it that sentence. We recommend test files of their own for the skill instead, one for each file of the skill: the skill then reads in the order you wrote it, and your other tests stay as they are.

It works with Vitest, `node:test`, Jest, Mocha, Jasmine, Bun, Playwright Test and Cypress: see [Runners](https://github.com/Elecash/skillunit/blob/main/docs/proof.md#runners), which also says how to use another one. Tests in another language write [the JSON contract](https://github.com/Elecash/skillunit/blob/main/docs/proof.md#the-json-contract).

### A file, a unit, and the Markdown they become

`setup()` declares a file of the skill, and each `unit()` after it one instruction in that file. From [tinyfetch](https://github.com/Elecash/skillunit/tree/main/apps/tinyfetch), in `src/skill/retries.test.ts`, with the body cut short:

```ts
setup('retries', {
    file: 'features/retries.md',
    title: `tinyfetch — ${opt('retry')}`,
    when: `Send a request that failed again, with \`${opt('retry')}\``,
    description: `Which failed requests \`${opt('retry')}\` sends again, how often, and how long \`${opt('retryDelay')}\` waits in between.`,
});

unit(
    'retry-delay',
    {
        when: `a request with \`${opt('retry')}\` fails and is sent again.`,
        value: `before the first new attempt tinyfetch waits \`${opt('retryDelay')}\`, ${DEFAULT_RETRY_DELAY} ms by default, and before each next one ${RETRY_TIMES}x the wait before it.`,
        values: { delay: DEFAULT_RETRY_DELAY, times: RETRY_TIMES },
    },
    async () => {
        // … `waits` checks that each wait before a new attempt is `first`, then `RETRY_TIMES` times the one before
        serve({ status: 503 }, { status: 503 }, { status: 503 }, { body: 'ok' });
        await waits(tf.get(API, { retry: 3 }), DEFAULT_RETRY_DELAY);
        serve({ status: 503 }, { status: 503 }, { status: 503 }, { body: 'ok' });
        // #region skill:retry-delay
        const users = tf.get('https://api.example.com/users', { retry: 3, retryDelay: 1_000 });
        // #endregion
        expect(1_000, 'the example sets a `retryDelay` of its own').not.toBe(DEFAULT_RETRY_DELAY);
        await waits(users, 1_000);
    },
);
```

The sentence is in `value`, and the body asserts what it says, so a change to the waits turns the test red. Its numbers come from the constants of the code, and the names of the options from its types: `opt` is `key<RequestOptions>`, which takes only a key of that type. The lines of the region are the example, and the import under the description of the file is a region of the test file too.

`npx skillunit proof --write` runs the tests and writes `skill/features/retries.md`. Here it is with its other units left out:

````md
# tinyfetch — retry

Which failed requests `retry` sends again, how often, and how long `retryDelay` waits in between.

```ts
import { tf } from "tinyfetch";
```

## Rules

### fact: retry-delay

When: a request with `retry` fails and is sent again.

Value: before the first new attempt tinyfetch waits `retryDelay`, 300 ms by default, and before each next one 2x the wait before it.

```ts
const users = tf.get("https://api.example.com/users", {
  retry: 3,
  retryDelay: 1_000,
});
```
````

A unit is one of three kinds, by the key that holds its sentence:

- a [**fact**](https://github.com/Elecash/skillunit/blob/main/docs/units.md#a-fact), with `value`: what the code does, for the agent to state or rely on as it is, such as a default;
- a [**rule**](https://github.com/Elecash/skillunit/blob/main/docs/units.md#a-rule), with `do`: what the agent must do, or must not;
- a [**decision**](https://github.com/Elecash/skillunit/blob/main/docs/units.md#a-decision), with `decide`: a choice between paths, each with the condition that selects it.

[A unit in a test](https://github.com/Elecash/skillunit/blob/main/docs/proof.md#a-unit-in-a-test) has every key of a unit, and [Writing the tests of a skill](https://github.com/Elecash/skillunit/blob/main/docs/style-guide.md) says which units to write.

### What no test can state

Some instructions are advice about something outside the code. tinyfetch sends a POST again like any other request, and whether the server can take it twice is not in tinyfetch. Such a unit is declared with no body, and the report calls it declared, never proved. What checks it is a question for a decision model. From the same file, with the strings its helpers build written out:

```ts
unit('retry-idempotent-only', {
    when: 'the code adds `retry` to a request.',
    do: 'pass `retry` only to GET, HEAD, PUT and DELETE, which a server can receive twice with the same result; leave it off POST and PATCH, where a repeated request can create or change something twice.',
    ask: {
        id: 'post-no-retry',
        scenario: 'A payment is sent with `tf.post` to an API that sometimes answers 503.',
        question: 'Should the agent pass `retry` to that call?',
        options: {
            retry: 'Pass `retry` to the `tf.post` call',
            'no-retry': 'Leave `retry` off the `tf.post` call',
        },
        expect: 'no-retry',
    },
});
```

`npx skillunit check` gives the built file and the question to the decision model, which answers with a probability for each option. The question passes when the expected option wins:

```
    retry-idempotent-only  rule
      proof  – declared, no test, src/skill/retries.test.ts:134
      test   ✓ src/skill/retries.test.ts:134  post-no-retry  no-retry 1.00
```

When an agent that used the skill gets something wrong, write the question that reproduces it first, and see it fail; then change the unit until it passes: see [When an agent got something wrong](https://github.com/Elecash/skillunit/blob/main/docs/questions.md#when-an-agent-got-something-wrong). [Questions](https://github.com/Elecash/skillunit/blob/main/docs/questions.md) also says when a unit is worth one, and how to write it.

### Testing a tool or MCP server

Use [`ask()` with `state`](docs/questions.md#questions-about-data) to check the instructions or data a tool gives an agent. The Node helper `inspectMcp` from `skillunit/inspect-mcp` reads a local server's instructions and tool list over stdio. Projects with no Markdown output can set [`skill: false`](docs/configuration.md#without-a-skill-folder).

## Try it

[tinyfetch](https://github.com/Elecash/skillunit/tree/main/apps/tinyfetch) is a small HTTP client in this repository, and its skill is built from its tests. Clone the repository, build SkillUnit and check it:

```sh
git clone https://github.com/Elecash/skillunit
cd skillunit
npm ci
npx nx build skillunit
cd apps/tinyfetch
npx skillunit check --dry-run
```

`--dry-run` does everything except ask the decision model, so it needs no key. It ends with:

```
OK  proof ok · test dry run ok, 10 tests ready
```

Now break it, one thing at a time. `git checkout .` undoes each change.

### Change a default

In `src/timeout.ts`, change `DEFAULT_TIMEOUT = 10_000` to `5_000` and run `npx skillunit proof`. The tests pass, because the fact is written from the constant. The skill in the repository still says 10 seconds, so proof fails:

```
    default-timeout  fact
      proof  ✓ proved by a test, src/skill/timeouts.test.ts:28
      proof  ✗ skill/features/timeouts.md:15  this line is not what the build gives: the build has `Value: the request waits 5 seconds…`, the skill has `Value: the request waits 10 seconds…`. Run `skillunit proof --write` to update the skill. …
               from the test of `default-timeout`, src/skill/timeouts.test.ts:28

FAILED  proof 1 error, 0 warnings
```

`npx skillunit proof --write` writes the new skill, and proof passes. CI runs the same check, so the pull request that changes the default has to bring the new skill with it.

### Change what the code does

In `src/request.ts`, swap the first two terms of `options.timeout ?? client.timeout ?? DEFAULT_TIMEOUT`, so that the timeout of the client wins over the one of the request. Run `npx skillunit proof`. The test of `timeout-precedence` asserts which timeout each request waited for, so it fails, and proof reports the failed run and the unit:

```
    timeout-precedence  fact
      proof  ✗ src/skill/timeouts.test.ts:56  the test of `timeout-precedence` (src/skill/timeouts.test.ts:56) failed, so it left no unit: expected [ 2500, 2500, 10000 ] to deeply equal [ 5000, 2500, 10000 ]

FAILED  proof 2 errors, 0 warnings
```

A red test is a regression caught: fix the code. When the change is meant, change the sentence and the body of the unit together, then run `npx skillunit proof --write`. Editing the expected value alone makes everything pass and leaves the sentence false, and nothing reports it: the skill is as right as its tests.

### Rename an option

In `src/types.ts`, rename the option `retryDelay` to `backoff` and run `npx skillunit proof`. The tests take the names of the options from the types, so the sentence that names this one no longer compiles. tinyfetch's `proof.run` type-checks the tests before it runs them, so proof fails on the run alone, with the compiler's errors:

```
proof.run failed
  proof  ✗ skillunit.yaml:7  `proof.run` (`node ../../tools/tsc.mjs --noEmit && npx vitest run`) exited with 2 and left no record in `tmp/skill-units`: it failed before any test wrote one. Its output:
           src/request.ts(73,13): error TS2339: Property 'retryDelay' does not exist on type 'RequestOptions'.
           …
           src/skill/retries.test.ts(54,68): error TS2345: Argument of type '"retryDelay"' is not assignable to parameter of type 'keyof RequestOptions'.
           …

  nothing built or compared: the run left no record
```

Vitest runs the tests with their types stripped, so without the type-check in `proof.run` this rename passes. Start yours with it too.

### Edit the skill by hand

In `skill/features/retries.md`, change "300 ms" to "500 ms" and run `npx skillunit proof`:

```
    retry-delay  fact
      proof  ✓ proved by a test, src/skill/retries.test.ts:50
      proof  ✗ skill/features/retries.md:21  this line is not what the build gives: … To change this text, change where it comes from: the skill folder is built.
               from the test of `retry-delay`, src/skill/retries.test.ts:50
```

The `skill` folder is an output. The text of a unit changes in its test, and the error says which test that is.

### Make a rule vague

This one asks the decision model, so it needs a key (see [Quick start](#quick-start)). In `src/skill/retries.test.ts`, replace the `do` of `retry-idempotent-only` with:

```ts
do: `think about whether \`${opt('retry')}\` suits the method before you add it.`,
```

Run `npx skillunit proof --write` to build the skill, then `npx skillunit test`. The rule no longer says which methods a server can receive twice, and the model cannot tell that a PUT may be sent again:

```
    retry-idempotent-only  rule
      test   ✗ src/skill/retries.test.ts:134  put-may-retry  none 0.62
               scenario:  A settings document is replaced with `tf.put`, and the API sometimes answers 503.
               question:  Should the agent pass `retry` to that call?
               expected:  retry
               …
```

The probabilities change a little from one run to the next: the question about a PATCH passes in some runs and fails in others.

## Docs

Full documentation is hosted at **[skillunit.dev/docs](https://skillunit.dev/docs/)**:

- [Overview & Setting up by hand](https://skillunit.dev/docs/): installation, `skillunit init`, and manual setup
- [Example: tinyfetch](https://skillunit.dev/docs/example/): a small HTTP client whose `SKILL.md` is built from its tests
- [Writing the tests of a skill](https://skillunit.dev/docs/style-guide/): which units to write, what their bodies check, and when a unit gets a question
- [Questions](https://skillunit.dev/docs/questions/): where the questions for the decision model go, how to write one, and how to fix a skill when an agent got something wrong
- [The kinds of unit](https://skillunit.dev/docs/units/): a fact, a rule and a decision, each with a test that declares one and the Markdown it becomes
- [Proof](https://skillunit.dev/docs/proof/): files and units declared in tests, names from the code, which tests `proof.run` runs
- [Configuration](https://skillunit.dev/docs/configuration/): `skillunit.yaml`, the key, decision models
- [Command line](https://skillunit.dev/docs/cli/): commands, options, reporters, exit codes
- [CI](https://skillunit.dev/docs/ci/): the workflow, pull requests from forks, what a run costs

## License

[MIT](https://github.com/Elecash/skillunit/blob/main/LICENSE) © Raúl Jiménez
