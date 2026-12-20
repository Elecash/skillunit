import { execFileSync } from 'node:child_process';
import { symlinkSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { checkRecord } from './build/records.js';
import { cleanUp, cli, modelModule, project, report, runner } from './skill/helpers.js';
import { checkSpec } from './unit/contract.js';

afterEach(cleanUp);

const target = './README.md';
const file = 'skill/README.md';
const block = (id: string, text = '') => `<!-- skillunit:start ${id} -->\n${text}<!-- skillunit:end ${id} -->`;
const ask = { scenario: 'Creating a frame.', question: 'Does it require coordinates?', expect: 'yes' };
const root = { file: 'SKILL.md', title: 'Demo', description: 'Demo.', frontmatter: { name: 'demo', description: 'Demo.' } };

it('uses the unit id and records no setup or implicit when', async () => {
  const r = runner();
  r.setup('demo', root);
  r.unit('frame', { target, ask }, (u) => u.value('Supply coordinates.'));
  r.unit('other', { when: 'Always.', do: 'Wait.' });
  expect(await r.run()).toEqual(['ok', 'ok', 'ok']);
  const record = r.records[1]!;
  expect(record).toMatchObject({ target: 'README.md', kind: 'fact', ask: [{ ...ask, id: 'frame' }] });
  for (const key of ['setup', 'order', 'when']) expect(record).not.toHaveProperty(key);
  expect(r.records[2]).toMatchObject({ setup: 'demo', order: 0 });
  expect(checkRecord(record)).toBeUndefined();
  expect(checkRecord({ ...record, setup: 'demo' })).toContain('target');
  expect(checkRecord({ ...record, target: undefined })).toContain('when');
  for (const bad of ['', '/file.md', 'a.md#', 'a.md#bad space', 'a.md#a#b', '../file.md', 'C:\\file.md', 'a/../../file.md', 'test.ts', false, null]) {
    expect(() => checkSpec('frame', { target: bad })).toThrow('target');
  }
  expect(checkSpec('frame', { target: 'README.md#delivery-formats' })).toBe('fact');
  expect(checkSpec('frame', { target: 'README.md#url-pattern/examples' })).toBe('fact');
});

it('preserves prose, BOM, mixed line endings, fenced markers and final newline style across two writes', async () => {
  const before = '\uFEFF# Hello  \r\n~~~md\n' + block('title') + '\n~~~\r\n';
  const original = before + block('title', 'Old\n').replaceAll('\n', '\r\n') + '\nManual  \n' + block('sample') + '\nFooter';
  const p = await project(
    ({ unit }) => {
      unit('sample', { target }, (u) => u.example('sh', 'example'));
      unit('title', { target }, (u) => u.markdown('Text\n\n- One\n- Two'));
    },
    { files: { [file]: original, 'skill/unrelated.txt': 'keep' }, settings: 'skill: ./skill\nproof:\n  format: "exit 1 {file}"\n' },
  );
  const drift = p.proof();
  expect(drift.problems.map((p) => p.unit)).toEqual(['title', 'sample']);
  expect(drift.problems[0]?.origin).toMatchObject({ unit: 'title', kind: 'test' });
  expect(p.read(file)).toEqual(original);
  const updated = p.proof({ write: true });
  expect(updated.ok, JSON.stringify(updated.problems)).toBe(true);
  expect(updated.summary.files).toBe(1);
  expect(updated.files).toEqual([{ file: 'README.md', state: 'written' }]);
  const expected = original.replace('Old', 'Text\r\n\r\n- One\r\n- Two').replace(block('sample'), block('sample', '```sh\nexample\n```\n'));
  expect(p.read(file)).toBe(expected);
  expect(p.proof({ write: true }).files[0]?.state).toBe('same');
  p.write(file, expected.replace('Manual', 'Changed manually'));
  expect(p.proof().ok).toBe(true);
});

it('asks about the entire on-disk document without a SKILL.md, with marker lines in reports', async () => {
  const text = '# Intro\n\nBefore.\n' + block('frame', 'Supply coordinates.\n') + '\nAfter.';
  const p = await project(
    ({ unit }) => {
      unit('frame', { target, ask }, (u) => u.value('Supply coordinates.'));
    },
    {
      settings: 'skill: ./skill\nproof: {}\nmodel: ./stub.mjs\n',
      files: { [file]: text, 'skill/other.md': '### fact: unrelated', 'stub.mjs': modelModule({ yes: 1, no: 0 }) },
    },
  );
  for (const command of ['check', 'test']) {
    const run = await cli(p.root, [command, '--json']);
    expect(run.status, run.stdout + run.stderr).toBe(0);
    expect(report(run).units).toMatchObject([{ id: 'frame', file: 'README.md', line: 4 }]);
    expect(report(run).test?.summary.passed).toBe(1);
    expect(JSON.parse(p.read('requests.json')).state).toEqual({ skill: text });
  }
  p.write(file, '# No markers');
  expect((await cli(p.root, ['test', '--dry-run'])).status).toBe(1);
});

it.each([
  '# Missing',
  block('frame') + '\n' + block('frame'),
  block('frame', block('nested') + '\n'),
  block('frame').replace('end frame', 'end other'),
  '<!-- skillunit:start frame -->\nnever closed',
  '```md\n' + block('frame') + '\n```',
  '---\n' + block('frame') + '\n---',
  block('frame') + '\n' + block('orphan'),
])('refuses invalid markers without touching the document (%#)', async (text) => {
  const p = await project(({ unit }) => unit('frame', { target, value: 'New.' }), { files: { [file]: text } });
  expect(p.proof({ write: true }).ok).toBe(false);
  expect(p.read(file)).toBe(text);
});

it('does not overwrite a target owned by setup or a document with a failed test', async () => {
  const text = block('frame') + '\n' + block('other');
  for (const conflict of [true, false]) {
    const p = await project(
      ({ unit, setup }) => {
        if (conflict) setup('demo', root);
        unit('frame', { target: 'SKILL.md', do: 'Go.' });
        unit('other', { target: 'SKILL.md' }, (u) => {
          if (!conflict) throw new Error('test failed');
          u.value('Wait.');
        });
      },
      { files: { 'skill/SKILL.md': text } },
    );
    const result = p.proof({ write: true });
    expect(result.problems[0]?.message).toContain(conflict ? 'setup() and target' : 'test failed');
    expect(p.read('skill/SKILL.md')).toBe(text);
  }
});

it('supports whole files alongside separate targets and preserves optional context', async () => {
  const p = await project(
    ({ unit, setup }) => {
      setup('demo', root);
      unit('frame', { target: 'docs/frames.md', when: 'Creating a frame.', do: 'Set coordinates.' });
      unit('normal', { when: 'Always.', do: 'Wait.' });
    },
    { files: { 'skill/docs/frames.md': block('frame') } },
  );
  expect(p.proof({ write: true }).ok).toBe(true);
  expect(p.read('skill/docs/frames.md')).toBe(block('frame', 'When: Creating a frame.\n\nSet coordinates.\n'));
  expect(p.read('skill/SKILL.md')).toContain('### rule: normal');
  expect(p.proof().ok).toBe(true);
});

it('refuses missing documents, symlinks and generated markers', async () => {
  const text = block('frame');
  const p = await project(({ unit }) => unit('frame', { target, value: block('nested') }), { files: { 'outside.md': text, 'skill/other.md': text } });
  expect(p.proof({ write: true }).ok).toBe(false);
  symlinkSync(join(p.root, 'outside.md'), join(p.root, file));
  expect(p.proof({ write: true }).problems[0]?.message).toContain('symbolic link');
  expect(p.read('outside.md')).toBe(text);
  const q = await project(({ unit }) => unit('frame', { target, value: block('nested') }), { files: { [file]: text } });
  expect(q.proof({ write: true }).ok).toBe(false);
  expect(q.read(file)).toBe(text);
});

it('protects marked prose even when a filtered run leaves only setup()', async () => {
  const text = '# Title\n' + block('keep');
  const p = await project(({ setup }) => setup('demo', root), { files: { 'skill/SKILL.md': text } });
  expect(p.proof({ write: true }).ok).toBe(false);
  expect(p.read('skill/SKILL.md')).toBe(text);
});

function commitBaseline(root: string) {
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd: root });
  git('init', '-q');
  git('add', '-A');
  git('commit', '-q', '-m', 'baseline');
}

