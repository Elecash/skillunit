/**
 * The units a built skill holds, found by their headings: `### rule: <id>`, `### decision: <id>`
 * or `### fact: <id>`, outside fenced blocks and frontmatter.
 */
import { readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { listMarkdown } from '../files.js';
import { markdownLines } from '../markdown.js';
import type { UnitKind } from '../unit/contract.js';

export { markdownLines } from '../markdown.js';

/** A unit of a file of the skill, where its heading is. */
export interface UnitHeading {
  id: string;
  kind: UnitKind;
  /** From the skill folder, with `/`. */
  file: string;
  /** Line of the heading, from 1. */
  line: number;
}

const HEADING = /^#{1,6}\s+(rule|decision|fact):\s*(\S+?)\s*#*\s*$/;

/** The unit headings of one Markdown file, in order. `file` is its path in the skill folder. */
export function unitHeadings(text: string, file: string): UnitHeading[] {
  const lines = text.split(/\r?\n/);
  const out: UnitHeading[] = [];
  for (const i of markdownLines(lines)) {
    const head = HEADING.exec(lines[i]!);
    if (head) out.push({ kind: head[1] as UnitKind, id: head[2]!, file, line: i + 1 });
  }
  return out;
}

/** The units of every `.md` file under `dir`, in the order of the files. */
export function listUnits(dir: string): UnitHeading[] {
  const root = resolve(dir);
  return listMarkdown(root).flatMap((rel) => unitHeadings(readFileSync(join(root, rel), 'utf8'), rel));
}
