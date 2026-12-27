import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';
import { CONTRACT, init, RUNNERS_DOC, suggestedRun } from './init.js';
import { ConfigError } from './problems.js';
import { RUNNERS } from './runners.js';

const roots: string[] = [];
function project(): string {
  const root = mkdtempSync(join(tmpdir(), 'skillunit-init-'));
  roots.push(root);
  writeFileSync(join(root, 'package.json'), JSON.stringify({ devDependencies: { vitest: '^5.0.0' } }));
  mkdirSync(join(root, 'skills', 'my-skill'), { recursive: true });
  writeFileSync(join(root, 'skills', 'my-skill', 'SKILL.md'), '# My skill\n');
  return root;
}
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

describe('init', () => {
  it('writes flat skillunit.yaml at the project root pointing at the skill folder', () => {
    const root = project();
    expect(init('skills/my-skill', root)).toEqual([
      'created skillunit.yaml',
      "next: verify or sync sections in existing Markdown with `unit(id, { target: './SKILL.md#section' }, ...)`, or generate full reference files with `setup()` after `import { setup, unit } from 'skillunit/vitest'`",
      'then: run `skillunit check --dry-run` to preview Markdown diffs, `skillunit check --write` to apply them, and `skillunit check` in CI',
    ]);
    expect(existsSync(join(root, 'skills', 'my-skill', 'skillunit.yaml'))).toBe(false);
    const config = loadConfig(join(root, 'skillunit.yaml'));
    expect(config.skill).toBe(join(root, 'skills', 'my-skill'));
    expect(config.configDir).toBe(root);
    expect(config.proof.run).toBe(suggestedRun(false));
    const text = readFileSync(join(root, 'skillunit.yaml'), 'utf8');
    expect(text).toContain(`run: "${suggestedRun(false)}"`);
    expect(text).not.toContain('proof:');
    expect(text).not.toContain('model:');
  });

  it('with a tsconfig.json, the suggested run type-checks before the tests', () => {
    const root = project();
    writeFileSync(join(root, 'tsconfig.json'), '{}\n');
    init('skills/my-skill', root);
    expect(readFileSync(join(root, 'skillunit.yaml'), 'utf8')).toContain(`run: "${suggestedRun(true)}"`);
  });

  it('with no folder, the skill is the current folder', () => {
    const root = project();
    init('.', root);
    expect(readFileSync(join(root, 'skillunit.yaml'), 'utf8')).toMatch(/^skill: \. +# base folder/m);
  });

  it('with no package.json, points at the JSON contract for a test in another runner or language', () => {
    const root = project();
    rmSync(join(root, 'package.json'));
    expect(init('skills/my-skill', root).at(-1)).toBe(`no package.json here: a test in another runner or language writes the records itself, as the JSON contract says: ${CONTRACT}`);
  });

  describe('the runner, from the `devDependencies` of package.json', () => {
    const inProject = (text: string) => {
      const root = project();
      writeFileSync(join(root, 'package.json'), text);
      const out = init('skills/my-skill', root);
      return { out, next: out.find((l) => l.startsWith('next:'))!, yaml: readFileSync(join(root, 'skillunit.yaml'), 'utf8') };
    };
    const having = (...names: string[]) => inProject(JSON.stringify({ devDependencies: Object.fromEntries(names.map((n) => [n, '^1.0.0'])) }));
    const entries = `the entries of the runners: ${RUNNERS_DOC}`;

    it.each(RUNNERS.flatMap((r) => r.packages.map((name) => [name, r] as const)))('%s: the import of its entry, and its command', (name, runner) => {
      const { out, next, yaml } = having('typescript', name);
      expect(next).toContain(`after \`import { setup, unit } from 'skillunit/${runner.entry}'\``);
      expect(out.join('\n')).not.toContain(RUNNERS_DOC);
      expect(yaml).toContain(`run: "${suggestedRun(false, runner)}"`);
      expect(yaml).toContain(runner.run(runner.file));
      expect(out.some((l) => l.includes('`skillunit/cypress/plugin`'))).toBe(runner.entry === 'cypress');
    });

    it('two packages of one runner are that runner', () => {
      expect(having('jest', '@jest/globals').next).toContain("from 'skillunit/jest'");
    });

    it('several runners: the table, with their names, and no import', () => {
      const { out, next } = having('jest', 'cypress');
      expect(next).toContain('from the entry of the runner that runs it');
      expect(out).toContain(`${entries} (the \`devDependencies\` here have Jest and Cypress)`);
      expect(out.join('\n')).not.toContain('import {');
    });

    it.each([
      ['no runner, as with `node:test`', JSON.stringify({ devDependencies: { typescript: '^6.0.0' } })],
      ['a runner that is no dev dependency', JSON.stringify({ dependencies: { vitest: '^5.0.0' } })],
      ['no `devDependencies`', '{}'],
      ['`devDependencies` that are no object', JSON.stringify({ devDependencies: 'vitest' })],
      ['a package.json that is no JSON', '{'],
    ])('%s: the table, and no import', (_what, text) => {
      const { out, next } = inProject(text);
      expect(next).toContain('from the entry of the runner that runs it');
      expect(out).toContain(`${entries} (the \`devDependencies\` here have none of them)`);
    });
  });

  it('refuses to overwrite skillunit.yaml', () => {
    const root = project();
    init('skills/my-skill', root);
    expect(() => init('skills/my-skill', root)).toThrow(ConfigError);
  });
});