it('selects only questions that read an unmarked reference via `with: all` in target mode', async () => {
  const ref = 'skill/references/coordinates.md';
  const p = await project(
    ({ unit }) => {
      unit('frame', { target, ask: [ask, { ...ask, with: 'all' }], value: 'Coordinates.' });
    },
    { files: { [file]: block('frame', 'Coordinates.\n'), [ref]: 'Original' } },
  );
  commitBaseline(p.root);
  const selected = async (command: string) => {
    const run = await cli(p.root, [command, '--changed', '--base', 'HEAD', '--dry-run', '--json']);
    expect(run.status, run.stdout + run.stderr).toBe(0);
    return report(run).test?.requests.map((r) => r.with);
  };
  p.write('outside.md', 'Outside the skill');
  p.write('skill/.notes/private.md', 'Hidden');
  p.write('skill/node_modules/pkg/README.md', 'Dependency');
  expect(await selected('check')).toEqual([]);
  p.write(ref, 'Edited');
  expect(await selected('check')).toEqual([['references/coordinates.md']]);
  unlinkSync(join(p.root, ref));
  expect(await selected('test')).toEqual([[]]);
  p.write(ref, 'Original');
  p.write('skill/new.md', 'Untracked');
  expect(await selected('test')).toEqual([['new.md', 'references/coordinates.md']]);
  unlinkSync(join(p.root, 'skill/new.md'));
  execFileSync('git', ['mv', ref, 'moved.md'], { cwd: p.root });
  expect(await selected('check')).toEqual([[]]);
});

