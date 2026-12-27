/**
 * Runner lifecycle, stack frame placement, and error formatting helpers for `createUnit`.
 * Zero Node imports so browser bundles stay clean.
 */
import { frameOf } from './frame.js';
import type { PassedUnit, UnitKind, UnitSpec } from './types.js';

/** Where a unit is declared. `file` is a path or a `file:` URL. */
export interface UnitPlace {
  file: string;
  line: number;
}

/** The steps of one run of a test, which `CreateUnitOptions.test` puts in the order of its runner. */
export interface UnitSteps {
  /** Writes the record that says the test did not finish. Throws when the declaration has a mistake. */
  start(): Promise<void>;
  /** Runs the body. */
  body(): unknown;
  /**
   * Writes how the test ended: with the error the body threw or the runner reported, or with none.
   * With none, checks what a passed body must have done, throwing when it did not.
   */
  end(error?: unknown): Promise<void>;
}

/** Files of this helper, whose frames the stack of a call to `unit` starts with. */
const OWN = new Set<string>();
export function ownFile(url: string): void {
  OWN.add(pathOf(url));
}
ownFile(import.meta.url);

export const UNFINISHED = 'the test did not finish, because it timed out or the run stopped before it ended';

/** The error an entry ends a test with when the runner says it was skipped from inside its body. */
export const SKIPPED = Symbol('the test was skipped');

/**
 * The function a runner gets for a test. It declares no parameter: Mocha, Jasmine, Jest and Bun
 * read a test function that declares one as a test that calls `done`, and Playwright Test refuses
 * any first parameter that is not a destructuring pattern. The context is the first argument when
 * the runner passes one, or else `this`.
 */
export function testOf<Ctx>(run: (ctx: Ctx) => Promise<void>): () => Promise<void> {
  return async function (this: unknown) {
    await run((arguments.length ? arguments[0] : this) as Ctx);
  };
}

/** Runs the steps of a test that ends with its body. */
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

/** The sentence a test is titled with: what the unit says. */
export function sentence(kind: UnitKind, spec: UnitSpec): string {
  return (kind === 'rule' ? spec.do : kind === 'fact' ? spec.value : spec.decide) ?? spec.when ?? spec.target ?? '';
}

/** The keys of the spec, in the contract's order, without the ones it leaves out. */
export function copySpec(spec: UnitSpec): Pick<PassedUnit, 'when' | 'do' | 'decide' | 'paths' | 'unknown' | 'evenWhen' | 'values'> {
  const out: ReturnType<typeof copySpec> = {};
  if (spec.when !== undefined) out.when = spec.when;
  if (spec.do !== undefined) out.do = spec.do;
  if (spec.decide !== undefined) out.decide = spec.decide;
  if (spec.paths !== undefined) out.paths = spec.paths.map((p) => ({ path: p.path, when: p.when }));
  if (spec.unknown !== undefined) out.unknown = spec.unknown;
  if (spec.evenWhen !== undefined) out.evenWhen = spec.evenWhen;
  if (spec.values !== undefined) out.values = { ...spec.values };
  return out;
}

/** The message of an error, as the record keeps it: plain text without ANSI escapes. */
export function messageOf(error: unknown): string {
  return plainMessage(error).replace(/\x1b\[[0-9;]*m/g, '');
}

function plainMessage(error: unknown): string {
  if (typeof error === 'string') return error;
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
  return /^\/[A-Za-z]:\//.test(path) ? path.slice(1) : path;
}
