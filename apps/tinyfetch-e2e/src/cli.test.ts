/** The built command, called the way a script calls it. */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { App, CLI } from './app.js';

afterAll(() => App.removeAll());

const run = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });

/**
 * A project with a skill and the one record its tests would leave: the `setup()` of `SKILL.md`,
 * with no unit and no question, so the questions are none. Without `proof.run`, `test` reads it.
 */
function tinyProject(prefix: string): { root: string; settings: string } {
  const root = mkdtempSync(join(tmpdir(), prefix));
  mkdirSync(join(root, 'skill'));
  writeFileSync(join(root, 'skill', 'SKILL.md'), '---\nname: tiny\ndescription: A tiny skill.\n---\n\n# Tiny\n\nRetry only GET requests.\n');
  mkdirSync(join(root, 'tmp/skill-units'), { recursive: true });
  const record = { skillunit: 2, id: 'tiny', file: 'tiny.test.ts', line: 1, test: 'file tiny: Tiny', status: 'passed', kind: 'file', skillFile: 'SKILL.md', title: 'Tiny', description: 'A tiny skill.', frontmatter: { name: 'tiny', description: 'A tiny skill.' } };
  writeFileSync(join(root, 'tmp/skill-units/tiny.json'), `${JSON.stringify(record, null, 2)}\n`);
  const settings = 'skill: ./skill\nproof: {}\n';
  writeFileSync(join(root, 'skillunit.yaml'), settings);
  return { root, settings };
}

describe('exit 2 with a JSON reporter', () => {
  it('prints the error as JSON on stdout as well as on stderr', () => {
    for (const args of [['proof', '--reporter', 'json', '--bogus'], ['check', '--json', '--config', 'missing.yaml']]) {
      const result = run(...args);
      expect(result.status).toBe(2);
      expect(result.stderr).toMatch(/^skillunit: /);
      const out = JSON.parse(result.stdout);
      expect(out).toMatchObject({ schema: 9, command: args[0], ok: false, error: { exit: 2 } });
      expect(result.stderr).toContain(out.error.message);
    }
  });

  it('prints nothing on stdout with the table reporter', () => {
    const result = run('proof', '--bogus');
    expect(result.status).toBe(2);
    expect(result.stdout).toBe('');
  });

  it('has no lint command', () => {
    const result = run('lint');
    expect(result.status).toBe(2);
    expect(result.stderr).toBe('skillunit: unknown command "lint". Run `skillunit --help`.\n');
  });
});

describe('--no-run with no records', () => {
  // A skill folder and no record in `proof.units`: no `setup()` declares any file.
  const root = mkdtempSync(join(tmpdir(), 'skillunit-no-records-'));
  mkdirSync(join(root, 'skill/features'), { recursive: true });
  writeFileSync(join(root, 'skill/SKILL.md'), '# Skill\n');
  writeFileSync(join(root, 'skill/features/a.md'), '# A\n');
  writeFileSync(join(root, 'skillunit.yaml'), 'skill: ./skill\nproof: {}\n');
  afterAll(() => rmSync(root, { recursive: true, force: true }));
  const command = (name: string) => spawnSync(process.execPath, [CLI, name, '--no-run', '--dry-run', '--reporter', 'json'], { cwd: root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });

  it('fails test as it fails check, with the same messages', () => {
    const test = command('test');
    const check = command('check');
    expect([test.status, check.status]).toEqual([1, 1]);
    const [t, c] = [JSON.parse(test.stdout), JSON.parse(check.stdout)];
    expect([t.ok, c.ok]).toEqual([false, false]);
    const messages = (problems: { message: string }[]) => problems.map((p) => p.message).sort();
    const expected = ['SKILL.md', 'features/a.md'].map((f) => `no \`setup()\` declares \`${f}\`: declare it in a test, or remove it from the skill folder`);
    expect(messages(c.proof.problems)).toEqual(expected);
    expect(messages(t.test.problems)).toEqual(expected);
  });
});