it('selects target or state questions at the repo root, skipping ignored paths', async () => {
  const text = block('frame', 'Coordinates.\n');
  const p = await project(
    ({ unit, ask: question }) => {
      unit('frame', { target, ask, value: 'Coordinates.' });
      question('mcp', { ...ask, state: { tools: [] }, label: 'MCP tools' });
    },
    {
      settings: 'skill: .\nproof: {}\n',
      files: { 'README.md': text, '.gitignore': 'tmp/\nignored.log\n', 'src/server.ts': 'export const tools = [];\n' },
    },
  );
  commitBaseline(p.root);
  const check = () => cli(p.root, ['check', '--changed', '--base', 'HEAD', '--dry-run', '--json']);
  expect(report(await check()).test?.summary.skipped).toBe(2);
  p.write('ignored.log', 'noise\n');
  expect(report(await check()).test?.summary.skipped).toBe(2);
  p.write('README.md', '# Manual edit\n' + text);
  const docEdit = await check();
  expect(docEdit.status, docEdit.stdout).toBe(0);
  expect(report(docEdit).test?.requests.map((r) => r.file)).toEqual(['README.md']);
  p.write('README.md', text);
  p.write('src/new-tool.ts', 'export const search = true;\n');
  const codeEdit = await check();
  expect(codeEdit.status, codeEdit.stdout).toBe(0);
  expect(report(codeEdit).test?.requests.map((r) => r.file)).toEqual(['MCP tools']);
});

it('syncs inline <!-- su:id -->...<!-- /su --> slots in place without duplicating surrounding prose', async () => {
  const original = [
    '# CLI',
    '',
    'Supports <!-- su:type-count -->28<!-- /su --> element types (default <!-- su:default-format -->`csv`<!-- /su -->).',
    'Documenting `<!-- su:literal-example -->` in backticks is ignored.',
    '',
  ].join('\n');
  const p = await project(
    ({ unit }) => {
      unit('type-count', { target }, (u) => u.value(29));
      unit('default-format', { target }, (u) => u.value('`json`'));
    },
    { files: { [file]: original } },
  );
  const drift = p.proof();
  expect(drift.ok).toBe(false);
  expect(drift.problems.map((x) => x.unit)).toEqual(['type-count', 'default-format']);
  expect(p.read(file)).toBe(original);

  const written = p.proof({ write: true });
  expect(written.ok, JSON.stringify(written.problems)).toBe(true);
  expect(p.read(file)).toBe(
    [
      '# CLI',
      '',
      'Supports <!-- su:type-count -->29<!-- /su --> element types (default <!-- su:default-format -->`json`<!-- /su -->).',
      'Documenting `<!-- su:literal-example -->` in backticks is ignored.',
      '',
    ].join('\n'),
  );
  expect(p.proof().ok).toBe(true);
});

it('verifies table column slots and list slots with u.items() while keeping human prose in Markdown', async () => {
  const original = [
    '# Reference',
    '',
    '| Command <!-- su:cli-cmds --> | Purpose |',
    '| --- | --- |',
    '| `stats` | Auto KPIs |',
    '| `layer` / `ref` | Layered tracking |',
    '',
    '| Category | Types <!-- su:create-types --> |',
    '| --- | --- |',
    '| Walls | `wall`, `curtain-wall` |',
    '| Slabs | `slab` |',
    '',
    '<!-- su:discovery-order -->',
    '1. `model_list` / `model_info` — inspect loaded models',
    '2. `schema_describe` — inspect IFC schema',
    '3. Then query or export as needed.',
    '',
  ].join('\n');
  const p = await project(
    ({ unit }) => {
      unit('cli-cmds', { target }, (u) => u.items(['layer', 'ref', 'stats']));
      unit('create-types', { target }, (u) => u.items(['slab', 'wall', 'curtain-wall']));
      unit('discovery-order', { target }, (u) => u.items(['model_list', 'model_info', 'schema_describe'], { ordered: true }));
    },
    { files: { [file]: original } },
  );
  expect(p.proof().ok, JSON.stringify(p.proof().problems)).toBe(true);

  // Adding a new command in code catches drift immediately without overwriting human prose.
  const drifted = await project(
    ({ unit }) => {
      unit('cli-cmds', { target }, (u) => u.items(['layer', 'ref', 'stats', 'lca']));
      unit('create-types', { target }, (u) => u.items(['slab', 'wall', 'curtain-wall']));
      unit('discovery-order', { target }, (u) => u.items(['schema_describe', 'model_list', 'model_info'], { ordered: true }));
    },
    { files: { [file]: original } },
  );
  const res = drifted.proof({ write: true });
  expect(res.ok).toBe(false);
  expect(res.problems.map((x) => x.message)).toEqual([
    expect.stringContaining('missing: lca'),
    expect.stringContaining('order differs'),
  ]);
  expect(drifted.read(file)).toBe(original);
});

