import { bodyStart, codeFences, TABLE_DELIMITER } from '../markdown-utils.js';

/** Heading grammar copied from `packages/skillunit/src/units/sections.ts`: `passages.test.ts` checks parity. */
export const ATX_HEADING = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/;
const THEMATIC_BREAK = /^\s*(?:[-*_]\s*){3,}$/;
const LIST_PREFIX = /^([ \t]*)(?:([-*+])|(\d+)([.)]))\s+(.*)$/;

export interface MarkdownSection {
  level: number;
  slug: string;
  path: string;
  start: number;
  end: number;
}

/** GitHub-style slug for an ATX heading title (identical to `packages/skillunit/src/units/sections.ts`). */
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

// Reuse the same fence boundaries for headings, tables, lists and code examples.
export function indexMarkdown(lines: string[]) {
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

/** Close sections as their next sibling or ancestor is found. */
export function parseSections(lines: string[], indices: number[]): MarkdownSection[] {
  const sections: MarkdownSection[] = [];
  const stack: MarkdownSection[] = [];
  for (const i of indices) {
    const match = ATX_HEADING.exec(lines[i]!);
    if (!match) continue;
    const level = match[1]!.length;
    const slug = slugifyHeading(match[2]!);
    if (!slug) continue;
    while (stack.length && stack.at(-1)!.level >= level) stack.pop()!.end = i;
    const path = stack.length ? `${stack.at(-1)!.path}/${slug}` : slug;
    const section = { level, slug, path, start: i + 1, end: lines.length };
    sections.push(section);
    stack.push(section);
  }
  return sections;
}

/** Resolves a heading slug or `#parent/child` path ONLY when unambiguous (`matches.length === 1`). */
export function resolveHeadingSection(sections: MarkdownSection[], ref: string): MarkdownSection | null {
  const needle = ref.toLowerCase();
  const matches = needle.includes('/')
    ? sections.filter((s) => s.path === needle || s.path.endsWith(`/${needle}`))
    : sections.filter((s) => s.slug === needle);
  return matches.length === 1 ? matches[0]! : null;
}

function splitTableHeaders(rawLine: string): string[] {
  let line = rawLine.replace(/\r?\n$/, '').trim();
  if (line.startsWith('|')) line = line.slice(1);
  if (line.endsWith('|') && !line.endsWith('\\|')) line = line.slice(0, -1);
  return line.split(/(?<!\\)\|/).map((cell) =>
    cell
      .replace(/\\\|/g, '|')
      .replace(/<!--[\s\S]*?-->/g, '')
      .trim(),
  );
}

function locateSectionTables(
  section: MarkdownSection,
  lines: string[],
  indices: number[],
): Array<{ headerLine: number; endLine: number; headers: string[] }> {
  const unfencedSet = new Set(indices);
  const tables: Array<{ headerLine: number; endLine: number; headers: string[] }> = [];
  for (let p = 0; p + 1 < indices.length; p++) {
    const headerIdx = indices[p]!;
    const delimIdx = indices[p + 1]!;
    if (delimIdx !== headerIdx + 1) continue;
    const headerLine = lines[headerIdx]!.replace(/\r?\n$/, '');
    const delimLine = lines[delimIdx]!.replace(/\r?\n$/, '');
    if (!headerLine.includes('|') || !delimLine.includes('|') || !TABLE_DELIMITER.test(delimLine)) continue;
    const headers = splitTableHeaders(headerLine);
    let r = delimIdx + 1;
    for (; r < section.end && unfencedSet.has(r); r++) {
      const rowLine = lines[r]!.replace(/\r?\n$/, '');
      if (rowLine.trim() === '' || !rowLine.includes('|') || ATX_HEADING.test(rowLine)) break;
    }
    tables.push({ headerLine: headerIdx, endLine: r, headers });
    while (p + 1 < indices.length && indices[p + 1]! < r) p++;
  }
  return tables;
}

function locateSectionLists(lines: string[], indices: number[]): Array<{ startLine: number; endLine: number }> {
  const lists: Array<{ startLine: number; endLine: number }> = [];
  let active: { startLine: number; endLine: number } | null = null;
  let currentIndent = -1;
  const flush = () => {
    if (active) lists.push(active);
    active = null;
    currentIndent = -1;
  };
  for (let p = 0; p < indices.length; p++) {
    const idx = indices[p]!;
    if (active && p > 0 && idx !== indices[p - 1]! + 1) flush();
    const line = lines[idx]!.replace(/\r?\n$/, '');
    if (line.trim() === '') {
      const nextIdx = indices[p + 1];
      if (active && nextIdx === idx + 1) {
        const nextLine = lines[nextIdx]!.replace(/\r?\n$/, '');
        if (!THEMATIC_BREAK.test(nextLine) && LIST_PREFIX.test(nextLine)) continue;
      }
      flush();
      continue;
    }
    if (THEMATIC_BREAK.test(line) || ATX_HEADING.test(line)) {
      flush();
      continue;
    }
    const lm = LIST_PREFIX.exec(line);
    if (lm) {
      currentIndent = lm[1]!.replace(/\t/g, '  ').length;
      if (!active) active = { startLine: idx, endLine: idx + 1 };
      else active.endLine = idx + 1;
      continue;
    }
    if (active && currentIndent >= 0) {
      const leading = (/^[ \t]*/.exec(line)?.[0] ?? '').replace(/\t/g, '  ').length;
      if (leading > currentIndent) {
        active.endLine = idx + 1;
        continue;
      }
    }
    flush();
  }
  flush();
  return lists;
}

export function sectionBlocks(lines: string[], section: MarkdownSection, index: ReturnType<typeof indexMarkdown>) {
  const indices = index.indices.filter((i) => i >= section.start && i < section.end);
  return {
    codeBlocks: index.codeBlocks.filter((b) => b.openLine >= section.start && b.closeLine < section.end),
    tables: locateSectionTables(section, lines, indices),
    lists: locateSectionLists(lines, indices),
  };
}
