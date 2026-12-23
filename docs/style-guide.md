# Writing the tests of a skill

A skill that SkillUnit builds comes from tests. Each file of the skill is declared with
`setup()`, each instruction with `unit()`, and each question for the decision model with `ask`.
This guide says what to put in those tests: which units to write, what their bodies check, when
a unit has no body, and when it gets a question. [Proof](proof.md) has the API, and
[Questions](questions.md) has the format of a question.

Each rule here came from writing two skills again from nothing, tinyfetch's and SkillUnit's own.
When a rule says what went wrong without it, that is where it was found.

## The list comes from the code

Before any unit, read the source of the code and list what an agent that writes code with it
needs to know and can get wrong. Each row of the list becomes a unit, or is left out with a
reason: "an agent runs `--help` itself", "the types document it".

Do not start from a skill or a README that is already there. A unit copied from old text says
what the old text said. tinyfetch's old skill said "`baseUrl` is the prefix of every path", and
its test passed, because it tried the one form of slashes that works: with `new URL(path, base)`,
`https://api.example.com/v1` and `/users` give `https://api.example.com/users`.

**Every public name is in a unit or left out on purpose:** exports, methods, options, settings,
commands. Where the code can list them, the sentence is built from the list, so a name added to
the code changes the skill:

- the runtime has the values a module exports: `Object.keys(module)`;
- the compiler has the types too: `exportNames()` from `skillunit/typescript`;
- only the type has the keys of an options type: an object typed against the type does it.

