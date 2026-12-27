/**
 * Filesystem loader for Markdown documents referenced by `target` units.
 * Pure marker & section parsing lives in `@skillunit/markdown` (via `../markdown.js`).
 */
import { isUtf8 } from 'node:buffer';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReadUnit, Records } from '../build/records.js';
import {
  findSection,
  normalizeSkillPath,
  parseSections,
  parseTarget,
  parseTargets,
  type MarkdownSection,
  type TargetMarker,
} from '../markdown.js';
import type { Problem } from '../problems.js';
import type { UnitHeading } from './headings.js';

export { extractCodeSpans, parseBlocks, parseTargets, type BlockMarker, type InlineSlot, type TargetMarker } from '../markdown.js';

export interface TargetDocument {
  file: string;
  units: ReadUnit[];
  lines: string[];
  /** Markers owned by the units in this document run. */
  markers: TargetMarker[];
  /** Complete set of markers in the file for integrity checks when running a single unit inline (defaults to `markers`). */
  allMarkers?: TargetMarker[];
  sections: MarkdownSection[];
  sectionTargets: Map<string, MarkdownSection>;
  problems: Problem[];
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

/** Visits only files named by target units so the skill folder can be an entire repository. */
export function readTargets(root: string, records: Records): TargetDocument[] {
  const documents = new Map<string, TargetDocument>();
  const full = new Set(records.files.flatMap((f) => (f.status === 'passed' ? [normalizeSkillPath(f.skillFile)] : [])));
  for (const unit of records.units) {
    if (!unit.target) continue;
    const { file } = parseTarget(unit.target);
    const doc: TargetDocument = documents.get(file) ?? {
      file,
      units: [],
      lines: [],
      markers: [],
      sections: [],
      sectionTargets: new Map(),
      problems: [],
    };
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
      doc.markers = parseTargets(doc.lines);
      doc.sections = parseSections(doc.lines);
    } catch (e) {
      fail(`cannot use target ${file}: ${(e as Error).message}`);
      continue;
    }
    const markerUnits = new Set<string>();
    for (const unit of units) {
      const { heading } = parseTarget(unit.target!);
      if (heading !== undefined) {
        try {
          const section = findSection(doc.sections, heading, file);
          doc.sectionTargets.set(unit.id, section);
        } catch (e) {
          fail((e as Error).message, 1, unit.id);
        }
      } else {
        markerUnits.add(unit.id);
        if (!doc.markers.some((m) => m.id === unit.id)) {
          fail(
            `missing marker for ${unit.id} in ${file} (add <!-- su:${unit.id} -->...<!-- /su -->, <!-- su:start ${unit.id} -->...<!-- su:end ${unit.id} -->, or target a heading with ${file}#heading-slug)`,
            1,
            unit.id,
          );
        }
      }
    }
    for (const { id, start } of doc.markers) {
      if (!markerUnits.has(id)) {
        fail(`no unit targets ${id} in ${file}. Check for skipped tests or remove the marker by hand.`, start + 1, id);
      }
    }
  }
  return [...documents.values()];
}

export function targetHeadings(doc: TargetDocument): UnitHeading[] {
  if (doc.problems.length) return [];
  const out: UnitHeading[] = [];
  for (const { id, start } of doc.markers) {
    const u = doc.units.find((u) => u.id === id);
    if (u?.status === 'passed') out.push({ id, file: doc.file, kind: u.kind, line: start + 1 });
  }
  for (const [id, section] of doc.sectionTargets) {
    const u = doc.units.find((u) => u.id === id);
    if (u?.status === 'passed') out.push({ id, file: doc.file, kind: u.kind, line: section.headingLine + 1 });
  }
  return out;
}
