/**
 * `skillunit proof`: builds the skill from the files, units and questions the tests declare, and
 * compares the build with the `skill` folder, or with `write` writes it there.
 *
 * 1. empty the `proof.units` folder of its records, when `proof.run` is set and `noRun` is not;
 * 2. run `proof.run` through the shell, from the folder of `skillunit.yaml`, whatever it exits with:
 *    a failing test is what the proof is there to report;
 * 3. read the records, build each file a `setup()` declares, run `proof.format` on them, all in one run;
 * 4. compare with the `skill` folder, the first line of each block that differs, or write it.
 *
 * Every finding about a line of the skill says where that line comes from: the test that declares
 * its unit or its file.
 *
 * When `proof.run` did not exit with 0, a unit, a file or a row of the index that the skill has and
 * no record declares is not called deleted: the run may have stopped before its test. `write` takes
 * a unit or a row of the index out only when the proof has no error, and leaves a file whose build
 * would take one out as it is.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, posix, relative, resolve } from 'node:path';
import { alignLines, differences } from '../build/align.js';
import { listFiles, type Build, type BuiltFile, type LineOrigin } from '../build/build.js';
import { buildFromRecords } from '../build/from-records.js';
import { checkRecord, readRecords, type ReadFile, type ReadQuestion, type ReadUnit, type Records } from '../build/records.js';
import { FORMAT_FILE, type ProofConfig } from '../config.js';
import { ConfigError, type Origin, type Problem } from '../problems.js';
import { BUILT_LINE, type UnitKind } from '../unit/contract.js';
import { parseTargets, readTargets } from '../units/targets.js';
import { proveTarget } from './targets.js';
import { collectRegions, type Regions } from './regions.js';
import { output, quote } from './shell.js';

export interface ProofOptions {
  /** Folder of the built skill. */
  skill: string | false;
  config: ProofConfig;
  /** The settings file, for findings about the settings. */
  configFile?: string;
  /** Write the build to the skill folder instead of comparing. */
  write?: boolean;
  /** Do not run `proof.run`: use the units already in `proof.units`. */
  noRun?: boolean;
}

/** What ran the tests: the command, with how long it took and what it exited with, or why nothing did. */
export type RunReport = { command: string; status: number | null; ms: number } | { skipped: 'no-run' | 'not-set' };

export type UnitProofState = 'passed' | 'failed';

export interface UnitProof {
  id: string;
  /** Null for a unit whose test failed. */
  kind: UnitKind | null;
  /** `test`: a test proves it; `declared`: it was declared with no body, so no test does. */
  from: 'test' | 'declared';
  /** `passed`: built from its declaration; `failed`: its test failed. */
  state: UnitProofState;
  /** The file of the skill the unit is built into, from the skill folder, and the line of its heading there (1 when it is not there). */
  file: string;
  line: number;
  /** Absent for blocks in hand-written documents. */
  setup?: { file: string; line: number };
  /** Where its test declares it, from the skill folder. */
  test: { file: string; line: number };
  /** The message of its failed test. */
  error?: string;
}

export interface FileProof {
  /** From the skill folder. */
  file: string;
  /** `same`; `differs` or `missing` in the skill folder; `written` by `write`; `extra`: no `setup()` declares it; `broken`: the build of it failed. */
  state: 'same' | 'differs' | 'missing' | 'written' | 'extra' | 'broken';
}

export interface ProofResult {
  configured: true;
  /** No errors; warnings allowed. */
  ok: boolean;
  /** Absolute path of the skill folder. */
  skill: string | false;
  project?: string;
  write: boolean;
  run: RunReport;
  units: UnitProof[];
  files: FileProof[];
  problems: Problem[];
  summary: {
    units: number;
    /** Units built from a test that passed: proved. */
    proved: number;
    /** Units built from a declaration with no body: no test proves them. */
    declared: number;
    /** Units whose test failed. */
    failed: number;
    files: number;
    /** Files of the skill folder that differ from the build, or that it lacks. */
    differ: number;
    written: number;
    /** Files of the skill folder no `setup()` declares. */
    extra: number;
  };
}

