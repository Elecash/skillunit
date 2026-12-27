/**
 * `createUnit(it, options)` gives `unit` and `setup` for any JavaScript test runner.
 * Registers tests directly with the runner's own `it`, so loops, `describe`, `beforeEach`,
 * and mocks work natively. Zero Node imports at load time so browser runners bundle cleanly.
 */
import type { SectionView } from '../units/sections.js';
import {
  checkSetup,
  checkSpec,
  normalizeTarget,
  parseTarget,
  UNIT_CONTRACT,
  UNIT_ID,
  UnitSpecError,
  validTarget,
  type GeneratedUnitSpec,
  type HeadingTargetSpec,
  type MarkerTargetSpec,
  type PassedFile,
  type PassedUnit,
  type SetupSpec,
  type UnitKind,
  type UnitRecord,
  type UnitSpec,
} from './contract.js';
import {
  createUnitContext,
  type GeneratedUnitContext,
  type TargetHeadingUnitContext,
  type TargetMarkerUnitContext,
  type UnitContext,
} from './context.js';
import {
  callerPlace,
  copySpec,
  messageOf,
  ownFile,
  pathOf,
  runSteps,
  sentence,
  SKIPPED,
  testOf,
  UNFINISHED,
  type UnitPlace,
  type UnitSteps,
} from './lifecycle.js';

export type { GeneratedUnitContext, TargetHeadingUnitContext, TargetMarkerUnitContext, UnitContext } from './context.js';
export { callerPlace, ownFile, pathOf, runSteps, SKIPPED, testOf, UNFINISHED, type UnitPlace, type UnitSteps } from './lifecycle.js';

export type UnitBody<Ctx> = (u: UnitContext, ctx: Ctx) => unknown;

/** The part of a runner's `it` that `createUnit` uses. */
export interface RunnerIt<Ctx> {
  (name: string, fn: (ctx: Ctx) => unknown, ...rest: any[]): unknown;
  skip?: (name: string, fn: (ctx: Ctx) => unknown, ...rest: any[]) => unknown;
  only?: (name: string, fn: (ctx: Ctx) => unknown, ...rest: any[]) => unknown;
}

export interface CreateUnitOptions<Ctx> {
  /** Registers a test for a runner whose test does not end with its returned promise. */
  test?: (register: RunnerIt<Ctx>, title: string, steps: (ctx: Ctx) => UnitSteps, ...rest: any[]) => void;
  /** Writes the JSON record of a unit under `key`. Defaults to Node filesystem writer. */
  write?: (record: UnitRecord, key: string) => unknown;
  /** Removes the record written under `key` when skipped from inside a test body. */
  remove?: (record: UnitRecord, key: string) => unknown;
  /** Where the runner says the test is, when available. Otherwise parsed from call stack. */
  locate?: (ctx: Ctx) => UnitPlace | undefined;
  /** Returns true if `error` is the runner's internal skip sentinel. */
  isSkip?: (error: unknown) => boolean;
  /** Returns a failure message recorded by the runner without throwing (e.g. soft assertion). */
  failure?: (ctx: Ctx) => string | undefined;
  /** Returns assertion count so far when the runner tracks assertions. */
  assertions?: (ctx: Ctx) => number | undefined;
  /** Reads a `#heading` target section for `u.section`. Defaults to Node filesystem reader. */
  readSection?: (target: string) => SectionView | Promise<SectionView>;
  /** True when the runner is in update mode (e.g. `vitest run -u`, `jest -u`). */
  isUpdate?: (ctx: Ctx) => boolean;
  /** Verifies or updates a `target` unit directly during normal runner execution. */
  verifyTarget?: (record: PassedUnit, write: boolean) => void | Promise<void>;
}

/** Typed `unit()` overloads narrowing `u` to the methods valid for `#heading`, marker, or `setup()` units. */
export interface UnitFn<Ctx> {
  (id: string, spec: HeadingTargetSpec, body: (u: TargetHeadingUnitContext, ctx: Ctx) => unknown, ...rest: any[]): void;
  (id: string, spec: MarkerTargetSpec, body?: (u: TargetMarkerUnitContext, ctx: Ctx) => unknown, ...rest: any[]): void;
  (id: string, spec: GeneratedUnitSpec, body?: (u: GeneratedUnitContext, ctx: Ctx) => unknown, ...rest: any[]): void;
  (id: string, spec: UnitSpec, body?: UnitBody<Ctx>, ...rest: any[]): void;
}

