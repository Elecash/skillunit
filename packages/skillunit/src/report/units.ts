/**
 * The report grouped by file and unit, separated from text formatting so it can be tested directly.
 */
import type { Problem } from '../problems.js';
import type { UnitProof } from '../proof/layer.js';
import type { UnitKind } from '../unit/contract.js';
import type { CheckReport, ReportUnit } from './types.js';

export type Mark = 'pass' | 'fail' | 'warn' | 'none';

export type Line =
  /** Where a unit comes from: proved by a test, or declared with no body. */
  | { kind: 'origin'; mark: Mark; unit: UnitProof }
  /** A check problem or drift finding. */
  | { kind: 'proof'; mark: Mark; problem: Problem }
  /** No result recorded for this unit. */
  | { kind: 'missing'; mark: Mark };

export interface UnitNode {
  id: string;
  kind: UnitKind;
  file: string;
  line: number;
  lines: Line[];
  mark: 'pass' | 'fail' | 'warn';
  proof?: UnitProof;
}

export interface FileNode {
  file: string;
  lines: Line[];
  units: UnitNode[];
}

export interface UnitTree {
  skill: string;
  files: FileNode[];
  elsewhere: Line[];
  run: Line[];
}

export function unitTree(report: CheckReport): UnitTree {
  const { proof } = report;
  const skill = proof?.skill || '';
  const units: ReportUnit[] = report.units ?? [];

  const order = new Map<string, number>();
  for (const f of units.map((u) => u.file)) if (!order.has(f)) order.set(f, order.size);
  const files = new Map<string, FileNode>();
  const fileNode = (file: string) => {
    let node = files.get(file);
    if (!node) {
      node = { file, lines: [], units: [] };
      files.set(file, node);
      if (!order.has(file)) order.set(file, order.size);
    }
    return node;
  };
  const byId = new Map<string, UnitNode>();
  const all: UnitNode[] = [];
  for (const u of units) {
    const node: UnitNode = { ...u, lines: [], mark: 'pass' };
    fileNode(u.file).units.push(node);
    all.push(node);
    if (!byId.has(u.id)) byId.set(u.id, node);
  }
  const unitOf = (id: string | undefined, file?: string) =>
    id === undefined ? undefined : (all.find((u) => u.id === id && u.file === file) ?? byId.get(id));
  const elsewhere: Line[] = [];
  const run: Line[] = [];
  const outside = (p: Problem) => p.file.startsWith('../') || !p.file.endsWith('.md');
  const severity = (p: Problem): Mark => (p.severity === 'error' ? 'fail' : 'warn');

  if (proof) {
    for (const u of proof.units) {
      const node = unitOf(u.id, u.file);
      if (!node) continue;
      node.proof = u;
      if (u.state === 'passed') node.lines.push({ kind: 'origin', mark: u.from === 'test' ? 'pass' : 'none', unit: u });
    }
    for (const p of proof.problems) {
      const line: Line = { kind: 'proof', mark: severity(p), problem: p };
      const node = unitOf(p.unit, p.file);
      if (p.run) run.push(line);
      else if (node) node.lines.push(line);
      else if (outside(p)) elsewhere.push(line);
      else fileNode(p.file).lines.push(line);
    }
    for (const node of all) if (!node.lines.length) node.lines.push({ kind: 'missing', mark: 'none' });
  }

  for (const node of all) {
    const marks = node.lines.map((l) => l.mark);
    node.mark = marks.includes('fail') ? 'fail' : marks.includes('warn') ? 'warn' : 'pass';
  }

  const shown = [...files.values()]
    .filter((f) => f.lines.length || f.units.length)
    .sort((a, b) => order.get(a.file)! - order.get(b.file)!);
  return { skill, files: shown, elsewhere, run };
}
