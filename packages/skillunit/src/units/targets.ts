import { isUtf8 } from 'node:buffer';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ReadUnit, Records } from '../build/records.js';
import type { Problem } from '../problems.js';
import { normalizeSkillPath } from '../unit/contract.js';
import { markdownLines, type UnitHeading } from './headings.js';

export interface BlockMarker {
  kind: 'block';
  id: string;
  /** Zero-based lines of the opening and closing comments. */
  start: number;
  end: number;
}

export interface InlineSlot {
  kind: 'inline';
  id: string;
  /** Zero-based line containing the inline slot. */
  start: number;
  end: number;
  /** Character offsets in `lines[start]` for the content between `<!-- su:id -->` and `<!-- /su -->`. */
  valueStart: number;
  valueEnd: number;
  value: string;
}

export interface ColumnSlot {
  kind: 'column';
  id: string;
  /** Zero-based header line and last body row line of the table. */
  start: number;
  end: number;
  /** Zero-based column index inside the table. */
  column: number;
  /** Trimmed column header text without the marker comment. */
  header: string;
  /** Items extracted from body rows of this column. */
  items: string[];
}

export interface ListSlot {
  kind: 'list';
  id: string;
  /** Zero-based marker line and last line of the following list. */
  start: number;
  end: number;
  /** Items extracted from the following Markdown list. */
  items: string[];
}

export type TargetMarker = BlockMarker | InlineSlot | ColumnSlot | ListSlot;

export interface TargetDocument {
  file: string;
  units: ReadUnit[];
  lines: string[];
  markers: TargetMarker[];
  problems: Problem[];
}

const MARKER = /^<!--\s*(skillunit|su):(start|end)\s+([a-z0-9]+(?:-[a-z0-9]+)*)\s*-->$/;
const MARKER_PREFIX = /^<!--\s*(?:skillunit:|su:(?:start|end)\b)/;
const VALID_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const SU_COMMENT = /<!--\s*(?:su:([^>]*?)|\/su\s*)-->/g;
const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const ATX_HEADING = /^ {0,3}#{1,6}\s+/;
const THEMATIC_BREAK = /^\s*(?:[-*_]\s*){3,}$/;
const LIST_ITEM = /^([ \t]*)(?:[-*+]|\d+[.)])\s+(.*)$/;

/** Replaces inline CommonMark backtick spans with equal-length spaces so code examples never trigger marker parsing. */
function maskInlineCode(line: string): string {
  if (!line.includes('`')) return line;
  const chars = line.split('');
  let i = 0;
  while (i < chars.length) {
    if (chars[i] !== '`') {
      i++;
      continue;
    }
    let len = 1;
    while (i + len < chars.length && chars[i + len] === '`') len++;
    let end = -1;
    for (let j = i + len; j <= chars.length - len; j++) {
      if (chars[j] === '`') {
        let run = 1;
        while (j + run < chars.length && chars[j + run] === '`') run++;
        if (run === len) {
          end = j + len;
          break;
        }
        j += run - 1;
      }
    }
    if (end < 0) {
      i += len;
      continue;
    }
    for (let k = i; k < end; k++) chars[k] = ' ';
    i = end;
  }
  return chars.join('');
}

/** Extracts inline CommonMark backticked code spans from a single line or cell. */
export function extractCodeSpans(line: string): string[] {
  const spans: string[] = [];
  let i = 0;
  while (i < line.length) {
    if (line[i] !== '`') {
      i++;
      continue;
    }
    let len = 1;
    while (i + len < line.length && line[i + len] === '`') len++;
    let end = -1;
    let j = i + len;
    while (j < line.length) {
      if (line[j] !== '`') {
        j++;
        continue;
      }
      let run = 1;
      while (j + run < line.length && line[j + run] === '`') run++;
      if (run === len) {
        end = j;
        break;
      }
      j += run;
    }
    if (end < 0) {
      i += len;
      continue;
    }
    let inner = line.slice(i + len, end);
    if (inner.length >= 2 && inner.startsWith(' ') && inner.endsWith(' ') && inner.trim().length > 0) {
      inner = inner.slice(1, -1);
    }
    spans.push(inner);
    i = end + len;
  }
  return spans;
}

/** Splits a GFM table row into cells (respecting inline backticks and escaped `\|`), returning cell text and column span. */
function splitTableCells(rawLine: string): Array<{ text: string; start: number; end: number }> {
  const line = rawLine.replace(/\r?\n$/, '');
  let start = 0;
  let end = line.length;
  while (start < end && (line[start] === ' ' || line[start] === '\t')) start++;
  while (end > start && (line[end - 1] === ' ' || line[end - 1] === '\t')) end--;
  if (line[start] === '|') start++;
  if (end > start && line[end - 1] === '|' && line[end - 2] !== '\\') end--;

  const cells: Array<{ text: string; start: number; end: number }> = [];
  let cellStart = start;
  let i = start;
  while (i < end) {
    if (line[i] === '`') {
      let len = 1;
      while (i + len < end && line[i + len] === '`') len++;
      const close = line.indexOf('`'.repeat(len), i + len);
      if (close >= 0 && close < end) {
        i = close + len;
        continue;
      }
      i += len;
      continue;
    }
    if (line[i] === '\\' && i + 1 < end && line[i + 1] === '|') {
      i += 2;
      continue;
    }
    if (line[i] === '|') {
      cells.push({ text: line.slice(cellStart, i).replace(/\\\|/g, '|').trim(), start: cellStart, end: i });
      cellStart = i + 1;
    }
    i++;
  }
  cells.push({ text: line.slice(cellStart, end).replace(/\\\|/g, '|').trim(), start: cellStart, end });
  return cells;
}

