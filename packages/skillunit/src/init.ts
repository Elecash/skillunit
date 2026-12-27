/**
 * `skillunit init [skill folder]`: writes a minimal `skillunit.yaml` in the current folder
 * for projects that use `setup()` file generation or configured batch checks (`skillunit check`).
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { CONFIG_FILE } from './config.js';
import { ConfigError } from './problems.js';
import { RUNNERS, runnersOf, type Runner } from './runners.js';
import { and } from './unit/text.js';

export const CONTRACT = 'https://github.com/Elecash/skillunit/blob/main/docs/generate.md#the-json-contract';
export const RUNNERS_DOC = 'https://github.com/Elecash/skillunit/blob/main/docs/cli.md#runners';

/** The `run` command `init` suggests. With a `tsconfig.json`, type-checking runs first. */
export function suggestedRun(typed: boolean, runner: Runner = RUNNERS[0]!): string {
  return `${typed ? 'npx tsc --noEmit && ' : ''}${runner.run(runner.file)}`;
}

function configText(skill: string, typed: boolean, runner: Runner | undefined): string {
  const files = runner && runner.entry !== 'vitest' ? `test file that declares them: ${runner.file}` : 'test files that declare them: *.skill.test.ts';
  return `${[
    '# SkillUnit settings. Reference: https://skillunit.dev/docs/configuration/',
    `skill: ${skill}`.padEnd(32) + '# base folder for target and generated Markdown files',
    `run: "${suggestedRun(typed, runner)}"   # ${typed ? 'type-check, then ' : ''}${files}`,
  ].join('\n')}\n`;
}

/** Writes `skillunit.yaml` in `cwd` for `dir` without overwriting an existing config. */
export function init(dir: string, cwd = process.cwd()): string[] {
  const configPath = join(cwd, CONFIG_FILE);
  if (existsSync(configPath)) throw new ConfigError(`${CONFIG_FILE} already exists in ${cwd}`);

  const skillDir = resolve(cwd, dir);
  const path = relative(cwd, skillDir).split(sep).join('/');
  const skill = path === '' ? '.' : path.startsWith('..') ? path : `./${path}`;
  const found = runnersOf(devDependencies(join(cwd, 'package.json')));
  writeFileSync(configPath, configText(skill, existsSync(join(cwd, 'tsconfig.json')), found[0]));

  const out = [`created ${CONFIG_FILE}`];
  const from = found.length === 1 ? `after \`import { setup, unit } from 'skillunit/${found[0]!.entry}'\`` : 'from the entry of the runner that runs it';
  out.push(`next: verify or sync sections in existing Markdown with \`unit(id, { target: './SKILL.md#section' }, ...)\`, or generate full reference files with \`setup()\` ${from}`);
  if (found.length !== 1) out.push(`the entries of the runners: ${RUNNERS_DOC} (the \`devDependencies\` here have ${found.length ? and(found.map((r) => r.name)) : 'none of them'})`);
  if (found.length === 1 && found[0]!.entry === 'cypress') out.push(`in \`setupNodeEvents\` of the Cypress config, call \`skillunit(on, config)\`, from \`skillunit/cypress/plugin\``);
  out.push(`then: run \`skillunit check --dry-run\` to preview Markdown diffs, \`skillunit check --write\` to apply them, and \`skillunit check\` in CI`);
  if (!existsSync(join(cwd, 'package.json'))) out.push(`no package.json here: a test in another runner or language writes the records itself, as the JSON contract says: ${CONTRACT}`);
  return out;
}

function devDependencies(path: string): Record<string, unknown> {
  try {
    const found = (JSON.parse(readFileSync(path, 'utf8')) as { devDependencies?: unknown }).devDependencies;
    return found && typeof found === 'object' ? (found as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