it('verifies heading-anchored sections via u.section with zero HTML comments in Markdown', async () => {
  const original = [
    '# Demo Skill',
    '',
    '## Delivery Formats',
    '',
    'Use `import { Github } from "@thesvg/react"` or fetch from https://cdn.jsdelivr.net/gh/demo/github.svg.',
    '',
    '```tsx',
    'import { Github } from "@thesvg/react";',
    '```',
    '',
    '## Architecture Components',
    '',
    '| Icon | Component | Slug |',
    '| --- | --- | --- |',
    '| <img src="https://cdn.jsdelivr.net/gh/demo/aws-lambda.svg" /> | Lambda | `aws-lambda` |',
    '| <img src="https://cdn.jsdelivr.net/gh/demo/aws-s3.svg" /> | S3 | `aws-s3` |',
    '',
    '## Security Rules',
    '',
    '- Never hardcode secrets in config.',
    '- Store tokens in `~/.demo/.env`.',
    '',
  ].join('\n');

  const p = await project(
    ({ unit }) => {
      unit('delivery-formats', { target: `${target}#delivery-formats`, ask }, (u) => {
        expect(u.section.heading).toBe('Delivery Formats');
        expect(u.section.codes()).toContain('import { Github } from "@thesvg/react"');
        expect(u.section.urls()).toEqual(['https://cdn.jsdelivr.net/gh/demo/github.svg']);
        expect(u.section.codeBlocks('tsx')).toEqual([{ lang: 'tsx', code: 'import { Github } from "@thesvg/react";' }]);
      });
      unit('aws-components', { target: `${target}#architecture-components` }, (u) => {
        expect(u.section.table('Slug')).toEqual(['aws-lambda', 'aws-s3']);
        expect(u.section.urls()).toEqual([
          'https://cdn.jsdelivr.net/gh/demo/aws-lambda.svg',
          'https://cdn.jsdelivr.net/gh/demo/aws-s3.svg',
        ]);
      });
      unit('security-rules', { target: `${target}#security-rules` }, (u) => {
        expect(u.section.listItems()).toHaveLength(2);
        expect(u.section.codes()).toContain('~/.demo/.env');
      });
      // Multiple units may read and verify the same heading section.
      unit('security-env', { target: `${target}#security-rules` }, (u) => {
        expect(u.section.text).toContain('~/.demo/.env');
      });
    },
    { files: { [file]: original } },
  );
  const res = p.proof();
  expect(res.ok, JSON.stringify(res.problems)).toBe(true);
  expect(p.proof({ write: true }).ok).toBe(true);
  expect(p.read(file)).toBe(original);
  expect(p.read(file)).not.toContain('<!--');
});

it('regenerates write-always heading sections with u.markdown() and zero HTML comments', async () => {
  const original = [
    '# CLI',
    '',
    '## Examples',
    '',
    '```sh',
    'old-cmd --wrong',
    '```',
    '',
    '## Notes',
    '',
    'Hand-written notes stay untouched.',
    '',
  ].join('\n');
  const p = await project(
    ({ unit }) => {
      unit('cli-examples', { target: `${target}#examples` }, (u) => {
        u.example('sh', 'new-cmd --right');
      });
    },
    { files: { [file]: original } },
  );
  const drift = p.proof();
  expect(drift.ok).toBe(false);
  expect(drift.problems[0]?.message).toContain('section #examples differs');
  expect(p.read(file)).toBe(original);

  const written = p.proof({ write: true });
  expect(written.ok, JSON.stringify(written.problems)).toBe(true);
  expect(p.read(file)).toBe(
    [
      '# CLI',
      '',
      '## Examples',
      '',
      '```sh',
      'new-cmd --right',
      '```',
      '',
      '## Notes',
      '',
      'Hand-written notes stay untouched.',
      '',
    ].join('\n'),
  );
  expect(p.proof().ok).toBe(true);
});

it('disambiguates repeated subsections via #parent/child and rejects ambiguous or unbound targets', async () => {
  const doc = [
    '# Guide',
    '',
    '## Alpha',
    '',
    '### Examples',
    '',
    'Alpha `a-cmd`.',
    '',
    '## Beta',
    '',
    '### Examples',
    '',
    'Beta `b-cmd`.',
    '',
  ].join('\n');

  const ok = await project(
    ({ unit }) => {
      unit('alpha-ex', { target: `${target}#alpha/examples` }, (u) => {
        expect(u.section.codes()).toEqual(['a-cmd']);
      });
      unit('beta-ex', { target: `${target}#beta/examples` }, (u) => {
        expect(u.section.codes()).toEqual(['b-cmd']);
      });
    },
    { files: { [file]: doc } },
  );
  expect(ok.proof().ok, JSON.stringify(ok.proof().problems)).toBe(true);

  // Ambiguous #examples without parent fails cleanly.
  const ambig = await project(
    ({ unit }) => {
      unit('ex', { target: `${target}#examples` }, (u) => {
        expect(u.section.text).toBeTruthy();
      });
    },
    { files: { [file]: doc } },
  );
  expect(ambig.proof().ok).toBe(false);
  expect(ambig.proof().problems[0]?.message).toContain('ambiguous');

  // Unbound assertion-only units (both marker blocks and heading targets) are rejected.
  const unboundHeading = await project(
    ({ unit }) => {
      unit('lazy', { target: `${target}#alpha/examples` }, () => {
        expect(1 + 1).toBe(2);
      });
    },
    { files: { [file]: doc } },
  );
  expect(unboundHeading.proof().ok).toBe(false);
  expect(unboundHeading.proof().problems[0]?.message).toContain('neither verified with `u.section` nor synced/generated');

  const unboundMarker = await project(
    ({ unit }) => {
      unit('lazy-marker', { target }, () => {
        expect(1 + 1).toBe(2);
      });
    },
    { files: { [file]: '<!-- su:start lazy-marker -->\nProse\n<!-- su:end lazy-marker -->\n' } },
  );
  expect(unboundMarker.proof().ok).toBe(false);
  expect(unboundMarker.proof().problems[0]?.message).toContain('must generate output');
});

