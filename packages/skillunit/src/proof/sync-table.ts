/**
 * GFM table syncing and Prettier-clean column width/alignment preservation for `#heading` targets.
 */
import { extractCodeSpans, splitTableCells, type LocatedTable, type MarkdownSection } from '../markdown.js';
import type { Origin, Problem } from '../problems.js';
import type { SyncTableColumnOp, SyncTableFullOp } from '../unit/contract.js';
import type { RangeReplacement, SpanEdit } from './planner.js';

type TableAlign = 'none' | 'left' | 'right' | 'center';

export function normalizeTableCell(text: string): string {
  return text.replace(/\\\|/g, '|').trim();
}

export function escapeTableCell(text: string): string {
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

export interface TableSyncSink {
  file: string;
  unitId: string;
  origin: Origin;
  section: MarkdownSection;
  lines: readonly string[];
  tables: readonly LocatedTable[];
  problems: Problem[];
  differences: Problem[];
  replacements: RangeReplacement[];
  spanEditsByLine: Map<number, SpanEdit[]>;
  claimRange(start: number, end: number): void;
  claimSpan(lineIdx: number, start: number, end: number): void;
}

export function planTableSync(op: SyncTableFullOp, sink: TableSyncSink): void {
  const { file, unitId, origin, section, lines, tables } = sink;
  const table = tables[op.index];
  if (!table) {
    sink.problems.push({
      file,
      line: section.headingLine + 1,
      unit: unitId,
      severity: 'error',
      origin,
      message: `table #${op.index} not found under #${section.slug} (found ${tables.length})`,
    });
    return;
  }

  sink.claimRange(table.headerLine, table.endLine);

  const headersSame =
    table.headers.length === op.headers.length && table.headers.every((h, i) => h === normalizeTableCell(op.headers[i]!));
  const rowsSame =
    table.rows.length === op.rows.length &&
    table.rows.every(
      (r, ri) =>
        r.cells.length === op.rows[ri]!.length &&
        r.cells.every((c, ci) => c.text === normalizeTableCell(op.rows[ri]![ci]!)),
    );
  if (headersSame && rowsSame) return;

  const eol = lines[table.headerLine]!.endsWith('\r\n') ? '\r\n' : '\n';
  const escapedHeaders = op.headers.map(escapeTableCell);
  const escapedRows = op.rows.map((r) => r.map(escapeTableCell));
  const headerCells = splitTableCells(lines[table.headerLine]!);
  const delimCells = splitTableCells(lines[table.delimiterLine]!);
  const padded =
    delimCells.length > 0 &&
    delimCells.every((dc, c) => {
      const hc = headerCells[c];
      if (!hc) return false;
      const rawDelim = lines[table.delimiterLine]!.slice(dc.start, dc.end);
      const w = dc.end - dc.start;
      return (
        rawDelim.startsWith(' ') &&
        rawDelim.endsWith(' ') &&
        hc.end - hc.start === w &&
        table.rows.every((r) => r.cells[c] !== undefined && r.cells[c]!.end - r.cells[c]!.start === w)
      );
    }) &&
    delimCells.some((_, c) => isPaddedTableColumn(lines, table, c, headerCells, delimCells));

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
        ? lines[table.delimiterLine]!
        : `| ${escapedHeaders.map(() => '---').join(' | ')} |${eol}`;
    headerLine = `| ${escapedHeaders.join(' | ')} |${eol}`;
    rowLines = escapedRows.map((r) => `| ${r.join(' | ')} |${eol}`);
  }

  const rendered = [headerLine, delimLine, ...rowLines];
  let diffLine = table.headerLine + 1;
  let buildSample: string | null = headerLine.replace(/\r?\n$/, '');
  let skillSample: string | null = lines[table.headerLine]!.replace(/\r?\n$/, '');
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
    skillSample = ri < table.rows.length ? lines[table.rows[ri]!.line]!.replace(/\r?\n$/, '') : null;
  }

  sink.differences.push({
    file,
    line: diffLine,
    unit: unitId,
    severity: 'error',
    origin,
    message: `table #${op.index} in #${section.slug} differs from its test. Run \`skillunit check --write\` to update it.`,
    lines: { build: buildSample, skill: skillSample },
  });
  sink.replacements.push({ id: unitId, origin, start: table.headerLine, end: table.endLine, text: rendered.join('') });
}

