/** The built command, called the way a script calls it. */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { App, CLI } from './app.js';

afterAll(() => App.removeAll());

const run = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });

describe('exit 2 with a JSON reporter and 1.0 migration errors', () => {
  it('prints the error as JSON on stdout as well as on stderr', () => {
    for (const args of [['check', '--reporter', 'json', '--bogus'], ['check', '--json', '--config', 'missing.yaml']]) {
      const result = run(...args);
      expect(result.status).toBe(2);
      expect(result.stderr).toMatch(/^skillunit: /);
      const out = JSON.parse(result.stdout);
      expect(out).toMatchObject({ schema: 10, command: 'check', ok: false, error: { exit: 2 } });
      expect(result.stderr).toContain(out.error.message);
    }
  });

  it('prints nothing on stdout with the table reporter', () => {
    const result = run('check', '--bogus');
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
  });

  it('gives explicit migration guidance for removed 0.7 commands and flags', () => {
    const proof = run('proof');
    expect(proof.status).toBe(2);
    expect(proof.stderr).toContain('replaced by `skillunit check`');

    const testCmd = run('test');
    expect(testCmd.status).toBe(2);
    expect(testCmd.stderr).toContain('decision-model questions');

    const provider = run('check', '--provider', 'typesafe');
    expect(provider.status).toBe(2);
    expect(provider.stderr).toContain('removed in SkillUnit 1.0');

    const conflict = run('check', '--write', '--dry-run');
    expect(conflict.status).toBe(2);
    expect(conflict.stderr).toContain('cannot be combined');

    const lint = run('lint');
    expect(lint.status).toBe(2);
    expect(lint.stderr).toBe('skillunit: unknown command "lint". Run `skillunit --help`.\n');
  });
});

describe('--no-run with no records', () => {
  const root = mkdtempSync(join(tmpdir(), 'skillunit-no-records-'));
  mkdirSync(join(root, 'skill/features'), { recursive: true });
  writeFileSync(join(root, 'skill/SKILL.md'), '# Skill\n');
  writeFileSync(join(root, 'skill/features/a.md'), '# A\n');
  writeFileSync(join(root, 'skillunit.yaml'), 'skill: ./skill\n');
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('fails check with an explicit missing-records message', () => {
    const checked = spawnSync(process.execPath, [CLI, 'check', '--no-run', '--reporter', 'json'], { cwd: root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
    expect(checked.status).toBe(1);
    const parsed = JSON.parse(checked.stdout);
    expect(parsed.ok).toBe(false);
    expect(parsed.proof.problems.map((p: { message: string }) => p.message)).toEqual([
      'no records found in `tmp/skill-units` with `--no-run`: run your tests first, or run `skillunit check` without `--no-run`.',
    ]);
  });
});

describe('a report through a pipe', () => {
  const root = mkdtempSync(join(tmpdir(), 'skillunit-pipe-'));
  mkdirSync(join(root, 'skill'));
  mkdirSync(join(root, 'tmp/skill-units'), { recursive: true });
  writeFileSync(join(root, 'tests.ts'), '');
  writeFileSync(
    join(root, 'tmp/skill-units/demo.json'),
    `${JSON.stringify({
      skillunit: 3,
      status: 'passed',
      kind: 'file',
      id: 'demo',
      file: 'tests.ts',
      line: 1,
      test: 'file demo',
      skillFile: 'SKILL.md',
      title: 'Demo',
      description: 'Demo skill.',
      frontmatter: { name: 'demo', description: 'Demo skill.' },
    })}\n`,
  );
  writeFileSync(
    join(root, 'skill/SKILL.md'),
    "---\nname: demo\ndescription: Demo skill.\n---\n\n<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->\n\n# Demo\n\nDemo skill.\n",
  );
  for (let i = 0; i < 3000; i++) writeFileSync(join(root, 'skill', `extra-file-number-${i}.md`), '# Extra\n');
  writeFileSync(join(root, 'skillunit.yaml'), 'skill: ./skill\n');
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  const check = (...args: string[]) =>
    spawnSync(process.execPath, [CLI, 'check', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NO_COLOR: '1' } });

  it('arrives whole with the JSON reporter', () => {
    const result = check('--reporter', 'json');
    expect(result.status).toBe(1);
    expect(result.stdout.length).toBeGreaterThan(256 * 1024);
    const report = JSON.parse(result.stdout);
    expect(report.proof.problems.filter((p: { message: string }) => p.message.startsWith('no `setup()` declares'))).toHaveLength(3000);
  });

  it.each(['table', 'github'])('ends with the status line with the %s reporter', (reporter) => {
    const result = check('--reporter', reporter);
    expect(result.status).toBe(1);
    expect(result.stdout.length).toBeGreaterThan(64 * 1024);
    const last = result.stdout.replace(/\x1b\[[0-9;]*m/g, '').trimEnd().split('\n').at(-1);
    expect(last).toMatch(/^FAILED {2}check 3,?000 errors/);
  });
});

describe('the table reporter by unit', () => {
  let app: App;
  let ids: string[];
  beforeAll(() => {
    app = App.copy('table');
    ids = (app.run('check').report.units as { id: string }[]).map((u) => u.id);
  }, 120_000);
  const table = (...args: string[]) => {
    const result = spawnSync(process.execPath, [CLI, 'check', '--no-run', ...args], { cwd: app.root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout;
  };

  it('names every unit of tinyfetch once, in the order of its files', () => {
    expect(ids).toHaveLength(26);
    const heads = [...table().matchAll(/^ {4}(\S+) {2}(?:rule|decision|fact)$/gm)].map((m) => m[1]);
    expect(heads).toEqual(ids);
  });

  it('--compact: one row per unit', () => {
    const rows = [...table('--compact').matchAll(/^ {4}[✓✗~–] (\S+) +(?:rule|decision|fact) /gm)].map((m) => m[1]);
    expect(rows).toEqual(ids);
  });
});