/** Where a line of the skill folder comes from: `file` from the skill folder. */
export type OriginLookup = (file: string, line: number) => Origin | undefined;

/**
 * How many lines of the output of `proof.run` a finding shows: enough for a runner's list of the
 * tests that failed, which comes before the details of each failure.
 */
export const RUN_LINES = 30;

/** What running `proof.run` gave. */
export interface TestRun {
  run: RunReport;
  /** How the run ended when it did not exit with 0: `exited with 1`, `did not run: …`, `did not finish (SIGTERM)`. */
  ended: string | null;
  /** Its output, without colours and blank lines. */
  output: string[];
}

/**
 * Runs `proof.run` through the shell, from the folder of `skillunit.yaml`, after emptying the
 * `proof.units` folder of its records. Nothing runs with `noRun` or when `proof.run` is not set.
 */
export function runTests(cfg: ProofConfig, noRun: boolean): TestRun {
  if (!cfg.run) return { run: { skipped: 'not-set' }, ended: null, output: [] };
  if (noRun) return { run: { skipped: 'no-run' }, ended: null, output: [] };
  emptyRecords(cfg.units);
  const started = Date.now();
  const done = spawnSync(cfg.run, { shell: true, cwd: cfg.cwd, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024, env: { ...process.env, SKILLUNIT_PROOF: '1' } });
  const run = { command: cfg.run, status: done.status, ms: Date.now() - started };
  let ended: string | null = null;
  if (done.error) ended = `did not run: ${done.error.message}`;
  else if (done.status === null) ended = `did not finish (${done.signal ?? 'stopped'})`;
  else if (done.status !== 0) ended = `exited with ${done.status}`;
  const output = outputLines(`${done.stdout ?? ''}${done.stderr ?? ''}${done.error ? `\n${done.error.message}` : ''}`);
  return { run, ended, output };
}

/**
 * The error for a run that did not exit with 0, with some of its output; null for one that did.
 * A run that left records ran the tests, and its runner lists the failed ones at the end. A run
 * that left none failed before them, as a type-check or a file that does not load does, and its
 * first lines say why.
 */
export function runFailure(cfg: ProofConfig, { ended, output }: TestRun, leftRecords: boolean): string | null {
  if (ended === null) return null;
  const command = `\`proof.run\` (\`${cfg.run}\`) ${ended}`;
  if (leftRecords) return `${command}: a test failed, or the run did${output.length ? `. The end of its output:\n${output.slice(-RUN_LINES).join('\n')}` : ''}`;
  const units = relative(cfg.cwd, cfg.units).split('\\').join('/') || '.';
  const shown = output.length > RUN_LINES ? `. The start of its output:\n${output.slice(0, RUN_LINES).join('\n')}\n… and ${output.length - RUN_LINES} more lines` : output.length ? `. Its output:\n${output.join('\n')}` : '';
  return `${command} and left no record in \`${units}\`: it failed before any test wrote one${shown}`;
}

/** The error for a file of the skill folder that no `setup()` declares; `name` is its path in the folder. */
export function undeclared(name: string): string {
  return `no \`setup()\` declares \`${name}\`: declare it in a test, or remove it from the skill folder`;
}

export const NO_FOLDER = 'skill is false, so no skill folder is built. Use ask() with state or set skill to a folder.';

export function incompatibleRecords(records: Records): AnyRecord[] {
  return [...records.files, ...records.units, ...records.questions.filter((q) => q.status === 'passed' && !('state' in q))];
}

export function proof(options: ProofOptions): ProofResult {
  return runProof(options).result;
}

