import { isUtf8 } from 'node:buffer';
import { closeSync, existsSync, lstatSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ownRegions } from '../build/from-records.js';
import { renderUnit } from '../build/render.js';
import type { Origin, Problem } from '../problems.js';
import { parseTarget, type PassedUnit } from '../unit/contract.js';
import {
  extractCodeSpans,
  findSection,
  locateCodeBlocks,
  locateLists,
  locateTables,
  parseSections,
  splitTableCells,
  type LocatedTable,
  type MarkdownSection,
} from '../units/sections.js';
import { parseTargets, type BlockMarker, type InlineSlot, type TargetDocument } from '../units/targets.js';
import type { FileProof, UnitProof } from './layer.js';
import { collectRegions, type Regions } from './regions.js';

const FORBIDDEN_INLINE = /<!--\s*(?:\/?su\b|skillunit:)/;

function compareItems(expected: readonly string[], actual: readonly string[], ordered: boolean): string | undefined {
  if (ordered) {
    if (actual.length === expected.length && actual.every((v, i) => v === expected[i])) return undefined;
  }
  const expSet = new Set(expected);
  const actSet = new Set(actual);
  const missing = [...new Set(expected.filter((x) => !actSet.has(x)))];
  const extra = [...new Set(actual.filter((x) => !expSet.has(x)))];
  const parts: string[] = [];
  if (missing.length) parts.push(`missing: ${missing.join(', ')}`);
  if (extra.length) parts.push(`extra: ${extra.join(', ')}`);
  if (parts.length) return parts.join('; ');

  if (ordered) {
    return `order differs (expected ${expected.join(', ')}; got ${actual.join(', ')})`;
  }
  const expCounts = new Map<string, number>();
  for (const x of expected) expCounts.set(x, (expCounts.get(x) ?? 0) + 1);
  const actCounts = new Map<string, number>();
  for (const x of actual) actCounts.set(x, (actCounts.get(x) ?? 0) + 1);
  const dupes = [...actCounts.entries()].filter(([k, n]) => n > (expCounts.get(k) ?? 0)).map(([k]) => k);
  if (dupes.length) return `duplicate in Markdown: ${dupes.join(', ')}`;
  return undefined;
}

type TableAlign = 'none' | 'left' | 'right' | 'center';

function normalizeTableCell(text: string): string {
  return text.replace(/\\\|/g, '|').trim();
}

function escapeTableCell(text: string): string {
  return text.replace(/(?<!\\)\|/g, '\\|');
}

function parseTableAlign(delimText: string): TableAlign {
  const left = delimText.startsWith(':');
  const right = delimText.endsWith(':');
  if (left && right) return 'center';
  if (right) return 'right';
  if (left) return 'left';
  return 'none';
}

function formatTableDelimiter(width: number, align: TableAlign): string {
  const w = Math.max(3, width);
  if (align === 'center') return `:${'-'.repeat(Math.max(1, w - 2))}:`;
  if (align === 'right') return `${'-'.repeat(Math.max(2, w - 1))}:`;
  if (align === 'left') return `:${'-'.repeat(Math.max(2, w - 1))}`;
  return '-'.repeat(w);
}

function padTableCell(text: string, width: number, align: TableAlign): string {
  if (text.length >= width) return text;
  const pad = width - text.length;
  if (align === 'right') return ' '.repeat(pad) + text;
  if (align === 'center') {
    const left = Math.floor(pad / 2);
    return ' '.repeat(left) + text + ' '.repeat(pad - left);
  }
  return text + ' '.repeat(pad);
}

function isPaddedTableColumn(
  lines: readonly string[],
  table: LocatedTable,
  col: number,
  headerCells: ReadonlyArray<{ text: string; start: number; end: number }>,
  delimCells: ReadonlyArray<{ text: string; start: number; end: number }>,
): boolean {
  const hc = headerCells[col];
  const dc = delimCells[col];
  if (!hc || !dc) return false;
  const rawDelim = lines[table.delimiterLine]!.slice(dc.start, dc.end);
  if (!rawDelim.startsWith(' ') || !rawDelim.endsWith(' ')) return false;
  const width = dc.end - dc.start;
  if (hc.end - hc.start !== width) return false;
  if (!table.rows.every((r) => r.cells[col] !== undefined && r.cells[col]!.end - r.cells[col]!.start === width)) return false;
  const headerRawTrimmed = lines[table.headerLine]!.slice(hc.start, hc.end).trim();
  return (
    dc.text.length > 3 ||
    hc.end - hc.start > headerRawTrimmed.length + 2 ||
    table.rows.some((r) => {
      const c = r.cells[col]!;
      const rawTrimmed = lines[r.line]!.slice(c.start, c.end).trim();
      return c.end - c.start > rawTrimmed.length + 2;
    })
  );
}

function resolveTableColumn(table: LocatedTable, column: string | number, slug: string): number {
  if (typeof column === 'number') {
    if (!Number.isInteger(column) || column < 0 || column >= table.headers.length) {
      throw new Error(`table column index ${column} out of range under #${slug} (columns: ${table.headers.join(', ')})`);
    }
    return column;
  }
  const wanted = column.trim().toLowerCase();
  const idx = table.headers.findIndex((h) => h.toLowerCase() === wanted);
  if (idx < 0) {
    throw new Error(`table column "${column}" not found under #${slug} (available: ${table.headers.join(', ')})`);
  }
  return idx;
}

