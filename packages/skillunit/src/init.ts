/**
 * `skillunit init [skill folder]`: writes `skillunit.yaml` in the current folder, the project
 * root, so every other command runs from there with no `--config`. The runner is the one the
 * `devDependencies` of `package.json` have: its entry is what the steps import from.
 */
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { CONFIG_FILE } from './config.js';
import { ConfigError } from './problems.js';
import { RUNNERS, runnersOf, type Runner } from './runners.js';
import { and } from './unit/text.js';

/** Where the docs give the records a test in another language writes. */
export const CONTRACT = 'https://github.com/Elecash/skillunit/blob/main/docs/proof.md#the-json-contract';

/** Where the docs list the entries of the runners. */
export const RUNNERS_DOC = 'https://github.com/Elecash/skillunit/blob/main/docs/proof.md#runners';

/** The `proof.run` `init` suggests. A run of the tests may strip the types, as Vitest's does, so with a `tsconfig.json` the type-check runs first. */
export function suggestedRun(typed: boolean, runner: Runner = RUNNERS[0]!): string {
  return `${typed ? 'npx tsc --noEmit && ' : ''}${runner.run(runner.file)}`;
}

function config(skill: string, typed: boolean, runner: Runner | undefined): string {
  const files = runner && runner.entry !== 'vitest' ? `test file that declares them: ${runner.file}` : 'test files that declare them: *.skill.test.ts';
  return `${[
    '# SkillUnit settings. Reference: https://github.com/Elecash/skillunit#readme',
    `skill: ${skill}`.padEnd(32) + '# folder with SKILL.md',
    '# context: "One sentence about what the skill is for."',
    '# To build the skill from the files and units your tests declare:',
    `# proof: { run: "${suggestedRun(typed, runner)}" }   # ${typed ? 'the type-check, then ' : ''}the ${files}`,
  ].join('\n')}\n`;
}

/** Writes the files in `cwd` for the skill in `dir`. Returns what to print. */
export function init(dir: string, cwd = process.cwd()): string[] {
  const configPath = join(cwd, CONFIG_FILE);
  if (existsSync(configPath)) throw new ConfigError(`${CONFIG_FILE} already exists in ${cwd}`);

  const skillDir = resolve(cwd, dir);
  const path = relative(cwd, skillDir).split(sep).join('/');
  const skill = path === '' ? '.' : path.startsWith('..') ? path : `./${path}`;
  const found = runnersOf(devDependencies(join(cwd, 'package.json')));
  writeFileSync(configPath, config(skill, existsSync(join(cwd, 'tsconfig.json')), found[0]));

  const out = [`created ${CONFIG_FILE}`];
  if (!existsSync(join(skillDir, 'SKILL.md'))) out.push(`there is no SKILL.md in ${skill} yet: the steps below build it from your tests`);
  const from = found.length === 1 ? `after \`import { ask, setup, unit } from 'skillunit/${found[0]!.entry}'\`` : 'from the entry of the runner that runs it';
  out.push(`next: in a test, declare each file of the skill with \`setup()\` and each unit with \`unit()\`, ${from}, and set \`proof.run\` in ${CONFIG_FILE} to the command that runs those tests`);
  if (found.length !== 1) out.push(`the entries of the runners: ${RUNNERS_DOC} (the \`devDependencies\` here have ${found.length ? and(found.map((r) => r.name)) : 'none of them'})`);
  // A browser writes no files, so Cypress's entry has a half that runs in Node.
  if (found.length === 1 && found[0]!.entry === 'cypress') out.push(`in \`setupNodeEvents\` of the Cypress config, call \`skillunit(on, config)\`, from \`skillunit/cypress/plugin\``);
  out.push(
    `then: run \`skillunit proof --write\` to build ${skill}, and \`skillunit check\` to check it`,
  );
  // No `package.json`: the tests may be in another language, which writes the records itself.
  if (!existsSync(join(cwd, 'package.json'))) out.push(`no package.json here: a test in another runner or language writes the records itself, as the JSON contract says: ${CONTRACT}`);
  return out;
}

/** The `devDependencies` of a `package.json`; none when it is not there or cannot be read. */
function devDependencies(path: string): Record<string, unknown> {
  try {
    const found = (JSON.parse(readFileSync(path, 'utf8')) as { devDependencies?: unknown }).devDependencies;
    return found && typeof found === 'object' ? (found as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}
