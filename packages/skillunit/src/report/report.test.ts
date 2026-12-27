import { describe, expect, it } from 'vitest';
import type { ProofResult } from '../proof/layer.js';
import { buildReport, render, REPORT_SCHEMA, REPORTERS, type ReportUnit } from './index.js';

const cwd = '/repo';
const skill = '/repo/skills/demo';
const options = { cwd, color: false };

const units: ReportUnit[] = [
  { id: 'pick-a-client', kind: 'decision', file: 'SKILL.md', line: 12 },
  { id: 'await-every-request', kind: 'rule', file: 'SKILL.md', line: 30 },
  { id: 'retry-idempotent-only', kind: 'rule', file: 'features/retries.md', line: 20 },
  { id: 'retry-delay', kind: 'fact', file: 'features/retries.md', line: 40 },
];

const proof: ProofResult = {
  configured: true,
  ok: false,
  skill,
  write: false,
  run: { command: 'npx vitest run', status: 1, ms: 4200 },
  units: [
    {
      id: 'retry-idempotent-only',
      kind: 'rule',
      from: 'test',
      state: 'passed',
      file: 'features/retries.md',
      line: 20,
      setup: { file: '../../src/retry.test.ts', line: 3 },
      test: { file: '../../src/retry.test.ts', line: 12 },
    },
    {
      id: 'retry-delay',
      kind: null,
      from: 'test',
      state: 'failed',
      file: 'features/retries.md',
      line: 40,
      setup: { file: '../../src/retry.test.ts', line: 3 },
      test: { file: '../../src/retry.test.ts', line: 40 },
      error: 'expected 500 to be 1000',
    },
    {
      id: 'pick-a-client',
      kind: 'decision',
      from: 'declared',
      state: 'passed',
      file: 'SKILL.md',
      line: 12,
      setup: { file: '../../src/skill.skill.test.ts', line: 3 },
      test: { file: '../../src/skill.skill.test.ts', line: 5 },
    },
  ],
  files: [
    { file: 'SKILL.md', state: 'broken' },
    { file: 'features/retries.md', state: 'differs' },
  ],
  problems: [
    {
      file: 'features/retries.md',
      line: 22,
      unit: 'retry-idempotent-only',
      severity: 'error',
      message:
        'this line is not what the build gives: the build has `Do: retry GET only.`, the skill has `Do: retry anything.`. Run `skillunit check --write` to update the skill. To change this text, change where it comes from: the skill folder is built.',
      origin: { kind: 'test', file: '../../src/retry.test.ts', line: 12, unit: 'retry-idempotent-only' },
    },
    {
      file: '../../src/retry.test.ts',
      line: 40,
      unit: 'retry-delay',
      severity: 'error',
      message: 'the test of `retry-delay` (src/retry.test.ts:40) failed, so it left no unit: expected 500 to be 1000',
    },
    {
      file: 'SKILL.md',
      line: 30,
      unit: 'await-every-request',
      severity: 'error',
      message: 'the skill has the unit `await-every-request`, and no test declares it: its test was skipped or deleted, or did not run. Run `skillunit check --write` to take it out of the skill',
    },
    { file: '../../skillunit.yaml', line: 3, severity: 'warning', message: '`format` failed on the build of SKILL.md' },
  ],
  summary: { units: 3, proved: 1, declared: 1, failed: 1, files: 2, differ: 1, written: 0, extra: 0 },
};

const failedReport = buildReport('check', { units, proof });