function matchTableRowKey(cellText: string, values: Record<string, string>): string | undefined {
  const raw = cellText.trim();
  if (Object.prototype.hasOwnProperty.call(values, raw)) return raw;
  const spans = extractCodeSpans(raw).map((s) => s.trim()).filter(Boolean);
  if (spans.length === 1 && Object.prototype.hasOwnProperty.call(values, spans[0]!)) return spans[0]!;
  return undefined;
}

interface RangeReplacement {
  id: string;
  /** First zero-based line replaced. */
  start: number;
  /** Exclusive zero-based end line replaced. */
  end: number;
  /** New content for lines `[start, end)`. */
  text: string;
}

interface SpanEdit {
  id: string;
  start: number;
  end: number;
  replacement: string;
}

/** Stage all replacements for a document before writing. Manual lines never pass through a formatter. */
export function proveTarget(doc: TargetDocument, root: string, regions: Regions, fromSkill: (path: string) => string, write: boolean, held: boolean) {
  const { file, lines, markers, sectionTargets } = doc;
  const problems: Problem[] = [...doc.problems];
  const differences: Problem[] = [];
  const units: UnitProof[] = [];
  const origins = new Map<number, Origin>();
  let markerLocations = markers;
  let sectionLocations = new Map<string, MarkdownSection>(sectionTargets);

  for (const u of doc.units) {
    const test = { file: fromSkill(u.abs), line: u.line };
    const marker = markers.find((m) => m.id === u.id);
    const section = sectionTargets.get(u.id);
    const line = marker ? marker.start + 1 : section ? section.headingLine + 1 : 1;
    const base = { id: u.id, file, line, test };
    if (u.status === 'failed') {
      units.push({ ...base, kind: null, state: 'failed', from: 'test', error: u.error });
      problems.push({ ...test, unit: u.id, message: `the test of ${u.id} failed: ${u.error}`, severity: 'error' });
    } else {
      units.push({ ...base, kind: u.kind, state: 'passed', from: u.body === false ? 'declared' : 'test' });
    }
  }

  const nextLines = [...lines];
  const output: string[] = [];

  if (!problems.length) {
    // 1. Validate & stage inline slots (grouped per line, edited right-to-left so offsets stay exact).
    const inlineByLine = new Map<number, Array<{ slot: InlineSlot; replacement: string }>>();
    for (const marker of markers) {
      if (marker.kind !== 'inline') continue;
      const u = doc.units.find((x) => x.id === marker.id)!;
      if (u.status !== 'passed') continue;
      const origin: Origin = { kind: 'test', file: fromSkill(u.abs), line: u.line, unit: marker.id };
      if (u.items !== undefined) {
        problems.push({ file, line: marker.start + 1, unit: marker.id, severity: 'error', origin, message: `inline slot ${marker.id} takes u.value(), not u.items()` });
        continue;
      }
      if (u.kind !== 'fact' || u.value === undefined || u.examples.length > 0) {
        problems.push({ file, line: marker.start + 1, unit: marker.id, severity: 'error', origin, message: `inline slot ${marker.id} requires a single-line fact value (via u.value(...) or spec.value)` });
        continue;
      }
      if (/[\r\n]/.test(u.value)) {
        problems.push({ file, line: marker.start + 1, unit: marker.id, severity: 'error', origin, message: `inline slot ${marker.id} must be single-line; got a line break in value` });
        continue;
      }
      if (FORBIDDEN_INLINE.test(u.value)) {
        problems.push({ file, line: marker.start + 1, unit: marker.id, severity: 'error', origin, message: `inline slot ${marker.id} value cannot contain SkillUnit markers` });
        continue;
      }
      if (marker.value !== u.value) {
        differences.push({
          file,
          line: marker.start + 1,
          unit: marker.id,
          severity: 'error',
          origin,
          message: `slot ${marker.id} differs from its test. Run \`skillunit proof --write\` to update it.`,
          lines: { build: u.value, skill: marker.value },
        });
        const list = inlineByLine.get(marker.start) ?? [];
        list.push({ slot: marker, replacement: u.value });
        inlineByLine.set(marker.start, list);
      }
    }
    for (const [lineIdx, edits] of inlineByLine) {
      let line = nextLines[lineIdx]!;
      for (const { slot, replacement } of [...edits].sort((a, b) => b.slot.valueStart - a.slot.valueStart)) {
        line = line.slice(0, slot.valueStart) + replacement + line.slice(slot.valueEnd);
      }
      nextLines[lineIdx] = line;
    }

    // 2. Validate table column slots & list slots (human prose in other columns/descriptions is never overwritten).
    for (const marker of markers) {
      if (marker.kind !== 'column' && marker.kind !== 'list') continue;
      const u = doc.units.find((x) => x.id === marker.id)!;
      if (u.status !== 'passed') continue;
      const origin: Origin = { kind: 'test', file: fromSkill(u.abs), line: u.line, unit: marker.id };
      const label = marker.kind === 'column' ? `table column "${marker.header}" (${marker.id})` : `list (${marker.id})`;
      if (u.items === undefined) {
        problems.push({ file, line: marker.start + 1, unit: marker.id, severity: 'error', origin, message: `${label} requires u.items([...])` });
        continue;
      }
      const mismatch = compareItems(u.items, marker.items, u.ordered === true);
      if (mismatch) {
        problems.push({ file, line: marker.start + 1, unit: marker.id, severity: 'error', origin, message: `${label} differs from its test: ${mismatch}` });
      }
    }

    // 3. Collect all line-range replacements (block markers, heading sections, structured syncs) and in-place inline/cell span edits.
    const replacements: RangeReplacement[] = [];
    const spanEditsByLine = new Map<number, SpanEdit[]>();

    const blocks = markers.filter((m): m is BlockMarker => m.kind === 'block');
    for (const { id, start, end } of blocks) {
      const u = doc.units.find((x) => x.id === id)!;
      if (u.status !== 'passed') continue;
      const origin: Origin = { kind: 'test', file: fromSkill(u.abs), line: u.line, unit: id };
      if (u.items !== undefined) {
        problems.push({
          file,
          line: start + 1,
          unit: id,
          severity: 'error',
          origin,
          message: `unit ${id} uses u.items(), which targets a table column (| Col <!-- su:${id} --> |) or list (<!-- su:${id} -->), not a block`,
        });
        continue;
      }
      const rendered = renderUnit(u, ownRegions(regions.regions, id), (r) => r.file);
      for (const p of rendered.problems) problems.push({ ...p, file: fromSkill(p.file), severity: 'error', unit: id });
      const eol = nextLines[start]!.endsWith('\r\n') ? '\r\n' : '\n';
      const old = nextLines.slice(start + 1, end);
      const textLines = rendered.lines.map((l) => l.text + eol);
      if (old.join('') !== textLines.join('')) {
        let i = 0;
        while (i < old.length && old[i] === textLines[i]) i++;
        differences.push({
          file,
          line: start + 2 + i,
          unit: id,
          severity: 'error',
          origin,
          message: `block ${id} differs from its test. Run \`skillunit proof --write\` to update it.`,
          lines: { build: rendered.lines[i]?.text ?? null, skill: old[i]?.replace(/\r?\n$/, '') ?? null },
        });
      }
      replacements.push({ id, start: start + 1, end, text: textLines.join('') });
    }

    // 4. Validate #heading section targets (verified via u.section, structured sync ops, or write-always whole section).
    for (const [id, section] of sectionTargets) {
      const u = doc.units.find((x) => x.id === id)!;
      if (u.status !== 'passed') continue;
      const origin: Origin = { kind: 'test', file: fromSkill(u.abs), line: u.line, unit: id };
      const old = nextLines.slice(section.start, section.end);

      if (u.verified === true) {
        if (!old.join('').trim()) {
          problems.push({
            file,
            line: section.headingLine + 1,
            unit: id,
            severity: 'error',
            origin,
            message: `section #${section.slug} is empty: add the Markdown content this test verifies`,
          });
        }
        continue;
      }

      if (u.sync && u.sync.length > 0) {
        const sectionCodeBlocks = locateCodeBlocks(section, nextLines);
        const sectionTables = locateTables(section, nextLines);
        const sectionLists = locateLists(section, nextLines);

        for (const op of u.sync) {
          if (op.kind === 'code-block') {
            const matching = sectionCodeBlocks.filter((b) => b.lang === op.lang);
            const block = matching[op.index];
            if (!block) {
              const label = op.lang || 'untagged';
              problems.push({
                file,
                line: section.headingLine + 1,
                unit: id,
                severity: 'error',
                origin,
                message: `code block #${op.index} (${label}) not found under #${section.slug} (found ${matching.length})`,
              });
              continue;
            }
            if (block.code !== op.code) {
              const eol = nextLines[block.openLine]!.endsWith('\r\n') ? '\r\n' : '\n';
              const oldBodyLines = block.code === '' ? [] : block.code.split('\n');
              const newBodyLines = op.code === '' ? [] : op.code.split('\n');
              let i = 0;
              while (i < oldBodyLines.length && i < newBodyLines.length && oldBodyLines[i] === newBodyLines[i]) i++;
              differences.push({
                file,
                line: block.openLine + 2 + i,
                unit: id,
                severity: 'error',
                origin,
                message: `code block #${op.index} (${op.lang || 'plain'}) in #${section.slug} differs from its test. Run \`skillunit proof --write\` to update it.`,
                lines: { build: newBodyLines[i] ?? null, skill: oldBodyLines[i] ?? null },
              });
              const text = newBodyLines.map((l) => l + eol).join('');
              replacements.push({ id, start: block.openLine + 1, end: block.closeLine, text });
            }
            continue;
          }

          if (op.kind === 'region') {
            const region = regions.regions.get(op.region);
            if (!region) {
              problems.push({
                file,
                line: section.headingLine + 1,
                unit: id,
                severity: 'error',
                origin,
                message: `region \`skill:${op.region}\` not found in ${fromSkill(u.abs)} — wrap the example in \`#region skill:${op.region}\` ... \`#endregion\``,
              });
              continue;
            }
            const matching = op.lang !== undefined ? sectionCodeBlocks.filter((b) => b.lang === op.lang) : sectionCodeBlocks;
            const block = matching[op.index];
            if (!block) {
              const label = op.lang !== undefined ? (op.lang || 'untagged') : 'any language';
              problems.push({
                file,
                line: section.headingLine + 1,
                unit: id,
                severity: 'error',
                origin,
                message: `code block #${op.index} (${label}) not found under #${section.slug} (found ${matching.length})`,
              });
              continue;
            }
            if (block.code !== region.code) {
              const eol = nextLines[block.openLine]!.endsWith('\r\n') ? '\r\n' : '\n';
              const oldBodyLines = block.code === '' ? [] : block.code.split('\n');
              const newBodyLines = region.code === '' ? [] : region.code.split('\n');
              let i = 0;
              while (i < oldBodyLines.length && i < newBodyLines.length && oldBodyLines[i] === newBodyLines[i]) i++;
              differences.push({
                file,
                line: block.openLine + 2 + i,
                unit: id,
                severity: 'error',
                origin,
                message: `code block #${op.index} (${block.lang || 'plain'}) in #${section.slug} differs from region \`skill:${op.region}\`. Run \`skillunit proof --write\` to update it.`,
                lines: { build: newBodyLines[i] ?? null, skill: oldBodyLines[i] ?? null },
              });
              const text = newBodyLines.map((l) => l + eol).join('');
              replacements.push({ id, start: block.openLine + 1, end: block.closeLine, text });
            }
            continue;
          }

          if (op.kind === 'match') {
            let re: RegExp;
            try {
              re = new RegExp(op.pattern, (op.flags ?? '') + 'g');
            } catch (e) {
              problems.push({
                file,
                line: section.headingLine + 1,
                unit: id,
                severity: 'error',
                origin,
                message: `invalid syncMatch pattern /${op.pattern}/${op.flags ?? ''}: ${(e as Error).message}`,
              });
              continue;
            }
            const found: Array<{ line: number; start: number; end: number; matched: string }> = [];
            let emptyMatch = false;
            for (let lineIdx = section.start; lineIdx < section.end; lineIdx++) {
              const rawLine = nextLines[lineIdx]!.replace(/\r?\n$/, '');
              re.lastIndex = 0;
              let m: RegExpExecArray | null;
              while ((m = re.exec(rawLine)) !== null) {
                if (m[0].length === 0) {
                  emptyMatch = true;
                  break;
                }
                found.push({ line: lineIdx, start: m.index, end: m.index + m[0].length, matched: m[0] });
              }
              if (emptyMatch) break;
            }
            const label = `/${op.pattern}/${op.flags ?? ''}`;
            if (emptyMatch) {
              problems.push({
                file,
                line: section.headingLine + 1,
                unit: id,
                severity: 'error',
                origin,
                message: `syncMatch pattern ${label} matched an empty string under #${section.slug}`,
              });
              continue;
            }
            if (!found.length) {
              problems.push({
                file,
                line: section.headingLine + 1,
                unit: id,
                severity: 'error',
                origin,
                message: `syncMatch pattern ${label} matched nothing under #${section.slug}`,
              });
              continue;
            }
            if (found.length > 1 && !op.all) {
              problems.push({
                file,
                line: found[0]!.line + 1,
                unit: id,
                severity: 'error',
                origin,
                message: `syncMatch pattern ${label} matched ${found.length} times under #${section.slug}; narrow the pattern, target a subheading, or pass \`{ all: true }\``,
              });
              continue;
            }
            for (const hit of found) {
              if (hit.matched !== op.replacement) {
                differences.push({
                  file,
                  line: hit.line + 1,
                  unit: id,
                  severity: 'error',
                  origin,
                  message: `text matching ${label} in #${section.slug} differs from its test. Run \`skillunit proof --write\` to update it.`,
                  lines: { build: op.replacement, skill: hit.matched },
                });
                const list = spanEditsByLine.get(hit.line) ?? [];
                list.push({ id, start: hit.start, end: hit.end, replacement: op.replacement });
                spanEditsByLine.set(hit.line, list);
              }
            }
            continue;
          }

          if (op.kind === 'table') {
            const table = sectionTables[op.index];
            if (!table) {
              problems.push({
                file,
                line: section.headingLine + 1,
                unit: id,
                severity: 'error',
                origin,
                message: `table #${op.index} not found under #${section.slug} (found ${sectionTables.length})`,
              });
              continue;
            }
            const headersSame =
              table.headers.length === op.headers.length && table.headers.every((h, i) => h === normalizeTableCell(op.headers[i]!));
            const rowsSame =
              table.rows.length === op.rows.length &&
              table.rows.every(
                (r, ri) =>
                  r.cells.length === op.rows[ri]!.length &&
                  r.cells.every((c, ci) => c.text === normalizeTableCell(op.rows[ri]![ci]!)),
              );
            if (!headersSame || !rowsSame) {
              const eol = nextLines[table.headerLine]!.endsWith('\r\n') ? '\r\n' : '\n';
              const escapedHeaders = op.headers.map(escapeTableCell);
              const escapedRows = op.rows.map((r) => r.map(escapeTableCell));
              const headerCells = splitTableCells(nextLines[table.headerLine]!);
              const delimCells = splitTableCells(nextLines[table.delimiterLine]!);
              const padded =
                delimCells.length > 0 &&
                delimCells.every((dc, c) => {
                  const hc = headerCells[c];
                  if (!hc) return false;
                  const rawDelim = nextLines[table.delimiterLine]!.slice(dc.start, dc.end);
                  const w = dc.end - dc.start;
                  return (
                    rawDelim.startsWith(' ') &&
                    rawDelim.endsWith(' ') &&
                    hc.end - hc.start === w &&
                    table.rows.every((r) => r.cells[c] !== undefined && r.cells[c]!.end - r.cells[c]!.start === w)
                  );
                }) &&
                delimCells.some((_, c) => isPaddedTableColumn(nextLines, table, c, headerCells, delimCells));
              let headerLine: string;
              let delimLine: string;
              let rowLines: string[];
              if (padded) {
                const aligns = escapedHeaders.map((_, c) => (delimCells[c] ? parseTableAlign(delimCells[c]!.text) : 'none'));
                const widths = escapedHeaders.map((h, c) => Math.max(3, h.length, ...escapedRows.map((r) => r[c]!.length)));
                headerLine = `| ${escapedHeaders.map((h, c) => padTableCell(h, widths[c]!, aligns[c]!)).join(' | ')} |${eol}`;
                delimLine = `| ${widths.map((w, c) => formatTableDelimiter(w, aligns[c]!)).join(' | ')} |${eol}`;
                rowLines = escapedRows.map((r) => `| ${r.map((cell, c) => padTableCell(cell, widths[c]!, aligns[c]!)).join(' | ')} |${eol}`);
              } else {
                delimLine =
                  table.headers.length === escapedHeaders.length
                    ? nextLines[table.delimiterLine]!
                    : `| ${escapedHeaders.map(() => '---').join(' | ')} |${eol}`;
                headerLine = `| ${escapedHeaders.join(' | ')} |${eol}`;
                rowLines = escapedRows.map((r) => `| ${r.join(' | ')} |${eol}`);
              }
              const rendered = [headerLine, delimLine, ...rowLines];
              let diffLine = table.headerLine + 1;
              let buildSample: string | null = headerLine.replace(/\r?\n$/, '');
              let skillSample: string | null = nextLines[table.headerLine]!.replace(/\r?\n$/, '');
              if (headersSame) {
                let ri = 0;
                while (
                  ri < table.rows.length &&
                  ri < op.rows.length &&
                  table.rows[ri]!.cells.length === op.rows[ri]!.length &&
                  table.rows[ri]!.cells.every((c, ci) => c.text === normalizeTableCell(op.rows[ri]![ci]!))
                ) {
                  ri++;
                }
                diffLine = table.delimiterLine + 2 + ri;
                buildSample = rowLines[ri]?.replace(/\r?\n$/, '') ?? null;
                skillSample = ri < table.rows.length ? nextLines[table.rows[ri]!.line]!.replace(/\r?\n$/, '') : null;
              }
              differences.push({
                file,
                line: diffLine,
                unit: id,
                severity: 'error',
                origin,
                message: `table #${op.index} in #${section.slug} differs from its test. Run \`skillunit proof --write\` to update it.`,
                lines: { build: buildSample, skill: skillSample },
              });
              replacements.push({ id, start: table.headerLine, end: table.endLine, text: rendered.join('') });
            }
            continue;
          }

          if (op.kind === 'table-column') {
            const table = sectionTables[op.index];
            if (!table) {
              problems.push({
                file,
                line: section.headingLine + 1,
                unit: id,
                severity: 'error',
                origin,
                message: `table #${op.index} not found under #${section.slug} (found ${sectionTables.length})`,
              });
              continue;
            }
            let keyCol: number;
            let targetCol: number;
            try {
              keyCol = resolveTableColumn(table, op.keyColumn, section.slug);
              targetCol = resolveTableColumn(table, op.column, section.slug);
            } catch (e) {
              problems.push({ file, line: table.headerLine + 1, unit: id, severity: 'error', origin, message: (e as Error).message });
              continue;
            }
            const matchedKeys = new Set<string>();
            const changedByLine = new Map<number, string>();
            const changedRows: Array<{ row: LocatedTable['rows'][number]; targetCell: { text: string; start: number; end: number }; desired: string }> = [];
            for (const row of table.rows) {
              const keyCell = row.cells[keyCol];
              const targetCell = row.cells[targetCol];
              if (!keyCell || !targetCell) continue;
              const matchedKey = matchTableRowKey(keyCell.text, op.values);
              if (matchedKey === undefined) continue;
              matchedKeys.add(matchedKey);
              const desiredRaw = op.values[matchedKey]!;
              const desiredNormalized = normalizeTableCell(desiredRaw);
              if (targetCell.text !== desiredNormalized) {
                const desiredEscaped = escapeTableCell(desiredRaw);
                differences.push({
                  file,
                  line: row.line + 1,
                  unit: id,
                  severity: 'error',
                  origin,
                  message: `table column "${table.headers[targetCol]}" for "${matchedKey}" in #${section.slug} differs from its test. Run \`skillunit proof --write\` to update it.`,
                  lines: { build: desiredNormalized, skill: targetCell.text },
                });
                changedByLine.set(row.line, desiredEscaped);
                changedRows.push({ row, targetCell, desired: desiredEscaped });
              }
            }
            if (changedRows.length) {
              const headerCells = splitTableCells(nextLines[table.headerLine]!);
              const delimCells = splitTableCells(nextLines[table.delimiterLine]!);
              const headerCell = headerCells[targetCol];
              const delimCell = delimCells[targetCol];
              const delimRaw = delimCell ? nextLines[table.delimiterLine]!.slice(delimCell.start, delimCell.end) : '';
              const hasDelimPadding = delimRaw.startsWith(' ') && delimRaw.endsWith(' ');
              const delimRawLen = delimCell ? delimCell.end - delimCell.start : 0;
              const align = delimCell ? parseTableAlign(delimCell.text) : 'none';
              const pushSpan = (lineIdx: number, start: number, end: number, replacement: string) => {
                const list = spanEditsByLine.get(lineIdx) ?? [];
                list.push({ id, start, end, replacement });
                spanEditsByLine.set(lineIdx, list);
              };

              if (isPaddedTableColumn(nextLines, table, targetCol, headerCells, delimCells) && headerCell && delimCell) {
                const headerTrimmed = nextLines[table.headerLine]!.slice(headerCell.start, headerCell.end).trim();
                const rowTextFor = (r: LocatedTable['rows'][number]) =>
                  changedByLine.get(r.line) ?? nextLines[r.line]!.slice(r.cells[targetCol]!.start, r.cells[targetCol]!.end).trim();
                const newInnerWidth = Math.max(3, headerTrimmed.length, ...table.rows.map((r) => rowTextFor(r).length));
                if (newInnerWidth === delimRawLen - 2) {
                  for (const { row, targetCell, desired } of changedRows) {
                    pushSpan(row.line, targetCell.start, targetCell.end, ` ${padTableCell(desired, newInnerWidth, align)} `);
                  }
                } else {
                  pushSpan(table.headerLine, headerCell.start, headerCell.end, ` ${padTableCell(headerTrimmed, newInnerWidth, align)} `);
                  pushSpan(table.delimiterLine, delimCell.start, delimCell.end, ` ${formatTableDelimiter(newInnerWidth, align)} `);
                  for (const row of table.rows) {
                    const cell = row.cells[targetCol]!;
                    pushSpan(row.line, cell.start, cell.end, ` ${padTableCell(rowTextFor(row), newInnerWidth, align)} `);
                  }
                }
              } else {
                for (const { row, targetCell, desired } of changedRows) {
                  const rawCell = nextLines[row.line]!.slice(targetCell.start, targetCell.end);
                  let formatted: string;
                  if (hasDelimPadding && targetCell.end - targetCell.start === delimRawLen && desired.length <= delimRawLen - 2) {
                    formatted = ` ${padTableCell(desired, delimRawLen - 2, align)} `;
                  } else {
                    const lead = /^[ \t]*/.exec(rawCell)?.[0] ?? ' ';
                    const trail = /[ \t]*$/.exec(rawCell)?.[0] ?? ' ';
                    formatted = `${lead.length > 1 ? ' ' : lead || ' '}${desired}${trail.length > 1 ? ' ' : trail || ' '}`;
                  }
                  pushSpan(row.line, targetCell.start, targetCell.end, formatted);
                }
              }
            }
            const missingKeys = Object.keys(op.values).filter((k) => !matchedKeys.has(k));
            if (missingKeys.length) {
              problems.push({
                file,
                line: table.headerLine + 1,
                unit: id,
                severity: 'error',
                origin,
                message: `table #${op.index} column "${table.headers[keyCol]}" in #${section.slug} has no row for key: ${missingKeys.join(', ')}`,
              });
            }
            continue;
          }

          if (op.kind === 'list') {
            const list = sectionLists[op.index];
            if (!list) {
              problems.push({
                file,
                line: section.headingLine + 1,
                unit: id,
                severity: 'error',
                origin,
                message: `list #${op.index} not found under #${section.slug} (found ${sectionLists.length})`,
              });
              continue;
            }
            const actualItems = list.items.map((item) => item.text);
            const same = actualItems.length === op.items.length && actualItems.every((v, i) => v === op.items[i]);
            if (!same) {
              const eol = nextLines[list.startLine]!.endsWith('\r\n') ? '\r\n' : '\n';
              const renderedLines = op.items.map((item, i) =>
                list.ordered ? `${list.indent}${list.startNumber + i}${list.delimiter} ${item}${eol}` : `${list.indent}${list.delimiter} ${item}${eol}`,
              );
              let i = 0;
              while (i < actualItems.length && i < op.items.length && actualItems[i] === op.items[i]) i++;
              differences.push({
                file,
                line: (list.items[i]?.startLine ?? list.endLine - 1) + 1,
                unit: id,
                severity: 'error',
                origin,
                message: `list #${op.index} in #${section.slug} differs from its test. Run \`skillunit proof --write\` to update it.`,
                lines: { build: op.items[i] ?? null, skill: actualItems[i] ?? null },
              });
              replacements.push({ id, start: list.startLine, end: list.endLine, text: renderedLines.join('') });
            }
          }
        }
        continue;
      }

      // Write-always #heading section: body under the heading is owned by the test.
      if (markers.some((m) => m.start >= section.start && m.start < section.end)) {
        problems.push({
          file,
          line: section.headingLine + 1,
          unit: id,
          severity: 'error',
          origin,
          message: `write-always heading target #${section.slug} cannot contain inline or block markers`,
        });
        continue;
      }
      const rendered = renderUnit(u, ownRegions(regions.regions, id), (r) => r.file);
      for (const p of rendered.problems) problems.push({ ...p, file: fromSkill(p.file), severity: 'error', unit: id });
      const eol = nextLines[section.headingLine]!.endsWith('\r\n') ? '\r\n' : '\n';
      const expectedLines = [eol, ...rendered.lines.map((l) => l.text + eol), ...(section.end < nextLines.length ? [eol] : [])];
      if (old.join('') !== expectedLines.join('')) {
        let i = 0;
        while (i < old.length && old[i] === expectedLines[i]) i++;
        differences.push({
          file,
          line: section.start + 1 + i,
          unit: id,
          severity: 'error',
          origin,
          message: `section #${section.slug} differs from its test. Run \`skillunit proof --write\` to update it.`,
          lines: { build: expectedLines[i]?.replace(/\r?\n$/, '') ?? null, skill: old[i]?.replace(/\r?\n$/, '') ?? null },
        });
      }
      replacements.push({ id, start: section.start, end: section.end, text: expectedLines.join('') });
    }

    // 5. Reject overlapping inline/cell span edits or range replacements, then apply them.
    for (const [lineIdx, edits] of spanEditsByLine) {
      const ordered = [...edits].sort((a, b) => a.start - b.start || a.end - b.end);
      for (let i = 1; i < ordered.length; i++) {
        const prev = ordered[i - 1]!;
        const curr = ordered[i]!;
        if (prev.end > curr.start) {
          problems.push({
            file,
            line: lineIdx + 1,
            unit: curr.id,
            severity: 'error',
            message: `overlapping inline writes from ${prev.id} and ${curr.id} on line ${lineIdx + 1}`,
          });
        }
      }
      for (const rep of replacements) {
        if (lineIdx >= rep.start && lineIdx < rep.end) {
          problems.push({
            file,
            line: lineIdx + 1,
            unit: edits[0]!.id,
            severity: 'error',
            message: `overlapping write targets ${rep.id} and ${edits[0]!.id} in ${file}`,
          });
        }
      }
    }

    replacements.sort((a, b) => a.start - b.start || a.end - b.end);
    for (let i = 1; i < replacements.length; i++) {
      const prev = replacements[i - 1]!;
      const curr = replacements[i]!;
      if (prev.end > curr.start) {
        problems.push({
          file,
          line: curr.start + 1,
          unit: curr.id,
          severity: 'error',
          message: `overlapping write targets ${prev.id} and ${curr.id} in ${file}`,
        });
      }
    }

    if (!problems.length) {
      for (const [lineIdx, edits] of spanEditsByLine) {
        let line = nextLines[lineIdx]!;
        for (const edit of [...edits].sort((a, b) => b.start - a.start)) {
          line = line.slice(0, edit.start) + edit.replacement + line.slice(edit.end);
        }
        nextLines[lineIdx] = line;
      }

      let cursor = 0;
      for (const rep of replacements) {
        output.push(nextLines.slice(cursor, rep.start).join(''), rep.text);
        cursor = rep.end;
      }
      output.push(nextLines.slice(cursor).join(''));
    }
  }

  let state: FileProof['state'] = 'same';
  if (problems.length) state = 'broken';
  else if (differences.length) {
    state = 'differs';
    const next = output.join('');
    try {
      const updatedLines = next.split(/(?<=\n)/);
      const updatedMarkers = parseTargets(updatedLines);
      if (updatedMarkers.length !== markers.length || updatedMarkers.some((m, i) => m.id !== markers[i]!.id || m.kind !== markers[i]!.kind)) {
        throw new Error('generated Markdown changes the markers');
      }
      const updatedSections = parseSections(updatedLines);
      const nextSectionMap = new Map<string, MarkdownSection>();
      for (const id of sectionTargets.keys()) {
        const u = doc.units.find((x) => x.id === id)!;
        const heading = parseTarget(u.target!).heading!;
        nextSectionMap.set(id, findSection(updatedSections, heading, file));
      }
      if (write && !held) {
        writeFileSync(join(root, file), next);
        state = 'written';
        markerLocations = updatedMarkers;
        sectionLocations = nextSectionMap;
      } else problems.push(...differences);
    } catch (e) {
      state = 'broken';
      problems.push({ file, line: 1, severity: 'error', message: `cannot update ${file}: ${(e as Error).message}` });
    }
  }

  for (const { id, start, end } of markerLocations) {
    const unit = units.find((u) => u.id === id);
    if (!unit) continue;
    unit.line = start + 1;
    const origin: Origin = { ...unit.test, kind: 'test', unit: id };
    for (let i = start; i <= end; i++) origins.set(i + 1, origin);
  }
  for (const [id, section] of sectionLocations) {
    const unit = units.find((u) => u.id === id);
    if (!unit) continue;
    unit.line = section.headingLine + 1;
    const origin: Origin = { ...unit.test, kind: 'test', unit: id };
    for (let i = section.headingLine; i < section.end; i++) origins.set(i + 1, origin);
  }
  return { file: { file, state }, units, problems, origins };
}

