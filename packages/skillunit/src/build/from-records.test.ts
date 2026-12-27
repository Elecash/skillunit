import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ProofConfig } from '../config.js';
import type { Problem } from '../problems.js';
import { runProof } from '../proof/layer.js';
import { BUILT_LINE } from '../unit/contract.js';

// Region markers and fences built from parts: this file holds none of its own.
const OPEN = (id: string) => `#${'region'} skill:${id}`;
const CLOSE = `#${'endregion'}`;
const F = '`'.repeat(3);

const roots: string[] = [];
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

function project(files: Record<string, string>): string {
  const root = mkdtempSync(join(tmpdir(), 'skillunit-records-'));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

const json = (o: object) => `${JSON.stringify({ skillunit: 2, status: 'passed', ...o })}\n`;
const file = (id: string, testFile: string, line: number, spec: object) => json({ kind: 'file', id, file: testFile, line, test: `file ${id}`, ...spec });
const unit = (id: string, testFile: string, line: number, more: object) => json({ id, file: testFile, line, test: `unit ${id}`, examples: [], ...more });

const INDEX_TEST = `// ${OPEN('tinyfetch')}\nimport { tf } from 'tinyfetch';\n// ${CLOSE}\n`;
const RETRIES_TEST = `// ${OPEN('retries')}\nimport { tf } from 'tinyfetch';\n// ${CLOSE}\ntest('x', () => {\n  // ${OPEN('retry-idempotent-only')}\n  await tf.get(url, { retry: 3 });\n  // ${CLOSE}\n});\n`;

const RECORDS = {
  'tmp/skill-units/a.json': file('tinyfetch', 'tests/index.test.ts', 5, { skillFile: 'SKILL.md', title: 'tinyfetch', description: 'A small HTTP client for JSON APIs.', frontmatter: { name: 'tinyfetch', description: 'Make HTTP requests with tinyfetch.' } }),
  'tmp/skill-units/b.json': unit('await-every-request', 'tests/index.test.ts', 8, { setup: 'tinyfetch', order: 0, kind: 'rule', when: 'calling a method.', do: 'await it.' }),
  'tmp/skill-units/c.json': file('retries', 'tests/retries.test.ts', 4, { skillFile: 'features/retries.md', title: 'tinyfetch — retries', when: 'Retry a request that failed', description: 'tinyfetch can repeat a request that failed.' }),
  'tmp/skill-units/d.json': unit('retry-idempotent-only', 'tests/retries.test.ts', 20, { setup: 'retries', order: 1, kind: 'rule', body: false, when: 'a request may be retried.', do: 'retry GET only.' }),
  'tmp/skill-units/e.json': unit('retry-defaults', 'tests/retries.test.ts', 9, { setup: 'retries', order: 0, kind: 'fact', when: 'no retry is set.', value: 'none.' }),
  'tmp/skill-units/f.json': file('clients', 'tests/clients.test.ts', 2, { skillFile: 'features/clients.md', title: 'tinyfetch — clients', when: 'Make many requests to one API', description: 'A client holds a base URL.' }),
};
const GOOD = { 'tests/index.test.ts': INDEX_TEST, 'tests/retries.test.ts': RETRIES_TEST, 'tests/clients.test.ts': '', ...RECORDS };

const config = (root: string): ProofConfig => ({ units: join(root, 'tmp/skill-units'), cwd: root });
const run = (root: string, write = false) => runProof({ skill: join(root, 'skill'), config: config(root), write });
const show = (p: Problem) => `${p.file}:${p.line} ${p.unit ?? '-'}: ${p.message}`;

describe('a skill built from the records alone', () => {
  it('writes each file from its setup() and its units: the frontmatter, the title, the line, the code, the index by path, the rules in order', () => {
    const root = project(GOOD);
    const { result } = run(root, true);
    expect(result.problems.map(show)).toEqual([]);
    expect(readFileSync(join(root, 'skill/SKILL.md'), 'utf8')).toBe(
      [
        '---',
        'name: tinyfetch',
        'description: Make HTTP requests with tinyfetch.',
        '---',
        '',
        BUILT_LINE,
        '',
        '# tinyfetch',
        '',
        'A small HTTP client for JSON APIs.',
        '',
        `${F}ts`,
        "import { tf } from 'tinyfetch';",
        F,
        '',
        '## Where to look',
        '',
        '| Task | File |',
        '| --- | --- |',
        '| Make many requests to one API | [features/clients.md](features/clients.md) |',
        '| Retry a request that failed | [features/retries.md](features/retries.md) |',
        '',
        '## Rules',
        '',
        '### rule: await-every-request',
        '',
        'When: calling a method.',
        '',
        'Do: await it.',
        '',
      ].join('\n'),
    );
    const retries = readFileSync(join(root, 'skill/features/retries.md'), 'utf8');
    expect(retries.indexOf('### fact: retry-defaults')).toBeLessThan(retries.indexOf('### rule: retry-idempotent-only'));
    expect(retries).toContain(`Right:\n\n${F}ts\nawait tf.get(url, { retry: 3 });\n${F}\n`);
    // A file with no unit has no rules.
    expect(readFileSync(join(root, 'skill/features/clients.md'), 'utf8')).toBe(`${BUILT_LINE}\n\n# tinyfetch — clients\n\nA client holds a base URL.\n`);
    expect(result.units.map((u) => `${u.id} ${u.from} ${u.file} ${u.setup!.file}:${u.setup!.line}`)).toEqual([
      'retry-defaults test features/retries.md ../tests/retries.test.ts:4',
      'retry-idempotent-only declared features/retries.md ../tests/retries.test.ts:4',
      'await-every-request test SKILL.md ../tests/index.test.ts:5',
    ]);
  });

  it('every line of a built file comes from a test: its setup(), a region, or a unit', () => {
    const root = project(GOOD);
    const { origin } = run(root, true);
    expect(origin('SKILL.md', 2)).toEqual({ kind: 'test', file: '../tests/index.test.ts', line: 5 });
    expect(origin('SKILL.md', 6)).toEqual({ kind: 'test', file: '../tests/index.test.ts', line: 5 });
    expect(origin('SKILL.md', 13)).toEqual({ kind: 'test', file: '../tests/index.test.ts', line: 1 });
    expect(origin('SKILL.md', 20)).toEqual({ kind: 'test', file: '../tests/clients.test.ts', line: 2 });
    expect(origin('SKILL.md', 25)).toEqual({ kind: 'test', file: '../tests/index.test.ts', line: 8, unit: 'await-every-request' });
  });

  it('a unit with no setup() before it, one whose setup() left nothing, and a file no setup() declares', () => {
    const root = project(GOOD);
    run(root, true);
    writeFileSync(join(root, 'tests/other.test.ts'), '');
    writeFileSync(join(root, 'tmp/skill-units/g.json'), unit('orphan', 'tests/other.test.ts', 3, { kind: 'rule', when: 'x.', do: 'y.' }));
    writeFileSync(join(root, 'tmp/skill-units/h.json'), unit('lost', 'tests/other.test.ts', 9, { setup: 'gone', order: 0, kind: 'rule', when: 'x.', do: 'y.' }));
    writeFileSync(join(root, 'skill/notes.md'), '# Notes\n');
    expect(run(root).result.problems.map(show)).toEqual([
      '../tests/other.test.ts:3 orphan: the unit `orphan` belongs to no file of the skill: declare its file with `setup()` before it in this test file',
      '../tests/other.test.ts:9 lost: the unit `lost` belongs to `setup(\'gone\')`, which left no record: its test was skipped or deleted, or did not run',
      'notes.md:1 -: no `setup()` declares `notes.md`: declare it in a test, or remove it from the skill folder',
    ]);
  });

  it('a unit the skill has and no test declares: named on its heading, not blamed on the unit next to it', () => {
    const root = project(GOOD);
    run(root, true);
    const { 'tmp/skill-units/e.json': _gone, ...rest } = GOOD;
    const again = project(rest);
    mkdirSync(join(again, 'skill/features'), { recursive: true });
    for (const f of ['SKILL.md', 'features/retries.md', 'features/clients.md']) writeFileSync(join(again, 'skill', f), readFileSync(join(root, 'skill', f)));
    const found = run(again).result.problems;
    expect(found.map(show)).toEqual([
      'features/retries.md:13 retry-defaults: the skill has the unit `retry-defaults`, and no test declares it: its test was skipped or deleted, or did not run. Run `skillunit check --write` to take it out of the skill',
    ]);
    expect(found[0]!.origin).toBeUndefined();
  });

  it('two setup() with one id or one file, and no SKILL.md', () => {
    const sameId = project({ ...GOOD, 'tests/zz.test.ts': '', 'tmp/skill-units/g.json': file('retries', 'tests/zz.test.ts', 1, { skillFile: 'features/other.md', title: 'T', when: 'W', description: 'D.' }) });
    expect(run(sameId, true).result.problems.map(show)).toEqual(['../tests/zz.test.ts:1 -: the file `retries` is also declared at tests/retries.test.ts:4; two `setup()` cannot have the same id']);
    const samePath = project({ ...GOOD, 'tests/zz.test.ts': '', 'tmp/skill-units/g.json': file('more-retries', 'tests/zz.test.ts', 1, { skillFile: 'features/retries.md', title: 'T', when: 'W', description: 'D.' }) });
    expect(run(samePath, true).result.problems.map(show)).toEqual([
      "../tests/zz.test.ts:1 -: `features/retries.md` is also declared by `setup('retries')` at tests/retries.test.ts:4; a file of the skill has one `setup()`",
    ]);
    const { 'tmp/skill-units/a.json': _a, 'tmp/skill-units/b.json': _b, ...rest } = GOOD;
    expect(run(project(rest), true).result.problems.map(show)).toEqual([
      '../tests/clients.test.ts:2 -: no `setup()` declares `SKILL.md`, the file an agent reads first: declare it, with `frontmatter`',
    ]);
  });

  it('a setup() that failed: its file is not built, and the finding says why', () => {
    const root = project({ ...GOOD, 'tmp/skill-units/c.json': `${JSON.stringify({ skillunit: 2, status: 'failed', kind: 'file', id: 'retries', file: 'tests/retries.test.ts', line: 4, test: 'file retries', error: 'setup `retries`: `when` is one line' })}\n` });
    const { result } = run(root, true);
    expect(result.problems.map(show)).toEqual(['../tests/retries.test.ts:4 -: the `setup()` of `retries` failed, so its file is not built: setup `retries`: `when` is one line']);
    expect(result.files.map((f) => f.file)).not.toContain('features/retries.md');
  });

  it('a record of a file is held to the checks of setup()', () => {
    const root = project({ ...GOOD, 'tmp/skill-units/f.json': file('clients', 'tests/clients.test.ts', 2, { skillFile: 'features/clients.md', title: 'Clients, 2 kinds', when: 'W', description: 'D.' }) });
    expect(run(root, true).result.problems.map((p) => p.message)).toContainEqual(expect.stringMatching(/^f\.json: setup `clients`: the number 2 in `title`/));
  });

  it('builds a two-level index tree with relative links, with and without units on the sub-index', () => {
    const base = {
      'tests/index.test.ts': '',
      'tests/widgets.test.ts': '',
      'tests/button.test.ts': '',
      'tests/checkbox.test.ts': '',
      'tests/dialog.test.ts': '',
      'tmp/skill-units/a.json': file('ui', 'tests/index.test.ts', 1, {
        skillFile: 'SKILL.md',
        title: 'UI',
        description: 'UI widgets.',
        frontmatter: { name: 'ui', description: 'Build UI with widgets.' },
      }),
      'tmp/skill-units/b.json': file('widgets', 'tests/widgets.test.ts', 2, {
        skillFile: 'references/widgets.md',
        title: 'Widgets',
        when: 'Look up widget docs',
        description: 'Per-widget reference files.',
      }),
      'tmp/skill-units/c.json': file('button', 'tests/button.test.ts', 3, {
        skillFile: 'references/widgets/button.md',
        title: 'Button',
        when: 'Render a button',
        description: 'Button reference.',
        index: 'references/widgets.md',
      }),
      'tmp/skill-units/d.json': file('checkbox', 'tests/checkbox.test.ts', 4, {
        skillFile: 'references/widgets/checkbox.md',
        title: 'Checkbox',
        when: 'Render a checkbox',
        description: 'Checkbox reference.',
        index: 'references/widgets.md',
      }),
      'tmp/skill-units/e.json': file('dialog', 'tests/dialog.test.ts', 5, {
        skillFile: 'other/dialog.md',
        title: 'Dialog',
        when: 'Render a dialog',
        description: 'Dialog reference.',
        index: 'references/widgets.md',
      }),
    };

    // Sub-index with zero units of its own.
    const noUnits = project(base);
    const first = run(noUnits, true);
    expect(first.result.problems.map(show)).toEqual([]);
    expect(readFileSync(join(noUnits, 'skill/SKILL.md'), 'utf8')).toBe(
      [
        '---',
        'name: ui',
        'description: Build UI with widgets.',
        '---',
        '',
        BUILT_LINE,
        '',
        '# UI',
        '',
        'UI widgets.',
        '',
        '## Where to look',
        '',
        '| Task | File |',
        '| --- | --- |',
        '| Look up widget docs | [references/widgets.md](references/widgets.md) |',
        '',
      ].join('\n'),
    );
    expect(readFileSync(join(noUnits, 'skill/references/widgets.md'), 'utf8')).toBe(
      [
        BUILT_LINE,
        '',
        '# Widgets',
        '',
        'Per-widget reference files.',
        '',
        '## Where to look',
        '',
        '| Task | File |',
        '| --- | --- |',
        '| Render a dialog | [../other/dialog.md](../other/dialog.md) |',
        '| Render a button | [widgets/button.md](widgets/button.md) |',
        '| Render a checkbox | [widgets/checkbox.md](widgets/checkbox.md) |',
        '',
      ].join('\n'),
    );
    expect(first.origin('references/widgets.md', 12)).toEqual({ kind: 'test', file: '../tests/button.test.ts', line: 3 });

    // Sub-index with its own unit renders `## Where to look` above `## Rules`.
    const withUnits = project({
      ...base,
      'tmp/skill-units/f.json': unit('widgets-rule', 'tests/widgets.test.ts', 10, {
        setup: 'widgets',
        order: 0,
        kind: 'rule',
        when: 'picking a widget.',
        do: 'read its page first.',
      }),
    });
    const second = run(withUnits, true);
    expect(second.result.problems.map(show)).toEqual([]);
    const widgetsText = readFileSync(join(withUnits, 'skill/references/widgets.md'), 'utf8');
    expect(widgetsText.indexOf('## Where to look')).toBeGreaterThan(-1);
    expect(widgetsText.indexOf('## Rules')).toBeGreaterThan(widgetsText.indexOf('## Where to look'));
    expect(widgetsText).toContain('### rule: widgets-rule');
  });

  it('reports an undeclared `index` target and cycles between sub-indexes', () => {
    const missing = project({
      ...GOOD,
      'tests/button.test.ts': '',
      'tmp/skill-units/g.json': file('button', 'tests/button.test.ts', 7, {
        skillFile: 'references/widgets/button.md',
        title: 'Button',
        when: 'Render a button',
        description: 'Button reference.',
        index: 'references/widgets.md',
      }),
    });
    expect(run(missing, true).result.problems.map(show)).toEqual([
      '../tests/button.test.ts:7 -: `index` is `references/widgets.md`, which no `setup()` declares',
    ]);

    const cycle = project({
      ...GOOD,
      'tests/a.test.ts': '',
      'tests/b.test.ts': '',
      'tests/c.test.ts': '',
      'tmp/skill-units/g.json': file('alpha', 'tests/a.test.ts', 3, {
        skillFile: 'a.md',
        title: 'Alpha',
        when: 'Alpha',
        description: 'Alpha.',
        index: 'b.md',
      }),
      'tmp/skill-units/h.json': file('beta', 'tests/b.test.ts', 4, {
        skillFile: 'b.md',
        title: 'Beta',
        when: 'Beta',
        description: 'Beta.',
        index: 'a.md',
      }),
      'tmp/skill-units/i.json': file('gamma', 'tests/c.test.ts', 5, {
        skillFile: 'c.md',
        title: 'Gamma',
        when: 'Gamma',
        description: 'Gamma.',
        index: 'a.md',
      }),
    });
    expect(run(cycle, true).result.problems.map(show)).toEqual([
      '../tests/a.test.ts:3 -: `index` forms a cycle (a.md -> b.md -> a.md): every file must reach `SKILL.md`',
      '../tests/b.test.ts:4 -: `index` forms a cycle (b.md -> a.md -> b.md): every file must reach `SKILL.md`',
      '../tests/c.test.ts:5 -: `index` forms a cycle (a.md -> b.md -> a.md): every file must reach `SKILL.md`',
    ]);
  });

  it('renders multiline lists in Value/Do, native u.table(), u.list(), and titled u.example() blocks', () => {
    const root = project({
      'tests/index.test.ts': '',
      'tmp/skill-units/a.json': file('demo', 'tests/index.test.ts', 1, {
        skillFile: 'SKILL.md',
        title: 'Demo',
        description: 'Demo skill.',
        frontmatter: { name: 'demo', description: 'Demo skill.' },
      }),
      'tmp/skill-units/b.json': unit('multiline-bullets', 'tests/index.test.ts', 5, {
        setup: 'demo',
        order: 0,
        kind: 'fact',
        when: 'listing options.',
        value: 'Supported modes:\n- `fast`: skips cache\n- `strict`: fails on warnings',
      }),
      'tmp/skill-units/c.json': unit('pure-bullets', 'tests/index.test.ts', 10, {
        setup: 'demo',
        order: 1,
        kind: 'fact',
        when: 'listing widgets.',
        value: '- `button`\n- `textinput`',
      }),
      'tmp/skill-units/d.json': unit('native-table-and-examples', 'tests/index.test.ts', 15, {
        setup: 'demo',
        order: 2,
        kind: 'fact',
        when: 'wiring frameworks.',
        value: 'Submit wiring differs per framework.',
        tables: [
          {
            title: 'Submit events',
            headers: ['Framework', 'Syntax'],
            rows: [
              ['Vue', '`@form-submit="onSubmit"`'],
              ['Lit', '`@formSubmit=${fn}`'],
              ['Union', '`a | b`'],
            ],
          },
        ],
        examples: [
          { lang: 'ts', text: 'renderServer()', title: 'Server' },
          { lang: 'ts', text: 'resumeClient()', title: 'Client' },
        ],
      }),
      'tmp/skill-units/e.json': unit('native-list-only', 'tests/index.test.ts', 20, {
        setup: 'demo',
        order: 3,
        kind: 'fact',
        when: 'running steps.',
        lists: [{ title: 'Deploy order', ordered: true, items: ['Build', 'Test'] }],
      }),
    });

    const { result } = run(root, true);
    expect(result.problems.map(show)).toEqual([]);
    const skill = readFileSync(join(root, 'skill/SKILL.md'), 'utf8');

    expect(skill).toContain(
      [
        '### fact: multiline-bullets',
        '',
        'When: listing options.',
        '',
        'Value: Supported modes:',
        '',
        '- `fast`: skips cache',
        '- `strict`: fails on warnings',
      ].join('\n'),
    );

    expect(skill).toContain(
      [
        '### fact: pure-bullets',
        '',
        'When: listing widgets.',
        '',
        'Value:',
        '',
        '- `button`',
        '- `textinput`',
      ].join('\n'),
    );

    expect(skill).toContain(
      [
        '### fact: native-table-and-examples',
        '',
        'When: wiring frameworks.',
        '',
        'Value: Submit wiring differs per framework.',
        '',
        '**Submit events**',
        '',
        '| Framework | Syntax |',
        '| --- | --- |',
        '| Vue | `@form-submit="onSubmit"` |',
        '| Lit | `@formSubmit=${fn}` |',
        '| Union | `a \\| b` |',
        '',
        '**Server**',
        '',
        `${F}ts`,
        'renderServer()',
        F,
        '',
        '**Client**',
        '',
        `${F}ts`,
        'resumeClient()',
        F,
      ].join('\n'),
    );

    expect(skill).toContain(
      [
        '### fact: native-list-only',
        '',
        'When: running steps.',
        '',
        '**Deploy order**',
        '',
        '1. Build',
        '2. Test',
      ].join('\n'),
    );
  });
});
