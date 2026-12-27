# Units & Authoring Guide

Every SkillUnit test declares a unit with a kebab-case ID (`default-timeout`, `retry-idempotent-only`). Units can verify or sync sections of existing Markdown (`target`) or render structured entries in a generated `setup()` file.

## The three kinds of unit

The keys in the spec determine the unit kind:

| Kind | Spec keys | Use for |
| --- | --- | --- |
| Fact | `value` (or `u.value()`, `u.table()`, `u.list()`, `u.markdown()`, `u.sync*`, `u.section`) + optional `unknown` | Defaults, limits, exports, return shapes, CLI flags |
| Rule | `do` + optional `evenWhen` | Required behaviors, invariants, safety rules |
| Decision | `paths` (`[{ path, when }]`) + optional `decide`, `evenWhen` | Choosing between two or more supported approaches |

### Fact

```ts
unit(
  'default-timeout',
  {
    when: 'a request sets no `timeout`.',
    value: `it waits ${DEFAULT_TIMEOUT / 1000} seconds by default.`,
    values: { seconds: DEFAULT_TIMEOUT / 1000 },
  },
  async () => {
    expect(resolveTimeout()).toBe(DEFAULT_TIMEOUT);
  },
);
```

For dynamically generated tables, lists, or labeled code blocks, call `u.table()`, `u.list()`, or `u.example(lang, code, title?)` inside the body:

```ts
unit('supported-formats', { when: 'choosing an export format.' }, (u) => {
  u.table({
    title: 'Formats',
    headers: ['Format', 'Extension'],
    rows: Object.entries(FORMAT_EXTENSIONS).map(([k, v]) => [`\`${k}\``, `\`${v}\``]),
  });
});
```

### Rule

```ts
unit(
  'retry-idempotent-only',
  {
    when: 'adding `retry` to a request.',
    do: 'pass `retry` only to `GET`, `HEAD`, `PUT`, and `DELETE`.',
    evenWhen: 'the endpoint returns 503 on a `POST`.',
  },
  async () => {
    // Assert that non-idempotent methods are not retried automatically
  },
);
```

### Decision

```ts
unit(
  'pick-a-client',
  {
    when: 'making HTTP requests.',
    decide: 'pick one style based on whether calls share a base URL.',
    paths: [
      { path: 'shared', when: 'several calls share a base URL or headers.' },
      { path: 'direct', when: 'making a single standalone request.' },
    ],
  },
  async () => {
    // #region skill:pick-a-client.shared
    const api = tf.create({ baseUrl: 'https://api.example.com' });
    await api.get('/users');
    // #endregion
    // #region skill:pick-a-client.direct
    await tf.get('https://api.example.com/health');
    // #endregion
    expect(api).toBeDefined();
  },
);
```

## Proved vs. declared units

- **Proved unit:** has a test body that makes an assertion (on runners that count assertions: Vitest, Jest, Cypress) or calls `u.value()`, `u.markdown()`, `u.table()`, `u.list()`, or any `u.sync*` helper.
- **Declared unit (`body: false`):** omit the body (`unit('never-disable-timeout', { when: '...', do: '...' })`) or only call `u.example()`. Use this sparingly for conventions no automated test checks yet; reports separate declared units from proved units so nothing pretends to be tested when it isn't.

## The number rule (`values`)

In any proved unit (one with a body), every literal number appearing in `when`, `do`, `value`, `decide`, `paths`, `unknown`, or `evenWhen` must come from `values` in the spec (or be passed as a numeric scalar to `u.value(300)`):

```ts
// Fails: the number 300 is not listed in `values`
unit('retry-delay', { when: 'retrying.', value: 'waits 300 ms.' }, () => { ... });

// Passes: derived from the code constant and listed in `values`
unit(
  'retry-delay',
  { when: 'retrying.', value: `waits ${DEFAULT_RETRY_DELAY} ms.`, values: { ms: DEFAULT_RETRY_DELAY } },
  () => { ... },
);
```

This keeps magic numbers from being typed into prose by hand instead of imported from code. Identifiers like `utf8`, `h2`, `3D`, `route-53`, and Markdown list numbers (`1.`) are excluded from the number rule.

## Authoring best practices

1. **Derive names and numbers from code:** use `key<T>()`, `exportNames()`, or real imports for symbol names, and source constants for numeric defaults. Keep hand-written prose in Markdown rather than duplicating paragraphs inside a test, and use `u.section` or `u.sync*` for the code-backed facts inside it.
2. **Say no more than the test checks:** words like *"every"*, *"always"*, *"never"*, or broad plurals claim every case of their kind. Either test those cases in the body or narrow the sentence to what the body proves.
3. **Keep `#region` examples clean:** put only code an agent would write with your library inside `#region skill:<id>`, and keep assertions, mocks, and test helpers outside the region.
4. **Type-check before running tests:** prefix `run` in `skillunit.yaml` with `npx tsc --noEmit && ...` so renamed properties caught by `key<T>()` fail right away.
5. **Use independent evals for subjective prose quality:** SkillUnit 1.0 handles deterministic code-to-docs checks and generation. If you want to benchmark how an LLM interprets subjective guidelines or routes between prompts, pair SkillUnit with a dedicated eval tool.