/** Extracts expected items from a list/column: if any entry has backticks, extracts only backticked tokens; else plain trimmed text. */
function resolveItems(entries: Array<{ codeSpans: string[]; plain: string }>): string[] {
  const hasCode = entries.some((e) => e.codeSpans.length > 0);
  if (hasCode) return entries.flatMap((e) => e.codeSpans);
  return entries.map((e) => e.plain).filter(Boolean);
}

/** Extracts backticked tokens and plain fallback from a single table cell. */
function cellEntry(cell: string): { codeSpans: string[]; plain: string } {
  return {
    codeSpans: extractCodeSpans(cell).map((s) => s.trim()).filter(Boolean),
    plain: cell.trim(),
  };
}

/** Extracts backticked tokens (preferring those before a description separator) and plain fallback from a list item. */
function listItemEntry(text: string): { codeSpans: string[]; plain: string } {
  const sep = /\s+—\s+|\s+-\s+|:\s+/.exec(text);
  if (sep) {
    const leadSpans = extractCodeSpans(text.slice(0, sep.index)).map((s) => s.trim()).filter(Boolean);
    if (leadSpans.length > 0) return { codeSpans: leadSpans, plain: text.trim() };
  }
  return {
    codeSpans: extractCodeSpans(text).map((s) => s.trim()).filter(Boolean),
    plain: text.trim(),
  };
}

