/**
 * What each entry reads of its runner besides a test that passes or throws: a test skipped from
 * inside its body, a failure that throws nothing, a body that ends after its test timed out, and
 * `unit.only`. A runner with no case for one of them has none, or gives no way to see it.
 */
import { afterAll, describe, expect, it } from 'vitest';
import { errors, lineOf, Project, skipped } from './project.js';
import { fileOf, runners, type Runner } from './runners.js';

afterAll(() => Project.removeAll());

const SETUP = "setup('tinylib', { file: 'SKILL.md', title: 'tinylib', description: 'A library.', frontmatter: { name: 'tinylib', description: 'Use it.' } });";
const runnerOf = (entry: string): Runner => runners.find((r) => r.entry === entry)!;
/** A project whose test file declares `units`, and what they left, by id: the state of each record and its message. */
function left(entry: string, units: string, run?: (file: string) => string) {
  const runner = runnerOf(entry);
  const file = fileOf(runner, 'entry');
  const text = `${runner.entry === 'cypress' ? '' : "import assert from 'node:assert/strict';"}\n${runner.globals ?? ''}\nimport { setup, unit } from './skillunit.js';\nconst wait = (ms) => new Promise((done) => setTimeout(done, ms));\nconst spec = { when: 'x.', do: 'y.' };\n${SETUP}\n${units}\n`;
  const project = new Project(runner, { file, text, ...(run ? { run: run(file) } : {}) });
  const result = project.run('proof', '--write');
  const records = project.records();
  records.delete('tinylib');
  return { project, result, all: Object.fromEntries([...records].map(([id, r]) => [id, r.status === 'failed' ? `failed: ${r.error!.split('\n')[0]}` : r.status])) };
}

interface Case {
  /** Units skipped from inside their body: they leave no record. */
  skip?: string;
  /** Units whose test failed and threw nothing, and the message of each. */
  soft?: { units: string; left: Record<string, string> };
  /** A unit, `slow`, whose body ends after its test timed out, while another test runs; `late` is its message. */
  late?: { units: string; message: RegExp };
  /** The flag without which the runner does not read `only`. */
  only?: (file: string) => string;
}

