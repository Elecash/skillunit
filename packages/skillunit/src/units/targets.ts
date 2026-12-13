import { isUtf8 } from 'node:buffer';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReadUnit, Records } from '../build/records.js';
import type { Problem } from '../problems.js';
import { normalizeSkillPath } from '../unit/contract.js';
import { markdownLines, type UnitHeading } from './headings.js';

interface Block {
  id: string;
  /** Zero-based lines of the opening and closing comments. */
  start: number;
  end: number;
}

export interface TargetDocument {
  file: string;
  units: ReadUnit[];
  lines: string[];
  blocks: Block[];
  problems: Problem[];
}

const MARKER = /^<!--\s*skillunit:(start|end)\s+([a-z0-9]+(?:-[a-z0-9]+)*)\s*-->$/;

/** Retain each line ending, including the absence of one on the last line. */
export function parseBlocks(lines: string[]): Block[] {
  const blocks: Block[] = [];
  const seen = new Set<string>();
  let open: { id: string; start: number } | undefined;
  for (const i of markdownLines(lines)) {
    const line = lines[i]!.trim();
    if (!/^<!--\s*skillunit:/.test(line)) continue;
    const match = MARKER.exec(line);
    if (!match) throw new Error(`malformed SkillUnit marker on line ${i + 1}`);
    const id = match[2]!;
    if (match[1] === 'start') {
      if (open) throw new Error(`nested block ${id} inside ${open.id} on line ${i + 1}`);
      if (seen.has(id)) throw new Error(`duplicate start marker for ${id} on line ${i + 1}`);
      seen.add(id);
      open = { id, start: i };
    } else {
      if (!open || open.id !== id) throw new Error(`unmatched end marker for ${id} on line ${i + 1}`);
      blocks.push({ ...open, end: i });
      open = undefined;
    }
  }
  if (open) throw new Error(`missing end marker for ${open.id}`);
  return blocks;
}

function readDocument(root: string, file: string): string[] {
  let path = root;
  for (const part of file.split('/')) {
    path = join(path, part);
    if (lstatSync(path).isSymbolicLink()) throw new Error('target paths cannot contain symbolic links');
  }
  if (!lstatSync(path).isFile()) throw new Error('expected a Markdown file');
  const bytes = readFileSync(path);
  if (!isUtf8(bytes)) throw new Error('expected UTF-8 Markdown');
  return bytes.toString().split(/(?<=\n)/);
}

/** Only visit files named by the tests. The skill folder can be a whole repository. */
export function readTargets(root: string, records: Records): TargetDocument[] {
  const documents = new Map<string, TargetDocument>();
  const full = new Set(records.files.flatMap((f) => (f.status === 'passed' ? [normalizeSkillPath(f.skillFile)] : [])));
  for (const unit of records.units) {
    if (!unit.target) continue;
    const file = normalizeSkillPath(unit.target);
    const doc: TargetDocument = documents.get(file) ?? { file, units: [], lines: [], blocks: [], problems: [] };
    doc.units.push(unit);
    documents.set(file, doc);
  }
  for (const doc of documents.values()) {
    const { file, units, problems } = doc;
    const fail = (message: string, line = 1, unit?: string) => problems.push({ file, line, severity: 'error', message, ...(unit ? { unit } : {}) });
    if (full.has(file)) {
      fail(`${file} is declared by setup() and target. Choose one owner for this file.`);
      continue;
    }
    try {
      doc.lines = readDocument(root, file);
      doc.blocks = parseBlocks(doc.lines);
    } catch (e) {
      fail(`cannot use target ${file}: ${(e as Error).message}`);
      continue;
    }
    for (const { id } of units) {
      if (!doc.blocks.some((b) => b.id === id)) fail(`missing <!-- skillunit:start ${id} --> and matching end marker in ${file}`, 1, id);
    }
    for (const { id, start } of doc.blocks) {
      if (!units.some((u) => u.id === id))
        fail(`no unit targets block ${id} in ${file}. Check for skipped tests or remove the markers by hand.`, start + 1, id);
    }
  }
  return [...documents.values()];
}

export function targetHeadings(doc: TargetDocument): UnitHeading[] {
  if (doc.problems.length) return [];
  return doc.blocks.flatMap(({ id, start }) => {
    const u = doc.units.find((u) => u.id === id);
    return u?.status === 'passed' ? [{ id, file: doc.file, kind: u.kind, line: start + 1 }] : [];
  });
}