/** Retain each line ending, including the absence of one on the last line. */
export function parseTargets(lines: string[]): TargetMarker[] {
  const markers: TargetMarker[] = [];
  const seen = new Set<string>();
  const validLines = new Set(markdownLines(lines));
  let open: { id: string; prefix: string; start: number } | undefined;

  const claimId = (id: string, lineNumber: number) => {
    if (seen.has(id)) throw new Error(`duplicate marker for ${id} on line ${lineNumber}`);
    seen.add(id);
  };

  for (const i of validLines) {
    const rawLine = lines[i]!;
    const trimmed = rawLine.trim();
    const masked = maskInlineCode(rawLine);

    if (MARKER_PREFIX.test(trimmed)) {
      const match = MARKER.exec(trimmed);
      if (!match) throw new Error(`malformed SkillUnit marker on line ${i + 1}`);
      const prefix = match[1]!;
      const kind = match[2]!;
      const id = match[3]!;
      if (kind === 'start') {
        if (open) throw new Error(`nested block ${id} inside ${open.id} on line ${i + 1}`);
        claimId(id, i + 1);
        open = { id, prefix, start: i };
      } else {
        if (!open || open.id !== id || open.prefix !== prefix) throw new Error(`unmatched end marker for ${id} on line ${i + 1}`);
        markers.push({ kind: 'block', id, start: open.start, end: i });
        open = undefined;
      }
      continue;
    }

    // Scan for inline/column/list `<!-- su:... -->` markers on this line (outside inline code).
    const tokens: Array<{ isClose: boolean; id?: string; start: number; end: number }> = [];
    SU_COMMENT.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = SU_COMMENT.exec(masked)) !== null) {
      if (m[1] === undefined) {
        tokens.push({ isClose: true, start: m.index, end: m.index + m[0].length });
      } else {
        const id = m[1].trim();
        if (!VALID_ID.test(id)) throw new Error(`malformed SkillUnit marker on line ${i + 1}`);
        tokens.push({ isClose: false, id, start: m.index, end: m.index + m[0].length });
      }
    }
    if (!tokens.length) continue;

    if (open) throw new Error(`nested marker inside ${open.id} on line ${i + 1}`);

    const isTableHeader =
      rawLine.includes('|') && i + 1 < lines.length && validLines.has(i + 1) && lines[i + 1]!.includes('|') && TABLE_DELIMITER.test(lines[i + 1]!.replace(/\r?\n$/, ''));

    let t = 0;
    while (t < tokens.length) {
      const tok = tokens[t]!;
      if (tok.isClose) throw new Error(`unmatched <!-- /su --> on line ${i + 1}`);
      const id = tok.id!;
      const next = tokens[t + 1];

      // Inline value slot: `<!-- su:id -->value<!-- /su -->`
      if (next?.isClose) {
        claimId(id, i + 1);
        markers.push({
          kind: 'inline',
          id,
          start: i,
          end: i,
          valueStart: tok.end,
          valueEnd: next.start,
          value: rawLine.slice(tok.end, next.start),
        });
        t += 2;
        continue;
      }

      // Table column slot: `| Command <!-- su:id --> | Purpose |`
      if (isTableHeader) {
        claimId(id, i + 1);
        const headerCells = splitTableCells(rawLine);
        const col = headerCells.findIndex((c) => tok.start >= c.start && tok.end <= c.end);
        if (col < 0) throw new Error(`marker ${id} on line ${i + 1} must sit inside a table header cell`);
        const header = headerCells[col]!.text.replace(SU_COMMENT, '').trim();
        const entries: Array<{ codeSpans: string[]; plain: string }> = [];
        let lastRow = i + 1;
        for (let r = i + 2; r < lines.length && validLines.has(r); r++) {
          const row = lines[r]!;
          if (row.trim() === '' || !row.includes('|') || ATX_HEADING.test(row) || MARKER_PREFIX.test(row.trim())) break;
          const cells = splitTableCells(row);
          entries.push(cellEntry(cells[col]?.text ?? ''));
          lastRow = r;
        }
        markers.push({ kind: 'column', id, start: i, end: lastRow, column: col, header, items: resolveItems(entries) });
        t += 1;
        continue;
      }

      // List slot: standalone `<!-- su:id -->` line immediately above a Markdown list
      const standalone = tokens.length === 1 && masked.slice(0, tok.start).trim() === '' && masked.slice(tok.end).trim() === '';
      const nextClean = i + 1 < lines.length ? lines[i + 1]!.replace(/\r?\n$/, '') : '';
      if (standalone && i + 1 < lines.length && validLines.has(i + 1) && !THEMATIC_BREAK.test(nextClean) && LIST_ITEM.test(nextClean)) {
        claimId(id, i + 1);
        const entries: Array<{ codeSpans: string[]; plain: string }> = [];
        let current: { text: string; indent: number } | null = null;
        let lastLine = i;
        const flush = () => {
          if (!current) return;
          entries.push(listItemEntry(current.text));
          current = null;
        };
        for (let r = i + 1; r < lines.length && validLines.has(r); r++) {
          const line = lines[r]!.replace(/\r?\n$/, '');
          const lineTrim = line.trim();
          if (lineTrim === '') {
            flush();
            // Allow loose lists only when the very next line continues with a list item.
            const afterBlank = r + 1 < lines.length ? lines[r + 1]!.replace(/\r?\n$/, '') : '';
            if (r + 1 < lines.length && validLines.has(r + 1) && !THEMATIC_BREAK.test(afterBlank) && LIST_ITEM.test(afterBlank)) {
              continue;
            }
            break;
          }
          if (THEMATIC_BREAK.test(line) || ATX_HEADING.test(line) || MARKER_PREFIX.test(lineTrim)) {
            flush();
            break;
          }
          const lm = LIST_ITEM.exec(line);
          if (lm) {
            flush();
            current = { text: lm[2]!.trim(), indent: lm[1]!.replace(/\t/g, '  ').length };
            lastLine = r;
            continue;
          }
          if (current) {
            const leading = (/^[ \t]*/.exec(line)?.[0] ?? '').replace(/\t/g, '  ').length;
            if (leading > current.indent) {
              current.text = `${current.text} ${lineTrim}`.trim();
              lastLine = r;
              continue;
            }
          }
          flush();
          break;
        }
        flush();
        markers.push({ kind: 'list', id, start: i, end: lastLine, items: resolveItems(entries) });
        t += 1;
        continue;
      }

      throw new Error(`unclosed inline slot ${id} on line ${i + 1}: add <!-- /su -->, place it in a table header, or place it on its own line above a list`);
    }
  }
  if (open) throw new Error(`missing end marker for ${open.id}`);
  return markers;
}

/** Legacy alias for callers inspecting only block markers. */
export function parseBlocks(lines: string[]): BlockMarker[] {
  return parseTargets(lines).filter((m): m is BlockMarker => m.kind === 'block');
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
    const doc: TargetDocument = documents.get(file) ?? { file, units: [], lines: [], markers: [], problems: [] };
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
    } catch (e) {
      fail(`cannot use target ${file}: ${(e as Error).message}`);
      continue;
    }
    for (const { id } of units) {
      if (!doc.markers.some((m) => m.id === id)) {
        fail(`missing marker for ${id} in ${file} (add <!-- su:${id} -->...<!-- /su -->, <!-- su:${id} --> on a table column/list, or <!-- skillunit:start ${id} -->...<!-- skillunit:end ${id} -->)`, 1, id);
      }
    }
    for (const { id, start } of doc.markers) {
      if (!units.some((u) => u.id === id))
        fail(`no unit targets ${id} in ${file}. Check for skipped tests or remove the marker by hand.`, start + 1, id);
    }
  }
  return [...documents.values()];
}

export function targetHeadings(doc: TargetDocument): UnitHeading[] {
  if (doc.problems.length) return [];
  return doc.markers.flatMap(({ id, start }) => {
    const u = doc.units.find((u) => u.id === id);
    return u?.status === 'passed' ? [{ id, file: doc.file, kind: u.kind, line: start + 1 }] : [];
  });
}
