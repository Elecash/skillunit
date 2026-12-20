#!/usr/bin/env node
/**
 * The `skillunit` command. See README.md for the full reference.
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { listFiles } from './build/build.js';
import { readRecords, type Records } from './build/records.js';
import { COMMON_OPTIONS, EXIT, INIT, OPTIONS } from './commands.js';
import { CONFIG_FILE, loadConfig, thresholdsProblem, type Config, type ProofConfig, type Thresholds } from './config.js';
import { loadEnv } from './env.js';
import { Git } from './git.js';
import { init } from './init.js';
import { isProviderName, loadModel, ModelError, PROVIDER_NAMES, PROVIDERS, type ProviderName } from './models/index.js';
import { ConfigError } from './problems.js';
import { incompatibleRecords, NO_FOLDER, runFailure, runProof, runTests, undeclared, type ProofResult, type TestRun } from './proof/index.js';
import { buildReport, colorByDefault, render, REPORT_SCHEMA, REPORTERS, type Command, type ReporterName } from './report/index.js';
import { changedSelection, changedSkillFiles, targetScope } from './test/changed.js';
import { collectQuestions, type QuestionProblem } from './test/questions.js';
import { runAll, type Report } from './test/runner.js';
import { listUnits, unitHeadings } from './units/index.js';
import { readTargets, targetHeadings } from './units/targets.js';
import { normalizeSkillPath } from './unit/contract.js';

const ENV_WIDTH = Math.max(20, ...PROVIDER_NAMES.flatMap((name) => PROVIDERS[name].env.map((v) => v.length + 2)));
const pad = (s: string) => s.padEnd(ENV_WIDTH);
const envRole = (v: string) => (v.endsWith('_ACCOUNT_ID') ? 'account id' : v.endsWith('_API_TOKEN') ? 'API token' : 'key');
const ENVIRONMENT = PROVIDER_NAMES.flatMap((name) =>
  PROVIDERS[name].env.map((v) => `  ${pad(v)}${envRole(v)} of the ${name} provider, needed by test and check except with --dry-run`),
).join('\n');
const MODELS = PROVIDER_NAMES.map((name) => `${PROVIDERS[name].defaultModel} for ${name}`).join(', ');

const HELP = `SkillUnit checks that an agent skill still says what the code it describes does

Usage
  skillunit check [options]           proof and test: what CI runs
  skillunit proof [options]           run the tests that declare units, build the skill from the
                                      files and units they declare, and compare it with the skill folder
  skillunit test [options]            run the tests, then ask a decision model their questions
                                      about skill files or data from the tests
  skillunit init [skill]              create skillunit.yaml here, for that skill folder

Options
  --config <file>     settings file (default: ./skillunit.yaml, if it exists)
  --skill <dir>       folder with SKILL.md, instead of the one in the settings
  --reporter <name>   table (default), json, junit or github
  --json              the same as --reporter json
  --compact           proof, test and check, with the table reporter: one row per unit
  --no-run            proof, test and check: do not run proof.run; use the units already left

Options for test and check
  --dry-run           check that the questions can be asked and requests fit; send nothing
  --advisory          report a question that fails, and do not fail the run for it; the proof,
                      and a question that cannot be asked, still fail it
  --baseline          also ask each skill question without the skill text, to measure the
                      skill's lift and flag questions the model already answers without it
  --changed           ask about changed files or declarations since the merge base with --base
                      and check state when files outside the skill changed
  --base <ref>        with --changed: the ref to take the merge base with (default: the pull
                      request's target branch, else the default branch)
  --provider <name>   decision model provider, instead of the one in the settings: ${PROVIDER_NAMES.join(', ')}
  --model <name>      the provider's model (default: ${MODELS})
  --choice <0-1>      lowest probability that passes a choice test (default 0.5)
  --yes <0-1>         lowest P(yes) that passes an expected "yes" (default 0.7)
  --no <0-1>          highest P(yes) that passes an expected "no" (default 0.3)
  --margin <0-1>      how close to a threshold a verdict is marked borderline (default 0.13)

Options for proof
  --write             write the build to the skill folder instead of comparing

Exit codes
  0  every check passed (borderline verdicts allowed)
  1  a check failed
  2  the command itself was wrong: unknown option, missing file, no API key, bad settings

Environment
${ENVIRONMENT}

  Keys are also read from a .env file next to skillunit.yaml or in a folder above it, up to the
  git root.
`;

interface Args {
  config?: string;
  skill?: string;
  base?: string;
  dryRun: boolean;
  /** A question that fails is reported, and does not fail the run. */
  advisory: boolean;
  /** Also ask each skill question without the skill text to measure skill lift. */
  baseline: boolean;
  changed: boolean;
  write: boolean;
  noRun: boolean;
  reporter: ReporterName;
  compact: boolean;
  model?: string;
  provider?: ProviderName;
  thresholds: Partial<Thresholds>;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--version') || argv.includes('-v')) return print(`${version()}\n`);
  const command = argv[0] && !argv[0].startsWith('-') ? argv.shift()! : 'help';
  if (command === 'help' || argv.includes('--help') || argv.includes('-h')) return print(HELP);
  if (command === INIT) return initCommand(argv[0] ?? '.');
  if (!(command in OPTIONS)) usage(`unknown command "${command}". Run \`skillunit --help\`.`);
  await runCommand(command as Command, parseArgs(command as Command, argv));
}