const cases: Record<string, Case> = {
  vitest: {
    skip: "unit('skips', spec, (_u, ctx) => ctx.skip());",
    soft: { units: "unit('expects', spec, () => { expect.soft(1).toBe(2); });\nunit('passes', spec, () => { expect(1).toBe(1); });", left: { expects: 'failed: expected 1 to be 2 // Object.is equality', passes: 'passed' } },
    late: { units: "unit('slow', spec, async () => { expect(1).toBe(1); await wait(200); }, 50);\nunit('next', spec, async () => { expect(1).toBe(1); await wait(400); });", message: /timed out in 50ms/ },
  },
  'node-test': {
    skip: "unit('skips', spec, (_u, t) => t.skip('why'));\nunit('skips-then-throws', spec, (_u, t) => { t.skip(); throw new Error('boom'); });",
    late: { units: "unit('slow', spec, () => wait(200), { timeout: 50 });\nunit('next', spec, () => wait(400));", message: /^test timed out after 50ms$/ },
    only: (f) => `node --test --test-only ${f}`,
  },
  jest: {
    soft: { units: "unit('snapshot', spec, () => { expect('now').toMatchSnapshot(); });", left: { snapshot: 'failed: expect(received).toMatchSnapshot()' } },
  },
  mocha: {
    skip: "unit('skips', spec, (_u, ctx) => ctx.skip());\nunit('skips-later', spec, async (_u, ctx) => { await wait(1); ctx.skip(); });",
    late: { units: "unit('slow', spec, (_u, ctx) => { ctx.timeout(50); return wait(200); });\nunit('next', spec, () => wait(400));", message: /^Timeout of 50ms exceeded\./ },
  },
  jasmine: {
    skip: "unit('skips', spec, () => pending('why'));\nunit('skips-later', spec, async () => { await wait(1); pending(); });",
    soft: {
      units: "unit('expects', spec, () => { expect(1).toBe(2); expect(1).toBe(1); });\nunit('expects-async', spec, async () => { await expectAsync(Promise.resolve(1)).toBeResolvedTo(2); });\nunit('fails', spec, () => fail('on purpose'));\nunit('throws', spec, () => { expect(1).toBe(2); throw new Error('boom'); });\nunit('no-value', { when: 'x.' }, () => {});\nunit('passes', spec, () => { expect(1).toBe(1); });",
      left: {
        expects: 'failed: Expected 1 to be 2.',
        'expects-async': "failed: Expected a promise to be resolved to 2 but it was resolved to 1.",
        fails: 'failed: Failed: on purpose',
        throws: 'failed: boom',
        'no-value': 'failed: unit `no-value`: the fact has no Value; give `value` in its spec or call `u.value(text)`, `u.list()`, or `u.table()` in its body',
        passes: 'passed',
      },
    },
    late: { units: "unit('slow', spec, () => wait(200), 50);\nunit('next', spec, () => wait(400));", message: /Timeout - Async function did not complete within 50ms/ },
  },
  bun: {},
  playwright: {
    skip: "unit('skips', spec, () => test.skip());\nunit('skips-with-info', spec, (_u, info) => info.skip(true, 'why'));\nunit('fixme', spec, () => test.fixme());",
    soft: {
      units: "unit('expects', spec, () => { expect.soft(1).toBe(2); });\nunit('hard', spec, () => { expect(1).toBe(2); });\nunit('passes', spec, () => { test.skip(false, 'no'); expect(1).toBe(1); });",
      left: { expects: 'failed: Error: expect(received).toBe(expected) // Object.is equality', hard: 'failed: expect(received).toBe(expected) // Object.is equality', passes: 'passed' },
    },
    late: { units: "unit('slow', spec, (_u, info) => { info.setTimeout(50); return wait(200); });\nunit('next', spec, () => wait(400));", message: /Test timeout of 50ms exceeded|the test did not finish/ },
  },
  cypress: {
    skip: "unit('skips', spec, (_u, ctx) => ctx.skip());\nunit('skips-later', spec, (_u, ctx) => { cy.wrap(1).then(() => ctx.skip()); });",
    soft: {
      units: `unit('late-error', spec, () => { expect(1).to.equal(1); setTimeout(() => { throw new Error('uncaught'); }, 20); cy.wait(200); });
unit('handles-failure', spec, () => { cy.on('fail', () => false); cy.wrap(1).should('equal', 2); });
unit('async', spec, async () => { await wait(1); expect(1).to.equal(2); });
unit('value-after-commands', { when: 'x.' }, (u) => { cy.wrap(1).then(() => u.value('seen late.')); });
unit('returns-a-value', spec, () => { cy.wrap(1).should('equal', 1); return 5; });
let n = 0;
unit('retried', spec, () => { n++; expect(n).to.equal(2); }, { retries: 1 });
unit('mistake', { when: 'x.', do: 'y.', value: 'z.' }, () => {});
describe('a suite', () => { afterEach(() => { expect('hook').to.equal('x'); }); unit('after-hook', spec, () => { expect(1).to.equal(1); }); });
unit('after-a-hook-that-failed', spec, () => { expect(1).to.equal(1); });
describe('the last suite, so no later test sends its records', () => { unit('handles-failure-with-no-value', { when: 'x.' }, () => { cy.on('fail', () => false); cy.wrap(1).should('equal', 2); }); });`,
      left: {
        'late-error': 'failed: The following error originated from your test code, not from Cypress.',
        'handles-failure': 'passed',
        'handles-failure-with-no-value': 'failed: unit `handles-failure-with-no-value`: the fact has no Value; give `value` in its spec or call `u.value(text)`, `u.list()`, or `u.table()` in its body',
        async: 'failed: expected 1 to equal 2',
        'value-after-commands': 'passed',
        'returns-a-value': 'passed',
        retried: 'passed',
        mistake: 'failed: unit `mistake`: `do` and `value` are two kinds; a unit is one: `do` makes a rule, `value` a fact, `decide` and `paths` a decision',
        'after-hook': "failed: expected 'hook' to equal 'x'",
        'after-a-hook-that-failed': 'passed',
      },
    },
    late: { units: "unit('slow', spec, () => wait(1500));\nunit('next', spec, () => { expect(1).to.equal(1); cy.wait(900); });", message: /^`cy\.then\(\)` timed out after waiting `1000ms`/ },
  },
};

