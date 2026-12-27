/**
 * The commands of `skillunit`, the options each takes, and the codes it exits with.
 * `cli.ts` reads them; they live here so tests can inspect the CLI contract without executing it.
 */
import type { Command } from './report/types.js';

/** Options every command except `init` takes. */
export const COMMON_OPTIONS = ['--config', '--skill', '--reporter', '--json'] as const;

/** Options each command takes, besides `COMMON_OPTIONS`. */
export const OPTIONS = {
  check: ['--compact', '--write', '--dry-run', '--no-run'],
} as const satisfies Record<Command, readonly string[]>;

/** The command that scaffolds `skillunit.yaml`; it takes an optional skill directory. */
export const INIT = 'init';

/** Commands removed in SkillUnit 1.0, mapped to explicit migration messages. */
export const REMOVED_COMMANDS: Record<string, string> = {
  proof: '`skillunit proof` was replaced by `skillunit check` (and `skillunit check --write`) in SkillUnit 1.0.',
  test: '`skillunit test` (decision-model questions) was removed in SkillUnit 1.0. Run `skillunit check` for deterministic checks, or use independent evals for LLM testing.',
};

/** Flags removed in SkillUnit 1.0 (decision-model evaluation options). */
export const REMOVED_FLAGS: ReadonlySet<string> = new Set([
  '--provider',
  '--model',
  '--choice',
  '--yes',
  '--no',
  '--margin',
  '--advisory',
  '--baseline',
  '--changed',
  '--base',
]);

/** What the process exits with. */
export const EXIT = {
  /** Every check passed. */
  passed: 0,
  /** A check failed or Markdown drifted from code. */
  failed: 1,
  /** The command or configuration was invalid (unknown option, missing file, bad settings). */
  usage: 2,
} as const;