/** The proof, and where each line of the skill folder comes from. */
export function runProof(options: ProofOptions): { result: ProofResult; origin: OriginLookup } {
  const folder = options.skill;
  if (folder === false && options.write) throw new ConfigError('--write cannot be used when skill is false: there is no skill folder to write');
  const skillDir = resolve(folder || options.config.cwd);
  const cfg = options.config;
  const fromSkill = (abs: string) => relative(skillDir, abs).split('\\').join('/') || '.';
  const fromProject = (abs: string) => relative(cfg.cwd, abs).split('\\').join('/') || '.';
  const problems: Problem[] = [];
  const add = (file: string, line: number, message: string, more: Partial<Problem> = {}) => problems.push({ file, line, severity: 'error', message, ...more });
  const settings = settingsPlace(options.configFile, skillDir);

  // ---------------------------------------------------------------- 1, 2: the tests
  const tests = runTests(cfg, options.noRun === true);
  const { run } = tests;

  // ---------------------------------------------------------------- 3: the build
  const records = readRecords(cfg.units, cfg.cwd);
  for (const p of records.problems) {
    add(fromSkill(p.path), 1, p.message, p.test ? { origin: { kind: 'test', file: fromSkill(p.test.file), line: p.test.line, ...(p.test.unit ? { unit: p.test.unit } : {}) }, ...(p.test.unit ? { unit: p.test.unit } : {}) } : {});
  }
  // A run that did not exit with 0 fails the proof, whatever units it left: a failing test is a
  // failure, whether or not it declares a unit. A unit whose test failed is reported on its test too.
  const leftRecords = records.units.length + records.questions.length + records.files.length > 0;
  const failure = runFailure(cfg, tests, leftRecords);
  if (failure) add(settings.file, settings.line('run'), failure, { run: true });
  /** The run failed, so a record it did not leave says nothing about the test that writes it. */
  const runFailed = failure !== null;

  if (folder === false) {
    for (const r of incompatibleRecords(records)) add(fromSkill(r.abs), r.line, NO_FOLDER);
  }
  for (const q of records.questions) {
    if (q.status === 'failed') add(fromSkill(q.abs), q.line, `ask('${q.id}') failed: ${q.error}`);
  }
  const sources = folder === false ? { files: [], units: [], questions: [], problems: [] } : records;
  const { regions, unreadable } = readRegions(sources, fromProject);
  for (const p of regions.problems) add(fromSkill(p.file), p.line, p.message);
  // The finding is in the record: the file it names is not there to point to.
  for (const [r, message] of unreadable) add(fromSkill(r.path), 1, message, r.kind === 'question' || r.kind === 'file' ? {} : { unit: r.id });

  const build = buildFromRecords({ units: sources.units, files: sources.files, regions: regions.regions, unreadable, shown: fromProject });
  for (const p of build.problems) add(fromSkill(p.file), p.line, p.message, p.unit ? { unit: p.unit } : {});

  const targets = readTargets(skillDir, sources);
  const targetFiles = new Set(targets.map(t => t.file));
  for (const f of build.files) if (targetFiles.has(f.file)) f.broken = true;

  // ---------------------------------------------------------------- 3: format
  const formatted = new Map<string, string>();
  const markdown = build.files.filter((f) => !f.broken);
  const results = folder !== false && cfg.format ? formatCopies(markdown.map((f) => ({ text: f.text, abs: join(skillDir, f.file) })), cfg) : [];
  markdown.forEach((f, i) => {
    const result = results[i];
    if (result !== undefined && typeof result !== 'string') add(settings.file, settings.line('format'), `\`proof.format\` failed on the build of ${f.file}${result.output ? `:\n${result.output}` : ''}`);
    formatted.set(f.file, typeof result === 'string' ? result : f.text);
  });

  const fullOrigin = lookup(build, skillDir, fromSkill);
  const partialOrigins = new Map<string, Map<number, Origin>>();
  const origin: OriginLookup = (file, line) => partialOrigins.get(file)?.get(line) ?? fullOrigin(file, line);

  // ---------------------------------------------------------------- 4: compare, or write
  // An error so far is one that writing does not fix: a test left out by `.only`, a region with no
  // unit, a run that failed. Until it is fixed, a unit or a row the build lacks may only be missing.
  const held = runFailed ? 'run' : problems.some((p) => p.severity === 'error') ? 'error' : null;
  const files: FileProof[] = [];
  const partialUnits: UnitProof[] = [];
  for (const doc of targets) {
    const checked = proveTarget(doc, skillDir, regions, fromSkill, options.write === true, held !== null);
    files.push(checked.file);
    partialUnits.push(...checked.units);
    problems.push(...checked.problems);
    partialOrigins.set(doc.file, checked.origins);
  }
  const builtNames = new Set(build.files.map((f) => f.file));
  const builtIds = new Set(build.units.map((u) => u.id));
  for (const f of build.files) {
    if (targetFiles.has(f.file)) continue;
    if (f.broken) {
      files.push({ file: f.file, state: 'broken' });
      continue;
    }
    const abs = join(skillDir, f.file);
    const want = Buffer.from(formatted.get(f.file)!, 'utf8');
    const have = existsSync(abs) ? readFileSync(abs) : null;
    if (have && have.equals(want)) {
      files.push({ file: f.file, state: 'same' });
      continue;
    }
    const builtLines = formatted.get(f.file)!.split(/\r?\n/);
    const haveText = have?.toString('utf8') ?? '';
    const haveLines = haveText.split(/\r?\n/);
    const found = have ? differences(builtLines, haveLines) : [];
    /** What the skill has that the build would take out, and no record of this run declares. */
    const gone = (d: (typeof found)[number]) => staleLine(f.file, haveLines, d.line, d.actualEnd ?? d.line, builtIds, builtNames);
    const takenOut = held ? found.map(gone).find((x) => x !== undefined) : undefined;
    if (options.write && !takenOut) {
      // A filtered run may have skipped every target declaration in this document.
      if (haveText.includes('skillunit:') || haveText.includes('su:')) {
        try {
          if (parseTargets(haveText.split(/\r?\n/)).length) throw new Error('the document contains target markers');
        } catch (error) {
          files.push({ file: f.file, state: 'broken' });
          add(f.file, 1, `cannot replace ${f.file} with a generated file: ${(error as Error).message}. Check setup() and target declarations.`);
          continue;
        }
      }
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, want);
      files.push({ file: f.file, state: 'written' });
      continue;
    }
    if (options.write && takenOut) {
      const what = takenOut.unit ? `the unit \`${takenOut.unit}\`` : `the row of \`${takenOut.row}\` in the index`;
      const why = held === 'run' ? `since \`proof.run\` failed and the build takes out ${what}: ${SEE_RUN}. Fix the run, then write again` : `since the build takes out ${what} and the proof has an error elsewhere. Fix that error, then write again`;
      add(f.file, takenOut.line, `\`--write\` left \`${f.file}\` as it is, ${why}`, { severity: 'warning' });
    }
    if (!have) {
      files.push({ file: f.file, state: 'missing' });
      const first = f.origins[0];
      add(f.file, 1, `the skill folder has no \`${f.file}\`, which a \`setup()\` declares. Run \`skillunit proof --write\``, first ? { origin: toOrigin(first, fromSkill) } : {});
      continue;
    }
    files.push({ file: f.file, state: 'differs' });
    const missing = missingBuiltLine(builtLines, haveLines);
    if (missing !== null) {
      add(f.file, missing, `\`${f.file}\` lacks the line \`${BUILT_LINE}\` under its frontmatter: files that \`setup()\` declares now carry it. Run \`skillunit proof --write\` once`, {
        lines: { build: BUILT_LINE, skill: null },
      });
      continue;
    }
    // One finding per block that differs, so a value in a table and the unit that states it are
    // both named. Where each line comes from is in `origin`, which every reporter shows.
    if (!found.length) found.push({ line: 1, expected: 'other line ends', actual: 'these' });
    // The origins index the build before the formatter.
    let unformatted: number[] | undefined;
    const builtOrigin = (index: number) => {
      unformatted ??= alignLines(f.text.split(/\r?\n/), builtLines);
      const o = f.origins[Math.min(unformatted[index] ?? index, f.origins.length - 1)];
      return o ? toOrigin(o, fromSkill) : undefined;
    };
    for (const d of found.slice(0, MAX_DIFFERENCES)) {
      const line = Math.min(d.line, lineCount(haveText));
      // Lines only the skill has that hold a unit the build has nowhere: its test is gone, or did
      // not run. They belong to no unit of the build, so they are named by their own heading.
      const stale = gone(d);
      if (stale?.unit) {
        const why =
          held === 'run'
            ? `and this run left no record of it while \`proof.run\` failed: ${SEE_RUN}. Its test may not have run: fix the run before you take the unit out; \`--write\` leaves it in the skill until a run exits with 0`
            : held === 'error'
              ? 'and no test declares it: its test was skipped or deleted, or did not run. The proof has an error elsewhere, and `--write` leaves the unit in the skill until it has none: fix that error first'
              : 'and no test declares it: its test was skipped or deleted, or did not run. Run `skillunit proof --write` to take it out of the skill';
        add(f.file, stale.line, `the skill has the unit \`${stale.unit}\`, ${why}`, {
          unit: stale.unit,
          lines: { build: null, skill: haveLines[stale.line - 1] ?? null },
        });
        continue;
      }
      if (stale?.row && held) {
        const why =
          held === 'run'
            ? `this run left no record of its \`setup()\` while \`proof.run\` failed: ${SEE_RUN}. Fix the run before you take the row out; \`--write\` leaves it until a run exits with 0`
            : 'no `setup()` declares that file. The proof has an error elsewhere, and `--write` leaves the row until it has none: fix that error first';
        add(f.file, stale.line, `the skill has the row of \`${stale.row}\` in the index, and ${why}`, {
          lines: { build: null, skill: haveLines[stale.line - 1] ?? null },
        });
        continue;
      }
      // A line the build has belongs to the unit the build puts it in; a line only the skill has,
      // to the line of the build it stands for.
      const from = d.expectedLine !== undefined ? builtOrigin(d.expectedLine - 1) : origin(f.file, line);
      const unit = from?.kind === 'test' ? from.unit : undefined;
      const [build, skill] = shownPair(d.expected, d.actual);
      // Whether the code moved or someone edited the skill folder, `--write` comes first: it is
      // all a change to the code needs, and the second sentence covers an edit by hand.
      add(f.file, line, `this line is not what the build gives: the build has ${build}, the skill has ${skill}. ${WRITE_ADVICE}`, {
        ...(from ? { origin: from } : {}),
        ...(unit ? { unit } : {}),
        lines: { build: d.expected ?? null, skill: d.actual ?? null },
      });
    }
    if (found.length > MAX_DIFFERENCES) add(f.file, found[MAX_DIFFERENCES]!.line, `and ${found.length - MAX_DIFFERENCES} more blocks that differ from the build. Run \`skillunit proof --write\``);
  }
  // A run that failed and left no record built nothing: the finding on the run is the only one.
  const compared = !targets.length && folder !== false && (!runFailed || leftRecords);
  for (const name of compared && existsSync(skillDir) ? listFiles(skillDir) : []) {
    if (builtNames.has(name)) continue;
    files.push({ file: name, state: 'extra' });
    const left = options.write ? '. `--write` leaves it there' : '';
    if (runFailed) add(name, 1, `the skill has \`${name}\`, and this run left no record of its \`setup()\` while \`proof.run\` failed: ${SEE_RUN}. Fix the run before you remove the file${left}`);
    else add(name, 1, `${undeclared(name)}${left}`);
  }
  if (folder !== false && !targets.length && !records.files.length && !problems.length) {
    add(settings.file, settings.line('run'), 'no `setup()` declares `SKILL.md`. Check that `proof.run` runs the tests that declare the skill.');
  }

  files.sort((a, b) => a.file.localeCompare(b.file));

  // ---------------------------------------------------------------- the units
  const finalText = (file: string) => {
    const abs = join(skillDir, file);
    return formatted.get(file) ?? (existsSync(abs) ? readFileSync(abs, 'utf8') : '');
  };
  const unitResults: UnitProof[] = build.units.map((u) => {
    const heading = new RegExp(`^###\\s+(?:rule|decision|fact):\\s*${u.id}\\s*$`);
    const line = finalText(u.file).split(/\r?\n/).findIndex((l) => heading.test(l)) + 1 || 1;
    return {
      id: u.id,
      kind: u.kind,
      from: u.from,
      state: u.state,
      file: u.file,
      line,
      setup: { file: fromSkill(u.setup.file), line: u.setup.line },
      test: { file: fromSkill(u.test.file), line: u.test.line },
      ...(u.error !== undefined ? { error: u.error } : {}),
    };
  });

  unitResults.push(...partialUnits);

  // The run first: when it failed, the other findings may follow from it.
  problems.sort((a, b) => Number(b.run === true) - Number(a.run === true) || a.file.localeCompare(b.file) || a.line - b.line);
  const count = (s: UnitProofState) => unitResults.filter((u) => u.state === s).length;
  const result: ProofResult = {
    configured: true,
    ok: !problems.some((p) => p.severity === 'error'),
    skill: folder === false ? false : skillDir,
    ...(folder === false ? { project: skillDir } : {}),
    write: options.write === true,
    run,
    units: unitResults,
    files,
    problems,
    summary: {
      units: unitResults.length,
      proved: unitResults.filter((u) => u.state === 'passed' && u.from === 'test').length,
      declared: unitResults.filter((u) => u.state === 'passed' && u.from === 'declared').length,
      failed: count('failed'),
      files: files.filter(f => f.state !== 'extra').length,
      differ: files.filter((f) => f.state === 'differs' || f.state === 'missing').length,
      written: files.filter((f) => f.state === 'written').length,
      extra: files.filter((f) => f.state === 'extra').length,
    },
  };
  return { result, origin };
}

