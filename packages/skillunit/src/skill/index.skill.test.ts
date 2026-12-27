// The file `SKILL.md` of SkillUnit's own skill: its `setup()`, then its units in the order the file shows them.
// The region `skill:skillunit` is the code under its description.
// #region skill:skillunit
import { setup, unit } from 'skillunit/vitest';
// #endregion
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect } from 'vitest';
import { INIT, OPTIONS } from '../commands.js';
import { CONFIG_FILE } from '../config.js';
import { BUILT_LINE, SKILL_INDEX } from '../unit/contract.js';
import { BIN, cleanUp, cli, command, option, project, report, scratch, type Command } from './helpers.js';

afterEach(cleanUp);

setup('skillunit', {
  file: SKILL_INDEX,
  title: 'SkillUnit',
  description: 'SkillUnit keeps AI instructions and generated skill references in sync with your codebase through deterministic tests.',
  frontmatter: {
    name: 'skillunit',
    description: `Keep AI instructions and agent skills in sync with code using SkillUnit. Use when a project has ${CONFIG_FILE}, when its tests call ${unit.name}() or ${setup.name}() from skillunit, or when the user asks to add SkillUnit to a project.`,
  },
});

const write = option('check', '--write');

/** A project whose skill has one file and one unit, built. */
async function built() {
  const p = await project((r) => {
    r.setup('demo', { file: 'SKILL.md', title: 'Demo', description: 'A skill to try SkillUnit on.', frontmatter: { name: 'demo', description: 'Use it to try SkillUnit.' } });
    r.unit('wait-before-retry', { when: 'a request is sent again.', do: 'wait before each new attempt.' });
  });
  p.proof({ write: true });
  return p;
}

describe('SKILL.md', () => {
  unit(
    'skill-folder-is-built',
    {
      when: 'a generated line is wrong, or a unit has to change.',
      do: `change the test that declares the line, then run \`${BIN} ${command('check')} ${write}\`; a built file starts with \`${BUILT_LINE}\`, under the frontmatter in \`${SKILL_INDEX}\`. Edit hand-written prose outside target blocks directly.`,
      evenWhen: `the change is one word: the next \`${command('check')}\` reports the edit, and \`${write}\` puts the built line back.`,
    },
    async () => {
      const p = await built();
      const file = join('skill', 'SKILL.md');
      const builtText = p.read(file);
      expect(builtText).toContain(`---\n\n${BUILT_LINE}\n\n# Demo\n`);
      p.write(file, builtText.replace('wait before each new attempt.', 'wait a little before each new attempt.'));
      const found = p.proof();
      expect(found.ok).toBe(false);
      expect(found.problems).toHaveLength(1);
      expect(found.problems[0]).toMatchObject({ unit: 'wait-before-retry', lines: { build: 'Do: wait before each new attempt.', skill: 'Do: wait a little before each new attempt.' } });
      expect(found.problems[0]!.origin?.file).toMatch(/skill\.test\.ts$/);
      expect(p.proof({ write: true }).files).toEqual([{ file: 'SKILL.md', state: 'written' }]);
      expect(p.read(file)).toBe(builtText);
      expect(p.proof().ok).toBe(true);
    },
  );

  unit('commands', { when: `an agent runs \`${BIN}\`.` }, async (u) => {
    const does: Record<Command, string> = {
      init: `writes \`${CONFIG_FILE}\``,
      check: 'runs the configured tests, verifies target sections and generated files, and reports any drift (use `--dry-run` to preview diffs or `--write` to apply updates)',
    };
    expect(Object.keys(does).sort()).toEqual([INIT, ...Object.keys(OPTIONS)].sort());
    const empty = scratch('init');
    await cli(empty, [INIT, 'skill']);
    expect(existsSync(join(empty, CONFIG_FILE)), `${INIT} writes ${CONFIG_FILE}`).toBe(true);
    const p = await built();
    const ran = report(await cli(p.root, [command('check'), '--json']));
    expect(ran.ok).toBe(true);
    expect(ran.proof?.configured).toBe(true);
    u.value(Object.entries(does).map(([name, what]) => `\`${BIN} ${name}\` ${what}.`).join(' '));
  });
});