function parseArgs(command: Command, argv: string[]): Args {
  const args: Args = { dryRun: false, advisory: false, baseline: false, changed: false, write: false, noRun: false, reporter: 'table', compact: false, thresholds: {} };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    const value = () => {
      const v = argv[++i];
      if (v === undefined) usage(`${flag} needs a value`);
      return v;
    };
    const fraction = () => {
      const v = Number(value());
      if (!(v >= 0 && v <= 1)) usage(`${flag} must be a number from 0 to 1`);
      return v;
    };
    if (flag.startsWith('-') && !([...COMMON_OPTIONS, ...OPTIONS[command]] as readonly string[]).includes(flag)) {
      usage(`${command} does not take ${flag}. Run \`skillunit --help\`.`);
    }
    if (flag === '--config') args.config = value();
    else if (flag === '--skill') args.skill = value();
    else if (flag === '--json') args.reporter = 'json';
    else if (flag === '--reporter') {
      const name = value();
      if (!(REPORTERS as readonly string[]).includes(name)) usage(`--reporter takes ${REPORTERS.join(', ')}`);
      args.reporter = name as ReporterName;
    } else if (flag === '--base') args.base = value();
    else if (flag === '--dry-run') args.dryRun = true;
    else if (flag === '--compact') args.compact = true;
    else if (flag === '--changed') args.changed = true;
    else if (flag === '--advisory') args.advisory = true;
    else if (flag === '--baseline') args.baseline = true;
    else if (flag === '--write') args.write = true;
    else if (flag === '--no-run') args.noRun = true;
    else if (flag === '--model') args.model = value();
    else if (flag === '--provider') {
      const name = value();
      if (!isProviderName(name)) usage(`--provider takes ${PROVIDER_NAMES.join(', ')}; any other provider goes in a model module`);
      args.provider = name;
    }
    else if (flag === '--choice') args.thresholds.choice = fraction();
    else if (flag === '--yes') args.thresholds.yes = fraction();
    else if (flag === '--no') args.thresholds.no = fraction();
    else if (flag === '--margin') args.thresholds.margin = fraction();
    else positional.push(flag);
  }
  if (args.base !== undefined && !args.changed) usage('--base only works with --changed');
  if ((command === 'test' || command === 'check') && positional.length) usage(`${command} takes no paths; use --skill and the settings`);
  else if (command === 'proof' && positional.length) usage('proof takes no paths; it builds `skill` from the tests, as the settings say');
  return args;
}