/** The regions of the test files the records name, and the records whose file cannot be read, each with what to say about it. */
function readRegions(records: Records, shown?: (abs: string) => string): { regions: Regions; unreadable: Map<AnyRecord, string> } {
  const all: AnyRecord[] = [...records.units, ...records.questions, ...records.files];
  const texts = new Map<string, string>();
  for (const abs of [...new Set(all.map((r) => r.abs))].sort()) {
    const text = readText(abs);
    if (text !== undefined) texts.set(abs, text);
  }
  const unreadable = new Map<AnyRecord, string>();
  for (const r of all) if (!texts.has(r.abs)) unreadable.set(r, unreadableFile(r));
  return { regions: collectRegions([...texts].map(([file, text]) => ({ file, text })), shown), unreadable };
}

type AnyRecord = ReadUnit | ReadQuestion | ReadFile;

/** The text of a file, or nothing when there is none at `abs` or it cannot be read. */
function readText(abs: string): string | undefined {
  try {
    return readFileSync(abs, 'utf8');
  } catch {
    return undefined;
  }
}

/**
 * What is wrong with a record whose file the proof cannot read, such as the URL of a bundle: the
 * examples and the code of its file would be left out of the build, and nothing would say so.
 */
function unreadableFile(r: AnyRecord): string {
  const what = r.kind === 'question' ? `\`ask('${r.id}')\`` : r.kind === 'file' ? `\`setup('${r.id}')\`` : `the unit \`${r.id}\``;
  return `the record of ${what} says it is declared in \`${r.file}\`, which is not a file the proof can read. The record's \`file\` must be the test file: an absolute path, or a path from the folder of skillunit.yaml. For a runner in a browser, the \`write\` given to \`createUnit\` must put the spec's path there`;
}

