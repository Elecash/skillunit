/**
 * Builds a skill from the records the tests left. Each `setup()` is a file of the skill; the units
 * and questions after it in its test file belong to it.
 *
 * ```md
 * ---                                  (SKILL.md: the frontmatter)
 * name: tinyfetch
 * description: …
 * ---
 *
 * <!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->
 *
 * # <title>
 *
 * <description>
 *
 * ```ts                                (the region `skill:<id>` of its test file, when it has one)
 * import { tf } from "tinyfetch";
 * ```
 *
 * ## Where to look                     (SKILL.md: one row per other file, by path)
 *
 * | Task | File |
 * | --- | --- |
 * | <when> | [<file>](<file>) |
 *
 * ## Rules                             (its units, in the order they are declared)
 *
 * ### fact: …
 * ```
 *
 * Every line comes from a test: the `setup()` of the file, or a unit.
 */
import { posix } from 'node:path';
import type { Region } from '../proof/regions.js';
import { BUILT_LINE, normalizeSkillPath, SKILL_INDEX, type FailedUnit, type PassedFile, type PassedUnit, type UnitKind } from '../unit/contract.js';
import type { Build, BuildProblem, BuiltFile, BuiltUnit, LineOrigin } from './build.js';
import type { ReadFile, ReadUnit } from './records.js';
import { fenceLang, renderUnit } from './render.js';

export interface RecordsInput {
  units: ReadUnit[];
  files: ReadFile[];
  /** The `skill:` regions of the test files, by id; `file` is absolute. */
  regions: Map<string, Region>;
  /** The records whose test file cannot be read, with what is wrong. Their regions are missing, so the file of the skill they are in is not built. */
  unreadable?: Map<unknown, string>;
  /** A path as messages show it: from the project. */
  shown?: (abs: string) => string;
}