async function runCommand(command: Command, args: Args) {
  // `.env` next to the config file (the current folder without one), then up to the git root.
  const configFile = resolve(args.config ?? CONFIG_FILE);
  loadEnv(existsSync(configFile) ? dirname(configFile) : process.cwd());
  let config: Config;
  try {
    config = loadConfig(args.config);
  } catch (e) {
    usage((e as Error).message);
  }
  if (args.skill) config.skill = resolve(args.skill);
  if (args.provider && args.provider !== config.model.provider) config.model = { provider: args.provider };
  if (args.model) {
    if (config.model.provider === 'module') usage('--model sets the model of a provider that ships with SkillUnit; the settings use a model module. Add --provider to use one');
    config.model = { provider: config.model.provider, name: args.model };
  }
  // The settings were checked when they were read.
  const badThresholds = thresholdsProblem(args.thresholds, (key) => `--${key}`);
  if (badThresholds) usage(badThresholds);
  Object.assign(config.thresholds, args.thresholds);
  // `proof --write` builds the skill folder, so it may not exist yet.
  if (config.skill === false && args.write) usage('--write cannot be used when skill is false: there is no skill folder to write');
  if (config.skill !== false && !existsSync(config.skill) && !(command === 'proof' && args.write)) usage(`no skill folder at ${config.skill}`);

  // The skill and its questions both come from the records the tests leave: with no `proof`, there
  // is nothing to build, compare or ask.
  const testing = command === 'test' || command === 'check';
  if (!config.proof) {
    usage(`no \`proof\` in ${config.configFile ?? CONFIG_FILE}: the skill is built from the units and questions the tests declare, with \`setup()\`, \`unit()\` and \`ask()\`, and \`proof.run\` runs those tests`);
  }
  if (testing && !args.dryRun && config.model.provider !== 'module') {
    const missing = PROVIDERS[config.model.provider].env.filter((v) => !process.env[v]);
    if (missing.length) {
      usage(`${missing.join(' and ')} ${missing.length === 1 ? 'is' : 'are'} not set. Add ${missing.length === 1 ? 'it' : 'them'} to the environment, or to a .env file next to skillunit.yaml or at the root of the repository, or use --dry-run.`);
    }
  }

  try {
    let proofResult: ProofResult | undefined;
    let testResult: Report | undefined;
    // The proof first: it runs the tests that the questions come from.
    if (command === 'proof' || command === 'check') {
      proofResult = runProof({ skill: config.skill, config: config.proof, ...(config.configFile ? { configFile: config.configFile } : {}), write: args.write, noRun: args.noRun }).result;
    }
    // The units of the skill folder: the file each question is about, and the units the report
    // lists so the layers can be joined on them.
    const cfg = config.proof;
    const own = command === 'test' ? runTests(cfg, args.noRun) : undefined;
    const records = readRecords(cfg.units, cfg.cwd);
    const skill = config.skill;
    const targets = skill ? readTargets(skill, records) : [];
    if (own && skill && !targets.length && !existsSync(join(skill, 'SKILL.md'))) {
      usage(`no SKILL.md in ${skill}. Set \`skill\` in ${CONFIG_FILE} or pass --skill <dir>.`);
    }
    const skillUnits = !skill || !existsSync(skill) ? [] : !targets.length ? listUnits(skill) : [
      ...targets.flatMap(targetHeadings),
      ...records.files.flatMap(f => {
        if (f.status !== 'passed') return [];
        const file = normalizeSkillPath(f.skillFile);
        const path = join(skill, file);
        return existsSync(path) && !targets.some(t => t.file === file) ? unitHeadings(readFileSync(path, 'utf8'), file) : [];
      }),
    ];
    if (testing) {
      const model = await loadModel(config.model);
      const collected = collectQuestions(records.units, records.questions, config.skill, skillUnits, cfg.cwd);
      const owns =
        args.changed && targets.length
          ? targetScope(
              [...targets.map((t) => t.file), ...records.files.filter((f) => f.status === 'passed').map((f) => normalizeSkillPath(f.skillFile))],
              collected.questions,
            )
          : undefined;
      const changed = args.changed ? changedSkillFiles(config.skill, args.base, config.proof.cwd, owns) : undefined;
      const select = changed ? changedSelection(changed) : undefined;
      const problems = own ? recordProblems(cfg, own, records, config.skill) : [];
      if (own) {
        for (const doc of targets) for (const p of doc.problems) problems.push({ message: p.message, unit: p.unit });
      }
      testResult = await runAll(config, model, collected, { dryRun: args.dryRun, advisory: args.advisory, baseline: args.baseline, problems, leftOut: leftOut(records), ...(own ? { run: own.run } : {}), ...(select ? { select } : {}) });
      if (changed) testResult.changed = { ref: changed.ref, commit: changed.commit };
    }
    const report = buildReport(command, {
      units: skillUnits.map((u) => {
        const built = proofResult ? proofResult.units.find((p) => p.id === u.id && p.file === u.file) : undefined;
        return { id: u.id, kind: u.kind, file: u.file, line: u.line, ...(built ? { from: built.from, ...(built.test ? { test: built.test } : {}) } : {}) };
      }),
      ...(proofResult ? { proof: proofResult } : {}),
      ...(testResult ? { test: testResult } : {}),
    });
    const root = args.reporter === 'github' ? repositoryRoot(process.cwd()) : undefined;
    print(render(report, args.reporter, { cwd: process.cwd(), ...(root ? { root } : {}), color: args.reporter === 'table' && colorByDefault(), compact: args.compact }));
    process.exitCode = report.ok ? EXIT.passed : EXIT.failed;
  } catch (e) {
    if (e instanceof ConfigError || e instanceof ModelError) usage(e.message);
    throw e;
  }
}

