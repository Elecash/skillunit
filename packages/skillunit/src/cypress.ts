/**
 * `import { unit, ask, setup } from 'skillunit/cypress'`, in a spec: each unit, question and file of
 * the skill is a Cypress test. Its other half is `skillunit/cypress/plugin`, in `setupNodeEvents`:
 * a browser writes no files, so the records go to Node through `cy.task`.
 *
 * A Cypress test queues commands and runs them after its function returns. The unit ends after the
 * commands of its body: `start`, the body and `end` are commands too. How the test ended is read in
 * an `afterEach`, where Cypress says so: that sees a command that failed, a test skipped with
 * `this.skip()`, and an error after the last command, and leaves `cy.on('fail')` to the body.
 *
 * What follows the body in `unit()` is the configuration of the test, such as `{ retries: 1 }`.
 * Cypress counts the assertions of `expect`, `assert` and `.should()`.
 */
import type { UnitRecord } from './unit/contract.js';
import { createUnit, SKIPPED, type UnitSteps } from './unit/create.js';
import { globalIt } from './unit/global-it.js';
import { framesOf, mapUrlOf, sourceLines, type SourceLine, type SourceMap } from './unit/source-map.js';

/** The part of the context of a Cypress test that SkillUnit names; the rest is Cypress's. */
export interface CypressContext {
  skip(): never;
  currentTest?: { state?: string; err?: Error };
  [key: string]: any;
}

/** What goes to the task `skillunit:write` for one record. */
export interface CypressEntry {
  record: UnitRecord;
  key: string;
  /** The record is to be taken out: its test was skipped. */
  removed: boolean;
  /** Where the stack of the declaration says it is, through the source maps, the last call first. */
  places: SourceLine[];
  /** The spec, from the folder of the project. */
  spec: string;
}

interface Globals {
  Cypress: { spec: { relative: string }; isCy(value: unknown): boolean; on(event: 'log:added', listener: (attributes: { name?: string }) => void): void };
  cy: {
    then(options: { log: boolean; timeout?: number }, run: () => unknown): { then(options: { log: boolean }, run: (entries: CypressEntry[]) => unknown): unknown };
    task(name: string, arg: unknown, options: { log: boolean }): unknown;
  };
  afterEach(hook: (this: CypressContext) => void): void;
}
const globals = globalThis as unknown as Globals;

/** The test that is running, and whether its steps got to `end`. */
let running: Running | undefined;
interface Running {
  steps: UnitSteps;
  started: boolean;
  ended: boolean;
  stack: string | undefined;
}
/** The records of the test, by key, until it ends. */
const pending = new Map<string, { record: UnitRecord; removed: boolean; stack: string | undefined }>();
/** Keeps a record, with the stack of its declaration: a test writes first when it starts, while it is the one running. */
const keep = (record: UnitRecord, key: string, removed: boolean) => void pending.set(key, { record, removed, stack: pending.has(key) ? pending.get(key)!.stack : running?.stack });

let assertions = 0;
globals.Cypress?.on('log:added', ({ name }) => {
  if (name === 'assert') assertions++;
});

export const { unit, ask, setup } = createUnit<CypressContext>(
  globalIt('cypress', (g) => ({ it: g.it, skip: g.it?.skip, only: g.it?.only })),
  {
    write: (record, key) => keep(record, key, false),
    remove: (record, key) => keep(record, key, true),
    test: (register, title, steps, ...config) => {
      const { stack } = new Error();
      const { cy, Cypress } = globals;
      // Cypress takes the configuration of a test before its function, which must not be async: it
      // queues commands. It declares no parameter, which would be `done`.
      (register as (...args: unknown[]) => unknown)(title, ...config, function (this: CypressContext) {
        const test: Running = { steps: steps(this), started: false, ended: false, stack };
        running = test;
        cy.then({ log: false }, async () => {
          test.started = true;
          await test.steps.start();
        });
        cy.then({ log: false }, () => {
          const result = test.steps.body();
          // Cypress fails a callback that queued commands and returns a value that is not theirs.
          return Cypress.isCy(result) || Object.prototype.toString.call(result) === '[object Promise]' ? result : undefined;
        });
        cy.then({ log: false }, async () => {
          test.ended = true;
          await test.steps.end();
        });
      });
    },
    isSkip: (e) => e === SKIPPED,
    assertions: () => assertions,
  },
);

globals.afterEach?.(function () {
  const test = running;
  running = undefined;
  if (!test?.started) return;
  const { state, err } = this.currentTest ?? {};
  const { cy, Cypress } = globals;
  cy.then({ log: false, timeout: 30_000 }, async () => {
    if (state === 'pending') await test.steps.end(SKIPPED);
    else if (state === 'failed') await test.steps.end(err ?? new Error('the test failed'));
    // The body handled a failure itself, with `cy.on('fail')`: Cypress ran no command after it. What
    // `end` throws is in the record; thrown from a hook, it would skip the tests that are left.
    else if (!test.ended) await test.steps.end().catch(() => {});
    const entries: CypressEntry[] = [];
    for (const [key, { record, removed, stack }] of pending) entries.push({ record, key, removed, places: await placesOf(stack), spec: Cypress.spec.relative });
    pending.clear();
    return entries;
  }).then({ log: false }, (entries) => {
    if (entries.length) cy.task('skillunit:write', entries, { log: false });
  });
});

const maps = new Map<string, Promise<SourceMap | undefined>>();

/** The source map of a file the browser loaded, if it has one. */
async function mapOf(url: string): Promise<SourceMap | undefined> {
  try {
    const ref = mapUrlOf(await (await fetch(url)).text());
    return ref === undefined ? undefined : ((await (await fetch(new URL(ref, url))).json()) as SourceMap);
  } catch {
    return undefined;
  }
}

/** Where the frames of a stack are in the sources, the last call first. A source that is a path starts from its file. */
async function placesOf(stack: string | undefined): Promise<SourceLine[]> {
  const places: SourceLine[] = [];
  for (const { file: url, line, column } of framesOf(stack)) {
    if (!maps.has(url)) maps.set(url, mapOf(url));
    const map = await maps.get(url);
    // A file with no source map is served line by line as it is, as Vite serves JavaScript: its
    // address says which it is. The address of a bundle names no file, and Node leaves it out.
    const [place] = map ? sourceLines(map, [{ line, column }]) : [{ source: url, line }];
    if (place) places.push({ source: /^[a-z][\w+.-]*:/i.test(place.source) ? place.source : new URL(place.source, url).href, line: place.line });
  }
  return places;
}

export { key } from './unit/key.js';
export { and, code, or } from './unit/text.js';
export type { AskSpec, SetupSpec, UnitContext, UnitQuestion, UnitSpec } from './unit/index.js';