/** The origin of a line of the skill folder: the line of the build it stands for, through the formatter and edits by hand. */
function lookup(build: Build, skillDir: string, fromSkill: (abs: string) => string): OriginLookup {
  const files = new Map<string, BuiltFile>(build.files.map((f) => [f.file, f]));
  const maps = new Map<string, number[] | null>();
  return (file, line) => {
    const f = files.get(file);
    if (!f || !f.origins.length) return undefined;
    let map = maps.get(file);
    if (map === undefined) {
      const abs = join(skillDir, file);
      map = existsSync(abs) ? alignLines(f.text.split(/\r?\n/), readFileSync(abs, 'utf8').split(/\r?\n/)) : null;
      maps.set(file, map);
    }
    const at = map ? map[line - 1] : line - 1;
    const o = at === undefined ? undefined : f.origins[Math.min(at, f.origins.length - 1)];
    return o ? toOrigin(o, fromSkill) : undefined;
  };
}

function toOrigin(o: LineOrigin, fromSkill: (abs: string) => string): Origin {
  return { kind: 'test', file: fromSkill(o.file), line: o.line, unit: o.unit };
}

/** Validate every candidate before deleting any. A project can name its records freely. */
function emptyRecords(dir: string) {
  if (!existsSync(dir)) return;
  const records = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    if (!e.isFile() || !e.name.endsWith('.json') || e.name.startsWith('.')) continue;
    const path = join(dir, e.name);
    try {
      if (!checkRecord(JSON.parse(readFileSync(path, 'utf8')))) {
        records.push(path);
        continue;
      }
    } catch {
      // Unreadable and malformed files might also belong to the project.
    }
    throw new ConfigError(`Cannot clear proof.units. ${path} is not a valid SkillUnit record. Use a dedicated folder or move the file.`);
  }
  for (const path of records) rmSync(path, { force: true });
}