/**
 * What `test` on its own reports about the tests it ran, which `check` leaves to its proof: a run
 * that did not exit with 0, a record that is not valid, and a test that failed, whose questions
 * were not asked. With no record at all, as after `--no-run` with an empty `proof.units`, no
 * `setup()` declares any file of the skill folder, and each is an error, as in the proof.
 */
function recordProblems(cfg: ProofConfig, own: TestRun, records: Records, skill: string | false): QuestionProblem[] {
  const out: QuestionProblem[] = [];
  const leftRecords = records.units.length + records.questions.length + records.files.length > 0;
  const failure = runFailure(cfg, own, leftRecords);
  if (failure) out.push({ message: failure, run: true });
  else if (skill !== false && !leftRecords && !records.problems.length) {
    for (const name of listFiles(skill)) out.push({ declared: { file: join(skill, name), line: 1 }, message: undeclared(name) });
  }
  if (skill === false) {
    for (const r of incompatibleRecords(records)) out.push({ declared: { file: r.abs, line: r.line }, message: NO_FOLDER });
  }
  for (const p of records.problems) out.push({ ...(p.test?.unit ? { unit: p.test.unit } : {}), declared: p.test ? { file: p.test.file, line: p.test.line } : { file: p.path, line: 1 }, message: p.message });
  for (const r of [...records.units, ...records.questions]) {
    if (r.status !== 'failed') continue;
    const what = r.kind === 'question' ? `\`ask('${r.id}')\` failed, so it was not asked` : `the test of the unit \`${r.id}\` failed, so its questions were not asked`;
    out.push({ id: r.id, ...(r.kind === 'question' ? {} : { unit: r.id }), declared: { file: r.abs, line: r.line }, message: `${what}: ${r.error}` });
  }
  return out;
}

/** How many questions the failed tests declare: those of a unit whose test failed, and each `ask()` that failed. */
function leftOut(records: Records): number {
  const asked = (ask: unknown) => (Array.isArray(ask) ? ask.length : ask ? 1 : 0);
  return records.units.filter((r) => r.status === 'failed').reduce((n, r) => n + asked(r.ask), 0) + records.questions.filter((r) => r.status === 'failed').length;
}

// ---------------------------------------------------------------- init

function initCommand(dir: string) {
  try {
    for (const line of init(dir)) print(`${line}\n`);
  } catch (e) {
    if (e instanceof ConfigError) usage(e.message);
    throw e;
  }
}

// ---------------------------------------------------------------- helpers

/** The repository the command runs in: `GITHUB_WORKSPACE` in GitHub Actions, else git's top folder. */
function repositoryRoot(cwd: string): string | undefined {
  const workspace = process.env.GITHUB_WORKSPACE;
  if (workspace && !relative(resolve(workspace), cwd).startsWith('..')) return resolve(workspace);
  try {
    return new Git(cwd).top() ?? undefined;
  } catch {
    return undefined;
  }
}

function version(): string {
  try {
    return JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version;
  } catch {
    return 'unknown';
  }
}

// Nothing here calls `process.exit`: a command sets `process.exitCode` and the process ends once
// stdout and stderr are written. On a pipe those writes are asynchronous, and an exit right
// after them cut the output at the 64 KB the pipe holds.

function print(text: string) {
  process.stdout.write(text);
}

/** Thrown by `usage` and caught by `main`, so that the process ends with this code. */
class Exit extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}

/**
 * A usage or configuration error: a diagnostic on stderr, and exit 2. When the arguments ask for
 * JSON, stdout gets a JSON object with the error too, so a script that parses stdout does not
 * read an empty string.
 */
function usage(message: string): never {
  process.stderr.write(`skillunit: ${message}\n`);
  const argv = process.argv.slice(2);
  const json = argv.includes('--json') || argv.some((a, i) => a === '--reporter' && argv[i + 1] === 'json');
  if (json) {
    const command = argv[0] && !argv[0].startsWith('-') ? argv[0] : null;
    process.stdout.write(`${JSON.stringify({ schema: REPORT_SCHEMA, command, ok: false, error: { exit: EXIT.usage, message } }, null, 2)}\n`);
  }
  throw new Exit(EXIT.usage);
}

main().catch((e: unknown) => {
  if (!(e instanceof Exit)) throw e;
  process.exitCode = e.code;
});