for (const runner of runners) {
  const of = cases[runner.entry]!;
  describe.skipIf(skipped(runner))(`skillunit/${runner.entry}`, () => {
    it('a body that waits ends its test when it ends: no runner waits for `done`', () => {
      // Bun reads a declared parameter as `done` only when the test is not over at once.
      const asserts = runner.counts ? runner.asserts!.equal('1', '1') : '';
      const { all, result } = left(runner.entry, `unit('waits', spec, async () => { await wait(20); ${asserts} });`);
      expect(all).toEqual({ waits: 'passed' });
      expect(result.code).toBe(0);
    });

    it('an assertion of `node:assert`, or of chai in Cypress, that fails: the unit has its message, whatever the realm the error is of', () => {
      // Jest runs the tests in a vm, where such an error is not `instanceof Error`, and chai's in Cypress is not either.
      const { all, result } = left(runner.entry, "unit('asserts', spec, () => assert.equal(1, 10_000));");
      expect(all).toEqual({ asserts: runner.entry === 'cypress' ? 'failed: expected 1 to equal 10000' : 'failed: Expected values to be strictly equal:' });
      expect(result.code).toBe(1);
    });

    it.runIf(of.skip)('a test skipped from inside its body leaves no record', () => {
      const { all, result } = left(runner.entry, `${of.skip}\nunit('stays', spec, () => { ${runner.counts ? runner.asserts!.equal('1', '1') : ''} });`);
      expect(all).toEqual({ stays: 'passed' });
      expect(result.code).toBe(0);
    });

    it.runIf(of.soft)('a failure that throws nothing fails the unit, with its message', () => {
      const { all, result, project } = left(runner.entry, of.soft!.units, runner.entry === 'jest' ? () => 'exit 1' : undefined);
      if (runner.entry === 'jest') {
        // Jest compares with a snapshot that is there already.
        const file = fileOf(runner, 'entry');
        project.write(`__snapshots__/${file}.snap`, '// Jest Snapshot v1, https://jestjs.io/docs/snapshot-testing\n\nexports[`rule snapshot: y. 1`] = `"before"`;\n');
        project.edit('skillunit.yaml', '"exit 1"', JSON.stringify(`${runner.run(file)} --ci`));
        const again = project.run('proof', '--write');
        expect(again.code).toBe(1);
        expect(project.records().get('snapshot')).toMatchObject({ status: 'failed', error: expect.stringContaining('expect(received).toMatchSnapshot()') });
        return;
      }
      expect(all).toEqual(of.soft!.left);
      expect(result.code).toBe(1);
    });

    it.runIf(of.late)('a body that ends after its test timed out does not prove its unit', () => {
      const { all, result } = left(runner.entry, of.late!.units, runner.entry === 'jasmine' ? (f) => `npx jasmine --random=false ${f}` : undefined);
      expect(all.next).toBe('passed');
      expect(all.slow).toMatch(/^failed: /);
      expect(all.slow!.replace('failed: ', '')).toMatch(of.late!.message);
      expect(result.code).toBe(1);
    });

    it('`unit.only`, `unit.skip`: the runner runs the one and not the other', () => {
      const body = runner.counts ? `() => { ${runner.asserts!.equal('1', '1')} }` : '() => {}';
      const { all } = left(runner.entry, `unit('other', spec, ${body});\nunit.only('one', spec, ${body});\nunit.skip('skipped', spec, () => { throw new Error('a skipped unit must not run'); });`, of.only);
      expect(all).toEqual({ one: 'passed' });
    });
  });
}

