/**
 * GitHub Actions workflow commands: each finding becomes an annotation on its file and line in
 * the pull request, followed by summary notices and the final status line.
 */
import { join } from 'node:path';
import type { Problem } from '../problems.js';
import { buildChange, proofSummary, shown, statusLine, withOrigin } from './text.js';
import type { CheckReport, ReportOptions } from './types.js';

export function github(report: CheckReport, options: ReportOptions): string {
  const at = { ...options, cwd: options.root ?? options.cwd };
  const out: string[] = [];
  const annotate = (level: 'error' | 'warning', file: string, line: number, title: string, message: string) =>
    out.push(`::${level} file=${prop(file)},line=${line},title=${prop(title)}::${data(message)}`);
  const problem = (skill: string, p: Problem) =>
    annotate(p.severity, shown(join(skill, p.file), at), p.line, `SkillUnit check${p.unit ? `: ${p.unit}` : ''}`, withOrigin(skill, p, options));

  const { proof } = report;
  if (proof) {
    for (const p of proof.problems) problem(proof.skill || options.cwd, p);
    const change = buildChange(proof, options);
    out.push(`::notice title=SkillUnit check::${data(proofSummary(proof))}`);
    if (change) out.push(`::notice title=SkillUnit check::${data(change)}`);
  }
  out.push(statusLine(report), '');
  return out.join('\n');
}

function data(s: string): string {
  return s.replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
}

function prop(s: string): string {
  return data(s).replace(/:/g, '%3A').replace(/,/g, '%2C');
}
