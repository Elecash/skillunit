import { afterEach, expect, it } from 'vitest';
import { checkRecord } from './build/records.js';
import { cleanUp, cli, modelModule, project, report } from './skill/helpers.js';

afterEach(cleanUp);

const settings = 'skill: false\nproof: {}\nmodel: ./model.mjs\n';
const question = { scenario: 'The client times out.', question: 'May it retry?', expect: 'yes' };

it('validates JSON questions with exactly one source', () => {
  const base = { skillunit: 2, file: 'a.ts', kind: 'question', line: 1, id: 'retry', status: 'passed', ask: [{ ...question, id: 'retry' }] };
  expect(checkRecord({ ...base, state: null })).toBeUndefined();
  for (const extra of [
    {},
    { state: true, skillFile: 'a.md' },
    { state: undefined },
    { label: 'API', skillFile: 'a.md' },
    { state: [], ask: [{ ...base.ask[0], with: 'all' }] },
    { state: [], ask: [{ ...base.ask[0], section: 'Title' }] },
  ]) {
    expect(checkRecord({ ...base, ...extra })).toBeTruthy();
  }
});

it('runs without Markdown, uses a relative display name and keeps data out of reports', async () => {
  const p = await project(
    ({ ask }) => {
      ask('retry', { ...question, state: { instructions: 'retry on timeout' } });
      ask('again', { ...question, state: 'retry on timeout', label: 'tool output' });
    },
    { settings },
  );
  p.write('model.mjs', modelModule({ yes: 1, no: 0 }));
  const dry = await cli(p.root, ['check', '--dry-run']);
  expect(dry.status, dry.stdout).toBe(0);
  expect(dry.stdout).toContain('tool output');
  expect(dry.stdout).toContain('skill.test.ts');
  expect(dry.stdout).not.toContain('retry on timeout');
  const ran = await cli(p.root, ['check', '--json']);
  expect(ran.status).toBe(0);
  expect(report(ran)).toMatchObject({ proof: { skill: false, files: [] }, test: { skill: false, summary: { passed: 2 } } });
  expect(ran.stdout).not.toContain('retry on timeout');
  expect(JSON.parse(p.read('requests.json')).state).toEqual({ state: 'retry on timeout' });
  expect((await cli(p.root, ['proof', '--write'])).status).toBe(2);
  expect((await cli(p.root, ['check', '--skill', 'missing', '--dry-run'])).status).toBe(2);
  for (const reporter of ['junit', 'github']) {
    const output = await cli(p.root, ['test', '--reporter', reporter]);
    expect(output.status).toBe(0);
    expect(output.stdout).toContain(reporter === 'junit' ? 'test tool output' : '2/2');
  }
});

it('keeps state labels separate from file paths in a hybrid project', async () => {
  const p = await project(({ setup, ask }) => {
    setup('demo', { file: 'SKILL.md', frontmatter: { name: 'demo', description: 'Demo' }, title: 'Demo', description: 'Demo' });
    ask('one', question);
    ask('two', { ...question, state: false, label: 'SKILL.md' });
  });
  expect(p.proof({ write: true }).ok).toBe(true);
  const ran = await cli(p.root, ['check', '--dry-run', '--compact']);
  expect(ran.status).toBe(0);
  expect(ran.stdout).toMatch(/^  SKILL\.md$/m);
  expect(ran.stdout).toMatch(/^  skill\/SKILL\.md$/m);
});

it('rejects file declarations in state-only projects and reports failed questions', async () => {
  const p = await project(
    ({ setup, unit, ask }) => {
      setup('demo', { file: 'SKILL.md', frontmatter: { name: 'demo', description: 'Demo' }, title: 'Demo', description: 'Demo' });
      unit('one', { when: 'Ready.', do: 'Run.' });
      ask('file', question);
      ask('bad', {
        ...question,
        state: () => {
          throw new Error('offline');
        },
      });
    },
    { settings },
  );
  p.write('model.mjs', modelModule({ yes: 1, no: 0 }));
  for (const cmd of ['proof', 'test', 'check']) {
    const result = await cli(p.root, [cmd, '--json', ...(cmd === 'proof' ? [] : ['--dry-run'])]);
    expect(result.status).toBe(1);
    expect(result.stdout.match(/skill is false/g)).toHaveLength(3);
    expect(result.stdout).toContain('offline');
  }
});

it('allows an empty state-only project', async () => {
  const p = await project(() => {}, { settings: 'skill: false\nproof: {}\n' });
  expect((await cli(p.root, ['test', '--dry-run'])).stdout).toContain('nothing to ask');
});