function outputLines(text: string): string[] {
  return text
    .replace(/\x1b\[[0-9;]*m/g, '')
    .split(/\r?\n/)
    .filter((l) => l.trim());
}

/** Where a finding about something no record declares points when the run failed. */
const SEE_RUN = 'see the finding on the run, first in the report';

/** What to do about a line of the skill folder that is not what the build gives. */
/**
 * The line, from 1, where the build has `BUILT_LINE` and the skill does not, when that line and
 * the blank line after it are all that differ; `null` otherwise.
 */
export function missingBuiltLine(built: string[], have: string[]): number | null {
  const at = built.indexOf(BUILT_LINE);
  if (at < 0 || have.includes(BUILT_LINE)) return null;
  const without = built.slice(0, at).concat(built.slice(built[at + 1] === '' ? at + 2 : at + 1));
  return without.length === have.length && without.every((line, i) => line === have[i]) ? at + 1 : null;
}

const WRITE_ADVICE = 'Run `skillunit proof --write` to update the skill. To change this text, change where it comes from: the skill folder is built.';

/** Blocks that differ reported per file; the rest are counted. */
const MAX_DIFFERENCES = 10;

/** The characters of a line a message shows. */
const SHOWN = 100;
/** How many characters before the first difference a cut line keeps. */
const BEFORE = 30;

function shownLine(line: string | undefined, none = 'nothing more', start = 0): string {
  if (line === undefined) return none;
  if (!line.trim()) return 'an empty line';
  const end = start + SHOWN;
  const cut = line.length <= SHOWN ? line : `${start > 0 ? '…' : ''}${line.slice(start, end)}${line.length > end ? '…' : ''}`;
  return `\`${cut.replace(/`/g, "'")}\``;
}

