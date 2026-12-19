/**
 * `createUnit(it, options)` gives `unit` and `ask`, which declare the units of the skill and the
 * questions for the decision model in the project's tests. Both register a test with the
 * runner's own `it`, so loops, `describe`, `beforeEach` and the project's mocks work as in any
 * test.
 *
 * `unit(id, spec, body)`: when the body passes, the unit is written as a `PassedUnit`; when it
 * throws, as a `FailedUnit`, and the error is thrown again. Without a body, the unit is one no
 * test proves, such as advice: its record says so. A skipped test writes nothing.
 *
 * Each test writes a `FailedUnit` that says it did not finish before anything else, and replaces
 * it when it ends. A test the runner abandons, on a timeout or a run that stops, keeps that
 * record: its unit is reported as failed, not as one whose test was deleted.
 *
 * `ask(id, spec)`: a question about the prose of a built file, which belongs to no unit.
 *
 * `setup(id, spec)`: a file of the skill, its title, its row in the index and its line. Each unit
 * and question belongs to the last `setup()` declared before it in its test file, and its record
 * says so.
 *
 * Questions are checked when they are declared and written in the records. The runner asks the
 * model nothing: SkillUnit asks them after the build.
 *
 * This module imports nothing from Node at load time: a runner that cannot write files passes
 * its own `write`, and the default one is loaded only when a unit is written.
 */
import { checkAsk, checkNumbers, checkQuestions, checkSetup, checkSpec, FENCE_LANG, normalizeSkillPath, validTarget, QUESTION_ID, UNIT_CONTRACT, UNIT_ID, UnitSpecError, type AskedQuestion, type AskSpec, type PassedFile, type PassedQuestion, type PassedUnit, type SetupSpec, type UnitExample, type UnitKind, type UnitRecord, type UnitSpec } from './contract.js';
import { frameOf } from './frame.js';

/** What the body of a unit gets, besides the runner's own context. */
export interface UnitContext {
  /** Sets the `Value` of a fact (or inline `<!-- su:id -->` slot) from code. Accepts a string, finite number, or boolean. */
  value(text: string | number | boolean): void;
  /** Writes a Markdown fragment in a target block, preserving line breaks. */
  markdown(text: string): void;
  /** Declares the items a table column (`| Col <!-- su:id --> |`) or list (`<!-- su:id -->`) in a `target` file must match. */
  items(values: readonly (string | number)[], options?: { ordered?: boolean }): void;
  /** Adds a block the body produced: an output, a config, a table of outcomes. */
  example(lang: string, text: string): void;
}

export type UnitBody<Ctx> = (u: UnitContext, ctx: Ctx) => unknown;

/** The part of a runner's `it` that `createUnit` uses. */
export interface RunnerIt<Ctx> {
  (name: string, fn: (ctx: Ctx) => unknown, ...rest: any[]): unknown;
  skip?: (name: string, fn: (ctx: Ctx) => unknown, ...rest: any[]) => unknown;
  only?: (name: string, fn: (ctx: Ctx) => unknown, ...rest: any[]) => unknown;
}

/** Where a unit is declared. `file` is a path or a `file:` URL. */
export interface UnitPlace {
  file: string;
  line: number;
}

/** The steps of one run of a test, which `CreateUnitOptions.test` puts in the order of its runner. */
export interface UnitSteps {
  /** Writes the record that says the test did not finish. Throws when the declaration has a mistake: the test fails with it. */
  start(): Promise<void>;
  /** Runs the body. A question with state resolves its data here. */
  body(): unknown;
  /**
   * Writes how the test ended: with the error the body threw or the runner reported, or with none.
   * With none, it checks what a body that passed must have done, and throws when it did not: the
   * test fails with that. Called again, it replaces what it wrote.
   */
  end(error?: unknown): Promise<void>;
}

