import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { ownRegions } from '../build/from-records.js';
import { renderUnit } from '../build/render.js';
import type { Origin, Problem } from '../problems.js';
import { parseBlocks, type TargetDocument } from '../units/targets.js';
import type { FileProof, UnitProof } from './layer.js';
import type { Regions } from './regions.js';

/** Stage all replacements for a document before writing. Manual lines never pass through a formatter. */
export function proveTarget(doc: TargetDocument, root: string, regions: Regions, fromSkill: (path: string) => string, write: boolean, held: boolean) {
  const { file, lines, blocks } = doc;
  const problems: Problem[] = [...doc.problems];
  const differences: Problem[] = [];
  const units: UnitProof[] = [];
  const output: string[] = [];
  let cursor = 0;
  const origins = new Map<number, Origin>();
  let locations = blocks;

  for (const u of doc.units) {
    const test = { file: fromSkill(u.abs), line: u.line };
    const block = blocks.find((b) => b.id === u.id);
    const base = { id: u.id, file, line: block ? block.start + 1 : 1, test };
    if (u.status === 'failed') {
      units.push({ ...base, kind: null, state: 'failed', from: 'test', error: u.error });
      problems.push({ ...test, unit: u.id, message: `the test of ${u.id} failed: ${u.error}`, severity: 'error' });
    } else {
      units.push({ ...base, kind: u.kind, state: 'passed', from: u.body === false ? 'declared' : 'test' });
    }
  }

  if (!problems.length) {
    for (const { id, start, end } of blocks) {
      const u = doc.units.find((u) => u.id === id)!;
      if (u.status !== 'passed') continue;
      const rendered = renderUnit(u, ownRegions(regions.regions, id), (r) => r.file);
      for (const p of rendered.problems) problems.push({ ...p, file: fromSkill(p.file), severity: 'error', unit: id });
      const eol = lines[start]!.endsWith('\r\n') ? '\r\n' : '\n';
      const text = rendered.lines.map((l) => l.text + eol);
      const old = lines.slice(start + 1, end);
      const origin: Origin = { kind: 'test', file: fromSkill(u.abs), line: u.line, unit: id };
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
      output.push(lines.slice(cursor, start + 1).join(''), text.join(''));
      cursor = end;
    }
    output.push(lines.slice(cursor).join(''));
  }

  let state: FileProof['state'] = 'same';
  if (problems.length) state = 'broken';
  else if (differences.length) {
    state = 'differs';
    const next = output.join('');
    try {
      // A generated marker or an unclosed fence could change which lines we own on the next run.
      const updated = parseBlocks(next.split(/(?<=\n)/));
      if (updated.length !== blocks.length || updated.some((b, i) => b.id !== blocks[i]!.id))
        throw new Error('generated Markdown changes the block markers');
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
