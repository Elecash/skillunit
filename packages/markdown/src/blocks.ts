/**
 * Structural Markdown block locators inside heading sections: fenced code blocks, GFM tables, and lists.
 */
import { bodyStart } from './frontmatter.js';
import { codeFences, FENCE_INFO } from './fences.js';
import { ATX_HEADING, type MarkdownSection } from './sections.js';

export const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
export const THEMATIC_BREAK = /^\s*(?:[-*_]\s*){3,}$/;
const LIST_PREFIX = /^([ \t]*)(?:([-*+])|(\d+)([.)]))\s+(.*)$/;

export interface CodeBlock {
  /** Lowercased info-string language tag (first word), or `""` when untagged. */
  lang: string;
  /** Raw code inside the fence, without opening/closing fence lines or trailing newline. */
  code: string;
}

export interface LocatedCodeBlock extends CodeBlock {
  /** Zero-based line index of the opening fence in the document. */
  openLine: number;
  /** Zero-based line index of the closing fence in the document. */
  closeLine: number;
}

export interface LocatedTableRow {
  /** Zero-based line index of this body row in the document. */
  line: number;
  cells: Array<{ text: string; start: number; end: number }>;
}

export interface LocatedTable {
  /** Zero-based line index of the header row in the document. */
  headerLine: number;
  /** Zero-based line index of the `| --- |` delimiter row. */
  delimiterLine: number;
  /** Zero-based exclusive end line of the table. */
  endLine: number;
  headers: string[];
  rows: LocatedTableRow[];
}

export interface LocatedList {
  /** Zero-based first line of the list in the document. */
  startLine: number;
  /** Zero-based exclusive end line of the list in the document. */
  endLine: number;
  /** Leading indentation of the first item. */
  indent: string;
  /** True when the list uses `1.` / `1)` numbering rather than `-` / `*` / `+`. */
  ordered: boolean;
  /** For unordered lists: `-`, `*`, or `+`. For ordered lists: `.` or `)`. */
  delimiter: string;
  /** Starting number for ordered lists (typically `1`). */
  startNumber: number;
  items: Array<{ startLine: number; endLine: number; text: string }>;
}

export interface MarkdownIndex {
  indices: number[];
  codeBlocks: Array<{ lang: string; openLine: number; closeLine: number }>;
}

/** Splits a GFM table row into cells (respecting inline backticks and escaped `\|`), returning cell text and column span. */
export function splitTableCells(rawLine: string): Array<{ text: string; start: number; end: number }> {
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

/** Extracts expected items from a column: if any entry has backticks, returns backticked tokens; else plain trimmed text. */
export function resolveItems(entries: ReadonlyArray<{ codeSpans: string[]; plain: string }>): string[] {
  const hasCode = entries.some((e) => e.codeSpans.length > 0);
  if (hasCode) return entries.flatMap((e) => e.codeSpans);
  return entries.map((e) => e.plain).filter(Boolean);
}

/** Computes unfenced line indices and closed fenced code blocks in one pass over a document. */
export function indexMarkdown(lines: readonly string[]): MarkdownIndex {
  const codeBlocks: Array<{ lang: string; openLine: number; closeLine: number }> = [];
  const indices: number[] = [];
  let i = bodyStart(lines);
  for (const { openLine, closeLine, lang } of codeFences(lines)) {
    while (i < openLine) indices.push(i++);
    if (closeLine === null) return { indices, codeBlocks };
    codeBlocks.push({ openLine, closeLine, lang });
    i = closeLine + 1;
  }
  while (i < lines.length) indices.push(i++);
  return { indices, codeBlocks };
}

/** Zero-based document line indices inside `section` that are outside fenced code blocks. */
export function unfencedLineIndices(section: Pick<MarkdownSection, 'start' | 'end'>, lines: readonly string[]): number[] {
  const out: number[] = [];
  let fence: string | null = null;
  for (let i = section.start; i < section.end; i++) {
    const line = lines[i]!.replace(/\r?\n$/, '');
    const m = FENCE_INFO.exec(line);
    if (m) {
      const marker = m[1]!;
      if (fence === null) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length && !m[2]!.trim()) fence = null;
      continue;
    }
    if (fence === null) out.push(i);
  }
  return out;
}

/** Locates every closed fenced code block inside `section` with exact 0-based document line indices. */
export function locateCodeBlocks(section: Pick<MarkdownSection, 'start' | 'end'>, lines: readonly string[]): LocatedCodeBlock[] {
  const blocks: LocatedCodeBlock[] = [];
  let fence: string | null = null;
  let openLine = -1;
  let currentLang = '';
  let currentLines: string[] = [];
  for (let i = section.start; i < section.end; i++) {
    const line = lines[i]!.replace(/\r?\n$/, '');
    const m = FENCE_INFO.exec(line);
    if (m) {
      const marker = m[1]!;
      if (fence === null) {
        fence = marker;
        openLine = i;
        currentLang = (m[2]!.trim().split(/\s+/)[0] ?? '').toLowerCase();
        currentLines = [];
      } else if (marker[0] === fence[0] && marker.length >= fence.length && !m[2]!.trim()) {
        blocks.push({ lang: currentLang, code: currentLines.join('\n'), openLine, closeLine: i });
        fence = null;
      } else {
        currentLines.push(line);
      }
      continue;
    }
    if (fence !== null) currentLines.push(line);
  }
  return blocks;
}