export interface CreateUnitOptions<Ctx> {
  /**
   * Registers a test, for a runner whose test is not an async function that ends with its promise,
   * or that gives its context another way. `register` is the runner's `it`, `it.skip` or `it.only`,
   * and `rest` what follows the body in the call to `unit`. `steps(ctx)` gives the steps of one run
   * of the test, so it is called inside the test. Without it, the test is an async function that
   * runs `start`, the body, then `end`, with the error when the body threw, which it throws again.
   */
  test?: (register: RunnerIt<Ctx>, title: string, steps: (ctx: Ctx) => UnitSteps, ...rest: any[]) => void;
  /**
   * Writes the record of a unit. `key` is the same for one declaration across runs and differs
   * between two declarations, even of the same id, so a writer can name the file after it.
   * Defaults to writing `<id>.<hash>.json` in the `proof.units` folder of the nearest
   * `skillunit.yaml` above the working directory, with Node's `fs`. A test writes twice under
   * the same `key`: a failed record that says it did not finish when it starts, then how it
   * ended. The second replaces the first.
   */
  write?: (record: UnitRecord, key: string) => unknown;
  /**
   * Takes out the record written under `key`, for a test skipped from inside its body, which
   * writes nothing. Defaults to deleting the file of the default `write`. A runner that passes
   * its own `write` and no `remove` keeps the record that says the test did not finish.
   */
  remove?: (record: UnitRecord, key: string) => unknown;
  /** Where the runner says the test is, when it says. Otherwise the place comes from the stack of the call to `unit`. */
  locate?: (ctx: Ctx) => UnitPlace | undefined;
  /** The error a runner throws to skip a test from inside it: the test writes nothing. */
  isSkip?: (error: unknown) => boolean;
  /** A failure the runner recorded without throwing, such as a soft assertion, after the body returned. */
  failure?: (ctx: Ctx) => string | undefined;
  /**
   * How many assertions the test has made so far, when the runner counts them. With it, a body
   * that returns having made none and called no `u.value()` fails its test, unless it called
   * `u.example()`: then its unit is built and counted as declared, since no test proves it.
   * Without it, nothing is counted.
   */
  assertions?: (ctx: Ctx) => number | undefined;
}

export type UnitFn<Ctx> = (id: string, spec: UnitSpec, body?: UnitBody<Ctx>, ...rest: any[]) => void;

export type Unit<Ctx> = UnitFn<Ctx> & { skip: UnitFn<Ctx>; only: UnitFn<Ctx> };

export type AskFn = (id: string, spec: AskSpec, ...rest: any[]) => void;

export type Ask = AskFn & { skip: AskFn; only: AskFn };

export type SetupFn = (id: string, spec: SetupSpec, ...rest: any[]) => void;

export type Setup = SetupFn & { skip: SetupFn; only: SetupFn };

/** Files of this helper, whose frames the stack of a call to `unit` starts with. */
const OWN = new Set<string>();
export function ownFile(url: string): void {
  OWN.add(pathOf(url));
}
ownFile(import.meta.url);