/**
 * The two sides of a difference as a message shows them. When one is longer than a message
 * shows, both are cut around the first character where they differ, so the difference is in
 * the message; `…` marks the side that was cut.
 */
function shownPair(build: string | undefined, skill: string | undefined): [string, string] {
  if (build === undefined || skill === undefined || (build.length <= SHOWN && skill.length <= SHOWN)) return [shownLine(build, 'nothing here'), shownLine(skill, 'nothing here')];
  let at = 0;
  while (at < build.length && at < skill.length && build[at] === skill[at]) at++;
  const start = Math.max(0, at - BEFORE);
  return [shownLine(build, 'nothing here', start), shownLine(skill, 'nothing here', start)];
}

const UNIT_HEADING = /^#{1,6}\s+(?:rule|decision|fact):\s*(\S+?)\s*#*\s*$/;
/** A row of a "Where to look" table: `| <when> | [<file>](<file>) |`. */
const INDEX_ROW = /^\|.*\[[^\]]*\]\(([^)\s]+)\)\s*\|\s*$/;

/**
 * In lines `from` up to `to` (from 1) of `file`, the first unit heading whose id the build has
 * nowhere, or the first row of an index table for a file the build does not give.
 */
function staleLine(file: string, lines: string[], from: number, to: number, units: Set<string>, files: Set<string>): { line: number; unit?: string; row?: string } | undefined {
  for (let i = from - 1; i < Math.min(to - 1, lines.length); i++) {
    const id = UNIT_HEADING.exec(lines[i]!)?.[1];
    if (id !== undefined && !units.has(id)) return { line: i + 1, unit: id };
    const href = INDEX_ROW.exec(lines[i]!)?.[1];
    if (href !== undefined && !/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(href)) {
      const target = posix.normalize(posix.join(posix.dirname(file), href));
      if (!files.has(target)) return { line: i + 1, row: target };
    }
  }
  return undefined;
}

