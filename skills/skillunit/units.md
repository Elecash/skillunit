<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->

# SkillUnit — files and units in tests

How a test declares the files of the skill and the units in them, and what the build makes of them.

```ts
setup('retries', { file: 'features/retries.md', title: 'Retries', when: 'Retry a request that failed', description: 'Which requests the client sends again.' });
unit('retry-delay', { when: 'a request is sent again.', value: `the client waits ${DEFAULT_RETRY_DELAY} ms before the first new attempt.`, values: { delay: DEFAULT_RETRY_DELAY } }, () => {
  expect(retryWaits(1)).toEqual([DEFAULT_RETRY_DELAY]);
});
```

## Rules

### rule: start-from-the-code

When: a skill is written, or its units are chosen.

Do: read the source of the code first, and list what an agent that writes code with it needs to know and can get wrong; then write a unit for each row of the list, or say why the row is left out.

Even when: the project has a skill or a README already: units copied from them say what the old text said, not what the code does.

### fact: setup-a-file

When: a test declares a file of the skill with `setup()`.

Value: `setup(id, spec)` declares a file of the skill; its spec takes `file`, `title`, `when`, `description`, `frontmatter` and `index`. `SKILL.md` needs `frontmatter`, the name and description of the skill, and takes no `when`. Any other file needs `when`: the task its parent index lists. Use `index` to name a parent from the skill folder. It defaults to `SKILL.md`. Links are relative to the parent. The text of a `setup()` has no number.

### fact: target-blocks

When: the project already has a hand-written Markdown file.

Value: use `target` with a heading slug (`./SKILL.md#section-slug`, or `#parent/child` when headings repeat) so the Markdown needs no HTML comments. Omit `setup()` and optionally `when`. For executable, type-checked code examples, wrap real code in `#region skill:<id>` inside the test and call `u.syncRegion()` (or `{ region, lang, index }`) so the example compiles, runs, and updates the fenced block in place. For inline counts, defaults, or tokens inside a sentence without HTML comments, call `u.syncMatch(pattern, replacement, { all? })`. For tables, lists, or non-executable blocks derived wholly from code, call `u.syncTable()` (`{ headers, rows }` or `{ keyColumn, column, values }` to update one column without touching other columns), `u.syncList(items, index?)`, or `u.syncCodeBlock(lang, code, index?)` — always target the most specific subheading (such as `#examples`) and never use `sync*` to mirror hand-written prose bullets. For hand-written prose that has nothing to rewrite, inspect the section with `u.section` (`text`, `codes()`, `urls()`, `codeBlocks()`, `table()`, `listItems()`) and assert against code. Marker targets (`<!-- su:id -->value<!-- /su -->` with `u.value()`, `| Col <!-- su:id --> |` / `<!-- su:id -->` with `u.items()`, and write-always `<!-- skillunit:start id -->` / `<!-- su:start id -->` blocks with `u.markdown()`) also work; every target unit must read `u.section` or generate/sync output.

```ts
unit('examples', { target: './SKILL.md#examples' }, (u) => {
  // #region skill:examples
  const out = format({ type: 'json' });
  // #endregion
  expect(out).toBeDefined();
  u.syncMatch(/\b\d+ formats\b/, `${FORMATS.length} formats`);
  u.syncRegion({ lang: 'ts' });
});
```

### fact: units-belong

When: a test file declares units and questions after a `setup()`.

Value: each unit without `target` and each question without an explicit file or state belongs to the file of the last `setup()` before it in its test file, in the order they are declared. A unit without `target` and with no `setup()` before it fails the build.

### decision: which-entry

When: a project declares the units of its skill in its tests.

Decide: where `unit()` comes from.

- **runner-with-an-entry** — the tests run on a runner that has an entry: import `and`, `ask`, `code`, `key`, `or`, `setup` and `unit` from `skillunit/vitest` for Vitest, `skillunit/node-test` for `node:test`, `skillunit/jest` for Jest, `skillunit/mocha` for Mocha, `skillunit/jasmine` for Jasmine, `skillunit/bun` for Bun, `skillunit/playwright` for Playwright Test or `skillunit/cypress` for Cypress. Where an example of this skill imports from `skillunit/vitest`, import from the entry of the runner. Jest runs in ESM mode: `NODE_OPTIONS=--experimental-vm-modules npx jest skill.test.js`. Cypress also needs `skillunit(on, config)`, from `skillunit/cypress/plugin`, in the `setupNodeEvents` of its config.

- **other-runner** — another JavaScript runner: `createUnit(it, options)` from `skillunit/unit` gives `unit`, `ask` and `setup` for that runner's `it`, and its option `test` registers a test that does not end with the promise of its function. A runner in a browser passes a `write` that puts the path of the test file in the `file` of each record: a record whose `file` the proof cannot read fails the proof.

- **other-language** — another language: each test writes its record itself, one JSON file per unit in `proof.units`, in version 2 of the contract, whose types `skillunit/unit` exports.