describe('reporters', () => {
  for (const reporter of REPORTERS) {
    it(`${reporter}: renders deterministic findings with origin and summary`, () => {
      expect(failedReport.ok).toBe(false);
      const out = render(failedReport, reporter, options);
      expect(out).toBeTruthy();
      if (reporter === 'json') {
        const parsed = JSON.parse(out);
        expect(parsed).toMatchObject({ schema: REPORT_SCHEMA, command: 'check', ok: false });
        expect(parsed.proof.problems[0].origin).toEqual({ kind: 'test', file: '../../src/retry.test.ts', line: 12, unit: 'retry-idempotent-only' });
      }
    });
  }

  it('every reporter includes the test origin for a drifted line', () => {
    const from = 'from the test of `retry-idempotent-only`, src/retry.test.ts:12';
    expect(render(failedReport, 'table', options)).toContain(from);
    expect(render(failedReport, 'github', options)).toContain(`%0A${from}`);
    expect(render(failedReport, 'junit', options)).toContain(from);
  });

  it('table: renders clean check, --write summary, and --compact layout', () => {
    const cleanProof: ProofResult = {
      ...proof,
      ok: true,
      problems: [],
      files: [
        { file: 'SKILL.md', state: 'written' },
        { file: 'features/retries.md', state: 'same' },
      ],
      units: proof.units.filter((u) => u.state === 'passed'),
      summary: { units: 2, proved: 1, declared: 1, failed: 0, files: 2, differ: 0, written: 1, extra: 0 },
    };
    const clean = buildReport('check', { units: units.slice(0, 2), proof: cleanProof });
    expect(clean.ok).toBe(true);
    const out = render(clean, 'table', options);
    expect(out).toContain('Wrote 1 file of skills/demo: SKILL.md.');
    expect(out.trim().split('\n').at(-1)).toBe('OK  check ok, wrote 1 file');

    const compact = render(failedReport, 'table', { ...options, compact: true });
    expect(compact).toContain('retry-idempotent-only');
    expect(compact).toContain('FAILED  check 3 errors, 1 warning');
  });

  it('table: renders unified diff preview under --dry-run', () => {
    const dryProof: ProofResult = {
      ...proof,
      dryRun: true,
      diffs: [
        {
          file: 'features/retries.md',
          state: 'differs',
          diff: '--- a/features/retries.md\n+++ b/features/retries.md\n@@ -22,1 +22,1 @@\n-Do: retry anything.\n+Do: retry GET only.',
        },
      ],
    };
    const out = render(buildReport('check', { units, proof: dryProof }), 'table', options);
    expect(out).toContain('· dry run');
    expect(out).toContain('Diff preview (--dry-run)');
    expect(out).toContain('  features/retries.md');
    expect(out).toContain('  -Do: retry anything.');
    expect(out).toContain('  +Do: retry GET only.');
    expect(out.trim().split('\n').at(-1)).toContain('(dry run)');
  });

  it('table: a run failure comes first and skips empty file trees when no records were left', () => {
    const runProblem = {
      file: '../../skillunit.yaml',
      line: 2,
      severity: 'error' as const,
      run: true as const,
      message: '`run` (`tsc --noEmit && npx vitest run`) exited with 2 and left no record in `tmp/skill-units`: it failed before any test wrote one',
    };
    const none: ProofResult = {
      ...proof,
      ok: false,
      units: [],
      files: [],
      problems: [runProblem],
      summary: { units: 0, proved: 0, declared: 0, failed: 0, files: 0, differ: 0, written: 0, extra: 0 },
    };
    const out = render(buildReport('check', { units, proof: none }), 'table', options);
    expect(out).toContain('run failed');
    expect(out).not.toContain('skills/demo/SKILL.md');
    expect(out).toContain('\n  nothing built or compared: the run left no record\n');
    expect(out.split('\nFailed\n')[1]!.trim().split('\n')).toEqual(['check skillunit.yaml:2', '', 'FAILED  check 1 error, 0 warnings']);
  });

  it('github: escapes workflow command special characters and resolves paths from repo root', () => {
    const odd = buildReport('check', {
      proof: { ...proof, problems: [{ file: 'a,b:c.md', line: 1, severity: 'error', message: '100% broken\nsecond line' }] },
    });
    expect(render(odd, 'github', options).split('\n')[0]).toBe('::error file=skills/demo/a%2Cb%3Ac.md,line=1,title=SkillUnit check::100%25 broken%0Asecond line');

    const nested = render(failedReport, 'github', { cwd: '/repo/skills', root: '/repo', color: false });
    expect(nested).toContain('::error file=skills/demo/features/retries.md,line=22,');
    expect(nested).toContain('from the test of `retry-idempotent-only`, /repo/src/retry.test.ts:12');
  });

  it('every reporter outputs the summary and --write notice', () => {
    const summary = '3 units · 1 proved by a test, 1 failed · 1 declared without one · 1 file out of date';
    expect(render(failedReport, 'table', options)).toContain(`  ${summary}\n`);
    expect(render(failedReport, 'github', options)).toContain(`::notice title=SkillUnit check::${summary}\n`);
    expect(JSON.parse(render(failedReport, 'json', options)).proof.summary).toMatchObject({ units: 3, proved: 1, declared: 1, failed: 1 });
    expect(render(failedReport, 'junit', options)).toContain('<property name="from" value="test"/>');

    const wrote = buildReport('check', {
      proof: {
        ...proof,
        ok: true,
        problems: [],
        files: [
          { file: 'SKILL.md', state: 'written' },
          { file: 'features/retries.md', state: 'same' },
        ],
        summary: { ...proof.summary, written: 1 },
      },
    });
    const line = 'Wrote 1 file of skills/demo: SKILL.md.';
    expect(render(wrote, 'table', options)).toContain(`  ${line}\n`);
    expect(render(wrote, 'github', options)).toContain(`::notice title=SkillUnit check::${line}\n`);
    expect(render(wrote, 'junit', options)).toContain(`<system-out>${line}</system-out>`);
  });
});
