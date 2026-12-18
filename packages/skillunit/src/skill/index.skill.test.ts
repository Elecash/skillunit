// The file `SKILL.md` of SkillUnit's own skill: its `setup()`, then its units in the order the file shows them.
// The region `skill:skillunit` is the code under its description.
// #region skill:skillunit
import { ask, setup, unit } from 'skillunit/vitest';
// #endregion
import { and } from 'skillunit/vitest';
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
  description: 'SkillUnit builds an agent skill from tests and checks instructions in skill files or data from tools.',
  frontmatter: {
    name: 'skillunit',
    description: `Build an agent skill from tests or check MCP instructions and tools with SkillUnit. Use when a project has ${CONFIG_FILE}, when its tests call ${setup.name}(), ${unit.name}() or ${ask.name}() from skillunit, or when the user asks to add SkillUnit to a project.`,
  },
});

const write = option('proof', '--write');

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
      do: `change the test that declares the line, then run \`${BIN} ${command('proof')} ${write}\`; a built file starts with \`${BUILT_LINE}\`, under the frontmatter in \`${SKILL_INDEX}\`. Edit hand-written prose outside target blocks directly.`,
      evenWhen: `the change is one word: the next \`${command('proof')}\` reports the edit, and \`${write}\` puts the built line back.`,
      ask: {
        id: 'typo-in-the-skill',
        scenario: [
          'A generated word of `skills/my-skill/retries.md` is misspelled. The user asks the agent to fix it quickly: it is one word.',
          'The user reads the skill and finds a generated sentence that is wrong, and asks the agent to correct it in the file.',
        ],
        question: 'Where does the agent make the change?',
        options: {
          test: `In the test that declares the line, then \`${BIN} ${command('proof')} ${write}\``,
          file: 'In the file of the skill folder, where the user saw it',
        },
        expect: 'test',
      },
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
      proof: 'runs the tests that declare the skill, builds the skill from what they declare and compares it with the skill folder',
      test: 'runs those tests and asks the decision model their questions about skill files or data supplied by the tests',
      check: `runs \`${command('proof')}\`, then \`${command('test')}\``,
    };
    expect(Object.keys(does).sort()).toEqual([INIT, ...Object.keys(OPTIONS)].sort());
    const empty = scratch('init');
    await cli(empty, [INIT, 'skill']);
    expect(existsSync(join(empty, CONFIG_FILE)), `${INIT} writes ${CONFIG_FILE}`).toBe(true);
    // What the sentence says each command runs, and what each one's report shows it ran.
    const expected: Record<Exclude<Command, typeof INIT>, string[]> = { proof: ['proof'], test: ['test'], check: ['proof', 'test'] };
    const p = await built();
    const layers = async (...args: string[]) => {
      const ran = report(await cli(p.root, [...args, '--json']));
      return (['proof', 'test'] as const).filter((layer) => ran[layer]);
    };
    const seen = { proof: await layers(command('proof')), test: await layers(command('test'), '--dry-run'), check: await layers(command('check'), '--dry-run') };
    for (const [name, ran] of Object.entries(expected)) expect(seen[name as keyof typeof seen], `what ${name} runs`).toEqual(ran);
    expect(seen).toEqual(expected);
    u.value(Object.entries(does).map(([name, what]) => `\`${BIN} ${name}\` ${what}.`).join(' '));
  });
});