const SLEEP_BUF = new Int32Array(new SharedArrayBuffer(4));

/** Cross-process lockfile guard so parallel test workers cannot clobber the same Markdown file on write. */
function withFileLock<T>(targetFile: string, fn: () => T): T {
  const lockPath = `${targetFile}.skillunit.lock`;
  const deadline = Date.now() + 5_000;
  let acquired = false;
  while (Date.now() < deadline) {
    try {
      const fd = openSync(lockPath, 'wx');
      closeSync(fd);
      acquired = true;
      break;
    } catch (e) {
      if ((e as NodeJS.ErrnoException).code !== 'EEXIST') throw e;
      try {
        if (Date.now() - statSync(lockPath).mtimeMs > 10_000) {
          unlinkSync(lockPath);
          continue;
        }
      } catch {
        continue;
      }
      Atomics.wait(SLEEP_BUF, 0, 0, 10);
    }
  }
  if (!acquired) throw new Error(`timed out waiting for write lock on ${targetFile}`);
  try {
    return fn();
  } finally {
    try {
      unlinkSync(lockPath);
    } catch {
      // Lock already removed.
    }
  }
}

function detectUpdateHint(root: string, fallback?: string): string {
  const envHint = process.env.SKILLUNIT_UPDATE_HINT?.trim();
  if (envHint) return `Run \`${envHint}\` to update it.`;
  const pkgPath = join(root, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const pkg = JSON.parse(readFileSync(pkgPath, 'utf8')) as { scripts?: Record<string, string> };
      if (pkg.scripts && typeof pkg.scripts['skill:sync'] === 'string') {
        const cmd = existsSync(join(root, 'pnpm-lock.yaml'))
          ? 'pnpm skill:sync'
          : existsSync(join(root, 'yarn.lock'))
            ? 'yarn skill:sync'
            : existsSync(join(root, 'bun.lock')) || existsSync(join(root, 'bun.lockb'))
              ? 'bun run skill:sync'
              : 'npm run skill:sync';
        return `Run \`${cmd}\` to update it.`;
      }
    } catch {
      // Ignore malformed package.json and fall back to runner hint.
    }
  }
  return fallback ?? 'Set `SKILLUNIT_WRITE=1` when running your tests to update it.';
}

