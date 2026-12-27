/**
 * The default terminal reporter: grouped by file and unit, with optional unified diff previews
 * under `--dry-run`, followed by a concise failure index and status line.
 */
import type { FileDiff, RunReport } from '../proof/layer.js';
import { brief, buildChange, pad, painter, proofSummary, skillFile, statusLine, where, withOrigin } from './text.js';
import type { CheckReport, ReportOptions } from './types.js';
import { unitTree, type Line, type Mark, type UnitNode, type UnitTree } from './units.js';

type Painter = ReturnType<typeof painter>;

export function table(report: CheckReport, options: ReportOptions): string {
  const c = painter(options.color);
  const out: string[] = [];
  const failed = byUnit(report, options, c, out);
  if (report.proof?.dryRun && report.proof.diffs?.length) {
    out.push('', c.bold('Diff preview (--dry-run)'));
    for (const entry of report.proof.diffs) {
      out.push(...formatDiff(entry, c));
    }
  }
  if (failed.length) out.push('', c.bold(c.red('Failed')), ...failed.map((f) => `  ${f}`));

  out.push('', report.ok ? c.green(statusLine(report)) : c.red(statusLine(report)), '');
  return out.join('\n');
}

const sign = (c: Painter, mark: Mark) =>
  mark === 'pass' ? c.green('✓') : mark === 'fail' ? c.red('✗') : mark === 'warn' ? c.yellow('~') : c.dim('–');

function formatDiff(entry: FileDiff, c: Painter): string[] {
  const lines = ['', `  ${c.bold(entry.file)}${entry.state === 'missing' ? c.dim(' (new file)') : ''}`];
  for (const line of entry.diff.split('\n')) {
    if (line.startsWith('@@')) lines.push(`  ${c.cyan(line)}`);
    else if (line.startsWith('+') && !line.startsWith('+++')) lines.push(`  ${c.green(line)}`);
    else if (line.startsWith('-') && !line.startsWith('---')) lines.push(`  ${c.red(line)}`);
    else lines.push(`  ${c.dim(line)}`);
  }
  return lines;
}

function byUnit(report: CheckReport, options: ReportOptions, c: Painter, out: string[]): string[] {
  const tree = unitTree(report);
  const { proof } = report;
  const at = (file: string) => skillFile(tree.skill, file, options);

  const header: string[] = [];
  if (proof) header.push(`check ${runLine(proof.run)}${proof.dryRun ? ' · dry run' : ''}`);
  out.push('', `${c.bold('Units')}  ${c.dim(header.join(' · '))}`);

  const failed: string[] = [];
  const show = (line: Line, indent: number, path: string[]) => {
    const d = describe(line, report, options);
    out.push(`${' '.repeat(indent)}${pad('check', 7)}${sign(c, line.mark)}${d.text ? ` ${d.text}` : ''}`);
    for (const detail of d.details.flatMap((x) => x.split('\n'))) out.push(`${' '.repeat(indent + 9)}${detail}`);
    if (line.mark === 'fail') failed.push([...path, d.short].join(' › '));
  };
  if (tree.run.length) {
    out.push('', c.bold(c.red('run failed')));
    for (const line of tree.run) show(line, 2, []);
  }
  const idOf = (u: UnitNode) => (u.mark === 'fail' ? c.red(u.id) : u.mark === 'warn' ? c.yellow(u.id) : c.green(u.id));

  if (tree.run.length && proof && proof.summary.files === 0) {
    out.push('', c.dim('  nothing built or compared: the run left no record'));
    return failed;
  }

  if (options.compact) compactTree(tree, c, out, at, show, idOf);
  else {
    for (const file of tree.files) {
      const path = at(file.file);
      out.push('', `  ${c.bold(path)}`);
      for (const line of file.lines) show(line, 4, [path]);
      for (const u of file.units) {
        out.push(`    ${idOf(u)}  ${c.dim(u.kind)}`);
        for (const line of u.lines) show(line, 6, [path, u.id]);
      }
    }
  }

  if (proof) out.push('', c.dim(`  ${proofSummary(proof)}`));
  const change = proof ? buildChange(proof, options) : null;
  if (change) out.push(`  ${change}`);

  if (tree.elsewhere.length) {
    out.push('', c.bold('Elsewhere'));
    for (const line of tree.elsewhere) show(line, 2, []);
  }
  return failed;
}

function runLine(run: RunReport): string {
  if ('skipped' in run) return run.skipped === 'no-run' ? '--no-run: the units already left' : 'run not set: the units already left';
  return `ran \`${run.command}\` in ${(run.ms / 1000).toFixed(1)} s, exit ${run.status ?? 'none'}`;
}

function compactTree(
  tree: UnitTree,
  c: Painter,
  out: string[],
  at: (file: string) => string,
  show: (line: Line, indent: number, path: string[]) => void,
  idOf: (u: UnitNode) => string,
) {
  const w = Math.max(1, ...tree.files.flatMap((f) => f.units.map((u) => u.id.length))) + 2;
  const row = (mark: Mark, id: string, kind: string, state: string) =>
    `    ${sign(c, mark)} ${pad(id, w)}${pad(c.dim(kind), 10)}${state}`.trimEnd();
  const worst = (lines: Line[]): Mark => (lines.some((l) => l.mark === 'fail') ? 'fail' : lines.some((l) => l.mark === 'warn') ? 'warn' : 'pass');

  for (const file of tree.files) {
    const path = at(file.file);
    out.push('', `  ${c.bold(path)}`);
    if (file.lines.length) {
      out.push(row(worst(file.lines), '-', '', ''));
      for (const line of file.lines) if (line.mark === 'fail') show(line, 8, [path]);
    }
    for (const u of file.units) {
      const p = u.proof;
      const state = !p ? '–' : p.state === 'passed' ? (p.from === 'test' ? 'test' : 'declared') : p.state;
      out.push(row(u.mark, idOf(u), u.kind, state));
      for (const line of u.lines) if (line.mark === 'fail') show(line, 8, [path, u.id]);
    }
  }
}

function describe(line: Line, report: CheckReport, options: ReportOptions): { text: string; details: string[]; short: string } {
  const skill = report.proof?.skill || '';
  switch (line.kind) {
    case 'proof': {
      const place = where(skill, line.problem, options);
      const [first, ...rest] = brief(withOrigin(skill, line.problem, options)).split('\n');
      return { text: `${place}  ${first}`, details: rest, short: `check ${place}` };
    }
    case 'origin': {
      const u = line.unit;
      const place = u.test ? `, ${skillFile(skill, u.test.file, options)}:${u.test.line}` : '';
      const text = u.from === 'test' ? `proved by a test${place}` : `declared, no test${place}`;
      return { text, details: [], short: text };
    }
    case 'missing':
      return { text: '', details: [], short: '' };
  }
}
