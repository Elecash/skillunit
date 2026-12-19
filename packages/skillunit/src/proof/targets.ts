import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ownRegions } from '../build/from-records.js';
import { renderUnit } from '../build/render.js';
import type { Origin, Problem } from '../problems.js';
import { parseTargets, type BlockMarker, type InlineSlot, type TargetDocument } from '../units/targets.js';
import type { FileProof, UnitProof } from './layer.js';
import type { Regions } from './regions.js';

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
  // Check for unexpected duplicates in the Markdown when sets match.
  const expCounts = new Map<string, number>();
  for (const x of expected) expCounts.set(x, (expCounts.get(x) ?? 0) + 1);
  const actCounts = new Map<string, number>();
  for (const x of actual) actCounts.set(x, (actCounts.get(x) ?? 0) + 1);
  const dupes = [...actCounts.entries()].filter(([k, n]) => n > (expCounts.get(k) ?? 0)).map(([k]) => k);
  if (dupes.length) return `duplicate in Markdown: ${dupes.join(', ')}`;
  return undefined;
}

/** Stage all replacements for a document before writing. Manual lines never pass through a formatter. */
export function proveTarget(doc: TargetDocument, root: string, regions: Regions, fromSkill: (path: string) => string, write: boolean, held: boolean) {
  const { file, lines, markers } = doc;
  const problems: Problem[] = [...doc.problems];
  const differences: Problem[] = [];
  const units: UnitProof[] = [];
  const origins = new Map<number, Origin>();
  let locations = markers;

  for (const u of doc.units) {
    const test = { file: fromSkill(u.abs), line: u.line };
    const marker = markers.find((m) => m.id === u.id);
    const base = { id: u.id, file, line: marker ? marker.start + 1 : 1, test };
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
      if (u.check === true || u.kind !== 'fact' || u.value === undefined || u.examples.length > 0) {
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

    // 3. Validate & stage block markers in document order.
    const blocks = markers.filter((m): m is BlockMarker => m.kind === 'block').sort((a, b) => a.start - b.start);
    let cursor = 0;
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
      const old = nextLines.slice(start + 1, end);
      if (u.check === true) {
        if (!old.join('').trim()) {
          problems.push({ file, line: start + 1, unit: id, severity: 'error', origin, message: `block ${id} is empty: add the prose this test verifies inside the block` });
        }
        output.push(nextLines.slice(cursor, end).join(''));
        cursor = end;
        continue;
      }
      const rendered = renderUnit(u, ownRegions(regions.regions, id), (r) => r.file);
      for (const p of rendered.problems) problems.push({ ...p, file: fromSkill(p.file), severity: 'error', unit: id });
      const eol = nextLines[start]!.endsWith('\r\n') ? '\r\n' : '\n';
      const text = rendered.lines.map((l) => l.text + eol);
      if (old.join('') !== text.join('')) {
        let i = 0;
        while (i < old.length && old[i] === text[i]) i++;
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
      output.push(nextLines.slice(cursor, start + 1).join(''), text.join(''));
      cursor = end;
    }
    output.push(nextLines.slice(cursor).join(''));
  }

  let state: FileProof['state'] = 'same';
  if (problems.length) state = 'broken';
  else if (differences.length) {
    state = 'differs';
    const next = output.join('');
    try {
      // A generated marker or an unclosed fence could change which lines we own on the next run.
      const updated = parseTargets(next.split(/(?<=\n)/));
      if (updated.length !== markers.length || updated.some((m, i) => m.id !== markers[i]!.id || m.kind !== markers[i]!.kind))
        throw new Error('generated Markdown changes the markers');
      if (write && !held) {
        writeFileSync(join(root, file), next);
        state = 'written';
        locations = updated;
      } else problems.push(...differences);
    } catch (e) {
      state = 'broken';
      problems.push({ file, line: 1, severity: 'error', message: `cannot update ${file}: ${(e as Error).message}` });
    }
  }
  for (const { id, start, end } of locations) {
    const unit = units.find((u) => u.id === id);
    if (!unit) continue;
    unit.line = start + 1;
    const origin: Origin = { ...unit.test, kind: 'test', unit: id };
    for (let i = start; i <= end; i++) origins.set(i + 1, origin);
  }
  return { file: { file, state }, units, problems, origins };
}