it('auto-syncs code blocks, full tables, keyed table columns, and lists under #heading with --write and zero HTML comments', async () => {
  const original = [
    '# API Guide',
    '',
    '## Examples',
    '',
    'Intro prose stays untouched.',
    '',
    '```',
    'https://old.example/a.svg',
    '```',
    '',
    '~~~tsx',
    'import { Old } from "@demo/react";',
    '~~~',
    '',
    '## Delivery',
    '',
    '| Context | Snippet | Notes |',
    '|---|---|---|',
    '| Markdown | `![Old](https://old.example/a.svg)` | Keep this human note |',
    '| React | `import { Old } from "@demo/react"` | Also keep untouched |',
    '',
    '## Summary Table',
    '',
    '| Mode | Flag |',
    '|---|---|',
    '| Old | `--old` |',
    '',
    '## Integrations',
    '',
    'Install any of these:',
    '',
    '- **Figma**: `old-id`',
    '- **VS Code**: `old.ext`',
    '',
    'Numbered order:',
    '',
    '1. First old',
    '2. Second old',
    '',
  ].join('\n');

  const p = await project(
    ({ unit }) => {
      unit('examples', { target: `${target}#examples` }, (u) => {
        u.syncCodeBlock('', 'https://new.example/a.svg\nhttps://new.example/b.svg');
        u.syncCodeBlock('tsx', 'import { New } from "@demo/react";');
      });
      unit('delivery-snippets', { target: `${target}#delivery` }, (u) => {
        u.syncTable({
          keyColumn: 'Context',
          column: 'Snippet',
          values: {
            Markdown: '`![New](https://new.example/a.svg)`',
            React: '`import { New } from "@demo/react"`',
          },
        });
      });
      unit('summary-table', { target: `${target}#summary-table` }, (u) => {
        u.syncTable({
          headers: ['Mode', 'Flag'],
          rows: [
            ['Code', '`--code`'],
            ['Personal', '`--personal`'],
          ],
        });
      });
      unit('integrations', { target: `${target}#integrations` }, (u) => {
        u.syncList(['**Figma**: `new-id`', '**VS Code**: `new.ext`'], 0);
        u.syncList(['First new', 'Second new', 'Third new'], 1);
      });
    },
    { files: { [file]: original } },
  );

  const drift = p.proof();
  expect(drift.ok).toBe(false);
  expect(drift.problems.length).toBe(7);
  expect(p.read(file)).toBe(original);

  const written = p.proof({ write: true });
  expect(written.ok, JSON.stringify(written.problems)).toBe(true);
  expect(p.read(file)).toBe(
    [
      '# API Guide',
      '',
      '## Examples',
      '',
      'Intro prose stays untouched.',
      '',
      '```',
      'https://new.example/a.svg',
      'https://new.example/b.svg',
      '```',
      '',
      '~~~tsx',
      'import { New } from "@demo/react";',
      '~~~',
      '',
      '## Delivery',
      '',
      '| Context | Snippet | Notes |',
      '|---|---|---|',
      '| Markdown | `![New](https://new.example/a.svg)` | Keep this human note |',
      '| React | `import { New } from "@demo/react"` | Also keep untouched |',
      '',
      '## Summary Table',
      '',
      '| Mode | Flag |',
      '|---|---|',
      '| Code | `--code` |',
      '| Personal | `--personal` |',
      '',
      '## Integrations',
      '',
      'Install any of these:',
      '',
      '- **Figma**: `new-id`',
      '- **VS Code**: `new.ext`',
      '',
      'Numbered order:',
      '',
      '1. First new',
      '2. Second new',
      '3. Third new',
      '',
    ].join('\n'),
  );
  expect(p.read(file)).not.toContain('<!--');
  expect(p.proof().ok).toBe(true);
  expect(p.proof({ write: true }).files[0]?.state).toBe('same');
});