describe('a report through a pipe', () => {
  // A report far above the 64 KB a pipe holds: 3,000 files of the skill folder that no `setup()`
  // declares, since no test declares any.
  const root = mkdtempSync(join(tmpdir(), 'skillunit-pipe-'));
  mkdirSync(join(root, 'skill'));
  for (let i = 0; i < 3000; i++) writeFileSync(join(root, 'skill', `extra-file-number-${i}.md`), '# Extra\n');
  writeFileSync(join(root, 'skillunit.yaml'), 'skill: ./skill\nproof: {}\n');
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  // spawnSync reads stdout through a pipe, as `| jq` and a CI log do.
  const proof = (...args: string[]) =>
    spawnSync(process.execPath, [CLI, 'proof', ...args], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: { ...process.env, NO_COLOR: '1' } });

  it('arrives whole with the JSON reporter', () => {
    const result = proof('--reporter', 'json');
    expect(result.status).toBe(1);
    expect(result.stdout.length).toBeGreaterThan(256 * 1024);
    const report = JSON.parse(result.stdout);
    expect(report.proof.problems.filter((p: { message: string }) => p.message.startsWith('no `setup()` declares'))).toHaveLength(3000);
  });

  it.each(['table', 'github'])('ends with the status line with the %s reporter', (reporter) => {
    const result = proof('--reporter', reporter);
    expect(result.status).toBe(1);
    expect(result.stdout.length).toBeGreaterThan(64 * 1024);
    // Nx sets FORCE_COLOR, which wins over NO_COLOR.
    const last = result.stdout.replace(/\x1b\[[0-9;]*m/g, '').trimEnd().split('\n').at(-1);
    expect(last).toMatch(/^FAILED {2}proof 3,?000 errors/);
  });
});


describe('the decision model provider', () => {
  // Outside any git repository, so no .env above it supplies a key.
  const { root: project, settings } = tinyProject('skillunit-provider-');
  writeFileSync(join(project, 'mine.mjs'), "export default { id: 'mine', limits: { perQuestionTokens: 1000, perRequestTokens: 2000 }, decide: async () => { throw new Error('not sent'); } };\n");
  writeFileSync(join(project, 'module.yaml'), `${settings}model: ./mine.mjs\n`);
  afterAll(() => rmSync(project, { recursive: true, force: true }));

  const env = Object.fromEntries(
    Object.entries(process.env).filter(([k]) => !k.endsWith('_API_KEY') && k !== 'CLOUDFLARE_ACCOUNT_ID' && k !== 'CLOUDFLARE_API_TOKEN'),
  );
  const inProject = (...args: string[]) => spawnSync(process.execPath, [CLI, ...args], { cwd: project, encoding: 'utf8', env: { ...env, NO_COLOR: '1' } });

  it('names the key of the provider in use when it is missing, and needs none on a dry run', () => {
    const missing = inProject('test');
    expect(missing.status).toBe(2);
    expect(missing.stderr).toBe(
      'skillunit: TYPESAFE_API_KEY is not set. Add it to the environment, or to a .env file next to skillunit.yaml or at the root of the repository, or use --dry-run.\n',
    );
    expect(inProject('test', '--dry-run').status).toBe(0);
    const openai = inProject('test', '--provider', 'openai');
    expect(openai.status).toBe(2);
    expect(openai.stderr).toMatch(/^skillunit: OPENAI_API_KEY is not set\./);
    expect(inProject('test', '--provider', 'openai', '--dry-run').status).toBe(0);
    const gemini = inProject('test', '--provider', 'gemini');
    expect(gemini.status).toBe(2);
    expect(gemini.stderr).toMatch(/^skillunit: GEMINI_API_KEY is not set\./);
    expect(inProject('test', '--provider', 'gemini', '--dry-run').status).toBe(0);
    expect(inProject('test', '--provider', 'gemini', '--model', 'gemini-decision-2', '--dry-run').status).toBe(0);
    const cloudflare = inProject('test', '--provider', 'cloudflare');
    expect(cloudflare.status).toBe(2);
    expect(cloudflare.stderr).toMatch(/^skillunit: CLOUDFLARE_ACCOUNT_ID and CLOUDFLARE_API_TOKEN are not set\./);
    expect(inProject('test', '--provider', 'cloudflare', '--dry-run').status).toBe(0);
    expect(inProject('test', '--provider', 'cloudflare', '--model', 'clef-2', '--dry-run').status).toBe(0);
    expect(inProject('test', '--provider', 'cloudflare', '--model', 'clef-flash', '--dry-run').status).toBe(0);
  });

  it('takes --provider on test and check only, and only a provider that ships', () => {
    const unknown = inProject('test', '--provider', 'mistral');
    expect(unknown.status).toBe(2);
    expect(unknown.stderr).toBe('skillunit: --provider takes typesafe, openai, gemini, cloudflare; any other provider goes in a model module\n');
    expect(inProject('proof', '--provider', 'typesafe').stderr).toContain('proof does not take --provider');
  });

  it('--provider replaces a model module of the settings, and --model alone does not', () => {
    const model = inProject('test', '--config', 'module.yaml', '--model', 'jev-latest', '--dry-run');
    expect(model.status).toBe(2);
    expect(model.stderr).toContain('--model sets the model of a provider that ships with SkillUnit; the settings use a model module. Add --provider to use one');
    const provider = inProject('test', '--config', 'module.yaml', '--provider', 'typesafe', '--model', 'jev-latest');
    expect(provider.stderr).toContain('TYPESAFE_API_KEY is not set');
    expect(inProject('test', '--config', 'module.yaml', '--provider', 'typesafe', '--dry-run').status).toBe(0);
  });
});

