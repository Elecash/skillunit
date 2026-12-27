/**
 * Edit planner and ownership conflict detector for target Markdown documents.
 * Guarantees at most one writer per line range or inline character span (even when two
 * writers currently emit identical text), reporting both unit IDs and their test locations.
 */
import type { Origin, Problem } from '../problems.js';

export interface RangeReplacement {
  id: string;
  origin?: Origin;
  /** First zero-based line replaced. */
  start: number;
  /** Exclusive zero-based end line replaced. */
  end: number;
  /** New content for lines `[start, end)`. */
  text: string;
}

export interface SpanEdit {
  id: string;
  origin?: Origin;
  start: number;
  end: number;
  replacement: string;
}

export interface RangeClaim {
  id: string;
  origin?: Origin;
  /** First zero-based line owned (inclusive). */
  start: number;
  /** Exclusive zero-based end line owned. */
  end: number;
  /** Optional heading line for `#heading` section writes so empty child headings inside a parent section also conflict. */
  headingLine?: number;
}

export interface SpanClaim {
  id: string;
  origin?: Origin;
  line: number;
  start: number;
  end: number;
}

function formatClaimant(id: string, origin?: Origin): string {
  return origin ? `\`${id}\` (${origin.file}:${origin.line})` : `\`${id}\``;
}

/**
 * Checks all claimed line ranges and inline spans for overlapping writers.
 * Rejects parent/child `#heading` write overlaps, duplicate writers on the same block or span
 * (even when currently matching), and span edits inside replaced line ranges.
 */
export function detectWriteConflicts(
  file: string,
  rangeClaims: readonly RangeClaim[],
  spanClaims: readonly SpanClaim[],
): Problem[] {
  const problems: Problem[] = [];

  // 1. Line-range vs line-range overlaps (including parent/child headings and duplicate empty writers).
  const sortedRanges = [...rangeClaims].sort((a, b) => a.start - b.start || a.end - b.end);
  for (let i = 0; i < sortedRanges.length; i++) {
    const prev = sortedRanges[i]!;
    for (let j = i + 1; j < sortedRanges.length; j++) {
      const curr = sortedRanges[j]!;
      if (curr.start > prev.end) break;
      const sameEmptyPoint = prev.start === prev.end && curr.start === curr.end && prev.start === curr.start;
      const childHeadingInsideParent =
        curr.headingLine !== undefined && curr.headingLine >= prev.start && curr.headingLine < prev.end;
      if (prev.end > curr.start || sameEmptyPoint || childHeadingInsideParent) {
        problems.push({
          file,
          line: Math.max(1, (curr.headingLine ?? curr.start) + 1),
          unit: curr.id,
          severity: 'error',
          ...(curr.origin ? { origin: curr.origin } : {}),
          message: `overlapping write targets ${formatClaimant(prev.id, prev.origin)} and ${formatClaimant(curr.id, curr.origin)} in ${file}`,
        });
      }
    }
  }

  // 2. Span vs span overlaps on the same line, and span vs line-range overlaps.
  const spansByLine = new Map<number, SpanClaim[]>();
  for (const sc of spanClaims) {
    const list = spansByLine.get(sc.line) ?? [];
    list.push(sc);
    spansByLine.set(sc.line, list);
  }

  for (const [lineIdx, lineSpans] of spansByLine) {
    const ordered = [...lineSpans].sort((a, b) => a.start - b.start || a.end - b.end);
    for (let i = 1; i < ordered.length; i++) {
      const prev = ordered[i - 1]!;
      const curr = ordered[i]!;
      if (prev.end > curr.start) {
        problems.push({
          file,
          line: lineIdx + 1,
          unit: curr.id,
          severity: 'error',
          ...(curr.origin ? { origin: curr.origin } : {}),
          message: `overlapping inline writes from ${formatClaimant(prev.id, prev.origin)} and ${formatClaimant(curr.id, curr.origin)} on line ${lineIdx + 1}`,
        });
      }
    }
    for (const range of sortedRanges) {
      if (lineIdx >= range.start && lineIdx < range.end) {
        const first = ordered[0]!;
        problems.push({
          file,
          line: lineIdx + 1,
          unit: first.id,
          severity: 'error',
          ...(first.origin ? { origin: first.origin } : {}),
          message: `overlapping write targets ${formatClaimant(range.id, range.origin)} and ${formatClaimant(first.id, first.origin)} in ${file}`,
        });
      }
    }
  }

  return problems;
}

/** Applies verified non-overlapping span edits and line-range replacements in memory. */
export function applyPlannedEdits(
  lines: readonly string[],
  spanEditsByLine: ReadonlyMap<number, SpanEdit[]>,
  replacements: readonly RangeReplacement[],
): string {
  const nextLines = [...lines];
  for (const [lineIdx, edits] of spanEditsByLine) {
    let line = nextLines[lineIdx]!;
    for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
      line = line.slice(0, edit.start) + edit.replacement + line.slice(edit.end);
    }
    nextLines[lineIdx] = line;
  }

  const ordered = [...replacements].sort((a, b) => a.start - b.start || a.end - b.end);
  const output: string[] = [];
  let cursor = 0;
  for (const rep of ordered) {
    output.push(nextLines.slice(cursor, rep.start).join(''), rep.text);
    cursor = rep.end;
  }
  output.push(nextLines.slice(cursor).join(''));
  return output.join('');
}
