import { describe, expect, it } from 'vitest';
import type { Problem } from '../problems.js';
import type { ProofResult, UnitProof } from '../proof/layer.js';
import { buildReport, type CheckReport, type ReportUnit } from './types.js';
import { unitTree, type Line, type UnitTree } from './units.js';

const skill = '/repo/skill';

const units: ReportUnit[] = [
  { id: 'await-every-request', kind: 'rule', file: 'SKILL.md', line: 10 },
  { id: 'retry-defaults', kind: 'fact', file: 'features/retries.md', line: 5 },
  { id: 'what-is-retried', kind: 'fact', file: 'features/retries.md', line: 15 },
  { id: 'retry-idempotent-only', kind: 'rule', file: 'features/retries.md', line: 25 },
  { id: 'never-disable-timeout', kind: 'rule', file: 'features/timeouts.md', line: 8 },
];

const unitProof = (id: string, how: 'test' | 'declared' | 'failed' = 'declared'): UnitProof => {
  const u = units.find((x) => x.id === id)!;
  const state = how === 'test' || how === 'declared' ? 'passed' : how;
  return {
    id,
    kind: state === 'passed' ? u.kind : null,
    from: how === 'declared' ? 'declared' : 'test',
    state,
    file: u.file,
    line: u.line,
    setup: { file: '../src/a.skill.test.ts', line: 1 },
    test: { file: '../src/a.skill.test.ts', line: 3 },
  };
};

const proof = (overrides: Partial<ProofResult> = {}): ProofResult => ({
  configured: true,
  ok: true,
  skill,
  write: false,
  run: { command: 'npx vitest run', status: 0, ms: 1000 },
  units: [
    unitProof('await-every-request', 'test'),
    unitProof('retry-defaults', 'test'),
    unitProof('what-is-retried', 'test'),
    unitProof('retry-idempotent-only'),
    unitProof('never-disable-timeout'),
  ],
  files: [],
  problems: [],
  summary: { units: 5, proved: 3, declared: 2, failed: 0, files: 4, differ: 0, written: 0, extra: 0 },
  ...overrides,
});

const report = (layers: Omit<CheckReport, 'schema' | 'command' | 'ok'>) => buildReport('check', { units, ...layers });

const unit = (tree: UnitTree, id: string) => tree.files.flatMap((f) => f.units).find((u) => u.id === id)!;
const brief = (l: Line): string => {
  switch (l.kind) {
    case 'proof':
      return `${l.kind} ${l.mark} ${l.problem.file}:${l.problem.line}`;
    case 'origin':
      return `origin ${l.mark} ${l.unit.from}`;
    case 'missing':
      return 'missing';
  }
};
const lines = (ls: Line[]) => ls.map(brief);

describe('the report by unit', () => {
  const whole = unitTree(report({ proof: proof() }));

  it('groups units by file with origin lines for proved and declared units', () => {
    expect(lines(unit(whole, 'await-every-request').lines)).toEqual(['origin pass test']);
    expect(unit(whole, 'await-every-request').mark).toBe('pass');
    expect(lines(unit(whole, 'retry-idempotent-only').lines)).toEqual(['origin none declared']);
    expect(unit(whole, 'retry-idempotent-only').mark).toBe('pass');
  });

  it('sends findings about settings or record files to elsewhere and run failures to run', () => {
    const problems: Problem[] = [
      { file: '../tmp/skill-units/a.json', line: 1, severity: 'error', message: 'not valid JSON' },
      { file: 'skillunit.yaml', line: 1, severity: 'error', run: true, message: '`run` exited with 1' },
    ];
    const tree = unitTree(report({ proof: proof({ ok: false, problems }) }));
    expect(lines(tree.run)).toEqual(['proof fail skillunit.yaml:1']);
    expect(lines(tree.elsewhere)).toEqual(['proof fail ../tmp/skill-units/a.json:1']);
  });

  it('places findings about a unit under that unit even when the file is a test file', () => {
    const problems: Problem[] = [
      { file: '../src/a.skill.test.ts', line: 5, unit: 'retry-defaults', severity: 'error', message: 'the test of `retry-defaults` failed: expected 300' },
      { file: '../src/a.test.ts', line: 9, unit: 'what-is-retried', severity: 'error', message: 'the unit `what-is-retried` is also declared at src/b.test.ts:4' },
    ];
    const tree = unitTree(
      report({
        proof: proof({ ok: false, units: [unitProof('retry-defaults', 'failed'), unitProof('what-is-retried', 'test')], problems }),
      }),
    );
    expect(lines(unit(tree, 'retry-defaults').lines)).toEqual(['proof fail ../src/a.skill.test.ts:5']);
    expect(unit(tree, 'retry-defaults').mark).toBe('fail');
    expect(lines(unit(tree, 'what-is-retried').lines)).toEqual(['origin pass test', 'proof fail ../src/a.test.ts:9']);
    expect(tree.elsewhere).toEqual([]);
  });

  it('places findings on a skill file without a unit under that file node', () => {
    const problems: Problem[] = [{ file: 'features/retries.md', line: 1, severity: 'error', message: 'title differs' }];
    const tree = unitTree(report({ proof: proof({ ok: false, problems }) }));
    const retries = tree.files.find((f) => f.file === 'features/retries.md')!;
    expect(lines(retries.lines)).toEqual(['proof fail features/retries.md:1']);
  });
});