export function createUnit<Ctx = unknown>(it: RunnerIt<Ctx>, options: CreateUnitOptions<Ctx> = {}): { unit: Unit<Ctx>; ask: Ask; setup: Setup } {
  const write = options.write ?? defaultWrite;
  const remove = options.remove ?? (options.write ? undefined : defaultRemove);
  /** Declarations of each id at each place, so a loop that declares one id twice gets two keys. */
  const seen = new Map<string, number>();
  /** The id of each question declared so far, and what declared it. */
  const asked = new Map<string, string>();
  /** The `setup()` declared last in each test file, with the next place among its units. */
  const current = new Map<string, { id: string; file: string; order: number }>();
  /** Ids of files and of units share one space: a region `skill:<id>` names either. */
  const fileIds = new Map<string, string>();
  const unitIds = new Map<string, string>();
  /** The file of the skill a unit or a question declared at `place` belongs to, and its place there. */
  const placed = (place: UnitPlace | undefined, unit: boolean) => {
    const owner = place ? current.get(place.file) : undefined;
    if (!owner) return {};
    return unit ? { setup: owner.id, order: owner.order++ } : { setup: owner.id };
  };

  /** A key for one declaration: the same across runs, and different for two declarations. */
  const keyOf = (prefix: string, id: unknown, place: UnitPlace | undefined) => {
    const base = `${prefix}${String(id)}@${place?.file ?? '?'}:${place?.line ?? 0}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}#${n}` : base;
  };
  /** Throws when a question has the id of one declared before; otherwise claims the ids. */
  const claim = (questions: AskedQuestion[], who: string, owner: string) => {
    for (const q of questions) {
      const other = asked.get(q.id);
      if (other) throw new UnitSpecError(`${who}: the question \`${q.id}\` has the id of a question of ${other}; give one of them another \`id\``);
    }
    for (const q of questions) asked.set(q.id, owner);
  };
  /** Registers a test in the runner's own way, or in the one that fits most. */
  const declare = (register: RunnerIt<Ctx>, title: string, steps: (ctx: Ctx) => UnitSteps, rest: any[]) => {
    if (options.test) options.test(register, title, steps, ...rest);
    else register(title, testOf((ctx: Ctx) => runSteps(steps(ctx))), ...rest);
  };
  /** The steps of a test with no body: the declaration of a question or of a file of the skill. */
  const declaredSteps = (failed: (error: unknown) => Promise<void>, problem: unknown, passed: () => UnitRecord, key: string): UnitSteps => ({
    async start() {
      await failed(problem ?? UNFINISHED);
      if (problem) throw problem;
    },
    body: () => undefined,
    async end(error) {
      if (problem || error !== undefined) await failed(problem ?? error);
      else await write(passed(), key);
      if (problem && error === undefined) throw problem;
    },
  });
  const where = (place: UnitPlace | undefined) => (place ? `${place.file}:${place.line}` : 'unknown place');

  const declareUnit = (register: RunnerIt<Ctx> | undefined, how: string): UnitFn<Ctx> =>
    function unit(id, spec, body, ...rest) {
      if (!register) throw new Error(`unit${how}: the runner's \`it\` has no \`${how.slice(1)}\``);
      const place = callerPlace(new Error().stack);
      let kind: UnitKind | undefined;
      let questions: AskedQuestion[] | undefined;
      let problem: unknown;
      try {
        kind = checkSpec(id, spec);
        if (body !== undefined && typeof body !== 'function') {
          throw new UnitSpecError(`unit \`${id}\`: the third argument is the body of the test, a function; leave it out for a unit no test proves`);
        }
        if (body === undefined && kind === 'fact' && spec.value === undefined) {
          throw new UnitSpecError(`unit \`${id}\`: the fact has no Value; a unit with no body gives \`value\` in its spec`);
        }
        if (spec.ask !== undefined) questions = checkQuestions(id, spec.ask);
        claim(questions ?? [], `unit \`${id}\``, `the unit \`${id}\` (${where(place)})`);
        const file = fileIds.get(id);
        if (file) throw new UnitSpecError(`unit \`${id}\`: the id is that of ${file}; files of the skill and units share one space of ids`);
        unitIds.set(id, `the unit \`${id}\` (${where(place)})`);
      } catch (e) {
        problem = e;
      }
      const title = kind ? `${kind} ${id}: ${sentence(kind, spec)}` : `unit ${String(id)}`;
      const key = keyOf('', id, place);
      const belongs = validTarget(spec?.target) ? { target: normalizeSkillPath(spec.target) } : placed(place, true);

      const steps = (ctx: Ctx): UnitSteps => {
        const at = options.locate?.(ctx) ?? place ?? { file: '', line: 0 };
        const head = { skillunit: UNIT_CONTRACT, id, file: pathOf(at.file), line: at.line, test: title, ...belongs } as const;
        // An id that is not one cannot be built into the skill; nothing would read the record.
        const valid = typeof id === 'string' && UNIT_ID.test(id);
        const failed = async (error: unknown) => {
          if (valid) await write({ ...head, status: 'failed', error: messageOf(error), ...(questions ? { ask: questions } : {}) }, key);
        };
        /** The record of a test that ended with `error`. */
        const ended = async (error: unknown) => {
          if (options.isSkip?.(error)) {
            if (valid) await remove?.({ ...head, status: 'failed', error: UNFINISHED }, key);
            return;
          }
          // A runner that failed the test first, on a timeout, says why; what the abandoned body threw after is not.
          await failed(options.failure?.(ctx) ?? error);
        };
        let value = problem ? undefined : spec.value;
        let scalar = false;
        let checkOnly = false;
        let items: string[] | undefined;
        let itemsOrdered = false;
        const examples: UnitExample[] = [];
        /** No test proves the unit: it has no body, or its body only showed blocks. */
        let declared = !body;
        /**
         * The body built the sentence from the cases it went through, so a change to them
         * shows in the built skill. A block of `u.example` does not count: a body that only
         * shows blocks leaves a unit no test proves.
         */
        let built = false;
        let before: number | undefined;
        /** The body threw: whatever `end` is called with, it did not pass. */
        let threw: { error: unknown } | undefined;
        const thrown = (error: unknown): never => {
          threw = { error };
          throw error;
        };
        const u: UnitContext = {
          value(val) {
            if (kind !== 'fact') throw new Error(`unit \`${id}\`: \`u.value\` sets the Value of a fact, and this is a ${kind}`);
            if (items !== undefined) throw new UnitSpecError(`unit \`${id}\`: cannot combine \`u.value()\` and \`u.items()\``);
            if (typeof val === 'number') {
              if (!Number.isFinite(val)) throw new Error(`unit \`${id}\`: \`u.value\` takes a finite number; got ${String(val)}`);
              value = String(val);
              scalar = true;
              built = true;
              return;
            }
            if (typeof val === 'boolean') {
              value = String(val);
              scalar = true;
              built = true;
              return;
            }
            if (typeof val !== 'string' || !val.trim()) throw new Error(`unit \`${id}\`: \`u.value\` takes text that is not empty`);
            value = val;
            scalar = false;
            built = true;
          },
          markdown(text) {
            if (!spec.target) throw new UnitSpecError('`u.markdown` requires `target`');
            if (typeof text !== 'string' || !text.trim()) throw new Error(`unit \`${id}\`: \`u.markdown\` takes text that is not empty`);
            u.value(text);
          },
          items(list, opts) {
            if (!spec.target) throw new UnitSpecError('`u.items` requires `target`');
            if (kind !== 'fact') throw new Error(`unit \`${id}\`: \`u.items\` is for a target fact, and this is a ${kind}`);
            if (value !== undefined || examples.length) throw new UnitSpecError(`unit \`${id}\`: cannot combine \`u.items()\` with \`u.value()\`, \`u.markdown()\` or \`u.example()\``);
            if (!Array.isArray(list) || !list.length) throw new UnitSpecError(`unit \`${id}\`: \`u.items\` takes a non-empty array of strings or numbers`);
            const parsed: string[] = [];
            for (const entry of list) {
              if (typeof entry === 'number') {
                if (!Number.isFinite(entry)) throw new UnitSpecError(`unit \`${id}\`: each item of \`u.items\` must be a non-empty single-line string or finite number`);
                parsed.push(String(entry));
              } else if (typeof entry === 'string' && entry.trim() && !/[\r\n]/.test(entry)) {
                parsed.push(entry.trim());
              } else {
                throw new UnitSpecError(`unit \`${id}\`: each item of \`u.items\` must be a non-empty single-line string or finite number`);
              }
            }
            items = parsed;
            itemsOrdered = Boolean(opts?.ordered);
            built = true;
          },
          example(lang, text) {
            if (items !== undefined) throw new UnitSpecError(`unit \`${id}\`: cannot combine \`u.example()\` and \`u.items()\``);
            if (kind === 'decision') throw new Error(`unit \`${id}\`: a decision shows its examples in its paths, from the regions \`skill:${id}.<path>\`; \`u.example\` is for a rule or a fact`);
            if (typeof lang !== 'string' || !FENCE_LANG.test(lang)) throw new Error(`unit \`${id}\`: \`u.example\` takes a fence language first, such as \`text\` or \`json\`; got ${JSON.stringify(lang)}`);
            if (typeof text !== 'string') throw new Error(`unit \`${id}\`: \`u.example\` takes the block's text as a string`);
            examples.push({ lang, text });
          },
        };
        /** What a body that passed must have done. */
        const check = () => {
          const after = options.assertions?.(ctx);
          const hasAssertions = before !== undefined && after !== undefined ? after > before : true;
          if (spec.target && kind === 'fact' && value === undefined && items === undefined && !examples.length) {
            if (!hasAssertions) {
              throw new Error(
                `unit \`${id}\`: the body made no assertion and set no value, items or example. Assert an invariant, call \`u.value()\` / \`u.items()\` / \`u.example()\`, or declare it with no body`,
              );
            }
            checkOnly = true;
            return;
          }
          if (kind === 'fact' && value === undefined && items === undefined && !(spec.target && examples.length)) {
            throw new Error(`unit \`${id}\`: the fact has no Value; give \`value\` in its spec or call \`u.value(text)\` in its body`);
          }
          if (!scalar && items === undefined) {
            checkNumbers(id, { ...spec, value });
          } else if (scalar) {
            checkNumbers(id, { ...spec, value: undefined });
          }
          if (!built && before !== undefined && after !== undefined && after <= before) {
            if (!examples.length) {
              throw new Error(
                `unit \`${id}\`: the body made no assertion, so no test proves this unit. Assert in the body what the unit says, or declare it with no body: \`unit(id, spec)\` is a unit no test proves`,
              );
            }
            // A body that only shows blocks checks nothing: its unit is built, and no test proves it.
            declared = true;
          }
        };
        return {
          async start() {
            await failed(problem ?? UNFINISHED);
            if (problem) throw problem;
          },
          body() {
            if (!body) return undefined;
            before = options.assertions?.(ctx);
            let result: unknown;
            try {
              result = body(u, ctx);
            } catch (e) {
              return thrown(e);
            }
            // A promise only: another thenable, such as a chain of Cypress commands, is the runner's to run.
            return Object.prototype.toString.call(result) === '[object Promise]' ? (result as Promise<unknown>).then(undefined, thrown) : result;
          },
          async end(error) {
            if (problem) {
              await failed(problem);
              if (error === undefined) throw problem;
              return;
            }
            if (error !== undefined || threw) return ended(error ?? threw?.error);
            if (body) {
              try {
                check();
              } catch (e) {
                await ended(e);
                throw e;
              }
              const soft = options.failure?.(ctx);
              if (soft !== undefined) return failed(soft);
            }
            const record: PassedUnit = {
              ...head,
              status: 'passed',
              kind: kind!,
              ...(declared ? { body: false as const } : {}),
              ...(scalar ? { scalar: true as const } : {}),
              ...(checkOnly ? { check: true as const } : {}),
              ...(items !== undefined ? { items, ...(itemsOrdered ? { ordered: true as const } : {}) } : {}),
              ...copySpec(spec, questions),
              examples,
            };
            if (value !== undefined) record.value = value;
            await write(record, key);
          },
        };
      };
      declare(register, title, steps, rest);
    };

  const declareAsk = (register: RunnerIt<Ctx> | undefined, how: string): AskFn =>
    function ask(id, spec, ...rest) {
      if (!register) throw new Error(`ask${how}: the runner's \`it\` has no \`${how.slice(1)}\``);
      const place = callerPlace(new Error().stack);
      let checked: ReturnType<typeof checkAsk> | undefined;
      let problem: unknown;
      const owner = place ? current.get(place.file) : undefined;
      try {
        // A question with no `file` is about the file of the skill its `setup()` declares.
        checked = checkAsk(id, owner && spec && typeof spec === 'object' && !('state' in spec) && spec.file === undefined ? { ...spec, file: owner.file } : spec);
        claim([checked.question], `ask \`${id}\``, `\`ask('${id}')\` (${where(place)})`);
      } catch (e) {
        problem = e;
      }
      const title = checked ? `question ${id}: ${checked.question.question}` : `question ${String(id)}`;
      const key = keyOf('ask:', id, place);
      const belongs = checked && 'state' in checked ? {} : placed(place, false);

      const steps = (ctx: Ctx): UnitSteps => {
        const at = options.locate?.(ctx) ?? place ?? { file: '', line: 0 };
        const head = { skillunit: UNIT_CONTRACT, id, file: pathOf(at.file), line: at.line, test: title, ...belongs } as const;
        const failed = async (error: unknown) => {
          if (typeof id === 'string' && QUESTION_ID.test(id)) await write({ ...head, status: 'failed', kind: 'question', error: messageOf(error) }, key);
        };
        let state: unknown;
        const passed = (): PassedQuestion => {
          const { question, ...source } = checked!;
          return { ...head, status: 'passed', kind: 'question', ...source, ...('state' in source ? { state } : {}), ask: [question] };
        };
        const steps = declaredSteps(failed, problem, passed, key);
        if (!checked || !('state' in checked)) return steps;
        const input = checked.state;
        return {
          ...steps,
          async body() {
            const value = typeof input === 'function' ? await input() : input;
            state = snapshot(id, value);
          },
        };
      };
      declare(register, title, steps, rest);
    };

  const declareSetup = (register: RunnerIt<Ctx> | undefined, how: string): SetupFn =>
    function setup(id, spec, ...rest) {
      if (!register) throw new Error(`setup${how}: the runner's \`it\` has no \`${how.slice(1)}\``);
      const place = callerPlace(new Error().stack);
      let checked: SetupSpec | undefined;
      let problem: unknown;
      try {
        checked = checkSetup(id, spec);
        const unit = unitIds.get(id);
        if (unit) throw new UnitSpecError(`setup \`${id}\`: the id is that of ${unit}; files of the skill and units share one space of ids`);
        const other = fileIds.get(id);
        if (other) throw new UnitSpecError(`setup \`${id}\`: ${other} has this id; give one of them another`);
        fileIds.set(id, `the file \`${checked.file}\` (${where(place)})`);
      } catch (e) {
        problem = e;
      }
      // The units and questions declared after it in this test file belong to it, even when its
      // spec has a mistake: they are then reported with the file, not as belonging to none.
      if (place && typeof id === 'string') current.set(place.file, { id, file: checked?.file ?? '', order: 0 });
      const title = checked ? `file ${id}: ${checked.title}` : `file ${String(id)}`;
      const key = keyOf('setup:', id, place);

      const steps = (ctx: Ctx): UnitSteps => {
        const at = options.locate?.(ctx) ?? place ?? { file: '', line: 0 };
        const head = { skillunit: UNIT_CONTRACT, id, file: pathOf(at.file), line: at.line, test: title } as const;
        const failed = async (error: unknown) => {
          if (typeof id === 'string' && UNIT_ID.test(id)) await write({ ...head, status: 'failed', kind: 'file', error: messageOf(error) }, key);
        };
        const passed = (): PassedFile => {
          const { file: skillFile, ...spec } = checked!;
          return { ...head, status: 'passed', kind: 'file', skillFile, ...spec };
        };
        return declaredSteps(failed, problem, passed, key);
      };
      declare(register, title, steps, rest);
    };

  const unit = Object.assign(declareUnit(it, ''), { skip: declareUnit(it.skip?.bind(it), '.skip'), only: declareUnit(it.only?.bind(it), '.only') });
  const ask = Object.assign(declareAsk(it, ''), { skip: declareAsk(it.skip?.bind(it), '.skip'), only: declareAsk(it.only?.bind(it), '.only') });
  const setup = Object.assign(declareSetup(it, ''), { skip: declareSetup(it.skip?.bind(it), '.skip'), only: declareSetup(it.only?.bind(it), '.only') });
  return { unit, ask, setup };
}

