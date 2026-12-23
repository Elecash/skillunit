// The passages of a skill file, and which a block ties to a test: one fixture per rule.
import { readFileSync, symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { BUILT_LINE, MARKER, MARKER_PREFIX, SU_COMMENT, passageSummary, passagesOf, type Passage } from './passages.js';
import { FENCE } from './markdown-utils.js';
import { ATX_HEADING, slugifyHeading } from './targets/sections.js';
import { TARGET_HEADING } from './targets/unit-calls.js';
import { cleanUp, fixture } from './testing/fixture.js';

afterEach(cleanUp);

const of = (text: string) => passagesOf(text.split(/\r?\n/));
const spans = (text: string) => of(text).map((p) => [p.start, p.end, p.kind, p.tied] as [number, number, Passage['kind'], boolean]);

describe('passagesOf', () => {
  it('splits paragraphs at blank lines and leaves headings out', () => {
    expect(spans(['# Title', '', 'One line', 'and its continuation.', '', 'Another.', '', 'Setext', '======', ''].join('\n'))).toEqual([
      [3, 4, 'prose', false],
      [6, 6, 'prose', false],
    ]);
  });

  it('takes a top-level list item with its continuation and nested items as one passage', () => {
    const text = ['- first', '  continued', '  - nested', '    deeper', '', '  after a blank line', '- second', 'lazy continuation', '', '1. ordered', ''].join('\n');
    expect(spans(text)).toEqual([
      [1, 6, 'list-item', false],
      [7, 8, 'list-item', false],
      [10, 10, 'list-item', false],
    ]);
  });

  it('keeps a fence indented under a list item in the item', () => {
    const text = ['- run', '', '  ```bash', '', '  npm test', '  ```', 'Prose.', ''].join('\n');
    expect(spans(text)).toEqual([
      [1, 6, 'list-item', false],
      [7, 7, 'prose', false],
    ]);
  });

  it('takes a table as one passage', () => {
    const text = ['Before.', '', '| a | b |', '| --- | :-: |', '| 1 | 2 |', '| 3 | 4 |', '', 'After.', ''].join('\n');
    expect(spans(text)).toEqual([
      [1, 1, 'prose', false],
      [3, 6, 'table', false],
      [8, 8, 'prose', false],
    ]);
  });

  it('reads a marker-like line inside a fence as text', () => {
    const text = ['```md', '<!-- skillunit:start example -->', 'text', '<!-- skillunit:end example -->', '```', '', 'Prose.', ''].join('\n');
    expect(spans(text)).toEqual([
      [1, 5, 'code', false],
      [7, 7, 'prose', false],
    ]);
  });

  it('ties what sits inside a block, the fence included', () => {
    const text = [
      '<!-- skillunit:start options -->',
      'Tied prose.',
      '',
      '```ts',
      '<!-- skillunit:end options -->',
      '```',
      '<!-- skillunit:end options -->',
      'Untied.',
      '',
    ].join('\n');
    expect(spans(text)).toEqual([
      [2, 2, 'prose', true],
      [4, 6, 'code', true],
      [8, 8, 'prose', false],
    ]);
  });

  it('skips the YAML front matter', () => {
    const text = ['---', 'name: widget', 'description: Build widgets.', '---', '', 'Body.', ''].join('\n');
    expect(spans(text)).toEqual([[6, 6, 'prose', false]]);
  });

  it('leaves HTML comments out, multi-line ones included', () => {
    const text = ['<!-- a note -->', '<!--', 'spans lines', '-->', 'Prose.', ''].join('\n');
    expect(spans(text)).toEqual([[5, 5, 'prose', false]]);
  });

  it('counts a passage that crosses a marker as untied', () => {
    const text = ['- item', '  <!-- skillunit:start part -->', '  tied part', '  <!-- skillunit:end part -->', ''].join('\n');
    expect(spans(text)).toEqual([[1, 4, 'list-item', false]]);
  });

  it('counts nothing as tied in a file whose block is not closed', () => {
    const text = ['<!-- skillunit:start a -->', 'Inside a.', '<!-- skillunit:end a -->', '<!-- skillunit:start b -->', 'Inside b.', ''].join('\n');
    expect(spans(text)).toEqual([
      [2, 2, 'prose', false],
      [5, 5, 'prose', false],
    ]);
  });

  it('ties every passage of a file SkillUnit built: its first line under the front matter says so', () => {
    const body = ['# Demo', '', 'A demo.', '', '## Rules', '', '### fact: a', '', 'Value: one.', ''];
    expect(spans(['---', 'name: demo', '---', '', BUILT_LINE, '', ...body].join('\n'))).toEqual([
      [9, 9, 'prose', true],
      [15, 15, 'prose', true],
    ]);
    expect(spans([BUILT_LINE, '', ...body].join('\n')).every(([, , , tied]) => tied)).toBe(true);
    // Anywhere else, the line is a comment like any other.
    expect(spans(['# Demo', '', BUILT_LINE, '', 'A demo.', ''].join('\n'))).toEqual([[5, 5, 'prose', false]]);
  });

  it('previews the first 80 characters of the first line', () => {
    const [p] = of(`${'x'.repeat(100)}\nmore\n`);
    expect(p!.preview).toBe('x'.repeat(80));
  });
});

describe('passageSummary', () => {
  const skill = 'skills/widget/SKILL.md';

  it('counts the passages of each file and lists the untied ones', () => {
    const root = fixture({
      'skills/widget/references/api.md': ['# API', '', '<!-- skillunit:start api -->', 'Tied.', '<!-- skillunit:end api -->', '', 'Untied.', ''].join('\n'),
    });
    const [main, api] = passageSummary(root, [skill, 'skills/widget/references/api.md']);
    expect(main).toMatchObject({ path: skill, total: 3, tied: 0 });
    expect(main!.untied.map((p) => p.kind)).toEqual(['code', 'prose', 'prose']);
    expect(api).toEqual({ path: 'skills/widget/references/api.md', total: 2, tied: 1, untied: [{ start: 7, end: 7, kind: 'prose', tied: false, preview: 'Untied.' }] });
  });

  it('marks a built file, whose passages are all tied', () => {
    const root = fixture({ 'skills/widget/references/api.md': `${BUILT_LINE}\n\n# API\n\nOne.\n\nTwo.\n` });
    expect(passageSummary(root, ['skills/widget/references/api.md'])).toEqual([{ path: 'skills/widget/references/api.md', total: 2, tied: 2, untied: [], built: true }]);
  });

  it('says so when a block is not closed', () => {
    const root = fixture({ 'skills/widget/references/api.md': '<!-- skillunit:start api -->\nInside.\n' });
    const [api] = passageSummary(root, ['skills/widget/references/api.md']);
    expect(api).toMatchObject({ total: 1, tied: 0, error: 'missing end marker for api; no passage of this file counts as tied' });
  });

  it('lists a file it cannot read with an error, and goes on', () => {
    const root = fixture({ 'skills/widget/references/latin1.md': '' });
    writeFileSync(join(root, 'skills/widget/references/latin1.md'), Buffer.from([0x63, 0x61, 0x66, 0xe9, 0x0a]));
    symlinkSync('/etc/hosts', join(root, 'skills/widget/references/outside.md'));
    const out = passageSummary(root, ['skills/widget/references/latin1.md', 'skills/widget/references/missing.md', 'skills/widget/references/outside.md', skill]);
    expect(out.map((f) => [f.path, f.total, f.error?.split(':')[0]])).toEqual([
      ['skills/widget/references/latin1.md', 0, 'not UTF-8'],
      ['skills/widget/references/missing.md', 0, 'could not be read'],
      ['skills/widget/references/outside.md', 0, 'could not be read'],
      [skill, 3, undefined],
    ]);
  });
});

describe('the marker grammar', () => {
  // `@skillunit/mcp` does not depend on `skillunit`: the expressions are copied, and must stay the same.
  const core = (file: string) => readFileSync(new URL(`../../skillunit/src/units/${file}`, import.meta.url), 'utf8');

  it('ties passages with su inline, table column, list, and su:start/end block markers', () => {
    const md = [
      '# CLI',
      '',
      'Supports <!-- su:count -->29<!-- /su --> types.',
      '',
      '| Command <!-- su:cmds --> | Purpose |',
      '| --- | --- |',
      '| `init` | Initialize |',
      '',
      '<!-- su:steps -->',
      '1. `model_list` — list models',
      '2. `model_info` — inspect model',
      '',
      '<!-- su:start caveat -->',
      'Known limitation.',
      '<!-- su:end caveat -->',
      '',
      'Untied prose.',
    ];
    const passages = passagesOf(md);
    expect(passages.map((p) => [p.kind, p.tied])).toEqual([
      ['prose', true],
      ['table', true],
      ['list-item', true],
      ['list-item', true],
      ['prose', true],
      ['prose', false],
    ]);
  });

  it('is the core’s', () => {
    expect(core('targets.ts')).toContain(`const MARKER = ${MARKER};`);
    expect(core('targets.ts')).toContain(`const MARKER_PREFIX = ${MARKER_PREFIX};`);
    expect(core('targets.ts')).toContain(`const SU_COMMENT = ${SU_COMMENT};`);
    expect(core('headings.ts')).toContain(`const FENCE = ${FENCE};`);
  });

  it('marks a built file with the core’s line', () => {
    const contract = readFileSync(new URL('../../skillunit/src/unit/contract.ts', import.meta.url), 'utf8');
    expect(contract).toContain(`export const BUILT_LINE = ${JSON.stringify(BUILT_LINE)};`);
    expect(contract).toContain(`const TARGET_HEADING = ${TARGET_HEADING};`);
  });

  it('keeps heading slug semantics aligned with the core', () => {
    expect(core('sections.ts')).toContain(`const ATX_HEADING = ${ATX_HEADING};`);
    expect(slugifyHeading('Export formats')).toBe('export-formats');
    expect(slugifyHeading('Keep `SKILL.md` in sync (zero config)')).toBe('keep-skillmd-in-sync-zero-config');
  });
});