it('matches backticked table keys in keyed syncTable and reports missing keys or overlaps cleanly', async () => {
  const original = [
    '# AWS',
    '',
    '## Components',
    '',
    '| Icon | Component | Slug |',
    '|---|---|---|',
    '| <img src="old" /> | Lambda | `aws-lambda` |',
    '',
  ].join('\n');

  const ok = await project(
    ({ unit }) => {
      unit('aws', { target: `${target}#components` }, (u) => {
        const slugs = u.section.table('Slug');
        expect(slugs).toEqual(['aws-lambda']);
        u.syncTable({
          keyColumn: 'Slug',
          column: 'Icon',
          values: { 'aws-lambda': '<img src="new" />' },
        });
      });
    },
    { files: { [file]: original } },
  );
  expect(ok.proof({ write: true }).ok).toBe(true);
  expect(ok.read(file)).toContain('| <img src="new" /> | Lambda | `aws-lambda` |');

  const missingKey = await project(
    ({ unit }) => {
      unit('aws', { target: `${target}#components` }, (u) => {
        u.syncTable({
          keyColumn: 'Slug',
          column: 'Icon',
          values: { 'aws-s3': '<img src="s3" />' },
        });
      });
    },
    { files: { [file]: original } },
  );
  expect(missingKey.proof().ok).toBe(false);
  expect(missingKey.proof().problems[0]?.message).toContain('has no row for key: aws-s3');
});

it('syncs inline matches under #heading targets with u.syncMatch (single, all, and error guards)', async () => {
  const original = [
    '# Toolkit',
    '',
    '## Create',
    '',
    'Supports 28 element types across 28 templates (default limit: 10).',
    '',
    '| Category | Types |',
    '|---|---|',
    '| Walls | `wall` |',
    '',
  ].join('\n');

  const p = await project(
    ({ unit }) => {
      unit('create', { target: `${target}#create` }, (u) => {
        u.syncMatch(/\b\d+ element types\b/, '29 element types');
        u.syncMatch(/default limit: \d+/, 'default limit: 20');
        u.syncTable({ keyColumn: 'Category', column: 'Types', values: { Walls: '`wall`, `curtain-wall`' } });
      });
    },
    { files: { [file]: original } },
  );

  const check = p.proof();
  expect(check.ok).toBe(false);
  expect(check.problems.map((x) => x.message)).toEqual(
    expect.arrayContaining([
      expect.stringContaining('text matching /\\b\\d+ element types\\b/ in #create differs'),
      expect.stringContaining('text matching /default limit: \\d+/ in #create differs'),
      expect.stringContaining('table column "Types" for "Walls" in #create differs'),
    ]),
  );

  const written = p.proof({ write: true });
  expect(written.ok).toBe(true);
  expect(p.read(file)).toBe(
    [
      '# Toolkit',
      '',
      '## Create',
      '',
      'Supports 29 element types across 28 templates (default limit: 20).',
      '',
      '| Category | Types |',
      '|---|---|',
      '| Walls | `wall`, `curtain-wall` |',
      '',
    ].join('\n'),
  );
  expect(p.read(file)).not.toContain('<!--');
  expect(p.proof().ok).toBe(true);

  // Ambiguous match fails without `{ all: true }`, succeeds with `{ all: true }`.
  const ambiguous = await project(
    ({ unit }) => unit('dup', { target: `${target}#create` }, (u) => u.syncMatch(/\b28\b/, '29')),
    { files: { [file]: original } },
  );
  expect(ambiguous.proof().ok).toBe(false);
  expect(ambiguous.proof().problems[0]?.message).toContain('matched 2 times under #create');

  const syncAll = await project(
    ({ unit }) => unit('dup', { target: `${target}#create` }, (u) => u.syncMatch(/\b28\b/, '29', { all: true })),
    { files: { [file]: original } },
  );
  expect(syncAll.proof({ write: true }).ok).toBe(true);
  expect(syncAll.read(file)).toContain('Supports 29 element types across 29 templates');

  // Missing match and overlapping inline writes fail cleanly without mutating the file.
  const missing = await project(
    ({ unit }) => unit('nope', { target: `${target}#create` }, (u) => u.syncMatch(/nonexistent/, 'x')),
    { files: { [file]: original } },
  );
  expect(missing.proof({ write: true }).ok).toBe(false);
  expect(missing.proof().problems[0]?.message).toContain('matched nothing under #create');
  expect(missing.read(file)).toBe(original);

  const overlap = await project(
    ({ unit }) =>
      unit('overlap', { target: `${target}#create` }, (u) => {
        u.syncMatch(/28 element/, '29 element');
        u.syncMatch(/element types/, 'element kinds');
      }),
    { files: { [file]: original } },
  );
  expect(overlap.proof({ write: true }).ok).toBe(false);
  expect(overlap.proof().problems[0]?.message).toContain('overlapping inline writes');
  expect(overlap.read(file)).toBe(original);
});

