/**
 * `skillunit.yaml`: optional project settings for configured batch runs (`skillunit check`),
 * whole-file `setup()` generation, custom record directories, or Markdown formatting.
 *
 *   skill: ./skills/my-skill                  # base folder for target and generated files (default: .)
 *   run: "npx tsc --noEmit && npx vitest run" # test command run through the shell
 *   units: ./tmp/skill-units                  # where tests leave their JSON records (default)
 *   format: "npx prettier --write {file}"     # run once on generated setup() Markdown files
 */
import { existsSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { parse } from 'yaml';
import { ConfigError } from './problems.js';

export interface ProofConfig {
  /** The project's tests, run through the shell from `cwd`. Without it, existing records in `units` are used. */
  run?: string;
  /** Absolute folder where tests write their JSON unit records. */
  units: string;
  /** A command with `{file}`, run once on fully generated `setup()` Markdown files. */
  format?: string;
  /** Folder of `skillunit.yaml` (or `process.cwd()` without one): commands start there. */
  cwd: string;
}

export interface Config {
  /** Absolute path of the base skill/docs folder. */
  skill: string;
  /** Absolute folder of the config file, when loaded from disk. */
  configDir?: string;
  /** Absolute path of the config file, when loaded from disk. */
  configFile?: string;
  /** Execution settings for `skillunit check`. Always populated with defaults. */
  proof: ProofConfig;
}

/** Placeholder in `format` replaced with generated Markdown paths. */
export const FORMAT_FILE = '{file}';

/** Default directory where tests leave JSON records, relative to `skillunit.yaml`. */
export const DEFAULT_PROOF_UNITS = './tmp/skill-units';

/** Default settings filename. */
export const CONFIG_FILE = 'skillunit.yaml';

/** Valid top-level keys of `skillunit.yaml` in SkillUnit 1.0. */
export const SETTINGS_KEYS = ['skill', 'run', 'units', 'format'] as const;
const KEYS = new Set<string>(SETTINGS_KEYS);

const REMOVED_MODEL_KEYS = new Set(['context', 'model', 'thresholds']);

/**
 * Loads `skillunit.yaml` at `path`, or `./skillunit.yaml` if present. Without a file,
 * defaults to the current working directory. Rejects removed 0.7 keys with migration guidance.
 */
export function loadConfig(path?: string): Config {
  const file = resolve(path ?? CONFIG_FILE);
  if (!existsSync(file)) {
    if (path) throw new ConfigError(`config file not found: ${file}`);
    const cwd = resolve('.');
    return { skill: cwd, proof: { units: resolve(cwd, DEFAULT_PROOF_UNITS), cwd } };
  }

  const raw = parse(readFileSync(file, 'utf8')) ?? {};
  const fail = (msg: string) => new ConfigError(`${file}: ${msg}`);
  if (typeof raw !== 'object' || Array.isArray(raw)) throw fail('expected a mapping at the top level');

  for (const key of Object.keys(raw)) {
    if (key === 'proof') {
      throw fail(
        '`proof` was flattened in SkillUnit 1.0: move `run`, `units`, and `format` to the top level of skillunit.yaml (for example `run: "npx vitest run skill.test"`).',
      );
    }
    if (REMOVED_MODEL_KEYS.has(key)) {
      throw fail(
        `\`${key}\` was removed in SkillUnit 1.0 (decision-model evaluations are no longer part of \`skillunit\`). Remove \`${key}\` from skillunit.yaml, or use independent evals for LLM testing.`,
      );
    }
    if (!KEYS.has(key)) {
      throw fail(`unknown key \`${key}\` (allowed: ${SETTINGS_KEYS.join(', ')})`);
    }
  }

  const root = dirname(file);
  let skill = root;
  if (raw.skill !== undefined) {
    if (raw.skill === false) {
      throw fail('`skill: false` was removed in SkillUnit 1.0 (it was only for decision-model `ask()` state tests). Set `skill` to the folder containing your Markdown files, such as `.` or `./skills/my-skill`.');
    }
    if (typeof raw.skill !== 'string' || !raw.skill.trim()) throw fail('`skill` must be a folder path, such as `.` or `./skills/my-skill`');
    skill = resolve(root, raw.skill);
  }

  const proof: ProofConfig = { units: resolve(root, DEFAULT_PROOF_UNITS), cwd: root };
  if (raw.run !== undefined) {
    if (typeof raw.run !== 'string' || !raw.run.trim()) throw fail('`run` must be a command, such as `npx vitest run`');
    proof.run = raw.run;
  }
  if (raw.units !== undefined) {
    if (typeof raw.units !== 'string' || !raw.units.trim()) throw fail('`units` must be a folder path');
    proof.units = resolve(root, raw.units);
  }
  if (raw.format !== undefined) {
    if (typeof raw.format !== 'string' || !raw.format.includes(FORMAT_FILE)) {
      throw fail(`\`format\` must be a command containing \`${FORMAT_FILE}\` where generated Markdown files go`);
    }
    proof.format = raw.format;
  }

  return { skill, configDir: root, configFile: file, proof };
}
