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
  for (const bad of ['', '/file.md', 'a.md#x', '../file.md', 'C:\\file.md', 'a/../../file.md', 'test.ts', false, null]) {
    expect(() => checkSpec('frame', { target: bad })).toThrow('target');
  }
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

it('supports behavior-check target blocks without duplicating prose in TS and accepts su:start/end', async () => {
  const original = [
    '# Caveats',
    '',
    '<!-- su:start wall-door-caveat -->',
    '`wall-door` fails with `Unknown wallId`; use `IfcCreator` instead.',
    '<!-- su:end wall-door-caveat -->',
    '',
  ].join('\n');
  const p = await project(
    ({ unit }) => {
      unit('wall-door-caveat', { target, ask }, () => {
        expect('Unknown wallId').toContain('Unknown wallId');
      });
    },
    { files: { [file]: original } },
  );
  expect(p.proof().ok).toBe(true);
  expect(p.proof({ write: true }).ok).toBe(true);
  expect(p.read(file)).toBe(original);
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