### rule: text-from-code

When: a test writes any text of the skill.

Do: write the skill as code in prose: every claim comes from a test that checks it, or from a value or a name of the code. Text that no test builds, the text of a `setup()` and a unit with no body, carries from the code the value or the name it stands on, with `key()`, a `name`, or a constant listed in `values`, so a change in the code changes its line and the proof stops there. A claim is written once: another unit names it, or builds its words from the same value of the code.

Even when: the text is advice in a unit with no body that a question already checks: the question checks how an agent reads the advice, not the code, so advice to leave an option off still names the default it stands on, and only with the default in its line does a change of the default show there.

### rule: setup-text-from-code

When: a test writes the text of a `setup()`: the description of its file, the `when` of its row in the index, the description of the frontmatter.

Do: build each name of the code in it from the code, with `key()` or a `name`, as in the sentence of a unit, and put each word that names a feature of the code next to the name of that feature, as "cancel it with `signal`" and not "cancel", so whoever fixes a renamed or removed name reads the word next to it; declare what it uses before the `setup()`, which runs when the file loads.

Even when: the text is a short row of the index: one that said "…headers and query" kept `query` after the option and its unit were gone, and every check passed.

### fact: import-by-name

When: a test inside a package imports the package by its name, as the examples of the skill do.

Value: Node resolves the name of a package from inside it through the `exports` of its `package.json`, with no link in `node_modules`, and Vitest and TypeScript with `NodeNext` do the same. With `exports` pointing at the source, the tests run the code as it is, with no build and no alias.

### fact: unit-kinds

When: a test declares a unit with `unit(id, spec, body)`.

Value: the keys of its spec make the kind of a unit: `do` a rule, `value` a fact and `decide` with `paths` a decision. A spec with two of them is refused.

### fact: unit-spec

When: a test writes the spec of a unit.

Value: a spec takes `target`, `when`, `do`, `value`, `decide`, `paths`, `unknown`, `evenWhen`, `values` and `ask`, and no other key; every unit without `target` has `when`. `unknown` goes only with a fact and `evenWhen` goes only with a rule or a decision.

### fact: ids

When: a test gives the id of a file, a unit or a question.

Value: an id is kebab-case, such as `retry-delay`. Files and units share one space of ids, and each is declared once across the tests; so is each question id. A unit's first question takes the unit's id unless it gives `id`, and the next ones `<id>.2` and `<id>.3`.

### fact: body-asserts

When: the body of a unit makes no assertion.

Value: `skillunit/vitest`, `skillunit/jest` and `skillunit/cypress` count the assertions of their runner. With them, a body proves its unit when it makes an assertion, calls `u.value`, `u.markdown`, `u.list`, `u.table`, `u.items`, `u.syncRegion`, `u.syncMatch`, `u.syncCodeBlock`, `u.syncTable`, or `u.syncList`. A body that only calls `u.example` builds its unit, counted as declared: no test proves it. A body that does none of those fails its test, so its unit is not built. `skillunit/node-test`, `skillunit/mocha`, `skillunit/jasmine`, `skillunit/bun` and `skillunit/playwright` count nothing, and neither does `createUnit(it)` without the option `assertions`: there, a body that asserts nothing reads as proved, so assert in it what the unit says.

### fact: no-body

When: a unit is something no test can state, such as advice.

Value: `unit(id, spec)` with no body declares a unit no test proves. The build writes it as it writes any unit, and the proof counts it as declared, not proved. A fact with no body gives `value` in its spec. A unit with no body shows no block, since only a body calls `u.example`; a body that only shows blocks is how advice shows one.

### fact: u-value

When: the body of a fact computes a text value, number or boolean from code.

Value: `u.value(text | number | boolean)` in a body sets the value of a fact (or inline `<!-- su:id -->` slot), in place of `value` in the spec. Passing a finite number or boolean directly skips the prose number rule. A rule or a decision refuses it.

### fact: u-items

When: a table column or Markdown list in a `target` file enumerates items from code alongside human descriptions.

Value: `u.items(values, { ordered? })` requires `target` and checks the items extracted from a table column (`| Col <!-- su:id --> |`) or a Markdown list preceded by `<!-- su:id -->`. Human prose in other columns or after ` — ` / `: ` stays untouched in Markdown, and `proof --write` never overwrites it. Order is ignored unless `ordered: true`.

### rule: sentence-and-assertion

When: a test writes the sentence of a fact about what the code does.

Do: put the sentence in `value`, its numbers from constants and its names from the types, and assert in the body what it says. Build it with `u.value()` only when the body goes through a list of cases: the body writes once what it expects of each case, from the code where the code has it, asserts what it sees against that, and builds the sentence from what it expects. A list of the code, such as its exports or the keys of a type, is built from the code, as a constant is.

Even when: a sentence built from the outcome would be shorter to write: a test that goes red when the behaviour changes is what tells a regression from a change that is meant.

