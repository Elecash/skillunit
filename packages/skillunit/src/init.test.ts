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
  it('writes the settings at the project root, pointing at the skill folder', () => {
    const root = project();
    expect(init('skills/my-skill', root)).toEqual([
      'created skillunit.yaml',
      "next: in a test, declare each file of the skill with `setup()` and each unit with `unit()`, after `import { ask, setup, unit } from 'skillunit/vitest'`, and set `proof.run` in skillunit.yaml to the command that runs those tests",
      'then: run `skillunit proof --write` to build ./skills/my-skill, and `skillunit check` to check it',
    ]);
    expect(existsSync(join(root, 'specs'))).toBe(false);
    expect(existsSync(join(root, 'skills', 'my-skill', 'skillunit.yaml'))).toBe(false);
    const config = loadConfig(join(root, 'skillunit.yaml'));
    expect(config.skill).toBe(join(root, 'skills', 'my-skill'));
    expect(config.configDir).toBe(root);
    // Building the skill from the tests is there to turn on, commented out.
    expect(config.proof).toBeUndefined();
    const text = readFileSync(join(root, 'skillunit.yaml'), 'utf8');
    expect(text).toContain('\n# proof: { run: "npx vitest run skill.test" }   # the test files that declare them: *.skill.test.ts\n');
    expect(text).not.toContain('source');
    expect(text).not.toContain('specs');
  });

  it('with a tsconfig.json, the proof.run it suggests type-checks before the tests', () => {
    const root = project();
    writeFileSync(join(root, 'tsconfig.json'), '{}\n');
    init('skills/my-skill', root);
    expect(readFileSync(join(root, 'skillunit.yaml'), 'utf8')).toContain('\n# proof: { run: "npx tsc --noEmit && npx vitest run skill.test" }   # the type-check, then the test files that declare them: *.skill.test.ts\n');
  });

  it('with no folder, the skill is the current folder', () => {
    const root = project();
    init('.', root);
    expect(readFileSync(join(root, 'skillunit.yaml'), 'utf8')).toMatch(/^skill: \. +# folder with SKILL\.md$/m);
  });

  it('with no SKILL.md, says so, and gives the same steps, which build it', () => {
    const root = project();
    const out = init('skills/other', root);
    expect(out).toEqual([
      'created skillunit.yaml',
      'there is no SKILL.md in ./skills/other yet: the steps below build it from your tests',
      "next: in a test, declare each file of the skill with `setup()` and each unit with `unit()`, after `import { ask, setup, unit } from 'skillunit/vitest'`, and set `proof.run` in skillunit.yaml to the command that runs those tests",
      'then: run `skillunit proof --write` to build ./skills/other, and `skillunit check` to check it',
    ]);
  });

  it('with no package.json, points at the JSON contract for a test in another runner or language', () => {
    const root = project();
    rmSync(join(root, 'package.json'));
    expect(init('skills/my-skill', root).at(-1)).toBe(`no package.json here: a test in another runner or language writes the records itself, as the JSON contract says: ${CONTRACT}`);
  });

  describe('the runner, from the `devDependencies` of package.json', () => {
    /** What `init` prints and writes in a project whose `package.json` is `text`. */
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
      expect(next).toContain(`with \`unit()\`, after \`import { ask, setup, unit } from 'skillunit/${runner.entry}'\`, and set`);
      expect(out.join('\n')).not.toContain(RUNNERS_DOC);
      expect(yaml).toContain(`# proof: { run: "${suggestedRun(false, runner)}" }   # the test file`);
      expect(yaml).toContain(runner.run(runner.file));
      expect(out.some((l) => l.includes('`skillunit/cypress/plugin`'))).toBe(runner.entry === 'cypress');
    });

    it('two packages of one runner are that runner', () => {
      expect(having('jest', '@jest/globals').next).toContain("from 'skillunit/jest'");
    });

    it('several runners: the table, with their names, and no import', () => {
      const { out, next } = having('jest', 'cypress');
      expect(next).toContain('with `unit()`, from the entry of the runner that runs it, and set');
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