/** The lines of a file: a line end at the end starts no line. */
function lineCount(text: string): number {
  return Math.max(1, text.split(/\r?\n/).length - (/\r?\n$/.test(text) ? 1 : 0));
}

/**
 * Formats each `text` as the file at its `abs` would be, on a hidden copy in the nearest folder
 * that exists. `proof.format` runs once, with every copy in place of `{file}`; when that run
 * fails, once per copy, so the error names the file it failed on and the others are formatted.
 */
function formatCopies(items: { text: string; abs: string }[], cfg: ProofConfig): (string | { output: string })[] {
  const copies = items.map(({ abs }) => {
    let dir = dirname(abs);
    while (!existsSync(dir) && dirname(dir) !== dir) dir = dirname(dir);
    return join(dir, `.${basename(abs, '.md')}.skillunit-build-${process.pid}.md`);
  });
  const format = (paths: string[]) => spawnSync(cfg.format!.replaceAll(FORMAT_FILE, paths.map(quote).join(' ')), { shell: true, cwd: cfg.cwd, encoding: 'utf8' });
  try {
    items.forEach((item, i) => writeFileSync(copies[i]!, item.text));
    if (items.length > 1 && format(copies).status === 0) return copies.map((copy) => readFileSync(copy, 'utf8'));
    return items.map((item, i) => {
      const copy = copies[i]!;
      // The run of every copy may have formatted this one, or left it half done.
      writeFileSync(copy, item.text);
      const run = format([copy]);
      if (run.status === 0) return readFileSync(copy, 'utf8');
      return { output: output(`${run.stderr ?? ''}${run.stdout ?? ''}`, [copy], item.abs) || (run.error?.message ?? `exit ${run.status}`) };
    });
  } finally {
    for (const copy of copies) rmSync(copy, { force: true });
  }
}

interface SettingsPlace {
  file: string;
  /** The line of `proof.<key>` in the settings, or of `proof:`, or 1. */
  line: (key?: string) => number;
}

function settingsPlace(configFile: string | undefined, skillDir: string): SettingsPlace {
  if (!configFile) return { file: 'skillunit.yaml', line: () => 1 };
  const lines = (() => {
    try {
      return readFileSync(configFile, 'utf8').split(/\r?\n/);
    } catch {
      return [];
    }
  })();
  const find = (re: RegExp) => lines.findIndex((l) => re.test(l)) + 1;
  return {
    file: relative(skillDir, configFile).split('\\').join('/'),
    line: (key) => (key ? find(new RegExp(`^\\s+${key}\\s*:`)) : 0) || find(/^proof\s*:/) || 1,
  };
}
