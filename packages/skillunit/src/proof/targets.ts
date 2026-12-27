/**
 * Target document verification, in-memory diff planning, post-edit structural re-validation,
 * and cross-worker locked updates for direct runner (`vitest run -u`) and batch (`skillunit check`) modes.
 */
import { isUtf8 } from 'node:buffer';
import { closeSync, existsSync, lstatSync, openSync, readFileSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { ownRegions } from '../build/from-records.js';
import { renderUnit } from '../build/render.js';
import {
  findSection,
  parseSections,
  parseTarget,
  parseTargets,
  type BlockMarker,
  type InlineSlot,
  type MarkdownSection,
} from '../markdown.js';
import type { Origin, Problem } from '../problems.js';
import type { PassedUnit } from '../unit/contract.js';
import type { TargetDocument } from '../units/targets.js';
import type { FileProof, UnitProof } from './layer.js';
import {
  applyPlannedEdits,
  detectWriteConflicts,
  type RangeClaim,
  type RangeReplacement,
  type SpanClaim,
  type SpanEdit,
} from './planner.js';
import { collectRegions, type Regions } from './regions.js';
import { planSectionSyncOps } from './sync-ops.js';

const FORBIDDEN_INLINE = /<!--\s*(?:\/?su\b|skillunit:)/;

/**
 * Stages all target checks and edits for a document in memory, detects writer conflicts,
 * validates post-edit Markdown structure, and optionally commits to disk.
 * Manual lines never pass through a formatter.
 */
export function proveTarget(
  doc: TargetDocument,
  root: string,
  regions: Regions,
  fromSkill: (path: string) => string,
  write: boolean,
  held: boolean,
  options?: { stageOnly?: boolean },
) {
  const { file, lines, markers, sectionTargets } = doc;
  const documentMarkers = doc.allMarkers ?? markers;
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

  let stagedText: string | undefined;

  if (!problems.length) {
    const replacements: RangeReplacement[] = [];
    const spanEditsByLine = new Map<number, SpanEdit[]>();
    const rangeClaims: RangeClaim[] = [];
    const spanClaims: SpanClaim[] = [];

    // 1. Validate & stage inline slots (`<!-- su:id -->value<!-- /su -->`).
    for (const marker of markers) {
      if (marker.kind !== 'inline') continue;
      const u = doc.units.find((x) => x.id === marker.id)!;
      if (u.status !== 'passed') continue;
      const origin: Origin = { kind: 'test', file: fromSkill(u.abs), line: u.line, unit: marker.id };
      if (u.kind !== 'fact' || u.value === undefined || u.examples.length > 0 || u.tables?.length || u.lists?.length) {
        problems.push({
          file,
          line: marker.start + 1,
          unit: marker.id,
          severity: 'error',
          origin,
          message: `inline slot ${marker.id} requires a single-line fact value (via u.value(...) or spec.value)`,
        });
        continue;
      }
      if (/[\r\n]/.test(u.value)) {
        problems.push({
          file,
          line: marker.start + 1,
          unit: marker.id,
          severity: 'error',
          origin,
          message: `inline slot ${marker.id} must be single-line; got a line break in value`,
        });
        continue;
      }
      if (FORBIDDEN_INLINE.test(u.value)) {
        problems.push({
          file,
          line: marker.start + 1,
          unit: marker.id,
          severity: 'error',
          origin,
          message: `inline slot ${marker.id} value cannot contain SkillUnit markers`,
        });
        continue;
      }
      spanClaims.push({ id: marker.id, origin, line: marker.start, start: marker.valueStart, end: marker.valueEnd });
      if (marker.value !== u.value) {
        differences.push({
          file,
          line: marker.start + 1,
          unit: marker.id,
          severity: 'error',
          origin,
          message: `slot ${marker.id} differs from its test. Run \`skillunit check --write\` to update it.`,
          lines: { build: u.value, skill: marker.value },
        });
        const list = spanEditsByLine.get(marker.start) ?? [];
        list.push({ id: marker.id, origin, start: marker.valueStart, end: marker.valueEnd, replacement: u.value });
        spanEditsByLine.set(marker.start, list);
      }
    }

    // 2. Stage block markers (`<!-- su:start id -->...<!-- su:end id -->`).
    const blocks = markers.filter((m): m is BlockMarker => m.kind === 'block');
    for (const { id, start, end } of blocks) {
      const u = doc.units.find((x) => x.id === id)!;
      if (u.status !== 'passed') continue;
      const origin: Origin = { kind: 'test', file: fromSkill(u.abs), line: u.line, unit: id };
      const rendered = renderUnit(u, ownRegions(regions.regions, id), (r) => r.file);
      for (const p of rendered.problems) problems.push({ ...p, file: fromSkill(p.file), severity: 'error', unit: id });
      const eol = lines[start]!.endsWith('\r\n') ? '\r\n' : '\n';
      const old = lines.slice(start + 1, end);
      const textLines = rendered.lines.map((l) => l.text + eol);
      rangeClaims.push({ id, origin, start, end: end + 1 });
      if (old.join('') !== textLines.join('')) {
        let i = 0;
        while (i < old.length && old[i] === textLines[i]) i++;
        differences.push({
          file,
          line: start + 2 + i,
          unit: id,
          severity: 'error',
          origin,
          message: `block ${id} differs from its test. Run \`skillunit check --write\` to update it.`,
          lines: { build: rendered.lines[i]?.text ?? null, skill: old[i]?.replace(/\r?\n$/, '') ?? null },
        });
        replacements.push({ id, origin, start: start + 1, end, text: textLines.join('') });
      }
    }

    // 3. Stage `#heading` section targets (Verify via u.section, Sync via u.sync*, or Generate whole section body).
    for (const [id, section] of sectionTargets) {
      const u = doc.units.find((x) => x.id === id)!;
      if (u.status !== 'passed') continue;
      const origin: Origin = { kind: 'test', file: fromSkill(u.abs), line: u.line, unit: id };
      const old = lines.slice(section.start, section.end);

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
        planSectionSyncOps({
          file,
          unitId: id,
          testFileLabel: fromSkill(u.abs),
          origin,
          section,
          ops: u.sync,
          lines,
          regions,
          problems,
          differences,
          replacements,
          spanEditsByLine,
          claimRange: (start, end) => rangeClaims.push({ id, origin, start, end }),
          claimSpan: (line, start, end) => spanClaims.push({ id, origin, line, start, end }),
        });
        continue;
      }

      // Write-always `#heading` section: entire body `[section.start, section.end)` is owned by this test.
      if (documentMarkers.some((m) => m.start >= section.start && m.start < section.end)) {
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
      const headingLineText = lines[section.headingLine]!;
      const headingHasNewline = /\r?\n$/.test(headingLineText);
      const eol = headingLineText.endsWith('\r\n')
        ? '\r\n'
        : headingLineText.endsWith('\n')
          ? '\n'
          : lines.some((l) => l.endsWith('\r\n'))
            ? '\r\n'
            : '\n';
      const isFinalSection = section.end === lines.length;
      const docEndsWithNewline = lines.length > 0 && /\r?\n$/.test(lines[lines.length - 1]!);
      const expectedLines = [
        eol,
        ...rendered.lines.map((l, idx) => {
          const isLastRendered = idx === rendered.lines.length - 1;
          const needsEol = !isLastRendered || !isFinalSection || docEndsWithNewline;
          return l.text + (needsEol ? eol : '');
        }),
        ...(!isFinalSection ? [eol] : []),
      ];
      // If the heading line itself lacked a line break (final line of a file with no trailing newline),
      // prepend one `eol` to terminate the heading before the blank line preceding the body.
      const replacementText = (headingHasNewline ? '' : eol) + expectedLines.join('');
      rangeClaims.push({ id, origin, start: section.start, end: section.end, headingLine: section.headingLine });
      if (!headingHasNewline || old.join('') !== expectedLines.join('')) {
        let i = 0;
        while (i < old.length && old[i] === expectedLines[i]) i++;
        differences.push({
          file,
          line: section.start + 1 + i,
          unit: id,
          severity: 'error',
          origin,
          message: `section #${section.slug} differs from its test. Run \`skillunit check --write\` to update it.`,
          lines: { build: expectedLines[i]?.replace(/\r?\n$/, '') ?? null, skill: old[i]?.replace(/\r?\n$/, '') ?? null },
        });
        replacements.push({ id, origin, start: section.start, end: section.end, text: replacementText });
      }
    }

    // 4. Reject overlapping writers (including parent/child headings & duplicate writers) before applying edits.
    problems.push(...detectWriteConflicts(file, rangeClaims, spanClaims));

    if (!problems.length && differences.length) {
      stagedText = applyPlannedEdits(lines, spanEditsByLine, replacements);
    }
  }

  let state: FileProof['state'] = 'same';
  let nextText: string | undefined;
  let stagedMarkers: ReturnType<typeof parseTargets> | undefined;
  let stagedSections: Map<string, MarkdownSection> | undefined;
  if (problems.length) state = 'broken';
  else if (differences.length && stagedText !== undefined) {
    state = 'differs';
    try {
      const updatedLines = stagedText.split(/(?<=\n)/);
      const updatedMarkers = parseTargets(updatedLines);
      if (
        updatedMarkers.length !== documentMarkers.length ||
        updatedMarkers.some((m, i) => m.id !== documentMarkers[i]!.id || m.kind !== documentMarkers[i]!.kind)
      ) {
        throw new Error('generated Markdown changes the markers');
      }
      const updatedSections = parseSections(updatedLines);
      const nextSectionMap = new Map<string, MarkdownSection>();
      for (const id of sectionTargets.keys()) {
        const u = doc.units.find((x) => x.id === id)!;
        const heading = parseTarget(u.target!).heading!;
        nextSectionMap.set(id, findSection(updatedSections, heading, file));
      }
      nextText = stagedText;
      const ownedIds = new Set(markers.map((m) => m.id));
      stagedMarkers = doc.allMarkers ? updatedMarkers.filter((m) => ownedIds.has(m.id)) : updatedMarkers;
      stagedSections = nextSectionMap;
      if (options?.stageOnly) {
        // Defer writing and drift reporting to batch commit in proof/layer.ts.
      } else if (write && !held) {
        writeFileSync(join(root, file), stagedText);
        state = 'written';
        markerLocations = stagedMarkers;
        sectionLocations = nextSectionMap;
      } else {
        problems.push(...differences);
      }
    } catch (e) {
      state = 'broken';
      problems.push({ file, line: 1, severity: 'error', message: `cannot update ${file}: ${(e as Error).message}` });
    }
  }

  const buildLocations = (mList: typeof markerLocations, sMap: typeof sectionLocations) => {
    const locOrigins = new Map<number, Origin>();
    const unitLines = new Map<string, number>();
    for (const { id, start, end } of mList) {
      const unit = units.find((u) => u.id === id);
      if (!unit) continue;
      unitLines.set(id, start + 1);
      const origin: Origin = { ...unit.test, kind: 'test', unit: id };
      for (let i = start; i <= end; i++) locOrigins.set(i + 1, origin);
    }
    for (const [id, section] of sMap) {
      const unit = units.find((u) => u.id === id);
      if (!unit) continue;
      unitLines.set(id, section.headingLine + 1);
      const origin: Origin = { ...unit.test, kind: 'test', unit: id };
      for (let i = section.headingLine; i < section.end; i++) locOrigins.set(i + 1, origin);
    }
    return { origins: locOrigins, unitLines };
  };

  const currentLocs = buildLocations(markerLocations, sectionLocations);
  for (const [id, line] of currentLocs.unitLines) {
    const u = units.find((x) => x.id === id);
    if (u) u.line = line;
  }
  for (const [line, o] of currentLocs.origins) origins.set(line, o);
  const afterWrite = stagedMarkers && stagedSections ? buildLocations(stagedMarkers, stagedSections) : undefined;
  return { file: { file, state }, units, problems, differences, origins, nextText, afterWrite };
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
 * runner (`vitest run` / `vitest run -u`), without requiring `skillunit.yaml` or `skillunit check`.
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
    let allMarkers = [] as ReturnType<typeof parseTargets>;
    let sections = [] as MarkdownSection[];
    const sectionTargets = new Map<string, MarkdownSection>();
    try {
      allMarkers = parseTargets(lines);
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
    if (unit.sync?.some((op) => op.kind === 'region') || (!unit.sync && !unit.verified)) {
      const testAbs = resolve(unit.file);
      if (existsSync(testAbs)) {
        try {
          regions = collectRegions([{ file: testAbs, text: readFileSync(testAbs, 'utf8') }]);
        } catch (e) {
          if (unit.sync?.some((op) => op.kind === 'region')) {
            return { ok: false, written: false, error: `cannot read test file ${unit.file} for u.syncRegion(): ${(e as Error).message}` };
          }
        }
        if (regions.problems.length) {
          return { ok: false, written: false, error: regions.problems.map((p) => `${p.file}:${p.line}: ${p.message}`).join('\n') };
        }
      } else if (unit.sync?.some((op) => op.kind === 'region')) {
        return { ok: false, written: false, error: `cannot read test file ${unit.file} for u.syncRegion(): file not found` };
      }
    }

    const readUnit = { ...unit, path: '', abs: unit.file };
    const doc: TargetDocument = { file, units: [readUnit], lines, markers, allMarkers, sections, sectionTargets, problems: [] };
    const res = proveTarget(doc, root, regions, (p) => p, write, false);
    if (!res.problems.length) {
      return { ok: true, written: res.file.state === 'written' };
    }
    const updateHint = detectUpdateHint(root, options.updateHint);
    const formatted = res.problems
      .map((p) => {
        const msg = options.hasConfig ? p.message : p.message.replace('Run `skillunit check --write` to update it.', updateHint);
        const loc = p.line ? `${p.file}:${p.line}` : p.file;
        if (!p.lines) return `${loc}: ${msg}`;
        return `${loc}: ${msg}\n  Expected: ${p.lines.build ?? '(empty)'}\n  Actual:   ${p.lines.skill ?? '(empty)'}`;
      })
      .join('\n');
    return { ok: false, written: false, error: formatted };
  };

  return write ? withFileLock(full, runOnce) : runOnce();
}
