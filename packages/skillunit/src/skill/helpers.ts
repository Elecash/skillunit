// Shared test helpers for SkillUnit's own skill tests and CLI tests.
import { spawn } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { COMMON_OPTIONS, INIT, OPTIONS } from '../commands.js';
import { CONFIG_FILE, loadConfig } from '../config.js';
import { runProof, type ProofResult } from '../proof/layer.js';
import type { CheckReport } from '../report/types.js';
import type { UnitRecord } from '../unit/contract.js';
import { createUnit, type CreateUnitOptions, type RunnerIt } from '../unit/create.js';
import { key } from '../unit/key.js';
import { readTargetSection } from '../unit/write.js';

const folders: string[] = [];
/** A new folder for one test. `cleanUp` takes them all away. */
export function scratch(name: string): string {
  const dir = mkdtempSync(join(tmpdir(), `skillunit-skill-${name}-`));
  folders.push(dir);
  return dir;
}
export const cleanUp = () => folders.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));

/**
 * An in-process runner for examples that call `setup()` and `unit()` without colliding with this
 * repository's own skill records.
 */
export function runner(opts: Pick<CreateUnitOptions<unknown>, 'readSection'> = {}) {
  const tests: { fn: (ctx: unknown) => unknown }[] = [];
  const { records, write } = memoryWriter();
  const add = (_name: string, fn: (ctx: unknown) => unknown) => void tests.push({ fn });
  const it = Object.assign(add, { skip: () => {}, only: add }) as unknown as RunnerIt<unknown>;
  const { unit, setup } = createUnit(it, { write, ...opts });
  const run = async () => {
    const out: string[] = [];
    for (const t of tests.splice(0)) {
      try {
        await t.fn({});
        out.push('ok');
      } catch (e) {
        out.push((e as Error).message);
      }
    }
    return out;
  };
  return { unit, setup, records, run };
}

/**
 * A `write` for `createUnit` that keeps records in memory keyed the same way files are keyed.
 */
export function memoryWriter() {
  const records: UnitRecord[] = [];
  const keys: string[] = [];
  const write = (record: UnitRecord, key: string) => {
    const i = keys.indexOf(key);
    if (i >= 0) records[i] = record;
    else keys.push(key), records.push(record);
  };
  return { records, write };
}

/** The package's `package.json`: its name, its entry points and its command. */
export const PACKAGE = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
  name: string;
  bin: Record<string, string>;
  exports: Record<string, unknown>;
};
/** The command a project runs: `skillunit`. */
export const BIN = Object.keys(PACKAGE.bin)[0]!;
/** An entry point of the package as a project imports it, from its key in `exports`: `skillunit/vitest`. */
export const entry = (key: string) => `${PACKAGE.name}/${key.replace(/^\.\//, '')}`;

const TSX = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
const CLI = fileURLToPath(new URL('../cli.ts', import.meta.url));

export interface Ran {
  status: number | null;
  stdout: string;
  stderr: string;
}

/** `skillunit <args>` as a process, from source, in `cwd`. */
export function cli(cwd: string, args: string[], env: Record<string, string> = {}): Promise<Ran> {
  const clean: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' };
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--import', TSX, CLI, ...args], { cwd, env: { ...clean, ...env } });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (d) => (stdout += d));
    child.stderr.on('data', (d) => (stderr += d));
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}

/** The report a run printed with `--json`. */
export const report = (ran: Ran) => JSON.parse(ran.stdout) as CheckReport;

/** The test file of a project. */
export const TEST_FILE = 'skill.test.ts';

export interface Project {
  root: string;
  /** The skill folder: `skill`. */
  skill: string;
  /** Runs check/build in-process with the project's settings. */
  proof(options?: { write?: boolean; noRun?: boolean; dryRun?: boolean }): ProofResult;
  read(file: string): string;
  write(file: string, text: string): void;
}

/**
 * A project in a scratch folder: `skillunit.yaml` with `skill: ./skill`, `skill.test.ts`, and
 * records in `tmp/skill-units` produced by `declare`.
 */
export async function project(
  declare: (r: ReturnType<typeof runner>) => void,
  options: { test?: string; settings?: string; files?: Record<string, string> } = {},
): Promise<Project> {
  const root = scratch('project');
  const write = (file: string, text: string) => {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  };
  write(CONFIG_FILE, options.settings ?? 'skill: ./skill\n');
  write(TEST_FILE, options.test ?? '');
  for (const [file, text] of Object.entries(options.files ?? {})) write(file, text);
  const configFile = join(root, CONFIG_FILE);
  const loaded = loadConfig(configFile);
  const skillDir = loaded.skill;
  const r = runner({ readSection: (target) => readTargetSection(target, root, skillDir) });
  declare(r);
  await r.run();
  r.records.forEach((record, i) => write(`tmp/skill-units/${i}-${record.id}.json`, `${JSON.stringify({ ...record, file: TEST_FILE }, null, 2)}\n`));
  return {
    root,
    skill: skillDir,
    proof: (o = {}) =>
      runProof({
        skill: skillDir,
        config: loadConfig(configFile).proof,
        configFile,
        write: o.write ?? false,
        noRun: o.noRun ?? false,
        dryRun: o.dryRun ?? false,
      }).result,
    read: (file) => readFileSync(join(root, file), 'utf8'),
    write,
  };
}

/** A command of `skillunit`, by a name the command table has. */
export type Command = keyof typeof OPTIONS | typeof INIT;
export const command = key<Record<Command, unknown>>;
/** An option of `command`, by a name the command table gives it. */
export const option = <C extends keyof typeof OPTIONS>(_command: C, flag: (typeof OPTIONS)[C][number] | (typeof COMMON_OPTIONS)[number]) => flag;
