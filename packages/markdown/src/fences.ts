/**
 * Fenced code block and CommonMark inline code span scanning.
 */
import { bodyStart } from './frontmatter.js';

export const FENCE = /^\s*(`{3,}|~{3,})/;
export const FENCE_INFO = /^\s*(`{3,}|~{3,})(.*)$/;

export interface FenceSpan {
  openLine: number;
  closeLine: number | null;
  lang: string;
}

/** Yields every fenced code block outside YAML frontmatter. An unclosed fence has `closeLine: null`. */
export function* codeFences(lines: readonly string[]): Generator<FenceSpan> {
  let open: { marker: string; openLine: number; lang: string } | undefined;
  for (let i = bodyStart(lines); i < lines.length; i++) {
    const raw = i === 0 ? lines[i]!.replace(/^\uFEFF/, '') : lines[i]!;
    const line = raw.replace(/\r?\n$/, '');
    const match = FENCE_INFO.exec(line);
    if (!match) continue;
    const marker = match[1]!;
    const info = match[2]!.trim();
    if (!open) {
      open = { marker, openLine: i, lang: (info.split(/\s+/, 1)[0] ?? '').toLowerCase() };
    } else if (marker[0] === open.marker[0] && marker.length >= open.marker.length && !info) {
      yield { openLine: open.openLine, closeLine: i, lang: open.lang };
      open = undefined;
    }
  }
  if (open) yield { openLine: open.openLine, closeLine: null, lang: open.lang };
}

/** Map from opening fence line index to closing line index (or last line of document for unclosed fences). */
export function fencesOf(lines: readonly string[]): Map<number, number> {
  const fences = new Map<number, number>();
  for (const { openLine, closeLine } of codeFences(lines)) {
    fences.set(openLine, closeLine ?? lines.length - 1);
  }
  return fences;
}

/** Yields 0-based line indices outside YAML frontmatter and fenced code blocks. */
export function* markdownLines(lines: readonly string[]): Generator<number> {
  let i = bodyStart(lines);
  let fence: string | null = null;
  for (; i < lines.length; i++) {
    const raw = i === 0 ? lines[i]!.replace(/^\uFEFF/, '') : lines[i]!;
    const line = raw.replace(/\r?\n$/, '');
    const opens = FENCE.exec(line);
    if (opens) {
      const marker = opens[1]!;
      if (fence === null) fence = marker;
      else if (marker[0] === fence[0] && marker.length >= fence.length && !line.trim().slice(marker.length).trim()) {
        fence = null;
      }
      continue;
    }
    if (fence === null) yield i;
  }
}

/** Replaces inline CommonMark backtick spans with equal-length spaces so code examples never trigger syntax matching. */
export function maskInlineCode(line: string): string {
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

/** Extracts inline CommonMark backticked code spans from a single line or table cell. */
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
