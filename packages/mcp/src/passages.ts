/**
 * The passages of a skill file and which of them a SkillUnit block ties to a test. The server
 * counts them on its own, from the files it already reads: no agent, no tokens.
 *
 * A passage is a paragraph, a top-level list item with its continuation and nested items, a table
 * or a code block, outside the YAML front matter. Headings, blank lines, HTML comments and the
 * markers are not passages. A passage is tied when every line of it sits inside one block, or when
 * the file is built: SkillUnit writes the whole of a file a `setup()` declares from the tests, and
 * marks it with `BUILT_LINE` under the front matter.
 */
import { isUtf8 } from 'node:buffer';
import { readFileSync, statSync } from 'node:fs';
import type { FilePassages, Passage, PassageKind } from './review.js';
import { MAX_FILE_READ_BYTES, resolveScopedRepoPath } from './security.js';

export type { FilePassages, Passage, PassageKind } from './review.js';

/** A tied marker region in a file, by its zero-based lines. */
interface Block {
  id: string;
  start: number;
  end: number;
  /** Inline `<!-- su:id -->...<!-- /su -->` slot on line `start`. */
  inline?: true;
  /** Inclusive range (`start..end`) for a table column or list slot. */
  inclusive?: true;
}

// The core's grammar (`packages/skillunit/src/units/`): `passages.test.ts` fails when they differ.
export const MARKER = /^<!--\s*(skillunit|su):(start|end)\s+([a-z0-9]+(?:-[a-z0-9]+)*)\s*-->$/;
export const MARKER_PREFIX = /^<!--\s*(?:skillunit:|su:(?:start|end)\b)/;
export const SU_COMMENT = /<!--\s*(?:su:([^>]*?)|\/su\s*)-->/g;
export const FENCE = /^\s*(`{3,}|~{3,})/;
export const BUILT_LINE = "<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->";
const VALID_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;
const INLINE_SU = /<!--\s*su:[a-z0-9]+(?:-[a-z0-9]+)*\s*-->[\s\S]*?<!--\s*\/su\s*-->/;

const PREVIEW_LENGTH = 80;

/** The line after the YAML front matter, as the core finds it. */
function bodyStart(lines: string[]): number {
  if (lines[0]?.trim() !== '---') return 0;
  const end = lines.findIndex((l, n) => n > 0 && (l.trim() === '---' || l.trim() === '...'));
  return end > 0 ? end + 1 : 0;
}

/** Whether SkillUnit built the file: its first line under the front matter is `BUILT_LINE`. */
export function isBuilt(lines: string[]): boolean {
  let i = bodyStart(lines);
  while (i < lines.length && isBlank(lines[i]!)) i++;
  return lines[i]?.trim() === BUILT_LINE;
}

/**
 * Each fence, by its zero-based opening line, with its closing line: the core's rule, so a
 * marker-like line inside it is text here as there. An unclosed fence runs to the last line.
 */
function fencesOf(lines: string[]): Map<number, number> {
  const fences = new Map<number, number>();
  let open: { marker: string; line: number } | null = null;
  for (let i = bodyStart(lines); i < lines.length; i++) {
    const line = lines[i]!;
    const opens = FENCE.exec(line);
    if (!opens) continue;
    const marker = opens[1]!;
    if (open === null) open = { marker, line: i };
    else if (marker[0] === open.marker[0] && marker.length >= open.marker.length && !line.trim().slice(marker.length).trim()) {
      fences.set(open.line, i);
      open = null;
    }
  }
  if (open) fences.set(open.line, lines.length - 1);
  return fences;
}

/** Replaces inline backtick spans with equal-length spaces so code examples never trigger marker parsing. */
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

/** The blocks and `<!-- su:... -->` slots of a file, as the core reads them; a problem instead when they do not parse. */
export function blocksOf(lines: string[]): { blocks: Block[]; problem: string | null } {
  const fences = fencesOf(lines);
  const blocks: Block[] = [];
  const seen = new Set<string>();
  let open: { id: string; prefix: string; start: number } | undefined;
  const fail = (problem: string) => ({ blocks: [], problem });

  for (let i = bodyStart(lines); i < lines.length; i++) {
    const close = fences.get(i);
    if (close !== undefined) {
      i = close;
      continue;
    }
    const rawLine = lines[i]!;
    const line = rawLine.trim();
    if (MARKER_PREFIX.test(line)) {
      const match = MARKER.exec(line);
      if (!match) return fail(`malformed SkillUnit marker on line ${i + 1}`);
      const prefix = match[1]!;
      const kind = match[2]!;
      const id = match[3]!;
      if (kind === 'start') {
        if (open) return fail(`nested block ${id} inside ${open.id} on line ${i + 1}`);
        if (seen.has(id)) return fail(`duplicate start marker for ${id} on line ${i + 1}`);
        seen.add(id);
        open = { id, prefix, start: i };
      } else {
        if (!open || open.id !== id || open.prefix !== prefix) return fail(`unmatched end marker for ${id} on line ${i + 1}`);
        blocks.push({ id: open.id, start: open.start, end: i });
        open = undefined;
      }
      continue;
    }

    const masked = maskInlineCode(rawLine);
    const tokens: Array<{ isClose: boolean; id?: string; start: number; end: number }> = [];
    SU_COMMENT.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = SU_COMMENT.exec(masked)) !== null) {
      if (m[1] === undefined) {
        tokens.push({ isClose: true, start: m.index, end: m.index + m[0].length });
      } else {
        const id = m[1].trim();
        if (!VALID_ID.test(id)) return fail(`malformed SkillUnit marker on line ${i + 1}`);
        tokens.push({ isClose: false, id, start: m.index, end: m.index + m[0].length });
      }
    }
    if (!tokens.length) continue;
    if (open) return fail(`nested marker inside ${open.id} on line ${i + 1}`);

    const tableHeader = isTableStart(lines, i);
    let t = 0;
    while (t < tokens.length) {
      const tok = tokens[t]!;
      if (tok.isClose) return fail(`unmatched <!-- /su --> on line ${i + 1}`);
      const id = tok.id!;
      const next = tokens[t + 1];
      if (next?.isClose) {
        if (seen.has(id)) return fail(`duplicate marker for ${id} on line ${i + 1}`);
        seen.add(id);
        blocks.push({ id, start: i, end: i, inline: true });
        t += 2;
        continue;
      }
      if (tableHeader) {
        if (seen.has(id)) return fail(`duplicate marker for ${id} on line ${i + 1}`);
        seen.add(id);
        let end = i + 1;
        while (end + 1 < lines.length && !fences.has(end + 1) && !isBlank(lines[end + 1]!) && lines[end + 1]!.includes('|') && !ATX_HEADING.test(lines[end + 1]!) && !MARKER_PREFIX.test(lines[end + 1]!.trim())) {
          end++;
        }
        blocks.push({ id, start: i, end, inclusive: true });
        t += 1;
        continue;
      }
      const standalone = tokens.length === 1 && masked.slice(0, tok.start).trim() === '' && masked.slice(tok.end).trim() === '';
      if (standalone && i + 1 < lines.length && !fences.has(i + 1) && !THEMATIC_BREAK.test(lines[i + 1]!) && LIST_ITEM.test(lines[i + 1]!)) {
        if (seen.has(id)) return fail(`duplicate marker for ${id} on line ${i + 1}`);
        seen.add(id);
        let last = i;
        let r = i + 1;
        while (r < lines.length && !fences.has(r)) {
          if (isBlank(lines[r]!)) {
            if (r + 1 < lines.length && !fences.has(r + 1) && !THEMATIC_BREAK.test(lines[r + 1]!) && LIST_ITEM.test(lines[r + 1]!)) {
              r++;
              continue;
            }
            break;
          }
          if (THEMATIC_BREAK.test(lines[r]!) || ATX_HEADING.test(lines[r]!) || MARKER_PREFIX.test(lines[r]!.trim())) break;
          if (LIST_ITEM.test(lines[r]!)) {
            last = listItemEnd(lines, r, fences);
            r = last + 1;
            continue;
          }
          break;
        }
        blocks.push({ id, start: i, end: last, inclusive: true });
        t += 1;
        continue;
      }
      return fail(`unclosed inline slot ${id} on line ${i + 1}`);
    }
  }
  if (open) return { blocks: [], problem: `missing end marker for ${open.id}` };
  return { blocks, problem: null };
}

const indentOf = (line: string) => /^[ \t]*/.exec(line)![0].replace(/\t/g, '    ').length;
const isBlank = (line: string) => line.trim() === '';
const ATX_HEADING = /^ {0,3}#{1,6}(?:\s|$)/;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;
const LIST_ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+|$)/;
const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;
const isComment = (line: string) => line.trim().startsWith('<!--') && !INLINE_SU.test(line);
const isTableStart = (lines: string[], i: number) =>
  lines[i]!.includes('|') && i + 1 < lines.length && lines[i + 1]!.includes('|') && TABLE_DELIMITER.test(lines[i + 1]!);

/** A line that starts another block, so it ends a paragraph or a table. */
const startsBlock = (lines: string[], i: number, fences: Map<number, number>) => {
  const line = lines[i]!;
  return fences.has(i) || isComment(line) || ATX_HEADING.test(line) || THEMATIC_BREAK.test(line) || LIST_ITEM.test(line);
};

/** The zero-based last line of the comment that opens on line `i`. */
function commentEnd(lines: string[], i: number): number {
  const first = lines[i]!.slice(lines[i]!.indexOf('<!--') + 4);
  if (first.includes('-->')) return i;
  for (let j = i + 1; j < lines.length; j++) if (lines[j]!.includes('-->')) return j;
  return lines.length - 1;
}

/** The zero-based last line of the list item that opens on line `i`. */
function listItemEnd(lines: string[], i: number, fences: Map<number, number>): number {
  const match = LIST_ITEM.exec(lines[i]!)!;
  const gap = match[3]!.length;
  // The column its content starts at; past four spaces, the content is indented code.
  const content = match[1]!.length + match[2]!.length + (gap === 0 || gap > 4 ? 1 : gap);
  let last = i;
  let lazy = true;
  let j = i + 1;
  while (j < lines.length) {
    const line = lines[j]!;
    if (isBlank(line)) {
      let k = j + 1;
      while (k < lines.length && isBlank(lines[k]!)) k++;
      if (k < lines.length && indentOf(lines[k]!) >= content) {
        lazy = false;
        j = k;
        continue;
      }
      break;
    }
    // A line indented under the item is its own, nested items and markers included; a line that
    // is not continues the item's text lazily, unless it follows a fence or starts another block.
    if (indentOf(line) < content && (!lazy || startsBlock(lines, j, fences))) break;
    const close = fences.get(j);
    lazy = close === undefined;
    last = close ?? j;
    j = last + 1;
  }
  return last;
}

/** The passages of a Markdown file, in order, each with whether a block ties it to a test. */
export function passagesOf(lines: string[]): Passage[] {
  const fences = fencesOf(lines);
  const built = isBuilt(lines);
  const { blocks } = built ? { blocks: [] } : blocksOf(lines);
  const tied = (start: number, end: number) =>
    built ||
    blocks.some((b) =>
      b.inline ? start <= b.start && b.start <= end : b.inclusive ? b.start <= start && end <= b.end : b.start < start && end < b.end,
    );
  const out: Passage[] = [];
  const add = (start: number, end: number, kind: PassageKind) =>
    out.push({ start: start + 1, end: end + 1, kind, tied: tied(start, end), preview: lines[start]!.trim().slice(0, PREVIEW_LENGTH) });

  let i = bodyStart(lines);
  while (i < lines.length) {
    const line = lines[i]!;
    if (isBlank(line)) {
      i++;
      continue;
    }
    const close = fences.get(i);
    if (close !== undefined) {
      add(i, close, 'code');
      i = close + 1;
      continue;
    }
    if (isComment(line)) {
      i = commentEnd(lines, i) + 1;
      continue;
    }
    if (ATX_HEADING.test(line) || THEMATIC_BREAK.test(line)) {
      i++;
      continue;
    }
    if (LIST_ITEM.test(line)) {
      const end = listItemEnd(lines, i, fences);
      add(i, end, 'list-item');
      i = end + 1;
      continue;
    }
    if (indentOf(line) >= 4) {
      // Indented code: indented lines and the blank lines between them.
      let end = i;
      for (let j = i + 1; j < lines.length && (isBlank(lines[j]!) || indentOf(lines[j]!) >= 4); j++) if (!isBlank(lines[j]!)) end = j;
      add(i, end, 'code');
      i = end + 1;
      continue;
    }
    if (isTableStart(lines, i)) {
      let end = i + 1;
      while (end + 1 < lines.length && !isBlank(lines[end + 1]!) && lines[end + 1]!.includes('|') && !startsBlock(lines, end + 1, fences)) end++;
      add(i, end, 'table');
      i = end + 1;
      continue;
    }
    // A paragraph: the lines up to a blank line or another block. An underline makes it a heading.
    let end = i;
    let heading = false;
    while (end + 1 < lines.length && !isBlank(lines[end + 1]!)) {
      if (SETEXT_UNDERLINE.test(lines[end + 1]!)) {
        heading = true;
        end++;
        break;
      }
      if (startsBlock(lines, end + 1, fences) || isTableStart(lines, end + 1)) break;
      end++;
    }
    if (!heading) add(i, end, 'prose');
    i = end + 1;
  }
  return out;
}

/** The passages of one file, read from the checkout; an error in the entry instead of a throw. */
function filePassages(root: string, path: string): FilePassages {
  const unread = (error: string): FilePassages => ({ path, total: 0, tied: 0, untied: [], error });
  let bytes: Buffer;
  try {
    const { absPath } = resolveScopedRepoPath(root, path);
    const stat = statSync(absPath);
    if (!stat.isFile()) return unread('not a file');
    if (stat.size > MAX_FILE_READ_BYTES) return unread(`larger than ${MAX_FILE_READ_BYTES / 1024} KiB`);
    bytes = readFileSync(absPath);
  } catch (err) {
    return unread(`could not be read: ${(err as Error).message}`);
  }
  if (!isUtf8(bytes)) return unread('not UTF-8');
  const lines = bytes.toString('utf8').split(/\r?\n/);
  const passages = passagesOf(lines);
  const built = isBuilt(lines);
  const problem = built ? null : blocksOf(lines).problem;
  const tied = passages.filter((p) => p.tied).length;
  return {
    path,
    total: passages.length,
    tied,
    untied: passages.filter((p) => !p.tied),
    ...(built ? { built: true as const } : {}),
    ...(problem ? { error: `${problem}; no passage of this file counts as tied` } : {}),
  };
}

/** Per skill file, in the order given: its passages, how many are tied, and those that are not. */
export function passageSummary(root: string, files: readonly string[]): FilePassages[] {
  return files.map((path) => filePassages(root, path));
}

/** The passages of every file of `skills`: each skill file, then its references. */
export const skillPassages = (root: string, skills: readonly { path: string; references: string[] }[]): FilePassages[] =>
  passageSummary(root, skills.flatMap((s) => [s.path, ...s.references]));