describe('the table reporter by unit', () => {
  let app: App;
  let ids: string[];
  beforeAll(() => {
    app = App.copy('table');
    ids = (app.run('check', '--dry-run').report.units as { id: string }[]).map((u) => u.id);
  }, 120_000);
  const table = (...args: string[]) => {
    // Compare both renderings of the records produced in beforeAll.
    const result = spawnSync(process.execPath, [CLI, 'check', '--no-run', '--dry-run', ...args], { cwd: app.root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' } });
    expect(result.status, result.stderr).toBe(0);
    return result.stdout;
  };

  it('names every unit of tinyfetch once, in the order of its files', () => {
    expect(ids).toHaveLength(26);
    const heads = [...table().matchAll(/^ {4}(\S+) {2}(?:rule|decision|fact)$/gm)].map((m) => m[1]);
    expect(heads).toEqual(ids);
  });

  it('--compact: one row per unit', () => {
    const rows = [...table('--compact').matchAll(/^ {4}[✓✗~] (\S+) +(?:rule|decision|fact) /gm)].map((m) => m[1]);
    expect(rows).toEqual(ids);
  });
});

describe('the thresholds of a yes/no question', () => {
  const { root: project, settings } = tinyProject('skillunit-thresholds-');
  writeFileSync(join(project, 'low-yes.yaml'), `${settings}thresholds: { yes: 0.3 }\n`);
  afterAll(() => rmSync(project, { recursive: true, force: true }));

  const inProject = (...args: string[]) => spawnSync(process.execPath, [CLI, 'test', '--dry-run', ...args], { cwd: project, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } });
  const YES = 'thresholds.yes must be 0.5 or more: a lower one passes a question that expects yes when the model answers no';

  it('refuses --yes under 0.5 and --no from 0.5 up, and says why', () => {
    expect(inProject('--yes', '0.5', '--no', '0.49').status).toBe(0);
    const yes = inProject('--yes', '0.3');
    expect(yes.status).toBe(2);
    expect(yes.stderr).toBe(`skillunit: ${YES.replace('thresholds.yes', '--yes')}\n`);
    const no = inProject('--no', '0.6');
    expect(no.status).toBe(2);
    expect(no.stderr).toBe('skillunit: --no must be under 0.5: from 0.5 up, it passes a question that expects no when the model answers yes\n');
  });

  it('refuses the same in the settings', () => {
    const result = inProject('--config', 'low-yes.yaml');
    expect(result.status).toBe(2);
    expect(result.stderr).toMatch(/^skillunit: \S*low-yes\.yaml: /);
    expect(result.stderr).toContain(`low-yes.yaml: ${YES}\n`);
  });
});

describe('--changed on a copy of tinyfetch', () => {
  const table = (app: App, ...args: string[]) =>
    spawnSync(process.execPath, [CLI, ...args], { cwd: app.root, encoding: 'utf8', env: { ...process.env, NO_COLOR: '1' } })
      .stdout.replace(/\x1b\[[0-9;]*m/g, '')
      .trimEnd()
      .split('\n')
      .at(-1);

  it('an edit not committed counts: its questions are asked', () => {
    const app = App.copy('changed-tree');
    app.edit('skill/features/retries.md', '# tinyfetch', '# tinyfetch, edited');
    const run = app.run('test', '--changed', '--dry-run');
    expect(run.report.test.requests.map((r: any) => r.file)).toEqual(['features/retries.md']);
    expect(run.report.test.summary.tests).toBeGreaterThan(0);
  });

  it('asks about a changed expectation even when the skill matches its build', () => {
    const app = App.copy('changed-declaration');
    app.edit('src/skill/timeouts.test.ts', "expect: 'raise'", "expect: 'off'");
    const run = app.run('check', '--changed', '--dry-run');
    expect(run.code).toBe(0);
    expect(run.report.test.requests.map((r: any) => r.file)).toEqual(['features/timeouts.md']);
    expect(run.report.test.requests[0].verdicts[0].expect).toBe('off');
  });

  it('nothing changed: the summary says no question was about a changed file, and since which ref', () => {
    const app = App.copy('changed-none');
    const run = app.run('test', '--changed', '--dry-run');
    expect(run.report.test.summary.tests).toBe(0);
    expect(table(app, 'test', '--changed', '--no-run', '--dry-run', '--base', app.base)).toBe(`OK  test dry run ok: no question is about a file changed since ${app.base} (${app.base.slice(0, 7)})`);
  });
});
