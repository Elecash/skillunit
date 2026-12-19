/**
 * Heading-anchored Markdown sections and zero-dependency Markdown extractors (`u.section`).
 *
 * Lets a `target` unit point to `SKILL.md#section-slug` (or `SKILL.md#parent/child` when a
 * heading repeats) without putting any HTML comments in the Markdown file.
 */
import { markdownLines } from './headings.js';

export interface MarkdownSection {
  /** Heading level (1–6). */
  level: number;
  /** Heading text without leading `#` or trailing `#`. */
  title: string;
  /** GitHub-style heading slug, e.g. `delivery-formats`. */
  slug: string;
  /** Full slash-joined heading hierarchy path, e.g. `url-pattern/examples`. */
  path: string;
  /** Zero-based line index of the ATX heading line. */
  headingLine: number;
  /** Zero-based first body line (`headingLine + 1`). */
  start: number;
  /** Zero-based exclusive end line (next heading of level `<= level`, or `lines.length`). */
  end: number;
}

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

export interface SectionView {
  /** Heading title without leading `#`. */
  readonly heading: string;
  /** Normalized heading slug. */
  readonly slug: string;
  /** Trimmed raw Markdown body of the section (lines after the heading up to the next sibling/parent heading). */
  readonly text: string;
  /** All inline backticked code spans outside fenced code blocks, in document order. */
  codes(): string[];
  /** All `http://` and `https://` URLs anywhere in the section (prose, links, HTML attributes, code blocks), in order. */
  urls(): string[];
  /** All fenced code blocks in the section, optionally filtered by language (case-insensitive). */
  codeBlocks(lang?: string): CodeBlock[];
  /**
   * Items from a GFM table column in the section.
   * Pass a column header name (case-insensitive) or 0-based column index (defaults to `0`).
   * Extracts backticked tokens when any cell in the column contains backticks, otherwise trimmed cell text.
   */
  table(column?: string | number): string[];
  /** Trimmed Markdown list items (bulleted or numbered) in the section, outside fenced code blocks. */
  listItems(): string[];
}

const ATX_HEADING = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/;
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;
const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const THEMATIC_BREAK = /^\s*(?:[-*_]\s*){3,}$/;
const URL_PATTERN = /https?:\/\/[^\s<>"'`)\]]+/g;

/** GitHub-style slug for an ATX heading title. */
export function slugifyHeading(title: string): string {
  const plain = title
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~]/g, '')
    .trim()
    .toLowerCase();
  return plain
    .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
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

/** Extracts expected items from a list/column: if any entry has backticks, extracts only backticked tokens; else plain trimmed text. */
export function resolveItems(entries: Array<{ codeSpans: string[]; plain: string }>): string[] {
  const hasCode = entries.some((e) => e.codeSpans.length > 0);
  if (hasCode) return entries.flatMap((e) => e.codeSpans);
  return entries.map((e) => e.plain).filter(Boolean);
}

/** Parses every ATX heading section in a Markdown document (outside frontmatter and fenced code blocks). */
export function parseSections(lines: string[]): MarkdownSection[] {
  const rawHeadings: Array<{ level: number; title: string; slug: string; line: number }> = [];
  for (const i of markdownLines(lines)) {
    const clean = lines[i]!.replace(/\r?\n$/, '');
    const m = ATX_HEADING.exec(clean);
    if (!m) continue;
    const level = m[1]!.length;
    const title = m[2]!.trim();
    const slug = slugifyHeading(title);
    if (!slug) continue;
    rawHeadings.push({ level, title, slug, line: i });
  }

  const stack: Array<{ level: number; slug: string }> = [];
  const sections: MarkdownSection[] = [];
  for (let idx = 0; idx < rawHeadings.length; idx++) {
    const h = rawHeadings[idx]!;
    while (stack.length && stack[stack.length - 1]!.level >= h.level) stack.pop();
    stack.push({ level: h.level, slug: h.slug });
    const path = stack.map((s) => s.slug).join('/');
    let end = lines.length;
    for (let next = idx + 1; next < rawHeadings.length; next++) {
      if (rawHeadings[next]!.level <= h.level) {
        end = rawHeadings[next]!.line;
        break;
      }
    }
    sections.push({
      level: h.level,
      title: h.title,
      slug: h.slug,
      path,
      headingLine: h.line,
      start: h.line + 1,
      end,
    });
  }
  return sections;
}

/** Finds a heading section by slug (`delivery-formats`) or slash-joined suffix (`url-pattern/examples`). */
export function findSection(sections: MarkdownSection[], ref: string, fileLabel?: string): MarkdownSection {
  const needle = ref.toLowerCase();
  const matches = needle.includes('/')
    ? sections.filter((s) => s.path === needle || s.path.endsWith(`/${needle}`))
    : sections.filter((s) => s.slug === needle);
  const where = fileLabel ? ` in ${fileLabel}` : '';
  if (matches.length === 1) return matches[0]!;
  if (matches.length === 0) {
    const available = sections.map((s) => `#${s.slug}`).slice(0, 12).join(', ');
    throw new Error(`heading #${ref} not found${where}${available ? ` (available: ${available})` : ''}`);
  }
  const options = matches.map((s) => `#${s.path}`).join(', ');
  throw new Error(`heading #${ref} is ambiguous${where}; disambiguate with one of: ${options}`);
}