it('syncs fenced code blocks from executable #region skill:<id> blocks with u.syncRegion', async () => {
  const original = [
    '# Client',
    '',
    '## Usage',
    '',
    'Call the helper directly:',
    '',
    '```ts',
    'const old = callOld();',
    '```',
    '',
    'And with options:',
    '',
    '```tsx',
    'const stale = callStale();',
    '```',
    '',
  ].join('\n');

  const testSource = [
    'import { unit } from "skillunit/vitest";',
    'unit("usage", { target: "README.md#usage" }, (u) => {',
    '  // #region skill:usage',
    '  const result = callNew();',
    '  // #endregion',
    '  // #region skill:usage.opts',
    '  const custom = callNew({ retries: 3 });',
    '  // #endregion',
    '  u.syncRegion();',
    '  u.syncRegion({ region: "opts", lang: "tsx", index: 0 });',
    '});',
    '',
  ].join('\n');

  const p = await project(
    ({ unit }) => {
      unit('usage', { target: `${target}#usage` }, (u) => {
        u.syncRegion();
        u.syncRegion({ region: 'opts', lang: 'tsx', index: 0 });
      });
    },
    { files: { [file]: original }, test: testSource },
  );

  const check = p.proof();
  expect(check.ok).toBe(false);
  expect(check.problems.map((x) => x.message)).toEqual(
    expect.arrayContaining([
      expect.stringContaining('differs from region `skill:usage`'),
      expect.stringContaining('differs from region `skill:usage.opts`'),
    ]),
  );

  expect(p.proof({ write: true }).ok).toBe(true);
  expect(p.read(file)).toBe(
    [
      '# Client',
      '',
      '## Usage',
      '',
      'Call the helper directly:',
      '',
      '```ts',
      'const result = callNew();',
      '```',
      '',
      'And with options:',
      '',
      '```tsx',
      'const custom = callNew({ retries: 3 });',
      '```',
      '',
    ].join('\n'),
  );
  expect(p.read(file)).not.toContain('<!--');
  expect(p.proof().ok).toBe(true);

  const missingRegion = await project(
    ({ unit }) => unit('missing-reg', { target: `${target}#usage` }, (u) => u.syncRegion()),
    { files: { [file]: original }, test: '// no regions here\n' },
  );
  expect(missingRegion.proof().ok).toBe(false);
  expect(missingRegion.proof().problems[0]?.message).toContain('region `skill:missing-reg` not found');
});

it('preserves Prettier/oxfmt column alignment in padded tables for keyed and full u.syncTable', async () => {
  const prettier = await import('prettier');
  const formatMd = (md: string) => prettier.format(md, { parser: 'markdown' });

  // 1. Keyed column sync: value grows wider, shrinks narrower, and stays within existing width (with right/center alignment).
  const padded = await formatMd(
    [
      '# CLI',
      '',
      '## Render options',
      '',
      '| Flag | Default | Count | Note |',
      '| :--- | --- | ---: | :---: |',
      '| `--quality` | `standard` | 10 | ok |',
      '| `--format` | `mp4` | 1000 | longer |',
      '',
    ].join('\n'),
  );

  // 1a. Value grows wider (`ultra-high` > `standard`): header, delimiter, and all rows in `Default` grow to stay Prettier-clean.
  const grew = await project(
    ({ unit }) => {
      unit('opts', { target: `${target}#render-options` }, (u) => {
        u.syncTable({ keyColumn: 'Flag', column: 'Default', values: { '--quality': '`ultra-high`', '--format': '`webm`' } });
        u.syncTable({ keyColumn: 'Flag', column: 'Count', values: { '--quality': '50000' } });
      });
    },
    { files: { [file]: padded } },
  );
  expect(grew.proof({ write: true }).ok, JSON.stringify(grew.proof().problems)).toBe(true);
  const grewContent = grew.read(file);
  expect(grewContent).toBe(await formatMd(grewContent));
  expect(grewContent).toContain('| `--quality` | `ultra-high` | 50000 |   ok   |');
  expect(grewContent).toContain('| `--format`  | `webm`       |  1000 | longer |');

  // 1b. Value shrinks (`standard` -> `low`, header `Default` becomes widest at 7): column shrinks cleanly to Prettier width.
  const shrunk = await project(
    ({ unit }) => {
      unit('opts', { target: `${target}#render-options` }, (u) => {
        u.syncTable({ keyColumn: 'Flag', column: 'Default', values: { '--quality': '`low`' } });
      });
    },
    { files: { [file]: padded } },
  );
  expect(shrunk.proof({ write: true }).ok).toBe(true);
  const shrunkContent = shrunk.read(file);
  expect(shrunkContent).toBe(await formatMd(shrunkContent));
  expect(shrunkContent).toContain('| Default |');
  expect(shrunkContent).toContain('| ------- |');

  // 1c. Value changes within existing column width (`mp4` -> `webm`, `standard` stays widest): untouched rows stay byte-identical.
  const sameWidth = await project(
    ({ unit }) => {
      unit('opts', { target: `${target}#render-options` }, (u) => {
        u.syncTable({ keyColumn: 'Flag', column: 'Default', values: { '--format': '`webm`' } });
      });
    },
    { files: { [file]: padded } },
  );
  expect(sameWidth.proof({ write: true }).ok).toBe(true);
  const sameWidthContent = sameWidth.read(file);
  expect(sameWidthContent).toBe(await formatMd(sameWidthContent));

  // 2. Full table sync on a padded table stays Prettier-clean and preserves column alignment.
  const fullSync = await project(
    ({ unit }) => {
      unit('opts', { target: `${target}#render-options` }, (u) => {
        u.syncTable({
          headers: ['Flag', 'Default', 'Count', 'Note'],
          rows: [
            ['`--quality`', '`ultra-high`', '42', 'ok'],
            ['`--format`', '`mov`', '10000', 'alpha'],
          ],
        });
      });
    },
    { files: { [file]: padded } },
  );
  expect(fullSync.proof({ write: true }).ok).toBe(true);
  const fullContent = fullSync.read(file);
  expect(fullContent).toBe(await formatMd(fullContent));

  // 3. Irregular hand-padded table where one row overflows delimiter: editing a padded row keeps its pipe aligned to the delimiter.
  const irregular = [
    '# Lambda',
    '',
    '## Deploy',
    '',
    '| Flag            | Default                         | Description            |',
    '| --------------- | ------------------------------- | ---------------------- |',
    '| `--concurrency` | unset (keeps existing on redeploy) | Lambda concurrency  |',
    '| `--memory`      | `10240`                         | Lambda memory in MB    |',
    '',
  ].join('\n');
  const irregSync = await project(
    ({ unit }) => {
      unit('deploy', { target: `${target}#deploy` }, (u) => {
        u.syncTable({ keyColumn: 'Flag', column: 'Default', values: { '--memory': '`4096`' } });
      });
    },
    { files: { [file]: irregular } },
  );
  expect(irregSync.proof({ write: true }).ok).toBe(true);
  expect(irregSync.read(file)).toContain('| `--memory`      | `4096`                          | Lambda memory in MB    |');
});