/** Locates every GFM table inside `section` (outside fenced code blocks) with exact line and cell offsets. */
export function locateTables(
  section: Pick<MarkdownSection, 'start' | 'end'>,
  lines: readonly string[],
  indices = unfencedLineIndices(section, lines),
): LocatedTable[] {
  const unfencedSet = new Set(indices);
  const tables: LocatedTable[] = [];
  for (let p = 0; p + 1 < indices.length; p++) {
    const headerIdx = indices[p]!;
    const delimIdx = indices[p + 1]!;
    if (delimIdx !== headerIdx + 1) continue;
    const headerLine = lines[headerIdx]!.replace(/\r?\n$/, '');
    const delimLine = lines[delimIdx]!.replace(/\r?\n$/, '');
    if (!headerLine.includes('|') || !delimLine.includes('|') || !TABLE_DELIMITER.test(delimLine)) continue;
    const headers = splitTableCells(headerLine).map((c) => c.text.replace(/<!--[\s\S]*?-->/g, '').trim());
    const rows: LocatedTableRow[] = [];
    let r = delimIdx + 1;
    for (; r < section.end && unfencedSet.has(r); r++) {
      const rowRaw = lines[r]!;
      const rowLine = rowRaw.replace(/\r?\n$/, '');
      if (rowLine.trim() === '' || !rowLine.includes('|') || ATX_HEADING.test(rowLine)) break;
      rows.push({ line: r, cells: splitTableCells(rowRaw) });
    }
    tables.push({ headerLine: headerIdx, delimiterLine: delimIdx, endLine: r, headers, rows });
    while (p + 1 < indices.length && indices[p + 1]! < r) p++;
  }
  return tables;
}

/** Locates every top-level Markdown list inside `section` (outside fenced code blocks) with exact line spans. */
export function locateLists(
  section: Pick<MarkdownSection, 'start' | 'end'>,
  lines: readonly string[],
  indices = unfencedLineIndices(section, lines),
): LocatedList[] {
  const lists: LocatedList[] = [];
  let active: LocatedList | null = null;
  let current: { startLine: number; endLine: number; text: string; indentWidth: number } | null = null;

  const flushItem = () => {
    if (!current || !active) return;
    active.items.push({ startLine: current.startLine, endLine: current.endLine, text: current.text });
    active.endLine = current.endLine;
    current = null;
  };
  const flushList = () => {
    flushItem();
    if (active && active.items.length > 0) lists.push(active);
    active = null;
  };

  for (let p = 0; p < indices.length; p++) {
    const idx = indices[p]!;
    if (active && p > 0 && idx !== indices[p - 1]! + 1) flushList();
    const line = lines[idx]!.replace(/\r?\n$/, '');
    const trimmed = line.trim();
    if (trimmed === '') {
      flushItem();
      const nextIdx = indices[p + 1];
      if (active && nextIdx === idx + 1) {
        const nextLine = lines[nextIdx]!.replace(/\r?\n$/, '');
        if (!THEMATIC_BREAK.test(nextLine) && LIST_PREFIX.test(nextLine)) continue;
      }
      flushList();
      continue;
    }
    if (THEMATIC_BREAK.test(line) || ATX_HEADING.test(line)) {
      flushList();
      continue;
    }
    const lm = LIST_PREFIX.exec(line);
    if (lm) {
      flushItem();
      const indent = lm[1]!;
      const indentWidth = indent.replace(/\t/g, '  ').length;
      const bullet = lm[2];
      const num = lm[3];
      const ordDelim = lm[4];
      const text = lm[5]!.trim();
      if (!active) {
        active = {
          startLine: idx,
          endLine: idx + 1,
          indent,
          ordered: bullet === undefined,
          delimiter: bullet ?? ordDelim!,
          startNumber: num ? Number(num) : 1,
          items: [],
        };
      }
      current = { startLine: idx, endLine: idx + 1, text, indentWidth };
      continue;
    }
    if (current && active) {
      const leading = (/^[ \t]*/.exec(line)?.[0] ?? '').replace(/\t/g, '  ').length;
      if (leading > current.indentWidth) {
        current.text = `${current.text} ${trimmed}`.trim();
        current.endLine = idx + 1;
        continue;
      }
    }
    flushList();
  }
  flushList();
  return lists;
}