export type Unit<Ctx> = UnitFn<Ctx> & { skip: UnitFn<Ctx>; only: UnitFn<Ctx> };

export type SetupFn = (id: string, spec: SetupSpec, ...rest: any[]) => void;

export type Setup = SetupFn & { skip: SetupFn; only: SetupFn };

ownFile(import.meta.url);

export function createUnit<Ctx = unknown>(it: RunnerIt<Ctx>, options: CreateUnitOptions<Ctx> = {}): { unit: Unit<Ctx>; setup: Setup } {
  const write = options.write ?? defaultWrite;
  const remove = options.remove ?? (options.write ? undefined : defaultRemove);
  const readSection = options.readSection ?? defaultReadSection;
  const verifyTarget = options.verifyTarget ?? (options.write ? undefined : defaultVerifyTarget);

  const seen = new Map<string, number>();
  const current = new Map<string, { id: string; file: string; order: number }>();
  const fileIds = new Map<string, string>();
  const unitIds = new Map<string, string>();

  const placed = (place: UnitPlace | undefined) => {
    const owner = place ? current.get(place.file) : undefined;
    if (!owner) return {};
    return { setup: owner.id, order: owner.order++ };
  };

  const keyOf = (prefix: string, id: unknown, place: UnitPlace | undefined) => {
    const base = `${prefix}${String(id)}@${place?.file ?? '?'}:${place?.line ?? 0}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}#${n}` : base;
  };

  const declare = (register: RunnerIt<Ctx>, title: string, steps: (ctx: Ctx) => UnitSteps, rest: any[]) => {
    if (options.test) options.test(register, title, steps, ...rest);
    else register(title, testOf((ctx: Ctx) => runSteps(steps(ctx))), ...rest);
  };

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
    function unit(id: string, spec: UnitSpec, body?: UnitBody<Ctx>, ...rest: any[]) {
      if (!register) throw new Error(`unit${how}: the runner's \`it\` has no \`${how.slice(1)}\``);
      const place = callerPlace(new Error().stack);
      let kind: UnitKind | undefined;
      let problem: unknown;
      try {
        kind = checkSpec(id, spec);
        if (body !== undefined && typeof body !== 'function') {
          throw new UnitSpecError(`unit \`${id}\`: the third argument is the body of the test, a function; leave it out for a unit no test proves`);
        }
        if (body === undefined && kind === 'fact' && spec.value === undefined) {
          throw new UnitSpecError(`unit \`${id}\`: the fact has no Value; a unit with no body gives \`value\` in its spec`);
        }
        const file = fileIds.get(id);
        if (file) throw new UnitSpecError(`unit \`${id}\`: the id is that of ${file}; files of the skill and units share one space of ids`);
        unitIds.set(id, `the unit \`${id}\` (${where(place)})`);
      } catch (e) {
        problem = e;
      }

      const title = kind ? `${kind} ${id}: ${sentence(kind, spec)}` : `unit ${String(id)}`;
      const key = keyOf('', id, place);
      const targetSpec = validTarget(spec?.target) ? normalizeTarget(spec.target) : undefined;
      const targetHeading = targetSpec ? parseTarget(targetSpec).heading : undefined;
      const belongs = targetSpec ? { target: targetSpec } : placed(place);

      const steps = (ctx: Ctx): UnitSteps => {
        const at = options.locate?.(ctx) ?? place ?? { file: '', line: 0 };
        const head = { skillunit: UNIT_CONTRACT, id, file: pathOf(at.file), line: at.line, test: title, ...belongs } as const;
        const valid = typeof id === 'string' && UNIT_ID.test(id);
        const failed = async (error: unknown) => {
          if (valid) await write({ ...head, status: 'failed', error: messageOf(error) }, key);
        };
        const ended = async (error: unknown) => {
          if (options.isSkip?.(error)) {
            if (valid) await remove?.({ ...head, status: 'failed', error: UNFINISHED }, key);
            return;
          }
          await failed(options.failure?.(ctx) ?? error);
        };

        const { u, state } = createUnitContext({
          id,
          spec,
          kind,
          hasProblem: problem !== undefined,
          hasBody: Boolean(body),
          targetSpec,
          targetHeading,
        });

        let before: number | undefined;
        let threw: { error: unknown } | undefined;
        const thrown = (error: unknown): never => {
          threw = { error };
          throw error;
        };

        return {
          async start() {
            await failed(problem ?? UNFINISHED);
            if (problem) throw problem;
            if (targetSpec && targetHeading !== undefined && body) {
              try {
                state.setSection(await readSection(targetSpec));
              } catch (e) {
                state.setSectionError(e);
              }
            }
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
                const after = options.assertions?.(ctx);
                const assertionsCounted = before !== undefined && after !== undefined;
                const hasAssertions = before !== undefined && after !== undefined ? after > before : true;
                state.finalize(hasAssertions, assertionsCounted);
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
              ...(state.declared ? { body: false as const } : {}),
              ...(state.scalar ? { scalar: true as const } : {}),
              ...(state.verified ? { verified: true as const } : {}),
              ...(state.syncOps.length ? { sync: state.syncOps } : {}),
              ...copySpec(spec),
              examples: state.examples,
              ...(state.tables.length ? { tables: state.tables } : {}),
              ...(state.lists.length ? { lists: state.lists } : {}),
            };
            if (state.value !== undefined) record.value = state.value;
            if (record.target && verifyTarget) {
              const shouldUpdate = options.isUpdate?.(ctx) === true || (typeof process !== 'undefined' && process.env?.SKILLUNIT_WRITE === '1');
              try {
                await verifyTarget(record, shouldUpdate);
              } catch (e) {
                await ended(e);
                throw e;
              }
            }
            await write(record, key);
          },
        };
      };
      declare(register, title, steps, rest);
    } as UnitFn<Ctx>;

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
      if (place && typeof id === 'string' && UNIT_ID.test(id)) current.set(place.file, { id, file: checked?.file ?? '', order: 0 });
      const title = checked ? `file ${id}: ${checked.title}` : `setup ${String(id)}`;
      const key = keyOf('file:', id, place);
      const valid = typeof id === 'string' && UNIT_ID.test(id);
      const steps = (ctx: Ctx): UnitSteps => {
        const at = options.locate?.(ctx) ?? place ?? { file: '', line: 0 };
        const head = { skillunit: UNIT_CONTRACT, id, file: pathOf(at.file), line: at.line, test: title, kind: 'file' as const } as const;
        const failed = async (error: unknown) => {
          if (valid) await write({ ...head, status: 'failed', error: messageOf(error) }, key);
        };
        const passed = (): PassedFile => {
          const { file: skillFile, ...restSpec } = checked!;
          return { ...head, status: 'passed', skillFile, ...restSpec };
        };
        return declaredSteps(failed, problem, passed, key);
      };
      declare(register, title, steps, rest);
    };

  const unit = Object.assign(declareUnit(it, ''), {
    skip: declareUnit(it.skip, '.skip'),
    only: declareUnit(it.only, '.only'),
  }) as Unit<Ctx>;
  const setup = Object.assign(declareSetup(it, ''), {
    skip: declareSetup(it.skip, '.skip'),
    only: declareSetup(it.only, '.only'),
  });
  return { unit, setup };
}

// Node writer/reader lazy imports kept opaque to webpack and Vite so browser bundles stay clean.
let node: typeof import('./write.js') | undefined;
async function defaultWrite(record: UnitRecord, key: string): Promise<void> {
  node ??= await import(/* webpackIgnore: true */ /* @vite-ignore */ './write.js');
  node.writeUnit(record, key);
}
async function defaultRemove(record: UnitRecord, key: string): Promise<void> {
  node ??= await import(/* webpackIgnore: true */ /* @vite-ignore */ './write.js');
  node.removeUnit(record, key);
}
async function defaultReadSection(target: string): Promise<SectionView> {
  node ??= await import(/* webpackIgnore: true */ /* @vite-ignore */ './write.js');
  return node.readTargetSection(target);
}
async function defaultVerifyTarget(record: PassedUnit, write: boolean): Promise<void> {
  node ??= await import(/* webpackIgnore: true */ /* @vite-ignore */ './write.js');
  node.verifyTargetInline(record, write);
}
