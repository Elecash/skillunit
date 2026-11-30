/**
 * A copy of the fixture in a temporary folder, for one runner: a library, `tinylib`, and the tests
 * of its skill. `run` calls the built SkillUnit CLI on it, which runs the tests through `proof.run`.
 * Its `node_modules` has the runners, from the workspace's, and the built package.
 */
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { runners, type Asserts, type Runner } from './runners.js';

const here = dirname(fileURLToPath(import.meta.url));
const workspace = resolve(here, '../../..');
const fixture = resolve(here, '../fixture');
export const EXPECTED = readFileSync(join(fixture, 'expected-SKILL.md'), 'utf8');

/** The variables that change what a runner does: the one that runs these scenarios sets some, and CI others. */
const LEFT_OUT = /_API_KEY$|^(?:CI|ELECTRON_RUN_AS_NODE|GITHUB_ACTIONS|NODE_OPTIONS|NODE_ENV|NODE_V8_COVERAGE|FORCE_COLOR|TEST|DEV|PROD|MODE)$|^(?:VITEST|JEST|NODE_TEST)/;
const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !LEFT_OUT.test(k))), NO_COLOR: '1' };

/** What is on the machine: Bun is a binary, and so is what Cypress runs, which `npx cypress install` downloads. */
const has = {
  bun: () => spawnSync('bun', ['--version'], { encoding: 'utf8' }).status === 0,
  cypress: () => /^\d/.test(spawnSync(process.execPath, [join(workspace, 'node_modules/cypress/bin/cypress'), 'version', '--component', 'binary'], { encoding: 'utf8', env }).stdout.trim()),
};
const missing = new Set(runners.flatMap((r) => (r.needs && !has[r.needs]() ? [r.needs] : [])));
for (const name of missing) console.warn(`The ${name} scenarios are skipped: ${name === 'bun' ? 'there is no `bun` on the PATH' : 'its binary is not installed (`npx cypress install`)'}.`);

/** What a runner needs may be missing on a machine, and the run says so; in CI it is installed, so a missing one fails. */
export const skipped = (runner: Runner) => runner.needs !== undefined && missing.has(runner.needs) && !process.env.CI;

export interface Run {
  code: number;
  report: Record<string, any>;
}

export interface UnitRecord {
  id: string;
  status: string;
  file: string;
  line: number;
  error?: string;
  kind?: string;
  body?: false;
}

/** `text`, with the assertions of `node:assert` made with the runner's own. */
function withAsserts(text: string, asserts: Asserts): string {
  const out = text
    .replace("import assert from 'node:assert/strict';", asserts.import)
    .replace(/assert\.equal\((.*), (\w+)\);/g, (_all, actual: string, expected: string) => asserts.equal(actual, expected))
    .replace(/assert\.fail\((.*)\);/g, 'throw new Error($1);');
  if (/\bassert\b/.test(out)) throw new Error('the fixture asserts with something `withAsserts` does not know');
  return out;
}

export class Project {
  readonly root: string;
  /** The temporary folder that holds the project. */
  private readonly outer: string;
  private static all: Project[] = [];

  /** A project whose test file is the fixture's, or the one at `file` with `text`, in a folder called `folder`. */
  constructor(
    readonly runner: Runner,
    other?: { file: string; text: string; run?: string },
    folder = 'project',
  ) {
    this.outer = realpathSync(mkdtempSync(join(tmpdir(), `runners-${runner.entry}-`)));
    this.root = join(this.outer, folder);
    mkdirSync(this.root);
    Project.all.push(this);
    for (const part of ['package.json', 'src']) cpSync(join(fixture, part), join(this.root, part), { recursive: true });
    this.install();
    for (const [path, text] of Object.entries(runner.files ?? {})) this.write(path, text);
    const skill = readFileSync(join(fixture, 'skill.test.js'), 'utf8');
    const file = other?.file ?? runner.test;
    this.write(file, other?.text ?? (runner.asserts ? withAsserts(skill, runner.asserts) : skill));
    this.write(join(dirname(file), 'skillunit.js'), `export { unit, ask, setup } from 'skillunit/${runner.entry}';\n`);
    this.write('skillunit.yaml', `skill: ./skill\nproof:\n  run: ${JSON.stringify(other?.run ?? runner.run(file))}\n`);
  }

  /**
   * The packages of the workspace, and a copy of the built SkillUnit as npm installs it: a link to
   * `packages/skillunit` is outside `node_modules` for a bundler, and Cypress's would compile it.
   */
  private install() {
    const from = join(workspace, 'node_modules');
    const to = join(this.root, 'node_modules');
    mkdirSync(to);
    for (const name of readdirSync(from)) if (name !== 'skillunit') symlinkSync(join(from, name), join(to, name));
    for (const part of ['bin', 'dist', 'package.json']) cpSync(join(workspace, 'packages/skillunit', part), join(to, 'skillunit', part), { recursive: true });
  }

  static removeAll() {
    for (const project of Project.all.splice(0)) rmSync(project.outer, { recursive: true, force: true });
  }

  read(path: string): string {
    return readFileSync(join(this.root, path), 'utf8');
  }

  write(path: string, text: string) {
    mkdirSync(dirname(join(this.root, path)), { recursive: true });
    writeFileSync(join(this.root, path), text);
  }

  /** Replaces `from` with `to` in a file. Throws when `from` is not there, so a stale scenario fails loudly. */
  edit(path: string, from: string, to: string) {
    const text = this.read(path);
    if (!text.includes(from)) throw new Error(`scenario edit: ${path} does not contain ${JSON.stringify(from)}`);
    this.write(path, text.replace(from, to));
  }

  /** The records of the last run, by id. */
  records(): Map<string, UnitRecord> {
    const dir = join(this.root, 'tmp/skill-units');
    const records = existsSync(dir) ? readdirSync(dir).map((f) => JSON.parse(readFileSync(join(dir, f), 'utf8')) as UnitRecord) : [];
    return new Map(records.map((r) => [r.id, r]));
  }

  /** Runs `skillunit <command> --reporter json`. */
  run(command: 'check' | 'proof', ...args: string[]): Run {
    const result = spawnSync(process.execPath, [join(this.root, 'node_modules/skillunit/bin/skillunit.js'), command, '--reporter', 'json', ...args], { cwd: this.root, encoding: 'utf8', env, maxBuffer: 64 * 1024 * 1024 });
    if (result.status === 2 || !result.stdout.trim()) throw new Error(`skillunit ${command} could not run (exit ${result.status}): ${result.stderr.trim()}`);
    return { code: result.status ?? -1, report: JSON.parse(result.stdout) };
  }
}

export const errors = (run: Run) => (run.report.proof.problems as any[]).filter((p) => p.severity === 'error');
export const lineOf = (text: string, needle: string) => text.split('\n').findIndex((l) => l.includes(needle)) + 1;