/**
 * Verifies (and optionally updates in place) a single `target` unit directly inside a test
 * runner (`vitest run` / `vitest run -u`), without requiring `skillunit.yaml` or `skillunit proof`.
 */
export function proveSingleTargetUnit(
  root: string,
  unit: PassedUnit,
  write: boolean,
  options: { hasConfig?: boolean; updateHint?: string } = {},
): { ok: boolean; written: boolean; error?: string } {
  const { file, heading } = parseTarget(unit.target!);
  let full = root;
  for (const part of file.split('/')) {
    full = join(full, part);
    if (lstatSync(full).isSymbolicLink()) return { ok: false, written: false, error: `cannot use target ${file}: target paths cannot contain symbolic links` };
  }
  if (!lstatSync(full).isFile()) return { ok: false, written: false, error: `cannot use target ${file}: expected a Markdown file` };

  const runOnce = (): { ok: boolean; written: boolean; error?: string } => {
    const bytes = readFileSync(full);
    if (!isUtf8(bytes)) return { ok: false, written: false, error: `cannot use target ${file}: expected UTF-8 Markdown` };
    const lines = bytes.toString().split(/(?<=\n)/);

    let markers = [] as ReturnType<typeof parseTargets>;
    let sections = [] as MarkdownSection[];
    const sectionTargets = new Map<string, MarkdownSection>();
    try {
      const allMarkers = parseTargets(lines);
      sections = parseSections(lines);
      if (heading !== undefined) {
        sectionTargets.set(unit.id, findSection(sections, heading, file));
      } else {
        const own = allMarkers.find((m) => m.id === unit.id);
        if (!own) {
          return { ok: false, written: false, error: `missing marker for ${unit.id} in ${file}` };
        }
        markers = [own];
      }
    } catch (e) {
      return { ok: false, written: false, error: (e as Error).message };
    }

    let regions: Regions = { regions: new Map(), problems: [] };
    if (unit.sync?.some((op) => op.kind === 'region')) {
      const testAbs = resolve(unit.file);
      try {
        regions = collectRegions([{ file: testAbs, text: readFileSync(testAbs, 'utf8') }]);
      } catch (e) {
        return { ok: false, written: false, error: `cannot read test file ${unit.file} for u.syncRegion(): ${(e as Error).message}` };
      }
      if (regions.problems.length) {
        return { ok: false, written: false, error: regions.problems.map((p) => `${p.file}:${p.line}: ${p.message}`).join('\n') };
      }
    }

    const readUnit = { ...unit, path: '', abs: unit.file };
    const doc: TargetDocument = { file, units: [readUnit], lines, markers, sections, sectionTargets, problems: [] };
    const res = proveTarget(doc, root, regions, (p) => p, write, false);
    if (!res.problems.length) {
      return { ok: true, written: res.file.state === 'written' };
    }
    const updateHint = detectUpdateHint(root, options.updateHint);
    const formatted = res.problems
      .map((p) => {
        const msg = options.hasConfig ? p.message : p.message.replace('Run `skillunit proof --write` to update it.', updateHint);
        const loc = p.line ? `${p.file}:${p.line}` : p.file;
        if (!p.lines) return `${loc}: ${msg}`;
        return `${loc}: ${msg}\n  Expected: ${p.lines.build ?? '(empty)'}\n  Actual:   ${p.lines.skill ?? '(empty)'}`;
      })
      .join('\n');
    return { ok: false, written: false, error: formatted };
  };

  return write ? withFileLock(full, runOnce) : runOnce();
}
