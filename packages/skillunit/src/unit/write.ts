/**
 * The default `write` of `createUnit`, for runners in Node: the record goes to
 * `<proof.units>/<id>.<hash>.json` of the nearest `skillunit.yaml` above the working directory,
 * with `file` made relative to that file's folder.
 */
import { isUtf8 } from 'node:buffer';
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, isAbsolute, join, relative, resolve } from 'node:path';
import { CONFIG_FILE, DEFAULT_PROOF_UNITS, loadConfig } from '../config.js';
import { proveSingleTargetUnit } from '../proof/targets.js';
import { createSectionView, findSection, parseSections, type SectionView } from '../units/sections.js';
import { parseTarget, type PassedUnit, type UnitRecord } from './contract.js';

interface Target {
  /** Folder of `skillunit.yaml`. */
  root: string;
  /** Folder of the skill (`skill` in `skillunit.yaml`). */
  skill: string;
  /** Where units go. */
  units: string;
}

const targets = new Map<string, Target>();

/** Writes a record. `from` is the folder the search for `skillunit.yaml` starts at. */
export function writeUnit(record: UnitRecord, key: string, from = process.cwd()): string {
  const found = findUnitsTarget(from);
  if (!found) {
    if ('target' in record && record.target) return '';
    throw new Error(`unit: no ${CONFIG_FILE} in ${resolve(from)} or a folder above it; run the tests from the project that has one`);
  }
  const { root, units } = found;
  const file = isAbsolute(record.file) ? relative(root, record.file).split('\\').join('/') : record.file;
  mkdirSync(units, { recursive: true });
  const path = join(units, `${record.id}.${hash(key)}.json`);
  writeFileSync(path, `${JSON.stringify({ ...record, file }, null, 2)}\n`);
  return path;
}

/** Deletes the file `writeUnit` writes for `record` and `key`, when it is there. */
export function removeUnit(record: UnitRecord, key: string, from = process.cwd()): void {
  const found = findUnitsTarget(from);
  if (!found) {
    if ('target' in record && record.target) return;
    throw new Error(`unit: no ${CONFIG_FILE} in ${resolve(from)} or a folder above it; run the tests from the project that has one`);
  }
  rmSync(join(found.units, `${record.id}.${hash(key)}.json`), { force: true });
}

/** Finds the nearest `skillunit.yaml` at or above `from` (stopping at the git repository root), returning `undefined` when absent. */
export function findUnitsTarget(from: string): Target | undefined {
  const start = resolve(from);
  if (targets.has(start)) return targets.get(start);
  for (let dir = start; ; dir = dirname(dir)) {
    const file = join(dir, CONFIG_FILE);
    if (existsSync(file)) {
      const cfg = loadConfig(file);
      const target = { root: dir, skill: cfg.skill, units: cfg.proof.units };
      targets.set(start, target);
      return target;
    }
    if (existsSync(join(dir, '.git')) || dirname(dir) === dir) break;
  }
  return undefined;
}

/** The folder of the nearest `skillunit.yaml` at or above `from`, and its `proof.units`. */
export function unitsTarget(from: string): Target {
  const found = findUnitsTarget(from);
  if (found) return found;
  throw new Error(`unit: no ${CONFIG_FILE} in ${resolve(from)} or a folder above it; run the tests from the project that has one`);
}

/** Finds the nearest enclosing Git boundary (directory or worktree `.git` file) at or above `from`. */
function findGitRoot(from: string): string | undefined {
  for (let dir = resolve(from); ; dir = dirname(dir)) {
    if (existsSync(join(dir, '.git'))) return dir;
    if (dirname(dir) === dir) return undefined;
  }
}

/** Resolves the base directory for a zero-config target file without ever escaping the enclosing Git repository (or `from` when outside Git). */
function resolveZeroConfigBase(from: string, file: string): string {
  const start = resolve(from);
  if (existsSync(join(start, file))) return start;
  const gitRoot = findGitRoot(start);
  if (!gitRoot || gitRoot === start) return start;
  for (let dir = dirname(start); ; dir = dirname(dir)) {
    if (existsSync(join(dir, file))) return dir;
    if (dir === gitRoot || dirname(dir) === dir) break;
  }
  return start;
}

/** Reads and parses a `#heading` section from a target Markdown file under the skill folder (or `from` / git root when no `skillunit.yaml` exists). */
export function readTargetSection(target: string, from = process.cwd(), skillDir?: string): SectionView {
  const { file, heading } = parseTarget(target);
  if (heading === undefined) {
    throw new Error(`u.section requires a heading target such as \`${file}#section-slug\``);
  }
  const base = skillDir ?? findUnitsTarget(from)?.skill ?? resolveZeroConfigBase(from, file);
  let full = base;
  for (const part of file.split('/')) {
    full = join(full, part);
    if (lstatSync(full).isSymbolicLink()) throw new Error('target paths cannot contain symbolic links');
  }
  if (!lstatSync(full).isFile()) throw new Error(`expected a Markdown file at ${file}`);
  const bytes = readFileSync(full);
  if (!isUtf8(bytes)) throw new Error(`expected UTF-8 Markdown at ${file}`);
  const lines = bytes.toString().split(/(?<=\n)/);
  const section = findSection(parseSections(lines), heading, file);
  return createSectionView(section, lines);
}

/**
 * Target units are verified inline by `verifyTargetInline` during normal test runs, so skip
 * writing record files unless `skillunit proof`, `skillunit test`, or `skillunit check`
 * (`SKILLUNIT_PROOF=1`) is orchestrating the run.
 */
export const skipTargetRecord = (record: UnitRecord): boolean =>
  'target' in record && Boolean(record.target) && process.env.SKILLUNIT_PROOF !== '1';

/** Shared `write`, `remove`, and inline `verifyTarget` options for Node-based test runners. */
export function nodeUnitOptions(options: { updateHint?: string } = {}) {
  return {
    write: (record: UnitRecord, key: string) => (skipTargetRecord(record) ? undefined : writeUnit(record, key)),
    remove: (record: UnitRecord, key: string) => (skipTargetRecord(record) ? undefined : removeUnit(record, key)),
    verifyTarget: (record: PassedUnit, write: boolean) => verifyTargetInline(record, write, process.cwd(), options.updateHint),
  };
}

/**
 * Verifies (or updates when `write` is true) a `target` unit directly inside a normal test run.
 * Skipped when `SKILLUNIT_PROOF=1`, where `skillunit proof` validates and writes across all units.
 */
export function verifyTargetInline(record: PassedUnit, write: boolean, from = process.cwd(), updateHint?: string): void {
  if (!record.target || process.env.SKILLUNIT_PROOF === '1') return;
  const found = findUnitsTarget(from);
  const base = found?.skill ?? resolveZeroConfigBase(from, parseTarget(record.target).file);
  const res = proveSingleTargetUnit(base, record, write, { hasConfig: Boolean(found), updateHint });
  if (!res.ok) throw new Error(res.error ?? `target verification failed for ${record.target}`);
}

/** FNV-1a, 32 bits, as 8 hex digits: short, and the same on every machine. */
function hash(text: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return (h >>> 0).toString(16).padStart(8, '0');
}
