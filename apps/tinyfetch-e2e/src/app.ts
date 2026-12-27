/**
 * A copy of apps/tinyfetch in a temporary git repository: the base commit is the app as it is, a
 * scenario changes it and commits, and `run` calls the built SkillUnit CLI on the copy. `check`
 * runs the app's tests through `run`, which type-checks them first with `../../tools/tsc.mjs`.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const workspace = resolve(here, '../../..');
const appSource = join(workspace, 'apps', 'tinyfetch');
export const CLI = join(workspace, 'packages', 'skillunit', 'dist', 'cli.js');
const require = createRequire(import.meta.url);
const typescript = dirname(require.resolve('typescript/package.json'));
const vitest = join(workspace, 'node_modules', 'vitest');
const prettier = dirname(require.resolve('prettier/package.json', { paths: [join(workspace, 'packages', 'skillunit')] }));

export interface Run {
  code: number;
  report: Record<string, any>;
  stderr: string;
}

export class App {
  readonly root: string;
  readonly base: string;
  private readonly outer: string;
  private static all: App[] = [];

  private constructor(name: string) {
    this.outer = mkdtempSync(join(tmpdir(), `tinyfetch-${name}-`));
    this.root = join(this.outer, 'apps', 'tinyfetch');
    mkdirSync(this.root, { recursive: true });
    symlinkSync(join(workspace, 'tools'), join(this.outer, 'tools'), 'dir');
    for (const part of ['src', 'skill', 'skillunit.yaml', 'tsconfig.json', 'package.json', 'vitest.config.ts']) {
      cpSync(join(appSource, part), join(this.root, part), { recursive: true });
    }
    mkdirSync(join(this.root, 'node_modules', '.bin'), { recursive: true });
    symlinkSync(typescript, join(this.root, 'node_modules', 'typescript'), 'dir');
    symlinkSync(vitest, join(this.root, 'node_modules', 'vitest'), 'dir');
    symlinkSync(join(vitest, 'vitest.mjs'), join(this.root, 'node_modules', '.bin', 'vitest'));
    symlinkSync(join(workspace, 'packages', 'skillunit'), join(this.root, 'node_modules', 'skillunit'), 'dir');
    symlinkSync(prettier, join(this.root, 'node_modules', 'prettier'), 'dir');
    symlinkSync(join(prettier, 'bin', 'prettier.cjs'), join(this.root, 'node_modules', '.bin', 'prettier'));
    writeFileSync(join(this.root, '.gitignore'), 'node_modules\nreports\ntmp\n');
    this.git('init', '-q');
    this.git('symbolic-ref', 'HEAD', 'refs/heads/main');
    this.commit('base');
    this.base = this.git('rev-parse', 'HEAD').trim();
  }

  static copy(name: string): App {
    const app = new App(name);
    App.all.push(app);
    return app;
  }

  static removeAll() {
    for (const app of App.all.splice(0)) rmSync(app.outer, { recursive: true, force: true });
  }

  git(...args: string[]): string {
    return execFileSync('git', ['-c', 'user.name=Scenario', '-c', 'user.email=scenario@example.com', '-c', 'commit.gpgsign=false', ...args], {
      cwd: this.root,
      encoding: 'utf8',
    });
  }

  read(path: string): string {
    return readFileSync(join(this.root, path), 'utf8');
  }

  write(path: string, text: string) {
    writeFileSync(join(this.root, path), text);
  }

  edit(path: string, from: string, to: string) {
    const text = this.read(path);
    if (!text.includes(from)) throw new Error(`scenario edit: ${path} does not contain ${JSON.stringify(from)}`);
    this.write(path, text.replace(from, to));
  }

  commit(message: string) {
    this.git('add', '-A');
    this.git('commit', '-q', '--allow-empty', '-m', message);
  }

  /** Builds `skill` from the tests, as someone does after editing them. */
  build() {
    const run = this.run('check', '--write');
    if (run.report.proof.files.some((f: { state: string }) => f.state === 'broken')) {
      throw new Error(`the build failed: ${JSON.stringify(run.report.proof.problems.map((p: { message: string }) => p.message))}`);
    }
  }

  /** Runs `skillunit check --reporter json` on the copy. */
  run(command: 'check', ...args: string[]): Run {
    const result = spawnSync(process.execPath, [CLI, command, '--reporter', 'json', ...args], {
      cwd: this.root,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1' },
      maxBuffer: 64 * 1024 * 1024,
    });
    if (result.status === 2 || !result.stdout.trim()) {
      throw new Error(`skillunit ${command} could not run (exit ${result.status}): ${result.stderr.trim()}`);
    }
    return { code: result.status ?? -1, report: JSON.parse(result.stdout), stderr: result.stderr };
  }
}