export function buildFromRecords(input: RecordsInput): Build {
  const problems: BuildProblem[] = [];
  const add = (file: string, line: number, message: string, unit?: string) => problems.push({ file, line, message, ...(unit ? { unit } : {}) });
  const shown = input.shown ?? ((abs: string) => abs);
  const place = (r: { abs: string; line: number }) => `${shown(r.abs)}:${r.line}`;

  // ---------------------------------------------------------------- the files, once per id and path
  const byId = new Map<string, ReadFile>();
  const byPath = new Map<string, ReadFile>();
  for (const f of input.files) {
    const first = byId.get(f.id);
    if (first) {
      add(f.abs, f.line, `the file \`${f.id}\` is also declared at ${place(first)}; two \`setup()\` cannot have the same id`);
      continue;
    }
    if (f.status === 'passed') {
      const path = normalizeSkillPath((f as PassedFile).skillFile);
      const other = byPath.get(path);
      if (other) {
        add(f.abs, f.line, `\`${path}\` is also declared by \`setup('${other.id}')\` at ${place(other)}; a file of the skill has one \`setup()\``);
        continue;
      }
      byPath.set(path, f);
    } else {
      add(f.abs, f.line, `the \`setup()\` of \`${f.id}\` failed, so its file is not built: ${(f as FailedUnit).error}`);
    }
    byId.set(f.id, f);
  }

  // ---------------------------------------------------------------- the units, once per id, each in its file
  const unitIds = new Map<string, ReadUnit>();
  const ofFile = new Map<string, ReadUnit[]>();
  for (const u of input.units) {
    const first = unitIds.get(u.id);
    if (first) {
      add(u.abs, u.line, `the unit \`${u.id}\` is also declared at ${place(first)}; two tests cannot declare the same id`, u.id);
      continue;
    }
    unitIds.set(u.id, u);
    if (byId.has(u.id)) {
      add(u.abs, u.line, `the unit \`${u.id}\` has the id of the file declared at ${place(byId.get(u.id)!)}; files and units share one space of ids`, u.id);
      continue;
    }
    if (u.target !== undefined) continue; // Inserted into existing documents by the proof layer.
    if (u.setup === undefined) {
      add(u.abs, u.line, `the unit \`${u.id}\` belongs to no file of the skill: declare its file with \`setup()\` before it in this test file`, u.id);
      continue;
    }
    if (!byId.has(u.setup)) {
      add(u.abs, u.line, `the unit \`${u.id}\` belongs to \`setup('${u.setup}')\`, which left no record: its test was skipped or deleted, or did not run`, u.id);
      continue;
    }
    ofFile.set(u.setup, [...(ofFile.get(u.setup) ?? []), u]);
  }

  // ---------------------------------------------------------------- each file
  const built: BuiltFile[] = [];
  const units: BuiltUnit[] = [];
  const hasTargets = input.units.some((u) => u.target !== undefined);
  const passed = [...byId.values()].filter((f): f is PassedFile & ReadFile => f.status === 'passed');
  const filePath = (f: PassedFile) => normalizeSkillPath(f.skillFile);
  const parentOf = (f: PassedFile) => (f.index !== undefined ? normalizeSkillPath(f.index) : SKILL_INDEX);
  const others = passed.filter((f) => filePath(f) !== SKILL_INDEX).sort((a, b) => filePath(a).localeCompare(filePath(b)));

  // ---------------------------------------------------------------- index hierarchy and reachability
  const childrenOf = new Map<string, (PassedFile & ReadFile)[]>();
  for (const o of others) {
    const parent = parentOf(o);
    if (parent !== SKILL_INDEX && !byPath.has(parent)) {
      add(o.abs, o.line, `\`index\` is \`${parent}\`, which no \`setup()\` declares`);
      continue;
    }
    if (byPath.has(parent)) {
      if (o.when === undefined) {
        add(o.abs, o.line, `\`setup('${o.id}')\` is listed in \`${parent}\` and needs \`when\`, a one-line description of when to open it`);
        continue;
      }
      const list = childrenOf.get(parent);
      if (list) list.push(o);
      else childrenOf.set(parent, [o]);
    }

    // Walk toward SKILL.md (or root standalone file) to reject cycles.
    const trail = [filePath(o)];
    let cur = parent;
    while (cur !== SKILL_INDEX) {
      const cycleAt = trail.indexOf(cur);
      if (cycleAt !== -1) {
        const cycle = [...trail.slice(cycleAt), cur].join(' -> ');
        add(o.abs, o.line, `\`index\` forms a cycle (${cycle}): every file must reach \`${SKILL_INDEX}\``);
        break;
      }
      trail.push(cur);
      const next = byPath.get(cur);
      if (!next || next.status !== 'passed') break;
      cur = parentOf(next);
    }
  }

  for (const f of passed) {
    const fPath = filePath(f);
    const out: string[] = [];
    const origins: LineOrigin[] = [];
    const at = (text: string, from: { abs: string; line: number } = f, unit?: string) => {
      out.push(text);
      origins.push({ kind: 'test', file: from.abs, line: from.line, ...(unit ? { unit } : {}) });
    };
    let broken = input.unreadable?.has(f) ?? false;
    if (f.frontmatter) {
      at('---');
      at(`name: ${f.frontmatter.name}`);
      at(`description: ${yamlText(f.frontmatter.description)}`);
      at('---');
      at('');
    }
    at(BUILT_LINE);
    at('');
    at(`# ${f.title}`);
    at('');
    at(f.description);
    const region = input.regions.get(f.id);
    if (region) {
      const marker = '`'.repeat(Math.max(3, ...[...region.code.matchAll(/^\s*(`{3,})/gm)].map((m) => m[1]!.length + 1)));
      at('');
      const from = { abs: region.file, line: region.line };
      at(`${marker}${fenceLang(region.file)}`, from);
      for (const l of region.code.split('\n')) at(l, from);
      at(marker, from);
    }
    const children = childrenOf.get(fPath) ?? [];
    if (children.length) {
      at('');
      at('## Where to look');
      at('');
      at('| Task | File |');
      at('| --- | --- |');
      const dir = posix.dirname(fPath);
      for (const o of children) {
        const href = posix.relative(dir, filePath(o));
        at(`| ${o.when!.replace(/\|/g, '\\|')} | [${href}](${href}) |`, o);
      }
    }
    const mine = (ofFile.get(f.id) ?? []).sort((a, b) => (a.order ?? 0) - (b.order ?? 0) || a.abs.localeCompare(b.abs) || a.line - b.line);
    if (mine.length) {
      at('');
      at('## Rules');
    }
    for (const u of mine) {
      const base = { id: u.id, file: fPath, setup: { file: f.abs, line: f.line }, test: { file: u.abs, line: u.line } };
      if (u.status === 'failed') {
        units.push({ ...base, kind: null, from: 'test', state: 'failed', error: (u as FailedUnit).error });
        add(u.abs, u.line, `the test of \`${u.id}\` (${place(u)}) failed, so it left no unit: ${(u as FailedUnit).error}`, u.id);
        broken = true;
        continue;
      }
      const unreadable = input.unreadable?.get(u);
      if (unreadable !== undefined) {
        units.push({ ...base, kind: u.kind as UnitKind, from: (u as PassedUnit).body === false ? 'declared' : 'test', state: 'failed', error: unreadable });
        broken = true;
        continue;
      }
      const record = u as PassedUnit & ReadUnit;
      units.push({ ...base, kind: record.kind, from: record.body === false ? 'declared' : 'test', state: 'passed' });
      const rendered = renderUnit(record, ownRegions(input.regions, u.id), (r) => r.file);
      for (const p of rendered.problems) add(p.file, p.line, p.message, u.id);
      if (rendered.problems.length) broken = true;
      at('');
      for (const l of rendered.lines) {
        out.push(l.text);
        origins.push({ kind: 'test', file: l.file, line: l.line, unit: u.id });
      }
    }
    // A Markdown file ends with a line end.
    at('');
    built.push({ file: fPath, text: out.join('\n'), origins, broken });
  }
  const standaloneOnly = hasTargets || passed.every((f) => f.when === undefined && f.index === undefined);
  if (passed.length && !byPath.has(SKILL_INDEX) && !standaloneOnly) {
    const first = passed[0]!;
    add(first.abs, first.line, `no \`setup()\` declares \`${SKILL_INDEX}\`, the file an agent reads first: declare it, with \`frontmatter\``);
  }

  // ---------------------------------------------------------------- regions with no owner
  for (const [id, region] of input.regions) {
    const owner = id.split('.')[0]!;
    if (!unitIds.has(owner) && !byId.has(owner)) add(region.file, region.line, `the region \`skill:${id}\` belongs to no unit and no file a test declares; an example comes from the body of the test of its unit`);
    else if (byId.has(owner) && id !== owner) add(region.file, region.line, `the region \`skill:${id}\` names a file, \`${owner}\`, whose code is the region \`skill:${owner}\` alone`);
  }

  units.sort((a, b) => a.file.localeCompare(b.file));
  return { files: built, units, problems };
}

export function ownRegions(regions: Map<string, Region>, id: string): Region[] {
  return [...regions.values()].filter((r) => r.id === id || r.id.startsWith(`${id}.`)).sort((a, b) => a.file.localeCompare(b.file) || a.line - b.line);
}

/** A line of text as a YAML value: as it is, or quoted when YAML would read it as something else. */
function yamlText(text: string): string {
  return /^[\s'"&*!|>%@`#,[\]{}?:-]|: |\s#|\s$/.test(text) ? JSON.stringify(text) : text;
}