```ts
// A key added to `ClientOptions` fails the type-check of this test until it is described here.
const does: Record<keyof ClientOptions, string> = {
  baseUrl: 'goes before every path that is not a whole URL',
  headers: 'are sent with every request of the client',
  timeout: "is the timeout of a request that sets none of its own",
};
u.value(Object.entries(does).map(([key, what]) => `\`${key}\` ${what}.`).join(' '));
```

## A file of the skill

- **One test file per file of the skill**, with its `setup()` first and its units after it, in
  the order the file shows them. Each unit belongs to the last `setup()` before it in its test
  file, so a second `setup()` in a file takes every unit after it.
- **Name the test files so `proof.run` runs them alone**, such as `*.skill.test.ts` with
  `npx vitest run skill.test`. Every command runs them, and the whole suite is slower.
- **`SKILL.md` is the index.** Its `setup()` has the `frontmatter` and no `when`. The `when` of
  every other file is its row in the table of `SKILL.md`: the task that sends an agent to it.
- **Small files, one task each.** An agent reads only what its task needs, and the decision
  model reads one file per request. When an agent doing one task needs half a file, the file is
  two. When it needs five files for one task, they are one.

## A unit and its body

A unit has a body that asserts what its sentence says. `do` makes a rule, `value` a fact, and
`decide` with `paths` a decision; [Proof](proof.md#a-unit-in-a-test) has every key.

```ts
unit(
  'retry-delay',
  {
    when: `a request with \`${opt('retry')}\` fails and is sent again.`,
    value: `before the first new attempt tinyfetch waits \`${opt('retryDelay')}\`, ${DEFAULT_RETRY_DELAY} ms by default, and before each next one ${RETRY_TIMES}x the wait before it.`,
    values: { delay: DEFAULT_RETRY_DELAY, times: RETRY_TIMES },
  },
  async () => {
    vi.useFakeTimers();
    serve({ status: 503 }, { status: 503 }, { body: 'ok' });
    const pending = tf.get(API, { retry: 2 });
    await vi.advanceTimersByTimeAsync(DEFAULT_RETRY_DELAY);
    expect(calls).toHaveLength(2);
    await vi.advanceTimersByTimeAsync(DEFAULT_RETRY_DELAY * RETRY_TIMES);
    expect(calls).toHaveLength(3);
    expect(await pending).toBe('ok');
  },
);
```

**A sentence says what its body tries, and no more.** The two halves are one rule: the sentence
claims no case the body does not try, and a case the sentence needs is a case the body tries. A
mistake in a case the sentence claims and the body leaves out turns no test red, so the skill is
false with every check green. Look for "each", "every", "any", "all", "always", "never", "no" and
"whatever", for an article in front of a kind ("a whole URL", "an object with a `status`"), and
for a plural with no list: each claims every case of its kind. Either the body tries them, or
the sentence names the cases it tried.

tinyfetch's `timeout-off` said that `timeout: 0` and a negative `timeout` turn the timeout off,
and its body set them on a request only. A client made with `timeout: 0` that fell back to the
default passed every test:

```ts
value: `\`${opt('timeout')}: ${NO_TIMEOUT}\` and a negative \`${opt('timeout')}\` turn the timeout off: …`,
// the body
for (const timeout of [NO_TIMEOUT, -1, -DEFAULT_TIMEOUT]) await waits(() => tf.get(API, { timeout }));
```

The sentence now names where the value is set, and the body tries each place, so that mistake
turns the test red:

```ts
value: `\`${opt('timeout')}: ${NO_TIMEOUT}\` and a negative \`${opt('timeout')}\` turn the timeout off, set on a request or on its client, and on a request they win over the \`${key<ClientOptions>('timeout')}\` of its client: …`,
// the body
for (const timeout of [NO_TIMEOUT, -1, -DEFAULT_TIMEOUT]) {
  await waits(() => tf.get(API, { timeout }));
  await waits(() => tf.create({ timeout }).get(API));
  await waits(() => tf.create({ timeout: 1 }).get(API, { timeout }));
}
```

**A sentence about what the code does is typed in `value`, and the body asserts what it says.**
Its numbers come from constants and its names from the types, as in `retry-delay` above. When the
behaviour changes, the test goes red, and that red test is the signal: it says the code no longer
does what the skill says.

**When a test goes red, fix the code.** If the change is meant, change the sentence and the body
together, then run `skillunit proof --write`. Never edit the assertion alone to make it pass: the
sentence above it stays, and the skill is then false with every check green. The tests are what
SkillUnit builds the skill from, so they have to be right.

**`u.value()` is for a sentence that lists cases, and the body asserts what it expects of each.**
Two lists look alike and are not. A list of the code, such as the exports, the methods of a
client or the keys of a type, comes from `Object.keys`, `exportNames()` or a constant, and is the
code as a constant is. A list of behaviour, such as which failures are retried, is what the code
does in each of several cases, found by running them. Built from what the body saw, it passes
whatever each case does: with timeouts made retryable by mistake, every test of tinyfetch passed,
and the proof showed only a changed line and "Run `skillunit proof --write`", which writes the bug
into the skill. So the body writes once what it expects of each case, from the code where the
code has it, asserts the cases against it, and builds the sentence from what it expects:

```ts
const expected = { 'a network error': true, [`a status of ${RETRIED_STATUS} or above`]: true, 'a timeout': false };
for (const [name, retried] of Object.entries(expected)) expect(seen[name], `whether ${name} is retried`).toBe(retried);
expect(seen).toEqual(expected);
const named = (retried: boolean) => Object.keys(expected).filter((name) => expected[name] === retried);
u.value(`${and(named(true))} are retried; ${and(named(false))} never are.`);
```

With the mistake, the test goes red and its message names the case that changed: "whether a
timeout is retried: expected true to be false". The record of a failed test keeps only the
assertion's message, where an object is cut short, so assert each case with its name before the
whole object. A change that is meant changes `expected`, and the sentence with it.

**An example is a region with code of the library only.** The lines between `#region
skill:<id>` and `#endregion` are copied into the skill as they are. Set up the fake server
before the region, and assert after it:

```ts
serve({ body: { name: 'Ada' } });
// #region skill:await-every-request
const user = await tf.get<{ name: string }>('https://api.example.com/users/1');
console.log(user.name);
// #endregion
expect(log).toHaveBeenCalledWith('Ada');
```

**A block that is not code of the tests comes from the body**, with `u.example(lang, text)`: a
shell command, a JSON config, an output. Build it from values of the code, and assert on them:

