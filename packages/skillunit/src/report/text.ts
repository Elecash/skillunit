/** Shared helpers for text reporters: colour, padding, paths, and summary lines. */
import { isAbsolute, join, relative } from 'node:path';
import type { Problem } from '../problems.js';
import type { ProofResult } from '../proof/layer.js';
import type { CheckReport, ReportOptions } from './types.js';

export function colorByDefault(): boolean {
  if (process.env.FORCE_COLOR !== undefined) return process.env.FORCE_COLOR !== '0';
  return Boolean(process.stdout.isTTY) && process.env.NO_COLOR === undefined && process.env.TERM !== 'dumb';
}

export function painter(color: boolean) {
  const paint = (code: string) => (s: string) => (color ? `\x1b[${code}m${s}\x1b[0m` : s);
  return { bold: paint('1'), dim: paint('2'), red: paint('31'), green: paint('32'), yellow: paint('33'), cyan: paint('36') };
}

export const width = (s: string) => s.replace(/\x1b\[[0-9;]*m/g, '').length;
export const pad = (s: string, n: number) => s + ' '.repeat(Math.max(0, n - width(s)));
export const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

function inside(path: string, options: ReportOptions): string | null {
  const rel = relative(options.cwd, path).split('\\').join('/');
  return rel === '..' || rel.startsWith('../') || isAbsolute(rel) ? null : rel || '.';
}

export function shown(path: string, options: ReportOptions): string {
  return inside(path, options) ?? path.split('\\').join('/');
}

export function where(skill: string, p: Problem, options: ReportOptions): string {
  return `${skillFile(skill, p.file, options)}:${p.line}`;
}

export function skillFile(skill: string, file: string, options: ReportOptions): string {
  const path = join(skill, file);
  return inside(path, options) ?? (file.startsWith('../') ? path.split('\\').join('/') : file);
}

export function buildChange(proof: ProofResult, options: ReportOptions): string | null {
  const written = proof.files.filter((f) => f.state === 'written');
  if (!written.length) return null;
  const names = written.slice(0, 5).map((f) => f.file).join(', ') + (written.length > 5 ? ', …' : '');
  return `Wrote ${plural(written.length, 'file')} of ${shown(proof.skill || options.cwd, options)}: ${names}.`;
}

export function originOf(skill: string, p: Problem, options: ReportOptions): string | null {
  if (!p.origin) return null;
  const place = `${skillFile(skill, p.origin.file, options)}:${p.origin.line}`;
  return p.origin.unit ? `the test of \`${p.origin.unit}\`, ${place}` : `the test, ${place}`;
}

export function withOrigin(skill: string, p: Problem, options: ReportOptions): string {
  const origin = originOf(skill, p, options);
  return origin ? `${p.message}\nfrom ${origin}` : p.message;
}

export function proofSummary(proof: ProofResult, what = ''): string {
  const s = proof.summary;
  return [
    `${plural(s.units, 'unit')}${what}`,
    `${s.proved} proved by a test${s.failed ? `, ${s.failed} failed` : ''}`,
    `${s.declared} declared without one`,
    s.written ? `${plural(s.written, 'file')} written` : s.differ ? `${plural(s.differ, 'file')} out of date` : '',
    s.extra ? `${plural(s.extra, 'file')} no \`setup()\` declares` : '',
  ]
    .filter(Boolean)
    .join(' · ');
}

export function statusLine(report: CheckReport): string {
  const { proof } = report;
  if (!proof) return report.ok ? 'OK' : 'FAILED';
  const errors = proof.problems.filter((p) => p.severity === 'error').length;
  const warnings = proof.problems.length - errors;
  const wrote = proof.summary.written ? `, wrote ${plural(proof.summary.written, 'file')}` : '';
  const dry = proof.dryRun ? ' (dry run)' : '';
  const detail = `${errors || warnings ? `${plural(errors, 'error')}, ${plural(warnings, 'warning')}` : 'ok'}${wrote}${dry}`;
  return `${report.ok ? 'OK' : 'FAILED'}  check ${detail}`;
}

export function brief(message: string, max = 400): string {
  return message
    .split('\n')
    .map((line) => (line.length <= max ? line : `${line.slice(0, max - 1).trimEnd()}…`))
    .join('\n');
}
