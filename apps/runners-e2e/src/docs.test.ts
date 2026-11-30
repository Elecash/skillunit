/**
 * What the docs say of the runners is what CI runs: the same runners, the versions installed here,
 * and which ones count assertions.
 */
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { errors, EXPECTED, Project, skipped } from './project.js';
import { runners } from './runners.js';

afterAll(() => Project.removeAll());

const workspace = resolve(dirname(fileURLToPath(import.meta.url)), '../../..');
const read = (path: string) => readFileSync(join(workspace, path), 'utf8');
const require = createRequire(import.meta.url);

const PACKAGES: Record<string, string> = { vitest: 'vitest', jest: 'jest', mocha: 'mocha', jasmine: 'jasmine', playwright: '@playwright/test', cypress: 'cypress' };
/** The version CI runs: of the package that is installed, or of what the workflow asks for. */
function version(entry: string): string {
  const ci = read('.github/workflows/ci.yml');
  if (entry === 'node-test') return `Node ${/node-version: (\d+)/.exec(ci)![1]}`;
  if (entry === 'bun') return /bun-version: (\d+\.\d+)\./.exec(ci)![1]!;
  const { version } = require(join(workspace, 'node_modules', PACKAGES[entry]!, 'package.json')) as { version: string };
  return version.split('.').slice(0, 2).join('.');
}

describe('the runners of the docs', () => {
  const rows = [...read('docs/proof.md').matchAll(/^\| `skillunit\/([\w-]+)` \| (.+?) \| (.+?) \| (yes|no) \|/gm)].map(([, entry, name, tested, counts]) => ({ entry, name, tested, counts }));

  it('the table of docs/proof.md has every runner that CI runs, and no other, with its version and whether it counts assertions', () => {
    expect(rows).toEqual(runners.map((r) => ({ entry: r.entry, name: r.name, tested: version(r.entry), counts: r.counts ? 'yes' : 'no' })));
  });

  it('the README names the same runners, in the same order', () => {
    const line = /^It works with (.+) and (.+?): see \[Runners\]/m.exec(read('README.md'))!;
    expect([...line[1]!.split(', '), line[2]]).toEqual(runners.map((r) => r.name));
  });

  it('no doc names a test runner that is not in the table', () => {
    const others = /\b(?:AVA|uvu|tape|node-tap|Deno|WebdriverIO|Testem|Karma|QUnit|Nightwatch|TestCafe)\b/;
    for (const doc of ['README.md', 'docs/proof.md', 'docs/index.md', 'docs/cli.md', 'docs/units.md', 'docs/style-guide.md', 'docs/questions.md', 'docs/configuration.md', 'docs/ci.md', 'skills/skillunit/SKILL.md', 'skills/skillunit/setup.md', 'skills/skillunit/units.md']) {
      expect(others.exec(read(doc))?.[0], doc).toBeUndefined();
    }
  });
});

describe('the code of docs/proof.md runs as it is there', () => {
  const doc = read('docs/proof.md');
  /** The first block of `lang` under a heading that has `text`. */
  const block = (heading: string, lang: string, text: string) => {
    const section = doc.slice(doc.indexOf(`\n${heading}\n`));
    return [...section.matchAll(new RegExp('^```' + lang + '\\n([^]*?)^```$', 'gm'))].map((m) => m[1]!).find((code) => code.includes(text))!;
  };
  const runner = (entry: string) => runners.find((r) => r.entry === entry)!;
  const helper = block('#### Any other runner', 'ts', "from 'some-runner'").replace("'some-runner'", "'node:test'");
  const test = block('#### Any other runner', 'ts', 'steps(arguments.length');

  it.each([
    ['createUnit(it)', helper],
    ['the `test` option', helper.replace('createUnit(it);', test.trim())],
  ])('%s, on node:test: the same skill as the entry, and a body that fails fails its unit', (_what, code) => {
    const project = new Project(runner('node-test'));
    project.write('skillunit.js', code);
    expect(project.run('proof', '--write').code).toBe(0);
    expect(project.read('skill/SKILL.md')).toBe(EXPECTED);
    project.edit('src/index.js', 'options.timeout ?? DEFAULT_TIMEOUT', 'options.timeout ?? 1');
    const run = project.run('proof');
    expect(run.code).toBe(1);
    // The message of the assertion, and not that the test did not finish.
    for (const u of run.report.proof.units) expect(u).toMatchObject({ state: 'failed', error: expect.stringMatching(/^Expected values to be strictly equal/) });
    expect(run.report.proof.units).toHaveLength(2);
  });

  it.skipIf(skipped(runner('cypress')))('the config and the spec of Cypress', () => {
    const cypress = runner('cypress');
    const spec = block('#### Cypress', 'js', '// cypress/e2e/skill.cy.js');
    const imports = "import { DEFAULT_TIMEOUT, resolveTimeout } from 'tinylib';\nimport { setup } from 'skillunit/cypress';\nsetup('tinylib', { file: 'SKILL.md', title: 'tinylib', description: 'A library.', frontmatter: { name: 'tinylib', description: 'Use it.' } });\n";
    const project = new Project(cypress, { file: cypress.test, text: `${imports}${spec}` });
    project.write('cypress.config.js', block('#### Cypress', 'js', '// cypress.config.js').replace('e2e: {', 'e2e: {\n    supportFile: false,'));
    const run = project.run('proof', '--write');
    expect(errors(run)).toEqual([]);
    expect(project.read('skill/SKILL.md')).toContain('Value: it waits 10 seconds.');
  });
});
