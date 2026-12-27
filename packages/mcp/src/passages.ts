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
import {
  BUILT_LINE,
  INLINE_SU,
  MARKER,
  MARKER_PREFIX,
  SU_COMMENT,
  TABLE_DELIMITER,
  bodyStart,
  fencesOf,
  isBuilt,
  parseTargets,
} from './markdown.js';
import { scanDeclaredHeadingTargets, type CandidateHeadingTarget } from './targets.js';
import { applyDeclaredHeadingTargets } from './targets/match-passages.js';

export type { FilePassages, Passage, PassageKind } from './review.js';
export { BUILT_LINE, MARKER, MARKER_PREFIX, SU_COMMENT, isBuilt };

/** A tied marker region in a file, by its zero-based lines. */
interface Block {
  id: string;
  start: number;
  end: number;
  /** Inline `<!-- su:id -->...<!-- /su -->` slot on line `start`. */
  inline?: true;
}

const PREVIEW_LENGTH = 80;

/** The blocks and inline `<!-- su:id -->...<!-- /su -->` slots of a file, parsed via shared `@skillunit/markdown`. */
export function blocksOf(lines: string[]): { blocks: Block[]; problem: string | null } {
  try {
    const markers = parseTargets(lines);
    return {
      blocks: markers.map((m) =>
        m.kind === 'inline'
          ? { id: m.id, start: m.start, end: m.end, inline: true as const }
          : { id: m.id, start: m.start, end: m.end },
      ),
      problem: null,
    };
  } catch (err) {
    return { blocks: [], problem: (err as Error).message };
  }
}

const indentOf = (line: string) => /^[ \t]*/.exec(line)![0].replace(/\t/g, '    ').length;
const isBlank = (line: string) => line.trim() === '';
const ATX_HEADING = /^ {0,3}#{1,6}(?:\s|$)/;
const THEMATIC_BREAK = /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/;
const SETEXT_UNDERLINE = /^ {0,3}(?:=+|-+)[ \t]*$/;
const LIST_ITEM = /^( {0,3})([-*+]|\d{1,9}[.)])([ \t]+|$)/;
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
    blocks.some((b) => (b.inline ? start <= b.start && b.start <= end : b.start < start && end < b.end));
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
function filePassages(root: string, path: string, candidates: readonly CandidateHeadingTarget[] = []): FilePassages {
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
  const declaredTargets = built ? [] : applyDeclaredHeadingTargets(lines, passages, candidates);
  const tied = passages.filter((p) => p.tied).length;
  const targeted = passages.filter((p) => !p.tied && p.targeted).length;
  return {
    path,
    total: passages.length,
    tied,
    ...(targeted ? { targeted } : {}),
    untied: passages.filter((p) => !p.tied && !p.targeted),
    ...(declaredTargets.length ? { declaredTargets } : {}),
    ...(built ? { built: true as const } : {}),
    ...(problem ? { error: `${problem}; no passage of this file counts as tied` } : {}),
  };
}

/** Per skill file, in the order given: its passages, how many are tied or statically targeted, and the rest. */
export function passageSummary(root: string, files: readonly string[]): FilePassages[] {
  const unique = [...new Set(files)];
  const targetsByFile = scanDeclaredHeadingTargets(root, unique);
  return unique.map((path) => filePassages(root, path, targetsByFile.get(path) ?? []));
}

/** The passages of every file of `skills`: each skill file, then its references (deduplicated). */
export const skillPassages = (root: string, skills: readonly { path: string; references: string[] }[]): FilePassages[] =>
  passageSummary(root, skills.flatMap((s) => [s.path, ...s.references]));
