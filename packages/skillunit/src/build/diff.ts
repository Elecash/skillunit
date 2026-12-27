/**
 * Unified diff renderer for `skillunit check --dry-run` (zero dependencies).
 * Produces standard unified diffs (`--- a/<file>`, `+++ b/<file>`, `@@ -old +new @@`)
 * between existing on-disk Markdown and the exact output `--write` would write,
 * preserving line endings (`LF`/`CRLF`) and missing-final-newline markers.
 */
import { alignLines } from './align.js';

const CONTEXT = 3;

interface DiffLine {
  text: string;
  eol: '\r\n' | '\n' | '';
}

function splitLinesWithEol(text: string): DiffLine[] {
  if (text === '') return [];
  const out: DiffLine[] = [];
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    if (text[i] === '\n') {
      const crlf = i > start && text[i - 1] === '\r';
      out.push({
        text: text.slice(start, crlf ? i - 1 : i),
        eol: crlf ? '\r\n' : '\n',
      });
      start = i + 1;
    }
  }
  if (start < text.length) {
    out.push({ text: text.slice(start), eol: '' });
  }
  return out;
}

const lineKey = (l: DiffLine): string => `${l.text}${l.eol}`;
const lineEq = (a: DiffLine, b: DiffLine): boolean => a.text === b.text && a.eol === b.eol;

interface EditOp {
  kind: 'ctx' | 'del' | 'add';
  line: DiffLine;
  oldNum: number;
  newNum: number;
}

/** Computes a compact unified diff between `before` (null when missing on disk) and `after`. */
export function renderUnifiedDiff(file: string, before: string | null, after: string): string {
  if (before !== null && before === after) return '';

  const oldLines = before === null ? [] : splitLinesWithEol(before);
  const newLines = splitLinesWithEol(after);
  if (before === null && newLines.length === 0) {
    return `--- /dev/null\n+++ b/${file}`;
  }

  let prefix = 0;
  while (prefix < oldLines.length && prefix < newLines.length && lineEq(oldLines[prefix]!, newLines[prefix]!)) {
    prefix++;
  }
  let oldEnd = oldLines.length;
  let newEnd = newLines.length;
  while (oldEnd > prefix && newEnd > prefix && lineEq(oldLines[oldEnd - 1]!, newLines[newEnd - 1]!)) {
    oldEnd--;
    newEnd--;
  }

  const ops: EditOp[] = [];
  for (let i = 0; i < prefix; i++) ops.push({ kind: 'ctx', line: oldLines[i]!, oldNum: i + 1, newNum: i + 1 });

  const midOld = oldLines.slice(prefix, oldEnd);
  const midNew = newLines.slice(prefix, newEnd);
  const matches = matchMonotonic(midOld.map(lineKey), midNew.map(lineKey));

  let oi = 0;
  let ni = 0;
  for (const [mo, mn] of matches) {
    while (oi < mo) {
      ops.push({ kind: 'del', line: midOld[oi]!, oldNum: prefix + oi + 1, newNum: prefix + ni + 1 });
      oi++;
    }
    while (ni < mn) {
      ops.push({ kind: 'add', line: midNew[ni]!, oldNum: prefix + oi + 1, newNum: prefix + ni + 1 });
      ni++;
    }
    ops.push({ kind: 'ctx', line: midOld[mo]!, oldNum: prefix + mo + 1, newNum: prefix + mn + 1 });
    oi++;
    ni++;
  }
  while (oi < midOld.length) {
    ops.push({ kind: 'del', line: midOld[oi]!, oldNum: prefix + oi + 1, newNum: prefix + ni + 1 });
    oi++;
  }
  while (ni < midNew.length) {
    ops.push({ kind: 'add', line: midNew[ni]!, oldNum: prefix + oi + 1, newNum: prefix + ni + 1 });
    ni++;
  }

  for (let i = 0; i < oldLines.length - oldEnd; i++) {
    ops.push({ kind: 'ctx', line: oldLines[oldEnd + i]!, oldNum: oldEnd + i + 1, newNum: newEnd + i + 1 });
  }

  // Group changed ops with +/- CONTEXT lines into hunks.
  const changed = ops.map((op, idx) => (op.kind !== 'ctx' ? idx : -1)).filter((idx) => idx >= 0);
  if (!changed.length) return '';

  const hunks: Array<[number, number]> = [];
  for (const idx of changed) {
    const start = Math.max(0, idx - CONTEXT);
    const end = Math.min(ops.length - 1, idx + CONTEXT);
    const last = hunks.at(-1);
    if (last && start <= last[1] + 1) last[1] = Math.max(last[1], end);
    else hunks.push([start, end]);
  }

  const out: string[] = [before === null ? '--- /dev/null' : `--- a/${file}`, `+++ b/${file}`];
  for (const [start, end] of hunks) {
    const slice = ops.slice(start, end + 1);
    const oldCount = slice.filter((o) => o.kind !== 'add').length;
    const newCount = slice.filter((o) => o.kind !== 'del').length;
    const firstOld = slice.find((o) => o.kind !== 'add')?.oldNum ?? slice[0]!.oldNum;
    const firstNew = slice.find((o) => o.kind !== 'del')?.newNum ?? slice[0]!.newNum;
    const oldStart = oldCount === 0 ? Math.max(0, firstOld - 1) : firstOld;
    const newStart = newCount === 0 ? Math.max(0, firstNew - 1) : firstNew;
    out.push(`@@ -${oldStart},${oldCount} +${newStart},${newCount} @@`);
    for (const op of slice) {
      const marker = op.kind === 'del' ? '-' : op.kind === 'add' ? '+' : ' ';
      out.push(`${marker}${op.line.text}${op.line.eol === '\r\n' ? '\r' : ''}`);
      if (op.line.eol === '') out.push('\\ No newline at end of file');
    }
  }
  return out.join('\n');
}

/** Monotonic exact-line pairs between `a` and `b` using LCS for reasonable sizes and `alignLines` fallback for huge files. */
function matchMonotonic(a: readonly string[], b: readonly string[]): Array<[number, number]> {
  const m = a.length;
  const n = b.length;
  if (!m || !n) return [];
  if (m * n > 400_000) {
    const map = alignLines([...a], [...b]);
    const pairs: Array<[number, number]> = [];
    let lastA = -1;
    for (let j = 0; j < n; j++) {
      const i = map[j]!;
      if (i > lastA && i < m && a[i] === b[j]) {
        pairs.push([i, j]);
        lastA = i;
      }
    }
    return pairs;
  }
  const dp = new Uint32Array((m + 1) * (n + 1));
  const w = n + 1;
  for (let i = m - 1; i >= 0; i--) {
    for (let j = n - 1; j >= 0; j--) {
      dp[i * w + j] = a[i] === b[j] ? dp[(i + 1) * w + (j + 1)]! + 1 : Math.max(dp[(i + 1) * w + j]!, dp[i * w + (j + 1)]!);
    }
  }
  const pairs: Array<[number, number]> = [];
  let i = 0;
  let j = 0;
  while (i < m && j < n) {
    if (a[i] === b[j]) {
      pairs.push([i, j]);
      i++;
      j++;
    } else if (dp[(i + 1) * w + j]! >= dp[i * w + (j + 1)]!) {
      i++;
    } else {
      j++;
    }
  }
  return pairs;
}