export function planTableColumnSync(op: SyncTableColumnOp, sink: TableSyncSink): void {
  const { file, unitId, origin, section, lines, tables } = sink;
  const table = tables[op.index];
  if (!table) {
    sink.problems.push({
      file,
      line: section.headingLine + 1,
      unit: unitId,
      severity: 'error',
      origin,
      message: `table #${op.index} not found under #${section.slug} (found ${tables.length})`,
    });
    return;
  }

  let keyCol: number;
  let targetCol: number;
  try {
    keyCol = resolveTableColumn(table, op.keyColumn, section.slug);
    targetCol = resolveTableColumn(table, op.column, section.slug);
  } catch (e) {
    sink.problems.push({ file, line: table.headerLine + 1, unit: unitId, severity: 'error', origin, message: (e as Error).message });
    return;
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
    sink.claimSpan(row.line, targetCell.start, targetCell.end);
    const desiredRaw = op.values[matchedKey]!;
    const desiredNormalized = normalizeTableCell(desiredRaw);
    if (targetCell.text !== desiredNormalized) {
      const desiredEscaped = escapeTableCell(desiredRaw);
      sink.differences.push({
        file,
        line: row.line + 1,
        unit: unitId,
        severity: 'error',
        origin,
        message: `table column "${table.headers[targetCol]}" for "${matchedKey}" in #${section.slug} differs from its test. Run \`skillunit check --write\` to update it.`,
        lines: { build: desiredNormalized, skill: targetCell.text },
      });
      changedByLine.set(row.line, desiredEscaped);
      changedRows.push({ row, targetCell, desired: desiredEscaped });
    }
  }

  if (changedRows.length) {
    const headerCells = splitTableCells(lines[table.headerLine]!);
    const delimCells = splitTableCells(lines[table.delimiterLine]!);
    const headerCell = headerCells[targetCol];
    const delimCell = delimCells[targetCol];
    const delimRaw = delimCell ? lines[table.delimiterLine]!.slice(delimCell.start, delimCell.end) : '';
    const hasDelimPadding = delimRaw.startsWith(' ') && delimRaw.endsWith(' ');
    const delimRawLen = delimCell ? delimCell.end - delimCell.start : 0;
    const align = delimCell ? parseTableAlign(delimCell.text) : 'none';
    const pushSpan = (lineIdx: number, start: number, end: number, replacement: string) => {
      const list = sink.spanEditsByLine.get(lineIdx) ?? [];
      list.push({ id: unitId, origin, start, end, replacement });
      sink.spanEditsByLine.set(lineIdx, list);
    };

    if (isPaddedTableColumn(lines, table, targetCol, headerCells, delimCells) && headerCell && delimCell) {
      const headerTrimmed = lines[table.headerLine]!.slice(headerCell.start, headerCell.end).trim();
      const rowTextFor = (r: LocatedTable['rows'][number]) =>
        changedByLine.get(r.line) ?? lines[r.line]!.slice(r.cells[targetCol]!.start, r.cells[targetCol]!.end).trim();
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
        const rawCell = lines[row.line]!.slice(targetCell.start, targetCell.end);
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
    sink.problems.push({
      file,
      line: table.headerLine + 1,
      unit: unitId,
      severity: 'error',
      origin,
      message: `table #${op.index} column "${table.headers[keyCol]}" in #${section.slug} has no row for key: ${missingKeys.join(', ')}`,
    });
  }
}