```ts
unit('install-the-server', { when: 'the server is not installed.', do: 'run it with `npx`.' }, (u) => {
  const config = { servers: { example: { command: 'npx', args: ['-y', pkg.name] } } };
  expect(pkg.bin).toBeDefined(); // `npx` can run the package
  u.example('bash', `npx -y ${pkg.name}`);
  u.example('json', JSON.stringify(config, null, 2));
});
```

`u.example()` is no assertion. A body that only calls it builds its unit, and the report counts
the unit as declared, not proved.

## No value or name typed twice

**A value.** Every value that defines behaviour has a name in the code: a constant, a property, a
member of an enum. The code uses the name, the assertion uses it, and the sentence is built from
it and lists it in `values`. When the code has the value only as a literal, give it a name before
writing the unit.

tinyfetch's skill once said the wait between retries is "doubled". The code had
`retryDelay * 2 ** n`, the test asserted `2 * DEFAULT_RETRY_DELAY`, and the sentence had the
word: one value, written three times by hand. When the code went to `3 ** n`, the test went red,
someone edited the assertion, and `check` passed with "doubled" still in the skill. With
`RETRY_TIMES` in all three, changing it changes the sentence, and the proof fails until
`skillunit proof --write`.

`unit()` checks the part a tool can see: a number in the text of a unit with a body must be one
of its `values` ([the number rule](proof.md#no-value-typed-twice)). A word such as "doubled" it
cannot see.

**A name.** Where a sentence names something of the code (an option, a method, an export, an
error, a type), the name comes from the code:

| The name of | From | Such as |
| --- | --- | --- |
| a key of a type: an option, a method, a field | `key<T>(name)`, which takes only a key of `T` | `` `${key<RequestOptions>('retry')}` `` |
| a value a module exports, named one by one | `key<typeof module>(name)`, which takes only a name the module exports | `` `${key<typeof Tinyfetch>('create')}` `` |
| the values a module exports | `Object.keys(module)`, or `exportNames()` | the list of exports |
| a type a file exports | `exportNames()` from `skillunit/typescript` | `Client`, `RequestOptions` |
| a class or a function | its `name` | `` `${HttpError.name}` `` |

A function's `name` is the name its code gave it, which is not always the name a module exports
it under. `export const merge = createMerge()` exports a function whose `name` is another one, or
empty. For such an export, take the name of the export: `key<typeof module>('merge')` accepts only
a name the module exports.

`module` is the type of the library's entry, imported with `import type * as Tinyfetch from
'tinyfetch'`. tinyfetch's tests name an export with `exported = key<typeof Tinyfetch>`, so a
renamed export fails the type-check at every sentence that names it. To list names in a
sentence, `and()`, `or()` and `code()`, from the entry of the runner, join them as a sentence does:
`and(code(['retry', 'timeout']))` gives `` `retry` and `timeout` ``.

**The text of a `setup()`** follows the same rule: the description of a file, the `when` of its row
in the index, and the description of the frontmatter. It is text that no test builds, so a word
that names a feature of the code goes next to the name of that feature, built from the code:
"Time out a request, or cancel it with `${opt('signal')}`", not "Time out or cancel a request".
With the option `signal` removed, the type-check fails on that row, and whoever fixes it reads
the word next to it; on its own, the word stayed, and every check passed. The build compares them with nothing but
the number rule. With `query` removed from tinyfetch's code and from the unit that stated it, the
row of the index still said "…headers and query", and everything passed. The row is now built
from the type:

```ts
const opt = key<RequestOptions>;

setup('requests', {
  file: 'features/requests.md',
  title: 'tinyfetch — requests',
  when: `Send a request: its method, path, body, ${and([opt('headers'), opt('query')])}`,
  description: 'What a request sends, and what its call resolves to.',
});
```

Declare the helpers it uses before the `setup()`: it runs when the test file loads.

With `retryDelay` renamed to `backoff` in tinyfetch's code and in the keys of its tests, as an
IDE renames it, the tests passed, and after `proof --write` the skill listed `backoff` among the
options and still said "waits `retryDelay`". With the name from `key<RequestOptions>()`, the
rename fails the type-check of the test at that sentence. A test run that strips the types, as
Vitest does, does not check them, so put the type-check first in `proof.run`, as
`npx tsc --noEmit && npx vitest run skill.test`: the proof then fails on the rename, with the
compiler's error.

The name of a parameter stays typed, as in "pass the value itself as `body`": arguments go by
position, so renaming a parameter changes nothing an agent writes.

## A unit with no body: a gap and its reason

A skill of an API is code written in prose, and it is tested as code. Every claim in it comes
from a test that checks it, or from a value or a name of the code. Text that no test builds, a
unit with no body and the text of a `setup()`, carries from the code the value or the name it
depends on, so that a change in the code changes its line and the proof stops there for someone
to read it again. And a claim is written once: another unit names it, or builds its words from
the same value of the code.

A unit with no body is something an agent needs and no test of this code can state: what a server
does with a repeated request, how long an upload may take, which of two designs to choose. Say
why in a comment above it. Where part of it can be tested, that part is a unit with a body, and
the advice names it, and the value it stands on:

```ts
// A gap: whether the server can take a request twice is not in tinyfetch; `retry-any-method`
// is the part a test states, and this advice stands on it.
unit('retry-idempotent-only', {
  when: `the code adds \`${opt('retry')}\` to a request.`,
  do: `pass \`${opt('retry')}\` only to GET, HEAD, PUT and DELETE; leave it off POST and PATCH. A request that leaves it off has \`${opt('retry')}: ${DEFAULT_RETRY}\`, its default.`,
  evenWhen: `the network drops now and then: by \`retry-any-method\`, only the code keeps a POST from being sent twice.`,
  values: { retry: DEFAULT_RETRY },
  ask: { /* … */ },
});
```

The advice is right because `retry` is `0` by default. Without the default in its line, a change
of `DEFAULT_RETRY` to `1` rebuilt `retry-count` and left this rule as it was, while every POST
was now sent again, and its question still passed at 1.00. With the default in the line, the
proof stops at it. Its `Even when` once said "tinyfetch sends a POST again like any other
request", which is what `retry-any-method` states; with tinyfetch made to stop retrying POST,
the fact was rebuilt and the copy stayed. It names the fact now. The question of a unit with no
body is the only check of what is left.

A gap is for what cannot be tested, not for what is slow to test. A body that needs a fake
server the project does not have yet is a body to write.

## When a unit gets a question

A question is for a rule or a decision where an agent would plausibly choose wrong, and its wrong
options are the answers an agent gives without the unit. A unit with a test gets a question only
when its sentence leaves the reader something to work out: two values to combine, an exception to
apply. A fact that states one value from the code gets none.

**The scenario pulls toward the wrong answer.** The user asks for what the rule forbids, or the
shortcut is in plain sight. A plain scenario lets common sense pass the question. tinyfetch's
`long-upload` needed its unit only once the user in the scenario asked for no time limit.

**Do not ask the reader to add up**, or to conclude from a list that what it leaves out does not
exist. Asked for the total of three waits that grow, the reader multiplied. Shown "these options
and no other", it would not say there is no connect timeout. What the skill must say is absent,
a fact says in so many words, in `unknown`.

**When an agent got something wrong with the skill, the fix starts from a question** that
reproduces it and fails: [Questions](questions.md#when-an-agent-got-something-wrong) has the
steps.

## What the build writes

The build lays out each file the same way, and nothing in it is written by hand:

```
---                                (SKILL.md only: the frontmatter of its setup())
<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->
# <title>
<description>
<the region skill:<setup id>, if there is one>
## Where to look                   (SKILL.md and any nested index: a row per child file, from its `when`)
## Rules
### <kind>: <id>                   (each unit, in the order its test file declares it)
When: … · Do: … / Value: … / Decide: … · Even when: … · Unknown: …
```

The comment above the title marks the file as built: it tells a person or an agent who opens the
file where to change it, and the SkillUnit Audit server counts every passage of such a file as
tied to a test. `BUILT_LINE` of `skillunit/unit` holds it. A file with target blocks is written by
hand and has none.

Each label is a paragraph of its own. A rule's examples go under `Right:`, a fact's under its
`Value`, and a decision's under the path their region names. To change a line, change the test it
comes from and run `skillunit proof --write`: an edit by hand to the skill folder fails the next
proof.
