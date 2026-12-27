// The file `setup.md` of SkillUnit's own skill: its `setup()`, then its units in the order the file shows them.
import { existsSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { and, code, key, setup, unit } from 'skillunit/vitest';
import { afterEach, describe, expect } from 'vitest';
import { INIT } from '../commands.js';
import { CONFIG_FILE, DEFAULT_PROOF_UNITS, FORMAT_FILE, loadConfig, SETTINGS_KEYS } from '../config.js';
import { init, RUNNERS_DOC, suggestedRun } from '../init.js';
import { runTests } from '../proof/layer.js';
import { RUNNERS } from '../runners.js';
import { SKILL_INDEX } from '../unit/contract.js';
import { BIN, cleanUp, cli, command, entry, option, project, scratch } from './helpers.js';

afterEach(cleanUp);

type Setting = (typeof SETTINGS_KEYS)[number];
const setting = key<Record<Setting, unknown>>;

setup('setup', {
  file: 'setup.md',
  title: 'SkillUnit — setting up a project',
  when: `Add SkillUnit to a project with \`${BIN} ${INIT}\`, or change \`${CONFIG_FILE}\``,
  description: `Zero-config runner adoption and optional \`${CONFIG_FILE}\` settings for batch checks and generated files.`,
});

/** A project whose skill has one file and one unit, built. */
async function withUnit(settings = 'skill: ./skill\n') {
  const p = await project(
    (r) => {
      r.setup('demo', { file: 'SKILL.md', title: 'Demo', description: 'A skill to try SkillUnit on.', frontmatter: { name: 'demo', description: 'Use it to try SkillUnit.' } });
      r.unit('wait-before-retry', {
        when: 'a request is sent again.',
        do: 'wait before each new attempt.',
      });
    },
    { settings },
  );
  p.proof({ write: true });
  return p;
}

describe('setup.md', () => {
  unit(
    'init',
    {
      when: `the project has no \`${CONFIG_FILE}\` yet.`,
      value: `\`${BIN} ${INIT} <skill folder>\` writes \`${CONFIG_FILE}\` in the current folder, with \`${setting('skill')}\` set to that folder. It refuses when the file is there already, and it writes no \`${SKILL_INDEX}\`: the first \`${command('check')} ${option('check', '--write')}\` builds it. In a folder with a \`tsconfig.json\`, the \`${setting('run')}\` it suggests type-checks first: \`${suggestedRun(true)}\`. It reads the \`devDependencies\` of \`package.json\`: for the one runner with an entry it finds there, it prints the import of that entry and sets \`${setting('run')}\` for that runner; with none or several, it prints the address of the list of entries. In a folder with no \`package.json\`, it also points at the JSON contract, which a test in another language writes.`,
    },
    async () => {
      const here = scratch('init-here');
      await cli(here, [INIT, 'skills/my-skill']);
      expect(loadConfig(join(here, CONFIG_FILE)).skill, 'in the current folder').toBe(join(here, 'skills', 'my-skill'));
      const typed = scratch('init-typed');
      writeFileSync(join(typed, 'tsconfig.json'), '{}\n');
      init('skills/my-skill', typed);
      expect(readFileSync(join(typed, CONFIG_FILE), 'utf8')).toContain(`run: "${suggestedRun(true)}"`);
      const dir = scratch('init');
      expect(init('skills/my-skill', dir).at(-1)).toContain('the JSON contract');
      const node = scratch('init-node');
      writeFileSync(join(node, 'package.json'), '{}\n');
      expect(init('skills/my-skill', node).join('\n'), 'with a package.json').not.toContain('the JSON contract');
      expect(readFileSync(join(dir, CONFIG_FILE), 'utf8')).toContain(`run: "${suggestedRun(false)}"`);
      expect(suggestedRun(false)).not.toContain('tsc');
      expect(loadConfig(join(dir, CONFIG_FILE)).skill).toBe(join(dir, 'skills', 'my-skill'));
      expect(existsSync(join(dir, 'skills', 'my-skill', SKILL_INDEX))).toBe(false);
      expect(() => init('skills/my-skill', dir)).toThrow(`${CONFIG_FILE} already exists`);
      const having = (packages: readonly string[]) => {
        const at = scratch('init-runner');
        writeFileSync(join(at, 'package.json'), JSON.stringify({ devDependencies: Object.fromEntries(packages.map((name) => [name, '*'])) }));
        return { printed: init('skills/my-skill', at).join('\n'), yaml: readFileSync(join(at, CONFIG_FILE), 'utf8') };
      };
      for (const r of RUNNERS.filter((x) => x.packages.length)) {
        const { printed, yaml } = having(r.packages);
        expect(printed, r.name).toContain(`from '${entry(`./${r.entry}`)}'`);
        expect(yaml, r.name).toContain(`run: "${suggestedRun(false, r)}"`);
        expect(printed, r.name).not.toContain(RUNNERS_DOC);
      }
      for (const packages of [[], RUNNERS.flatMap((r) => r.packages)]) {
        expect(having(packages).printed, `${packages.length} packages`).toContain(RUNNERS_DOC);
        expect(having(packages).printed, `${packages.length} packages`).not.toContain('import {');
      }
    },
  );

  unit('zero-config-target-tests', {
    when: 'verifying, syncing, or generating sections in an existing Markdown file inside a Node test runner (Vitest, `node:test`, Jest, Bun, Mocha, Jasmine, Playwright) without `setup()`.',
    do: 'import `unit` from the runner entry (for example `skillunit/vitest`, `skillunit/node-test`, `skillunit/jest`, or `skillunit/bun`) directly inside a normal test file with heading targets (`target: "AGENTS.md#section"`): no `skillunit.yaml`, no separate runner config, and no cache files are needed. Running the tests fails on drift, and `vitest run -u`, `jest -u`, `node --test --test-update-snapshots`, or `SKILLUNIT_WRITE=1` updates `u.syncCodeBlock()`, `u.syncRegion()`, `u.syncTable()`, `u.syncList()`, `u.syncMatch()`, and write-always section bodies in place.',
    evenWhen: 'the repository has no `skillunit.yaml` yet: add `skillunit.yaml` only when you want whole-file `setup()` generation, cross-file `skillunit check --dry-run` / `--write` batches, or formatting.',
  });

  unit('isolate-skill-tests', {
    when: 'adding `skillunit.yaml` (`setup()` or `skillunit check`) to a repository that already has a default unit-test suite.',
    do: 'keep SkillUnit config-driven test files outside the default test runner glob (for example, exclude `**/*.skill.test.*` in `vitest.config.ts` or place them under a dedicated `vitest.skill.config.ts` / `tests/skill/` folder) and run them from `run` in `skillunit.yaml` (optionally setting `units: ./node_modules/.cache/skillunit` so `.gitignore` stays untouched).',
    evenWhen: 'the repository already uses Vitest: keeping `setup()` skill builds opt-in lets maintainers run `skillunit check` independently without coupling everyday unit tests to whole-skill generation.',
  });

  unit('settings-keys', { when: `the code writes or reads \`${CONFIG_FILE}\`.` }, (u) => {
    const valid: Record<Setting, string> = {
      skill: 'skill: ./skills/my-skill',
      run: 'run: "npx vitest run skill.test"',
      units: 'units: ./out/units',
      format: `format: "npx prettier --write ${FORMAT_FILE}"`,
    };
    expect(Object.keys(valid).sort()).toEqual([...SETTINGS_KEYS].sort());
    const dir = scratch('settings');
    const file = join(dir, CONFIG_FILE);
    writeFileSync(file, `${Object.values(valid).join('\n')}\n`);
    const config = loadConfig(file);
    expect([config.skill, config.proof.units, config.proof.run]).toEqual([join(dir, 'skills', 'my-skill'), join(dir, 'out', 'units'), 'npx vitest run skill.test']);
    for (const other of ['skil', 'Skill', 'proofs', 'tests']) {
      writeFileSync(file, `${other}: ./skills/my-skill\n`);
      expect(() => loadConfig(file), other).toThrow(`unknown key \`${other}\``);
    }
    expect(existsSync(CONFIG_FILE)).toBe(false);
    expect(loadConfig().skill).toBe(process.cwd());
    const example = `${valid.skill}\n${valid.run}\n`;
    writeFileSync(file, example);
    expect(loadConfig(file).proof.run).toBe('npx vitest run skill.test');
    u.value(`\`${CONFIG_FILE}\` takes ${and(code(SETTINGS_KEYS))}, and refuses any other key. Each path in it starts from the folder of the file. With no settings file, the skill is the current folder.`);
    u.example('yaml', example);
  });

  unit(
    'check-settings',
    {
      when: `the settings configure \`${setting('run')}\`, \`${setting('units')}\`, or \`${setting('format')}\`.`,
    },
    async (u) => {
      const format = join('fmt.mjs');
      const p = await project(
        (r) => {
          r.setup('demo', { file: 'SKILL.md', title: 'Demo', description: 'A skill to try SkillUnit on.', frontmatter: { name: 'demo', description: 'Use it to try SkillUnit.' } });
          r.setup('retries', { file: 'retries.md', title: 'Retries', when: 'Retry a request', description: 'How requests are retried.' });
        },
        {
          settings: `skill: ./skill\nformat: "node ${format} ${FORMAT_FILE}"\n`,
          files: { [format]: "import { appendFileSync } from 'node:fs';\nconst files = process.argv.slice(2);\nappendFileSync('runs.txt', `${files.length}\\n`);\nfor (const f of files) appendFileSync(f, 'formatted\\n');\n" },
        },
      );
      const cfg = loadConfig(join(p.root, CONFIG_FILE)).proof;
      expect(cfg.units).toBe(join(p.root, DEFAULT_PROOF_UNITS));
      p.proof({ write: true });
      expect(p.read('skill/retries.md').endsWith('formatted\n'), 'the formatter ran on the built files').toBe(true);
      expect(p.read('runs.txt'), 'one run for both files').toBe('2\n');
      runTests({ ...cfg, run: 'node -p "process.cwd()" > cwd.txt' }, false);
      expect(realpathSync(p.read('cwd.txt').trim())).toBe(realpathSync(p.root));
      u.value(
        `\`${setting('run')}\` is the command that runs the tests through the shell from the folder of \`${CONFIG_FILE}\`. \`${setting('units')}\` is where tests leave their JSON records (\`${DEFAULT_PROOF_UNITS}\` by default). \`${setting('format')}\` is a command with \`${FORMAT_FILE}\`, run once on fully generated \`setup()\` Markdown files.`,
      );
    },
  );

  unit(
    'run-must-pass',
    {
      when: `\`${setting('run')}\` runs tests that fail.`,
      value: `the check fails when \`${setting('run')}\` exits with anything but 0, even when its tests left every record the build needs.`,
      values: { exit: 0 },
    },
    async () => {
      const copy = "node -e \"require('fs').cpSync('saved', 'tmp/skill-units', { recursive: true })\"";
      const p = await withUnit();
      p.write('saved/.keep', '');
      for (const name of ['0-demo.json', '1-wait-before-retry.json']) p.write(`saved/${name}`, p.read(`tmp/skill-units/${name}`));
      for (const code of [1, 2, 127]) {
        p.write(CONFIG_FILE, `skill: ./skill\nrun: "${copy.replace(/"/g, '\\"')} && exit ${code}"\n`);
        const failed = p.proof();
        expect(failed.ok, `exit ${code}`).toBe(false);
        expect(failed.files).toEqual([{ file: 'SKILL.md', state: 'same' }]);
        expect(failed.problems.map((x) => x.message)).toEqual([expect.stringContaining(`exited with ${code}`)]);
      }
      p.write(CONFIG_FILE, `skill: ./skill\nrun: "${copy.replace(/"/g, '\\"')}"\n`);
      expect(p.proof().ok).toBe(true);
    },
  );
});