/** Locates every fenced code block inside `section` with exact 0-based document line indices. */
export function locateCodeBlocks(section: MarkdownSection, lines: string[]): LocatedCodeBlock[] {
  const blocks: LocatedCodeBlock[] = [];
  let fence: string | null = null;
  let openLine = -1;
  let currentLang = '';
  let currentLines: string[] = [];
  for (let i = section.start; i < section.end; i++) {
    const line = lines[i]!.replace(/\r?\n$/, '');
    const m = FENCE.exec(line);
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

/** Zero-based document line indices inside `section` that are outside fenced code blocks. */
function unfencedLineIndices(section: MarkdownSection, lines: string[]): number[] {
  const out: number[] = [];
  let fence: string | null = null;
  for (let i = section.start; i < section.end; i++) {
    const line = lines[i]!.replace(/\r?\n$/, '');
    const m = FENCE.exec(line);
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

/** Locates every GFM table inside `section` (outside fenced code blocks) with exact line and cell offsets. */
export function locateTables(section: MarkdownSection, lines: string[]): LocatedTable[] {
  const indices = unfencedLineIndices(section, lines);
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

const LIST_PREFIX = /^([ \t]*)(?:([-*+])|(\d+)([.)]))\s+(.*)$/;

/** Locates every top-level Markdown list inside `section` (outside fenced code blocks) with exact line spans. */
export function locateLists(section: MarkdownSection, lines: string[]): LocatedList[] {
  const indices = unfencedLineIndices(section, lines);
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
    // Non-contiguous line index means a fenced code block intervened.
    if (active && p > 0 && idx !== indices[p - 1]! + 1) flushList();
    const line = lines[idx]!.replace(/\r?\n$/, '');
    const trimmed = line.trim();
    if (trimmed === '') {
      flushItem();
      // Keep loose list open only if the very next line continues with a list item.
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

/** Builds a read-only `SectionView` over a matched heading section. */
export function createSectionView(section: MarkdownSection, lines: string[]): SectionView {
  const bodyLines = lines.slice(section.start, section.end);
  const rawBody = bodyLines.join('');
  const trimmedText = rawBody.trim();

  return {
    heading: section.title,
    slug: section.slug,
    text: trimmedText,

    codes(): string[] {
      return unfencedLineIndices(section, lines).flatMap((idx) => extractCodeSpans(lines[idx]!.replace(/\r?\n$/, '')));
    },

    urls(): string[] {
      const out: string[] = [];
      let m: RegExpExecArray | null;
      URL_PATTERN.lastIndex = 0;
      while ((m = URL_PATTERN.exec(rawBody)) !== null) {
        const cleaned = m[0].replace(/[.,;:!?]+$/, '');
        if (cleaned) out.push(cleaned);
      }
      return out;
    },

    codeBlocks(lang?: string): CodeBlock[] {
      const blocks = locateCodeBlocks(section, lines).map(({ lang: l, code }) => ({ lang: l, code }));
      if (lang === undefined) return blocks;
      const wanted = lang.toLowerCase();
      return blocks.filter((b) => b.lang === wanted);
    },

    table(column: string | number = 0): string[] {
      const tables = locateTables(section, lines);
      if (!tables.length) throw new Error(`no Markdown table found under #${section.slug}`);

      let colIdx = -1;
      let chosen = tables[0]!;
      if (typeof column === 'number') {
        if (!Number.isInteger(column) || column < 0 || column >= chosen.headers.length) {
          throw new Error(`table column index ${column} out of range under #${section.slug} (columns: ${chosen.headers.join(', ')})`);
        }
        colIdx = column;
      } else {
        const wanted = column.trim().toLowerCase();
        for (const t of tables) {
          const idx = t.headers.findIndex((h) => h.toLowerCase() === wanted);
          if (idx >= 0) {
            chosen = t;
            colIdx = idx;
            break;
          }
        }
        if (colIdx < 0) {
          const allHeaders = tables.flatMap((t) => t.headers).join(', ');
          throw new Error(`table column "${column}" not found under #${section.slug} (available: ${allHeaders})`);
        }
      }

      const entries = chosen.rows.map((row) => {
        const cell = row.cells[colIdx]?.text ?? '';
        return {
          codeSpans: extractCodeSpans(cell).map((s) => s.trim()).filter(Boolean),
          plain: cell.trim(),
        };
      });
      return resolveItems(entries);
    },

    listItems(): string[] {
      return locateLists(section, lines).flatMap((l) => l.items.map((item) => item.text));
    },
  };
}
