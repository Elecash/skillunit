#!/usr/bin/env node
/**
 * The `skillunit` command. Keep AI instructions in sync with your code deterministically.
 */
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { readRecords } from './build/records.js';
import { COMMON_OPTIONS, EXIT, INIT, OPTIONS, REMOVED_COMMANDS, REMOVED_FLAGS } from './commands.js';
import { loadConfig, type Config } from './config.js';
import { Git } from './git.js';
import { init } from './init.js';
import { ConfigError } from './problems.js';
import { runProof } from './proof/index.js';
import { buildReport, colorByDefault, render, REPORT_SCHEMA, REPORTERS, type Command, type ReporterName } from './report/index.js';
import { normalizeSkillPath } from './unit/contract.js';
import { listUnits, unitHeadings } from './units/index.js';
import { readTargets, targetHeadings } from './units/targets.js';

const HELP = `SkillUnit keeps AI instructions (SKILL.md, AGENTS.md, CLAUDE.md) in sync with your code

Usage
  skillunit check [options]           run configured tests, verify target and generated Markdown
                                      files against code, and fail on drift (exit 1)
  skillunit init [skill]              create a minimal skillunit.yaml here

Options for check
  --write             apply valid updates to target and generated Markdown files
  --dry-run           preview the exact unified Markdown diffs without writing (exits 1 on drift)
  --no-run            do not run \`run\` from skillunit.yaml; use records already in \`units\`
  --compact           table reporter: one row per unit
  --config <file>     settings file (default: ./skillunit.yaml, if it exists)
  --skill <dir>       base skill/docs folder, overriding \`skill\` in skillunit.yaml
  --reporter <name>   table (default), json, junit or github
  --json              the same as --reporter json

Exit codes
  0  every check passed (no drift)
  1  a test failed or Markdown drifted from code
  2  usage or configuration error
`;

interface Args {
  config?: string;
  skill?: string;
  dryRun: boolean;
  write: boolean;
  noRun: boolean;
  reporter: ReporterName;
  compact: boolean;
}

async function main() {
  const argv = process.argv.slice(2);
  if (argv.includes('--version') || argv.includes('-v')) return print(`${version()}\n`);
  const command = argv[0] && !argv[0].startsWith('-') ? argv.shift()! : 'help';
  if (command === 'help' || argv.includes('--help') || argv.includes('-h')) return print(HELP);
  if (command === INIT) return initCommand(argv[0] ?? '.');
  if (command in REMOVED_COMMANDS) usage(REMOVED_COMMANDS[command]!);
  if (!(command in OPTIONS)) usage(`unknown command "${command}". Run \`skillunit --help\`.`);
  await runCommand(command as Command, parseArgs(command as Command, argv));
}

function parseArgs(command: Command, argv: string[]): Args {
  const args: Args = { dryRun: false, write: false, noRun: false, reporter: 'table', compact: false };
  const positional: string[] = [];
  for (let i = 0; i < argv.length; i++) {
    const flag = argv[i]!;
    const value = () => {
      const v = argv[++i];
      if (v === undefined) usage(`${flag} needs a value`);
      return v;
    };
    if (REMOVED_FLAGS.has(flag)) {
      usage(`${flag} was removed in SkillUnit 1.0 (decision-model evaluations are no longer part of \`skillunit\`). Run \`skillunit check\` for deterministic verification.`);
    }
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
    } else if (flag === '--dry-run') args.dryRun = true;
    else if (flag === '--compact') args.compact = true;
    else if (flag === '--write') args.write = true;
    else if (flag === '--no-run') args.noRun = true;
    else positional.push(flag);
  }
  if (args.write && args.dryRun) usage('--dry-run cannot be combined with --write');
  if (positional.length) usage(`${command} takes no paths; use --skill or skillunit.yaml`);
  return args;
}

async function runCommand(command: Command, args: Args) {
  let config: Config;
  try {
    config = loadConfig(args.config);
  } catch (e) {
    usage((e as Error).message);
  }
  if (args.skill) config.skill = resolve(args.skill);
  if (!existsSync(config.skill) && !args.write) usage(`no skill folder at ${config.skill}`);

  try {
    const proofResult = runProof({
      skill: config.skill,
      config: config.proof,
      ...(config.configFile ? { configFile: config.configFile } : {}),
      write: args.write,
      dryRun: args.dryRun,
      noRun: args.noRun,
    }).result;

    const records = readRecords(config.proof.units, config.proof.cwd);
    const skill = config.skill;
    const targets = readTargets(skill, records);
    const skillUnits = !existsSync(skill)
      ? []
      : !targets.length
        ? listUnits(skill)
        : [
            ...targets.flatMap(targetHeadings),
            ...records.files.flatMap((f) => {
              if (f.status !== 'passed') return [];
              const file = normalizeSkillPath(f.skillFile);
              const path = join(skill, file);
              return existsSync(path) && !targets.some((t) => t.file === file) ? unitHeadings(readFileSync(path, 'utf8'), file) : [];
            }),
          ];

    const report = buildReport(command, {
      units: skillUnits.map((u) => {
        const built = proofResult.units.find((p) => p.id === u.id && p.file === u.file);
        return { id: u.id, kind: u.kind, file: u.file, line: u.line, ...(built ? { from: built.from, ...(built.test ? { test: built.test } : {}) } : {}) };
      }),
      proof: proofResult,
    });
    const root = args.reporter === 'github' ? repositoryRoot(process.cwd()) : undefined;
    print(render(report, args.reporter, { cwd: process.cwd(), ...(root ? { root } : {}), color: args.reporter === 'table' && colorByDefault(), compact: args.compact }));
    process.exitCode = report.ok ? EXIT.passed : EXIT.failed;
  } catch (e) {
    if (e instanceof ConfigError) usage(e.message);
    throw e;
  }
}

function initCommand(dir: string) {
  try {
    for (const line of init(dir)) print(`${line}\n`);
  } catch (e) {
    if (e instanceof ConfigError) usage(e.message);
    throw e;
  }
}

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

function print(text: string) {
  process.stdout.write(text);
}

class Exit extends Error {
  constructor(readonly code: number) {
    super(`exit ${code}`);
  }
}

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