it('escapes pipes as \\| when writing GFM table cells with union types and stays Prettier-clean', async () => {
  const prettier = await import('prettier');
  const formatMd = (md: string) => prettier.format(md, { parser: 'markdown' });

  const initial = await formatMd(
    [
      '# UI',
      '',
      '## Button',
      '',
      '| Prop | Type | Default |',
      '| --- | --- | --- |',
      "| `variant` | `'default' \\| 'secondary'` | `'default'` |",
      "| `size` | `'sm' \\| 'lg'` | `'sm'` |",
      '',
    ].join('\n'),
  );

  // Keyed syncTable: accepts unescaped `|` OR escaped `\|`, writes valid escaped `\|`, preserves sibling `\|`, and matches Prettier.
  const keyed = await project(
    ({ unit }) => {
      unit('button', { target: `${target}#button` }, (u) => {
        u.syncTable({
          keyColumn: 'Prop',
          column: 'Type',
          values: {
            variant: "`'default' | 'destructive' | 'ghost'`",
            size: "`'sm' \\| 'lg'`",
          },
        });
      });
    },
    { files: { [file]: initial } },
  );
  expect(keyed.proof().ok).toBe(false);
  expect(keyed.proof({ write: true }).ok, JSON.stringify(keyed.proof().problems)).toBe(true);
  const written = keyed.read(file);
  expect(written).toContain("`'default' \\| 'destructive' \\| 'ghost'`");
  expect(written).toContain("`'sm' \\| 'lg'`");
  expect(written).toBe(await formatMd(written));
  expect(keyed.proof().ok).toBe(true);

  // Full syncTable also escapes `|` cleanly in GFM tables.
  const full = await project(
    ({ unit }) => {
      unit('button', { target: `${target}#button` }, (u) => {
        u.syncTable({
          headers: ['Prop', 'Type', 'Default'],
          rows: [
            ['`variant`', "`'default' | 'outline'`", "`'default'`"],
            ['`size`', "`'sm' | 'md' | 'lg'`", "`'md'`"],
          ],
        });
      });
    },
    { files: { [file]: initial } },
  );
  expect(full.proof({ write: true }).ok).toBe(true);
  const fullWritten = full.read(file);
  expect(fullWritten).toContain("`'default' \\| 'outline'`");
  expect(fullWritten).toContain("`'sm' \\| 'md' \\| 'lg'`");
  expect(fullWritten).toBe(await formatMd(fullWritten));
  expect(full.proof().ok).toBe(true);
});

it.each([
  'Unclosed <!-- su:frame --> inline',
  'Stray <!-- /su --> closing',
  '<!-- su:frame -->a<!-- /su --> and <!-- su:frame -->b<!-- /su -->',
  '<!-- su:start frame -->\n<!-- su:inner -->1<!-- /su -->\n<!-- su:end frame -->',
  '<!-- skillunit:start frame -->\nMismatch\n<!-- su:end frame -->',
])('refuses malformed su markers without touching the file (%#)', async (text) => {
  const p = await project(({ unit }) => unit('frame', { target }, (u) => u.value('x')), { files: { [file]: text } });
  expect(p.proof({ write: true }).ok).toBe(false);
  expect(p.read(file)).toBe(text);
});
