/**
 * The same library and the same tests of its skill on each runner SkillUnit has an entry for: the
 * skill is built, checked, and reported when the code no longer does what it says.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { errors, EXPECTED, lineOf, Project, skipped } from './project.js';
import { fileOf, runners } from './runners.js';

afterAll(() => Project.removeAll());

const SOURCE = 'src/index.js';

for (const runner of runners) {
  describe.skipIf(skipped(runner))(`${runner.name}, with skillunit/${runner.entry}`, () => {
    const project = new Project(runner);
    const source = project.read(SOURCE);
    const failures = (code: number, run: ReturnType<Project['run']>) => {
      expect(run.code, JSON.stringify(run.report.proof.problems, null, 2)).toBe(code);
      return errors(run);
    };

    it('1. proof --write from an empty skill folder builds it, and the skipped unit leaves no record', () => {
      const run = project.run('proof', '--write');
      expect(failures(0, run)).toEqual([]);
      expect(run.report.proof.summary).toMatchObject({ units: 2, proved: 2, declared: 0, failed: 0 });
      expect([...project.records().keys()].sort()).toEqual(['default-timeout', 'no-connect-timeout', 'own-timeout', 'tinylib']);
    });

    it('2. check --dry-run passes', () => {
      const run = project.run('check', '--dry-run');
      expect(failures(0, run)).toEqual([]);
      expect(run.report.test.summary).toMatchObject({ tests: 1 });
    });

    it('3. each record names the test file and the line of its declaration', () => {
      const text = project.read(runner.test);
      const records = project.records();
      const places = [...records.values()].map((r) => [r.id, r.file, r.line]);
      expect(Object.fromEntries(places.map(([id, ...place]) => [id, place]))).toEqual({
        tinylib: [runner.test, lineOf(text, "setup('tinylib'")],
        // `unit(` is on the line before its id.
        'default-timeout': [runner.test, lineOf(text, "'default-timeout',") - 1],
        'own-timeout': [runner.test, lineOf(text, "'own-timeout',") - 1],
        'no-connect-timeout': [runner.test, lineOf(text, "ask('no-connect-timeout'")],
      });
    });

    it('4. a changed default: the tests pass, and proof fails on the line of the Value, with both texts', () => {
      project.edit(SOURCE, '10_000', '5_000');
      const run = project.run('proof');
      project.write(SOURCE, source);
      const found = failures(1, run);
      expect(run.report.proof.run.status).toBe(0);
      expect(found).toHaveLength(1);
      expect(found[0]).toMatchObject({ file: 'SKILL.md', line: lineOf(EXPECTED, 'Value:'), unit: 'default-timeout', lines: { build: 'Value: the request waits 5 seconds.', skill: 'Value: the request waits 10 seconds.' } });
      expect(found[0].message).toContain('the build has `Value: the request waits 5 seconds.`, the skill has `Value: the request waits 10 seconds.`');
    });

    it('5. the default is ignored: proof fails on both units, each with the message of its assertion', () => {
      project.edit(SOURCE, 'options.timeout ?? DEFAULT_TIMEOUT', 'options.timeout ?? 1');
      const run = project.run('proof');
      project.write(SOURCE, source);
      const found = failures(1, run);
      for (const id of ['default-timeout', 'own-timeout']) {
        const unit = run.report.proof.units.find((u: any) => u.id === id);
        expect(unit.state).toBe('failed');
        // `node:assert`, Jest's `expect` and chai's say both values, each in its own words; none of it is JSON or colours.
        expect(unit.error).toMatch(/^(?:Expected values to be strictly equal|expect\(received\)\.toBe\(expected\)|expected 1 to (?:equal|be) 10000)/);
        expect(unit.error).toMatch(/\b1\b[^]*\b10000\b|\b10000\b[^]*\b1\b/);
        expect(unit.error).not.toMatch(/ERR_ASSERTION|generatedMessage|\x1b/);
        expect(found.filter((p) => p.unit === id).map((p) => p.message)).toContainEqual(expect.stringContaining(`the test of \`${id}\` (${runner.test}:`));
      }
    });

    it('6. back to the original: proof passes', () => {
      expect(failures(0, project.run('proof'))).toEqual([]);
    });

    it('7. the built SKILL.md is the same, byte for byte, as on every other runner', () => {
      expect(project.read('skill/SKILL.md')).toBe(EXPECTED);
    });

    it('in a folder whose name has spaces, `@` and parentheses: the same records and the same skill', () => {
      const other = new Project(runner, undefined, 'My @work (old)');
      const run = other.run('proof', '--write');
      expect(failures(0, run)).toEqual([]);
      expect([...other.records().values()].map((r) => [r.id, r.file, r.line]).sort()).toEqual([...project.records().values()].map((r) => [r.id, r.file, r.line]).sort());
      expect(other.read('skill/SKILL.md')).toBe(EXPECTED);
    });
  });
}

describe('8. the entries that count assertions', () => {
  it.each(runners.filter((r) => r.counts && !skipped(r)))('$name: a body that asserts with its `expect` passes, and one that asserts nothing, or with something else, fails its unit', (runner) => {
    const { equal, import: imports } = runner.asserts!;
    const later = runner.entry === 'cypress' ? "cy.wrap(1).should('equal', 1);" : 'await expect(Promise.resolve(1)).resolves.toBe(1);';
    const project = new Project(runner, {
      file: fileOf(runner, 'count'),
      text: `${imports}
import { setup, unit } from './skillunit.js';
setup('tinylib', { file: 'SKILL.md', title: 'tinylib', description: 'A library.', frontmatter: { name: 'tinylib', description: 'Use it.' } });
unit('asserts', { when: 'x.', do: 'y.' }, () => { ${equal('1', '1')} });
unit('asserts-nothing', { when: 'x.', do: 'y.' }, () => {});
unit('asserts-later', { when: 'x.', do: 'y.' }, async () => { ${later} });
unit('asserts-elsewhere', { when: 'x.', do: 'y.' }, () => { if (1 + 1 !== 2) throw new Error('not equal'); });
unit('shows-only', { when: 'x.', do: 'y.' }, (u) => u.example('text', 'z'));
`,
    });
    const run = project.run('proof', '--write');
    expect(run.code).toBe(1);
    const message = (id: string) => `unit \`${id}\`: the body made no assertion, so no test proves this unit. Assert in the body what the unit says, or declare it with no body: \`unit(id, spec)\` is a unit no test proves`;
    const of = (id: string) => [project.records().get(id)?.status, project.records().get(id)?.error ?? project.records().get(id)?.body];
    expect(of('asserts')).toEqual(['passed', undefined]);
    expect(of('asserts-later')).toEqual(['passed', undefined]);
    expect(of('asserts-nothing')).toEqual(['failed', message('asserts-nothing')]);
    expect(of('asserts-elsewhere')).toEqual(['failed', message('asserts-elsewhere')]);
    expect(of('shows-only')).toEqual(['passed', false]);
    expect(errors(run).find((p) => p.unit === 'asserts-nothing').message).toContain(message('asserts-nothing'));
  });
});
