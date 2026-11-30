import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import type { CypressEntry } from './cypress.js';
import { skillunit } from './cypress-plugin.js';

const roots: string[] = [];
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

const SPEC = `import { unit } from './skillunit.js';

unit('one-client', { when: 'x.', do: 'y.' });
unit.skip(
  'on-the-next-line', {});
const id = 'computed';
unit(id, {});
`;

/** A project with a spec and a helper, and the task the plugin registers for it. */
function project(below = '') {
  const root = mkdtempSync(join(tmpdir(), 'skillunit-cypress-'));
  roots.push(root);
  const write = (path: string, text: string) => {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  };
  write('skillunit.yaml', 'skill: ./skill\nproof:\n  units: ./out/units\n');
  write(join(below, 'cypress/e2e/a.cy.js'), SPEC);
  write(join(below, 'cypress/my helper.js'), '');
  write('shared/units.js', '');
  write('node_modules/.vite/deps/skillunit_cypress.js', '');
  let task: ((entries: CypressEntry[]) => unknown) | undefined;
  skillunit((_event, tasks) => void (task = tasks['skillunit:write']), { projectRoot: join(root, below) });
  const names = () => readdirSync(join(root, 'out/units')).sort();
  const records = () => names().map((n) => JSON.parse(readFileSync(join(root, 'out/units', n), 'utf8')) as { id: string; file: string; line: number });
  return { root, task: task!, names, records };
}

const URL_FILE = 'http://localhost:56523/__cypress/tests?p=cypress/e2e/a.cy.js';
const entry = (id: string, more: Partial<CypressEntry> = {}): CypressEntry => ({
  record: { skillunit: 2, status: 'failed', id, file: URL_FILE, line: 568, error: 'x' } as CypressEntry['record'],
  key: `${id}@${URL_FILE}:568`,
  removed: false,
  places: [],
  spec: 'cypress/e2e/a.cy.js',
  ...more,
});
const placed = (more: Partial<CypressEntry>, below = '') => {
  const p = project(below);
  p.task([entry('one-client', more)]);
  const [record] = p.records();
  return `${record!.file}:${record!.line}`;
};

describe('the task of skillunit/cypress/plugin', () => {
  it('writes in the folder of skillunit.yaml, replaces a record under its key, and takes one out', () => {
    const p = project();
    expect(p.task([entry('one-client'), entry('computed')])).toBeNull();
    expect(p.names()).toEqual([expect.stringMatching(/^computed\.[0-9a-f]{8}\.json$/), expect.stringMatching(/^one-client\.[0-9a-f]{8}\.json$/)]);
    p.task([entry('one-client', { record: { ...entry('one-client').record, error: 'y' } as never })]);
    expect(p.records()).toEqual([expect.objectContaining({ id: 'computed' }), expect.objectContaining({ id: 'one-client', error: 'y' })]);
    p.task([entry('one-client', { removed: true })]);
    expect(p.records().map((r) => r.id)).toEqual(['computed']);
  });

  it('the file of a record is the same in another run, whose server has another port, and differs between two specs', () => {
    const p = project();
    p.task([entry('one-client')]);
    const [name] = p.names();
    p.task([entry('one-client', { key: `one-client@${URL_FILE.replace('56523', '61000')}:568` })]);
    expect(p.names()).toEqual([name]);
    p.task([entry('one-client', { spec: 'shared/units.js' })]);
    expect(p.names()).toHaveLength(2);
  });

  it('the place is the first line of the stack in a file of the project: not one of webpack, nor of this package', () => {
    const own = join(dirname(fileURLToPath(import.meta.url)), 'unit/create.ts');
    const places = [
      { source: 'webpack://tinylib/webpack/bootstrap', line: 1 },
      { source: `http://localhost:5173/__cypress/src/@fs${own}`, line: 2 },
      { source: 'http://localhost:5173/__cypress/src/node_modules/.vite/deps/skillunit_cypress.js?v=1', line: 3 },
      { source: URL_FILE, line: 568 },
      { source: 'webpack://tinylib/./cypress/e2e/a.cy.js', line: 7 },
      { source: 'webpack://tinylib/./cypress/my helper.js', line: 9 },
    ];
    expect(placed({ places })).toBe('cypress/e2e/a.cy.js:7');
  });

  it.each([
    ['webpack', 'webpack://tinylib/./cypress/my helper.js', 'cypress/my helper.js:4'],
    ['webpack, a name with a `%` and no such file', 'webpack://tinylib/./cypress/100%.js', 'cypress/e2e/a.cy.js:3'],
    ['webpack, a query', 'webpack://tinylib/./cypress/e2e/a.cy.js?1234', 'cypress/e2e/a.cy.js:4'],
    ['Vite', 'http://localhost:5173/__cypress/src/cypress/my%20helper.js?import', 'cypress/my helper.js:4'],
  ])('a source as %s names it', (_what, source, place) => {
    expect(placed({ places: [{ source, line: 4 }] })).toBe(place);
  });

  it('a source above the folder of the Cypress project, under that of skillunit.yaml', () => {
    expect(placed({ places: [{ source: 'webpack://tinylib/../shared/units.js', line: 4 }] }, 'web')).toBe('shared/units.js:4');
  });

  it('a source outside the root of Vite', () => {
    const p = project();
    p.task([entry('one-client', { places: [{ source: `http://localhost:5173/__cypress/src/@fs${join(p.root, 'shared/units.js')}`, line: 4 }] })]);
    expect(p.records()[0]).toMatchObject({ file: 'shared/units.js', line: 4 });
  });

  it('a source as the maps of Vite name it: the whole path of the file, which the browser made an address', () => {
    const p = project();
    p.task([entry('one-client', { places: [{ source: `http://localhost:5173${join(p.root, 'shared/units.js')}`, line: 5 }] })]);
    expect(p.records()[0]).toMatchObject({ file: 'shared/units.js', line: 5 });
  });

  it('with no place, as with no source map: the spec, at the line that has the id, or at its first line when its text has none', () => {
    const p = project();
    p.task([entry('one-client'), entry('on-the-next-line'), entry('computed')]);
    expect(p.records().map((r) => [r.id, r.file, r.line])).toEqual([
      ['computed', 'cypress/e2e/a.cy.js', 1],
      ['on-the-next-line', 'cypress/e2e/a.cy.js', 4],
      ['one-client', 'cypress/e2e/a.cy.js', 3],
    ]);
  });
});