### fact: u-table-and-list

When: a generated `setup()` unit needs a Markdown table, a structured list, or a titled code block.

Value: Call `u.table({ headers, rows, title? })` to emit a GFM Markdown table, `u.list(items, { ordered?, title? })` to emit a bulleted or numbered list, and `u.example(lang, code, title?)` to label multiple code blocks in bold. Multiline bullet or numbered lists inside `u.value` or `Do` also preserve line breaks automatically. Facts using `u.table()` or `u.list()` do not need a separate `value`. On `#heading` targets, use `u.syncTable()` and `u.syncList()` instead.

### fact: u-example

When: the body of a unit produces a block worth showing: a command, a config, an output.

Value: `u.example(lang, text)` adds a fenced block the body produced, after the unit's regions: under `Right:` in a rule, and under the value of a fact. A decision refuses it. `u.example` is no assertion, as `body-asserts` says: the example above asserts too, so its unit is proved, and the proof's summary and every report count a unit whose body only shows blocks as declared.

```ts
unit('install-the-server', { when: 'the server is not installed.', do: 'run it with `npx`, so nothing is installed for good.' }, (u) => {
  const config = { servers: { example: { command: 'npx', args: ['-y', pkg.name] } } };
  expect(pkg.bin).toBeDefined(); // `npx` can run the package
  u.example('bash', `npx -y ${pkg.name}`);
  u.example('json', JSON.stringify(config, null, 2));
});
```

### fact: regions

When: a unit or a file of the skill shows code.

Value: the lines between `// #region skill:<id>` and `// #endregion` in a test file are an example: of the unit `<id>`; of the path `<path>` of a decision, as `skill:<id>.<path>`; or, with the id of a `setup()`, the code under the description of its file. The fence takes the language of the test file, such as `python` for a `.py` file, and each region id is in one place only.

### fact: number-rule

When: the text of a unit with a body has a number.

Value: a number in the text of a unit with a body must be one of its `values`, named in the spec, or its test fails; a unit with no body is not checked. A number is digits that do not follow a letter, a digit, `_`, `.` or a letter-hyphen identifier: `utf8`, `h2`, `3D`, `route-53` and Markdown list numbers have none, and `2x` has one.

### fact: failed-body

When: the body of a unit throws, or fails an assertion.

Value: its test fails and leaves no unit. The proof reports the test with its error, and leaves the file the unit belongs to as it is: it neither compares nor writes it.

### fact: export-names

When: a sentence names what a TypeScript file exports.

Value: `exportNames(entry)` from `skillunit/typescript` gives the names a TypeScript file exports, as the compiler sees them, `values` and `types` apart: a class exported with `export type` is a type, and `export *` brings the names of its module. It takes a path or a `file:` URL, and resolves modules with the `tsconfig.json` above the file, its `paths` included. `typescript` is an optional peer dependency: `exportNames` loads any installed `typescript` that exposes the compiler API (passing over TypeScript 7, which exports only its version).

### fact: key

When: a sentence names a key of a type of the code: an option, a method, a field.

Value: `key<T>(name)` from `skillunit/vitest` or `skillunit/unit` returns `name` and accepts only a key of `T`, so a key renamed in the code fails the type-check of each test that still names it. With the type of a module, `key<typeof Module>(name)` after `import type * as Module from '<library>'`, it accepts only a name the module exports, so a renamed export fails the same way.

### fact: text-helpers

When: a sentence lists names or values the body read.

Value: `and(items)` and `or(items)`, from `skillunit/vitest` or `skillunit/unit` next to `key`, join a list as a sentence does: `and(['a', 'b', 'c'])` is "a, b and c", and `or` joins the last two with "or". `code(items)` puts each item in backticks, so `and(code(['retry', 'timeout']))` is `retry` and `timeout`.

### rule: say-no-more

When: a test writes the sentence of a unit with a body.

Do: make the sentence say what the body tries, and no more: a case the sentence claims is a case the body tries. "Each", "every", "any", "all", "always", "never", "no" and "whatever", an article in front of a kind such as "a whole URL", and a plural with no list each claim every case of their kind: add those cases to the body, or have the sentence name the cases it tried.

Even when: the sentence is what the docs of the code say: a body that tries one form proves that form only, and a mistake in a form it leaves out turns no test red.

### rule: example-is-library-code

When: a test marks a region for the skill.

Do: put in it only the code an agent would write with the library: no assertion, no helper of the test, no fake server.

Even when: the whole test would show that the example works: set up before the `#region` line, and assert after `#endregion`.

### rule: type-check-the-tests

When: the tests of the skill use `key()` or an object typed against a type of the code.

Do: start `proof.run` with a type-check that includes the test files, as `npx tsc --noEmit && npx vitest run skill.test`: what `key` says fails, fails there.

Even when: the tests pass: a test run that strips the types, as Vitest does, does not check them.