const cypress = runnerOf('cypress');
describe.skipIf(skipped(cypress))('skillunit/cypress, what only a browser has', () => {
  it('a body made only of commands: its unit passes, and when the code is wrong it has the message of the assertion', () => {
    const file = fileOf(cypress, 'entry');
    const project = new Project(cypress, { file, text: `import { DEFAULT_TIMEOUT, resolveTimeout } from 'tinylib';\nimport { setup, unit } from './skillunit.js';\n${SETUP}\nunit('commands', { when: 'x.', do: 'y.' }, () => {\n  cy.wrap(null).then(() => resolveTimeout()).should('equal', DEFAULT_TIMEOUT);\n});\n` });
    expect(project.run('proof', '--write').code).toBe(0);
    project.edit('src/index.js', 'options.timeout ?? DEFAULT_TIMEOUT', 'options.timeout ?? 1');
    const run = project.run('proof');
    expect(run.code).toBe(1);
    expect(run.report.proof.units[0]).toMatchObject({ id: 'commands', state: 'failed', error: 'expected 1 to equal 10000' });
    expect(errors(run).map((p) => p.message).join('\n')).not.toContain('left no record of it');
  });

  const units = `import { setup, unit } from './skillunit.js';\nimport { declare } from '../support/shared.js';\n${SETUP}\nconst spec = { when: 'x.', do: 'y.' };\nfor (const n of ['a', 'b']) {\n  unit(\`computed-\${n}\`, spec, () => { expect(n).to.be.a('string'); });\n}\ndeclare('from-a-helper');\nunit('by-id', spec, () => { expect(1).to.equal(1); });\n`;
  const shared = "import { unit } from 'skillunit/cypress';\n\nexport const declare = (id) =>\n  unit(id, { when: 'x.', do: 'y.' }, () => {\n    // #region skill:from-a-helper\n    const one = 1;\n    // #endregion\n    expect(one).to.equal(1);\n  });\n".replace('#region', `#${'region'}`).replace('#endregion', `#${'endregion'}`);
  const places = (config?: (text: string) => string) => {
    const file = fileOf(cypress, 'entry');
    const project = new Project(cypress, { file, text: units });
    project.write('cypress/support/shared.js', shared);
    if (config) project.write('cypress.config.js', config(project.read('cypress.config.js')));
    const run = project.run('proof', '--write');
    const text = project.read(file);
    return { project, run, file, text, of: (id: string) => [project.records().get(id)!.file, project.records().get(id)!.line] };
  };

  it('the place of a unit, through the source map: an id made when the test runs, and a unit a helper declares, with its region', () => {
    const { project, run, file, text, of } = places();
    expect(run.code).toBe(0);
    expect(of('computed-a')).toEqual([file, lineOf(text, 'unit(`computed')]);
    expect(of('computed-b')).toEqual([file, lineOf(text, 'unit(`computed')]);
    expect(of('by-id')).toEqual([file, lineOf(text, "unit('by-id'")]);
    expect(of('from-a-helper')).toEqual(['cypress/support/shared.js', 4]);
    expect(project.read('skill/SKILL.md')).toContain('const one = 1;');
  });

  it('with no source map, the place is the line of the spec that has the id, and its first line for an id its text has not', () => {
    const { file, text, of } = places((config) =>
      config
        .replace("import { defineConfig } from 'cypress';", "import { defineConfig } from 'cypress';\nimport { join } from 'node:path';\nimport webpack from 'webpack';")
        .replace('skillunit(on, config);', "skillunit(on, config);\n      on('file:preprocessor', (file) => new Promise((done, fail) => webpack({ mode: 'development', devtool: false, entry: file.filePath, output: { path: join(config.projectRoot, 'out'), filename: 'spec.js' } }, (e, s) => (e || s.hasErrors() ? fail(e ?? new Error(s.toString())) : done(join(config.projectRoot, 'out/spec.js'))))));"),
    );
    expect(of('by-id')).toEqual([file, lineOf(text, "unit('by-id'")]);
    expect(of('computed-a')).toEqual([file, 1]);
  });

  it('with no plugin, the run fails and says which task is missing', () => {
    const project = new Project(cypress);
    project.write('cypress.config.js', project.read('cypress.config.js').replace('skillunit(on, config);', ''));
    const run = project.run('proof', '--write');
    expect(run.code).toBe(1);
    expect(errors(run)[0].message).toContain("`cy.task('skillunit:write')` failed");
  });
});
