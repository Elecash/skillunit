/**
 * A unit declared in a test, as the skill holds it: the labelled format the decision model
 * tests read.
 *
 * ```md
 * ### fact: default-timeout
 *
 * When: the user asks how long a request waits by default.
 *
 * Value: 10 seconds (`timeout: 10000`), for every method.
 *
 * Unknown: tinyfetch has no separate connect timeout; say so instead of inventing one.
 * ```
 *
 * Labels go in the order of the code below. The blocks of a rule go under `Right`, those of a fact under
 * its `Value`, those of a decision under the path their region names: the regions first, in the
 * order of the test files, then the blocks of `u.example`.
 */
import { extname } from 'node:path';
import type { Region } from '../proof/regions.js';
import type { PassedUnit, UnitList, UnitTable } from '../unit/contract.js';

/** A line of the rendered unit, and where it comes from: the declaration, or a region. */
export interface RenderedLine {
  text: string;
  /** Absolute path of the test file, and the line, the text comes from. */
  file: string;
  line: number;
}

export interface RenderProblem {
  /** Absolute path. */
  file: string;
  line: number;
  message: string;
}

/** Fence languages by the extension of a test file, where the two differ. */
/** The line above the examples of a rule. */
export const RULE_EXAMPLES = 'Right:';

const LANG_OF: Record<string, string> = { mjs: 'js', cjs: 'js', mts: 'ts', cts: 'ts', py: 'python', rb: 'ruby', rs: 'rust', kt: 'kotlin', sh: 'sh' };

export function fenceLang(file: string): string {
  const ext = extname(file).slice(1).toLowerCase();
  return LANG_OF[ext] ?? (ext || 'text');
}

/** One label paragraph: wrapped lines and runs of spaces become one space. */
const flat = (text: string) => text.replace(/\s+/g, ' ').trim();

/** Matches a Markdown unordered (`-`, `*`, `+`) or ordered (`1.`, `1)`) list item line. */
const LIST_LINE = /^[ \t]*(?:[-*+]|\d+[.)])[ \t]+/;

/** Escapes unescaped pipes inside a GFM table cell. */
const escapeCell = (text: string) => text.replace(/(?<!\\)\|/g, '\\|');

interface Block {
  lang: string;
  code: string;
  title?: string;
  file: string;
  line: number;
}

/**
 * Renders a unit. `regions` are those whose id is the unit's own or starts with it and a dot, in
 * the order to show them. `file` of the record is absolute.
 */
export function renderUnit(record: PassedUnit & { abs: string }, regions: Region[], regionFile: (r: Region) => string): { lines: RenderedLine[]; problems: RenderProblem[] } {
  const partial = record.target !== undefined;
  const lines: RenderedLine[] = [];
  const problems: RenderProblem[] = [];
  const at = (text: string, file = record.abs, line = record.line) => lines.push({ text, file, line });
  const blank = () => at('');
  const label = (name: string, text: string | undefined) => {
    if (text === undefined) return;
    if (lines.length) blank();
    const rawLines = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
    if (partial && (name === 'Value' || name === 'Do')) {
      for (const line of rawLines) at(line);
      return;
    }
    const firstList = rawLines.findIndex((l) => LIST_LINE.test(l));
    if (firstList < 0) {
      at(`${name}: ${flat(text)}`);
      return;
    }
    const intro = rawLines.slice(0, firstList).join(' ').replace(/\s+/g, ' ').trim();
    at(intro ? `${name}: ${intro}` : `${name}:`);
    blank();
    for (const line of rawLines.slice(firstList)) at(line.trimEnd());
  };
  const renderList = (list: UnitList) => {
    if (list.title) {
      if (lines.length) blank();
      at(`**${list.title}**`);
    }
    if (lines.length) blank();
    list.items.forEach((item, i) => {
      at(list.ordered ? `${i + 1}. ${item}` : `- ${item}`);
    });
  };
  const renderTable = (table: UnitTable) => {
    if (table.title) {
      if (lines.length) blank();
      at(`**${table.title}**`);
    }
    if (lines.length) blank();
    at(`| ${table.headers.map(escapeCell).join(' | ')} |`);
    at(`| ${table.headers.map(() => '---').join(' | ')} |`);
    for (const row of table.rows) {
      at(`| ${row.map(escapeCell).join(' | ')} |`);
    }
  };
  const fromRegion = (r: Region): Block => ({ lang: fenceLang(r.file), code: r.code, file: regionFile(r), line: r.line });
  const fence = (b: Block, indent = '') => {
    if (b.title) {
      if (lines.length) blank();
      at(`${indent}**${b.title}**`, b.file, b.line);
    }
    if (lines.length) blank();
    const marker = fenceMarker(b.code);
    at(`${indent}${marker}${b.lang}`, b.file, b.line);
    for (const l of b.code.split('\n')) at(l ? indent + l : '', b.file, b.line);
    at(`${indent}${marker}`, b.file, b.line);
  };

  const own = regions.filter((r) => r.id === record.id || r.id.startsWith(`${record.id}.`));
  const examples: Block[] = record.examples.map((x) => ({
    lang: x.lang,
    code: x.text.replace(/\r\n/g, '\n').replace(/\n+$/, ''),
    ...(x.title !== undefined ? { title: x.title } : {}),
    file: record.abs,
    line: record.line,
  }));

  if (!partial) at(`### ${record.kind}: ${record.id}`);
  label('When', record.when);
  if (record.kind === 'rule') {
    label('Do', record.do);
    label('Even when', record.evenWhen);
    for (const l of record.lists ?? []) renderList(l);
    for (const t of record.tables ?? []) renderTable(t);
    const blocks = [...own.map(fromRegion), ...examples];
    if (blocks.length) {
      if (!partial) {
        blank();
        at(RULE_EXAMPLES);
      }
      for (const b of blocks) fence(b);
    }
  } else if (record.kind === 'fact') {
    label('Value', record.value);
    for (const l of record.lists ?? []) renderList(l);
    for (const t of record.tables ?? []) renderTable(t);
    for (const b of [...own.map(fromRegion), ...examples]) fence(b);
    label('Unknown', record.unknown);
  } else {
    if (lines.length) blank();
    if (!partial) at(record.decide === undefined ? 'Decide:' : `Decide: ${flat(record.decide)}`);
    else if (record.decide) at(flat(record.decide));
    const paths = record.paths ?? [];
    for (const r of own) {
      const path = r.id.slice(record.id.length + 1);
      if (!paths.some((p) => p.path === path)) {
        const names = paths.map((p) => `\`skill:${record.id}.${p.path}\``).join(', ');
        problems.push({ file: regionFile(r), line: r.line, message: `the region \`skill:${r.id}\` names no path of the decision \`${record.id}\`; the example of a path is in the region \`skill:<id>.<path>\` (${names})` });
      }
    }
    paths.forEach((p) => {
      if (lines.length) blank();
      at(`- **${p.path}** — ${flat(p.when)}`);
      for (const r of own.filter((r) => r.id === `${record.id}.${p.path}`)) fence(fromRegion(r), '  ');
    });
    label('Even when', record.evenWhen);
  }
  return { lines, problems };
}

/** A run of backticks longer than any the code starts a line with, and at least three. */
function fenceMarker(code: string): string {
  let n = 3;
  for (const m of code.matchAll(/^\s*(`{3,})/gm)) n = Math.max(n, m[1]!.length + 1);
  return '`'.repeat(n);
}