/** The error of the record a test writes when it starts, which stays when the test does not end. */
export const UNFINISHED = 'the test did not finish, because it timed out or the run stopped before it ended';

/**
 * The function a runner gets for a test. It declares no parameter: Mocha, Jasmine, Jest and Bun
 * read a test function that declares one as a test that calls `done`, and Playwright Test refuses
 * any first parameter that is not a destructuring pattern, a rest parameter included. The context
 * is the first argument, when the runner passes one, or else `this`, which is where Mocha and
 * Jasmine put it.
 */
export function testOf<Ctx>(run: (ctx: Ctx) => Promise<void>): () => Promise<void> {
  return async function (this: unknown) {
    await run((arguments.length ? arguments[0] : this) as Ctx);
  };
}

/**
 * Runs the steps of a test that ends with its body. `reported` says what the test ended with, from
 * what the body threw, if anything: a runner may know of a failure or a skip the body did not throw.
 */
export async function runSteps(steps: UnitSteps, reported: (thrown: unknown) => unknown = (thrown) => thrown): Promise<void> {
  await steps.start();
  try {
    await steps.body();
  } catch (e) {
    await steps.end(reported(e));
    throw e;
  }
  await steps.end(reported(undefined));
}

/** The error an entry ends a test with when the runner says it was skipped from inside its body. */
export const SKIPPED = Symbol('the test was skipped');

/** The sentence a test is titled with: what the unit says. */
function sentence(kind: UnitKind, spec: UnitSpec): string {
  return (kind === 'rule' ? spec.do : kind === 'fact' ? spec.value : spec.decide) ?? spec.when ?? spec.target ?? '';
}

/** The keys of the spec, in the contract's order, without the ones it leaves out. */
function copySpec(spec: UnitSpec, questions: AskedQuestion[] | undefined): Pick<PassedUnit, 'when' | 'do' | 'decide' | 'paths' | 'unknown' | 'evenWhen' | 'values' | 'ask'> {
  const out: ReturnType<typeof copySpec> = {};
  if (spec.when !== undefined) out.when = spec.when;
  if (spec.do !== undefined) out.do = spec.do;
  if (spec.decide !== undefined) out.decide = spec.decide;
  if (spec.paths !== undefined) out.paths = spec.paths.map((p) => ({ path: p.path, when: p.when }));
  if (spec.unknown !== undefined) out.unknown = spec.unknown;
  if (spec.evenWhen !== undefined) out.evenWhen = spec.evenWhen;
  if (spec.values !== undefined) out.values = { ...spec.values };
  if (questions) out.ask = questions;
  return out;
}

/** The message of an error, as the record keeps it: plain text, whatever colours the runner put in it. */
function messageOf(error: unknown): string {
  return plainMessage(error).replace(/\x1b\[[0-9;]*m/g, '');
}

function plainMessage(error: unknown): string {
  if (typeof error === 'string') return error;
  // An error of another realm, as `node:assert` throws inside Jest's vm or chai in Cypress, is not
  // `instanceof Error`: what has a message is read as one.
  if (typeof error === 'object' && error !== null) {
    const { message, name } = error as { message?: unknown; name?: unknown };
    if (typeof message === 'string') return message || (typeof name === 'string' && name ? name : 'the test failed');
  }
  try {
    return JSON.stringify(error) ?? String(error);
  } catch {
    return String(error);
  }
}

/** The first frame of `stack` outside this helper: the line that called `unit`. */
export function callerPlace(stack: string | undefined): UnitPlace | undefined {
  for (const line of (stack ?? '').split('\n')) {
    const frame = frameOf(line);
    if (!frame) continue;
    const file = pathOf(frame.file);
    if (OWN.has(file) || file.startsWith('node:') || !/[\\/]/.test(file)) continue;
    return { file, line: frame.line };
  }
  return undefined;
}

/** A path from a path or a `file:` URL. */
export function pathOf(file: string): string {
  if (!file.startsWith('file://')) return file;
  const path = decodeURIComponent(new URL(file).pathname);
  // `file:///C:/x` is `C:/x` on Windows.
  return /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path;
}

// The writer is for Node. The comments stop webpack and Vite from following the imports and failing
// on `node:fs` in a bundle for a browser, whose runner passes its own `write`.
let node: typeof import('./write.js') | undefined;
async function defaultWrite(record: UnitRecord, key: string): Promise<void> {
  node ??= await import(/* webpackIgnore: true */ /* @vite-ignore */ './write.js');
  node.writeUnit(record, key);
}
async function defaultRemove(record: UnitRecord, key: string): Promise<void> {
  node ??= await import(/* webpackIgnore: true */ /* @vite-ignore */ './write.js');
  node.removeUnit(record, key);
}

/** Store exactly the value that another process will read from the record. */
function snapshot(id: string, value: unknown): unknown {
  try {
    if (typeof value !== 'function' && typeof value !== 'symbol') {
      const json = JSON.stringify(value);
      if (json !== undefined) return JSON.parse(json);
    }
  } catch {
    // Circular references and BigInt cannot be written to a JSON record.
  }
  throw new UnitSpecError(`ask ${id}: state must be a JSON value (no undefined, functions, symbols, circular references or BigInt)`);
}
