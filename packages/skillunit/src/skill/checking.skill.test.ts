// The file `checking.md` of SkillUnit's own skill: its `setup()`, then its units in the order the file shows them.
import { cpSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { and, code, or, setup, unit } from 'skillunit/vitest';
import { afterEach, describe, expect } from 'vitest';
import { COMMON_OPTIONS, EXIT, OPTIONS } from '../commands.js';
import { CONFIG_FILE } from '../config.js';
import { RUN_LINES } from '../proof/layer.js';
import { REPORT_SCHEMA, REPORTERS } from '../report/types.js';
import { UNFINISHED } from '../unit/create.js';
import { BIN, cleanUp, cli, command, option, project, report, runner, TEST_FILE, type Ran } from './helpers.js';

afterEach(cleanUp);

setup('checking', {
  file: 'checking.md',
  title: 'SkillUnit — building and checking',
  when: `Check or update instructions with \`${command('check')}\`, preview diffs with \`--dry-run\`, or read what a check reports`,
  description: 'What `skillunit check` verifies, the options it takes, and what it reports.',
});

const INDEX = { file: 'SKILL.md', title: 'Demo', description: 'A skill to try SkillUnit on.', frontmatter: { name: 'demo', description: 'Use it to try SkillUnit.' } };
const write = option('check', '--write');
const dryRun = option('check', '--dry-run');

/** A project with `SKILL.md` and `retries.md`, a unit in each, built. */
async function built(settings?: string) {
  const p = await project(
    (r) => {
      r.setup('demo', INDEX);
      r.unit('read-the-docs', { when: 'a request is new.', do: 'read the docs first.' });
      r.setup('retries', { file: 'retries.md', title: 'Retries', when: 'Retry a request that failed', description: 'How requests are retried.' });
      r.unit('wait-before-retry', { when: 'a request is sent again.', do: 'wait before each new attempt.' });
    },
    settings ? { settings } : {},
  );
  p.proof({ write: true });
  return p;
}

/** A line of the built skill edited by hand. */
const edit = (p: Awaited<ReturnType<typeof built>>) => p.write('skill/retries.md', p.read('skill/retries.md').replace('wait before each', 'wait a little before each'));

describe('checking.md', () => {
  unit('options', { when: `an agent runs \`${BIN} ${command('check')}\` with options.`, values: { usage: EXIT.usage } }, async (u) => {
    const p = await built();
    const values: Record<string, string> = {
      '--config': CONFIG_FILE,
      '--skill': 'skill',
      '--reporter': 'json',
    };
    const runs = [...COMMON_OPTIONS, ...OPTIONS.check].map(async (flag) => [flag, await cli(p.root, [command('check'), flag, ...(values[flag] ? [values[flag]] : [])])] as const);
    for (const [flag, ran] of await Promise.all(runs)) expect(ran.stderr, `check ${flag}`).not.toContain('does not take');
    expect((await cli(p.root, [command('check'), '--bogus'])).status).toBe(EXIT.usage);
    expect((await cli(p.root, [command('check'), write, dryRun])).status).toBe(EXIT.usage);
    u.value(
      `\`${command('check')}\` takes ${and(code(OPTIONS.check))} and ${and(code(COMMON_OPTIONS))}. \`${write}\` and \`${dryRun}\` cannot be combined. Any unknown or removed option is refused with exit code ${EXIT.usage}.`,
    );
  });

  unit(
    'check-compares',
    {
      when: `\`${command('check')}\` runs.`,
      value: `without \`${write}\`, \`${command('check')}\` compares all owned targets and built files with disk and reports each block that differs or file that is missing. With \`${write}\`, it applies updates to disk instead.`,
    },
    async () => {
      const p = await project((r) => {
        r.setup('demo', INDEX);
        r.unit('wait-before-retry', { when: 'a request is sent again.', do: 'wait before each new attempt.' });
      });
      const missing = p.proof();
      expect(missing.files).toEqual([{ file: 'SKILL.md', state: 'missing' }]);
      expect(missing.problems.map((x) => x.message)).toEqual([expect.stringContaining('the skill folder has no `SKILL.md`')]);
      expect(p.proof({ write: true }).files).toEqual([{ file: 'SKILL.md', state: 'written' }]);
      p.write('skill/SKILL.md', p.read('skill/SKILL.md').replace('# Demo', '# A demo').replace('wait before', 'wait just before'));
      const differs = p.proof();
      expect(differs.files).toEqual([{ file: 'SKILL.md', state: 'differs' }]);
      expect(differs.problems).toHaveLength(2);
      expect(p.proof({ write: true }).files).toEqual([{ file: 'SKILL.md', state: 'written' }]);
      expect(p.proof().ok).toBe(true);
    },
  );

  unit(
    'dry-run',
    {
      when: `\`${command('check')}\` runs with \`${dryRun}\`.`,
      value: `with \`${dryRun}\`, \`${command('check')}\` prints the exact unified Markdown diff that \`${write}\` would apply without modifying any file, and exits with ${EXIT.failed} on drift or ${EXIT.passed} when clean.`,
      values: { failed: EXIT.failed, passed: EXIT.passed },
    },
    async () => {
      const p = await built();
      expect((await cli(p.root, [command('check'), dryRun])).status).toBe(EXIT.passed);
      edit(p);
      const before = p.read('skill/retries.md');
      const preview = await cli(p.root, [command('check'), dryRun]);
      expect(preview.status).toBe(EXIT.failed);
      expect(preview.stdout).toContain('Diff preview (--dry-run)');
      expect(preview.stdout).toContain('-Do: wait a little before each new attempt.');
      expect(preview.stdout).toContain('+Do: wait before each new attempt.');
      expect(p.read('skill/retries.md')).toBe(before);
    },
  );

  unit(
    'stale-unit',
    {
      when: 'a test that declares a unit is skipped or deleted.',
      value: `a unit the skill folder has and no test declares is reported: its test was skipped or deleted, or did not run. \`${write}\` takes it out of the skill only when the check has no other error, such as a failed run.`,
    },
    async () => {
      const p = await built();
      rmSync(join(p.root, 'tmp/skill-units/3-wait-before-retry.json'));
      expect(p.proof().problems).toEqual([expect.objectContaining({ file: 'retries.md', unit: 'wait-before-retry', message: expect.stringContaining('no test declares it: its test was skipped or deleted, or did not run') })]);
      p.write(TEST_FILE, `// ${'#'}region skill:nobody\nx;\n// ${'#'}endregion\n`);
      p.proof({ write: true });
      expect(p.read('skill/retries.md')).toContain('wait-before-retry');
      p.write(TEST_FILE, '');
      p.proof({ write: true });
      expect(p.read('skill/retries.md')).not.toContain('wait-before-retry');
    },
  );

  unit(
    'failed-run',
    {
      when: '`run` fails, and the run left no record of a unit, a file or a row of the index that the skill has.',
      value: `the finding on the run comes first, with the end of its output. A unit, a file or a row of the index that the skill has and that run left no record of is reported as such, and points at the run; \`${write}\` takes none of them out until a run passes and the check has no error, and says which files it left as they are.`,
    },
    async () => {
      const p = await built();
      for (const name of ['0-demo.json', '1-read-the-docs.json']) p.write(`saved/${name}`, p.read(`tmp/skill-units/${name}`));
      p.write('restore.mjs', "import { copyFileSync } from 'node:fs';\nfor (const name of ['0-demo.json', '1-read-the-docs.json']) copyFileSync(`saved/${name}`, `tmp/skill-units/${name}`);\nconsole.log('the end of the output');\nprocess.exit(1);\n");
      p.write(CONFIG_FILE, 'skill: ./skill\nrun: "node restore.mjs"\n');
      const before = [p.read('skill/SKILL.md'), p.read('skill/retries.md')];
      const failed = p.proof();
      expect(failed.problems[0]).toMatchObject({ run: true, message: expect.stringMatching(/^`run` \(`node restore\.mjs`\) exited with 1: .*The end of its output:\nthe end of the output$/s) });
      const rest = failed.problems.filter((x) => !x.run);
      expect(rest.map((x) => x.file).sort()).toEqual(['SKILL.md', 'retries.md']);
      for (const x of rest) {
        expect(x.message).toMatch(/left no record of its `setup\(\)` while `run` failed: see the finding on the run, first in the report/);
        expect(x.message).not.toContain(`Run \`skillunit check ${write}\``);
      }
      const wrote = p.proof({ write: true });
      expect([p.read('skill/SKILL.md'), p.read('skill/retries.md')]).toEqual(before);
      expect(wrote.problems).toContainEqual(expect.objectContaining({ file: 'SKILL.md', severity: 'warning', message: expect.stringContaining(`\`${write}\` left \`SKILL.md\` as it is`) }));

      const u = await built();
      for (const name of ['0-demo.json', '1-read-the-docs.json', '2-retries.json']) u.write(`saved/${name}`, u.read(`tmp/skill-units/${name}`));
      u.write('restore.mjs', "import { copyFileSync } from 'node:fs';\nfor (const name of ['0-demo.json', '1-read-the-docs.json', '2-retries.json']) copyFileSync(`saved/${name}`, `tmp/skill-units/${name}`);\nprocess.exit(1);\n");
      u.write(CONFIG_FILE, 'skill: ./skill\nrun: "node restore.mjs"\n');
      const retries = u.read('skill/retries.md');
      expect(u.proof().problems.filter((x) => !x.run)).toEqual([
        expect.objectContaining({ file: 'retries.md', unit: 'wait-before-retry', message: expect.stringContaining('this run left no record of it while `run` failed: see the finding on the run') }),
      ]);
      u.proof({ write: true });
      expect(u.read('skill/retries.md')).toBe(retries);
    },
  );

  unit(
    'run-left-no-record',
    {
      when: '`run` fails before any test writes a record, as when it type-checks the tests first and finds an error.',
      value: `the finding on the run is the only one. It shows the start of the run's output, up to ${RUN_LINES} lines, where a type-check prints its errors; check builds and compares nothing, and \`${write}\` writes nothing.`,
      values: { lines: RUN_LINES },
    },
    async () => {
      const p = await built();
      const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
      for (const name of ['0-demo.json', '1-read-the-docs.json', '2-retries.json', '3-wait-before-retry.json']) p.write(`saved/${name}`, p.read(`tmp/skill-units/${name}`));
      p.write('tests.mjs', "import { cpSync } from 'node:fs';\ncpSync('saved', 'tmp/skill-units', { recursive: true });\n");
      p.write('tsconfig.json', '{ "compilerOptions": { "strict": true, "noEmit": true, "types": [] }, "include": ["a.ts"] }\n');
      p.write('a.ts', "export const retries: number = 'two';\n");
      p.write(CONFIG_FILE, `skill: ./skill\nrun: "node ${JSON.stringify(tsc).slice(1, -1)} --noEmit --pretty false && node tests.mjs"\n`);
      const before = [p.read('skill/SKILL.md'), p.read('skill/retries.md')];
      const failed = p.proof({ write: true });
      expect(failed.problems).toEqual([expect.objectContaining({ run: true, message: expect.stringContaining('left no record in `tmp/skill-units`: it failed before any test wrote one. Its output:\na.ts(1,14): error TS2322') })]);
      expect(failed.files).toEqual([]);
      expect([p.read('skill/SKILL.md'), p.read('skill/retries.md')]).toEqual(before);
      p.write('long.mjs', `for (let i = 1; i <= ${RUN_LINES + 5}; i++) console.log(\`error \${i}\`);\nprocess.exit(2);\n`);
      p.write(CONFIG_FILE, 'skill: ./skill\nrun: "node long.mjs"\n');
      const [long] = p.proof().problems;
      const shown = Array.from({ length: RUN_LINES }, (_, i) => `error ${i + 1}`).join('\n');
      expect(long!.message).toContain(`The start of its output:\n${shown}\n… and 5 more lines`);
      expect(long!.message).not.toContain(`error ${RUN_LINES + 1}`);
      p.write(CONFIG_FILE, `skill: ./skill\nrun: "node ${JSON.stringify(tsc).slice(1, -1)} --noEmit --pretty false && node tests.mjs"\n`);
      p.write('a.ts', 'export const retries: number = 2;\n');
      expect(p.proof().ok, 'with no type error, the check passes').toBe(true);
    },
  );

  unit(
    'unfinished-test',
    {
      when: 'the test of a unit does not finish, because it times out or the run stops.',
      value: `each test writes a failed record when it starts and replaces it when it ends, so a test that does not finish leaves a record whose error is "${UNFINISHED}". Its unit is reported as a failed test, at the line of the test, and \`${write}\` leaves its file as it is.`,
    },
    async () => {
      const p = await built();
      const r = runner();
      r.unit('wait-before-retry', { when: 'a request is sent again.', do: 'wait before each new attempt.' }, () => new Promise(() => {}));
      void r.run();
      await new Promise((resolve) => setTimeout(resolve, 0));
      const left = r.records[0]!;
      expect(left).toMatchObject({ status: 'failed', error: UNFINISHED });
      const record = JSON.parse(p.read('tmp/skill-units/3-wait-before-retry.json'));
      p.write('tmp/skill-units/3-wait-before-retry.json', JSON.stringify({ ...left, file: record.file, line: record.line, setup: record.setup, order: record.order }));
      const before = p.read('skill/retries.md');
      const result = p.proof({ write: true });
      expect(result.units.find((x) => x.id === 'wait-before-retry')).toMatchObject({ state: 'failed', test: { line: record.line } });
      expect(result.files).toContainEqual({ file: 'retries.md', state: 'broken' });
      expect(p.read('skill/retries.md')).toBe(before);
    },
  );

  unit(
    'extra-file',
    {
      when: 'the skill folder has a file of its own and no unit uses `target`.',
      value: `a file in the skill folder that no \`${setup.name}()\` declares is reported, whatever its name and wherever it is, in a dot folder or \`node_modules\` too, and \`${write}\` leaves it there.`,
    },
    async () => {
      const p = await built();
      const extra = { 'notes.md': '# Notes\n', 'logo.txt': 'logo\n', '.notes.md': '# Notes\n', '.hidden/a.md': '# A\n', 'node_modules/a.md': '# A\n' };
      for (const [file, text] of Object.entries(extra)) p.write(`skill/${file}`, text);
      expect(p.proof().problems.map((x) => [x.file, x.message]).sort()).toEqual(
        Object.keys(extra).sort().map((file) => [file, expect.stringContaining(`no \`setup()\` declares \`${file}\``)]),
      );
      p.proof({ write: true });
      for (const [file, text] of Object.entries(extra)) expect(p.read(`skill/${file}`)).toBe(text);
    },
  );

  unit(
    'no-run',
    {
      when: `\`${command('check')}\` runs with \`${option('check', '--no-run')}\`.`,
      value: `with \`${option('check', '--no-run')}\`, \`${command('check')}\` skips \`run\` and reads the records already left in \`units\`.`,
    },
    async () => {
      const p = await built();
      p.write(CONFIG_FILE, 'skill: ./skill\nrun: "exit 1"\n');
      const result = p.proof({ noRun: true });
      expect(result.ok).toBe(true);
      expect(result.run).toEqual({ skipped: 'no-run' });
      expect(result.summary.units).toBe(2);
      const ran = report(await cli(p.root, [command('check'), option('check', '--no-run'), '--json']));
      expect([ran.ok, ran.proof?.run]).toEqual([true, { skipped: 'no-run' }]);
      expect(p.proof().ok).toBe(false);
    },
  );

  unit(
    'skill-copy',
    {
      when: 'a command should check another folder than `skill` in the settings, such as a copy.',
      value: `\`${option('check', '--skill')} <dir>\` makes \`${command('check')}\` compare targets and generated files against that folder instead of \`skill\` in \`${CONFIG_FILE}\`.`,
    },
    async () => {
      const p = await built();
      cpSync(p.skill, join(p.root, 'copy'), { recursive: true });
      p.write('copy/retries.md', `${p.read('copy/retries.md')}\nA line only the copy has.\n`);
      expect(report(await cli(p.root, [command('check'), '--json'])).ok).toBe(true);
      expect(report(await cli(p.root, [command('check'), option('check', '--skill'), 'copy', '--json'])).ok).toBe(false);
    },
  );

  unit('exit-codes', { when: `a script or CI reads what \`${BIN}\` exited with.`, values: { ...EXIT } }, async (u) => {
    const p = await built();
    expect((await cli(p.root, [command('check')])).status).toBe(EXIT.passed);
    edit(p);
    expect((await cli(p.root, [command('check')])).status).toBe(EXIT.failed);
    const wrong: [string, Promise<Ran>][] = [
      ['an unknown or removed option', cli(p.root, [command('check'), '--nothing'])],
      ['a folder that is not there', cli(p.root, [command('check'), option('check', '--skill'), 'nowhere'])],
      ['a removed command', cli(p.root, ['proof'])],
    ];
    for (const [what, ran] of wrong) expect((await ran).status, what).toBe(EXIT.usage);
    p.write(CONFIG_FILE, 'skil: ./skill\n');
    expect((await cli(p.root, [command('check')])).status, 'settings that are not valid').toBe(EXIT.usage);
    u.value(
      `\`${BIN}\` exits with ${EXIT.passed} when every check passed; with ${EXIT.failed} when a check failed or Markdown drifted; and with ${EXIT.usage} when the command or configuration was invalid: ${or([...wrong.map(([what]) => what), 'settings that are not valid'])}.`,
    );
  });

  unit('reporters', { when: `a person, a script or CI reads what \`${BIN}\` reports.`, values: { schema: REPORT_SCHEMA } }, async (u) => {
    const p = await built();
    edit(p);
    const out = async (...args: string[]) => (await cli(p.root, [command('check'), ...args])).stdout;
    const reporter = option('check', '--reporter');
    const json = JSON.parse(await out(option('check', '--json')));
    expect(json).toMatchObject({ schema: REPORT_SCHEMA, command: 'check', ok: false });
    expect(JSON.parse(await out(reporter, 'json'))).toEqual(json);
    expect(await out(reporter, 'github')).toMatch(/^::error file=.*retries\.md,line=\d+,/m);
    expect(await out(reporter, 'junit')).toMatch(/^<\?xml/);
    expect(await out()).toBe(await out(reporter, 'table'));
    expect(REPORTERS[0]).toBe('table');
    u.value(
      `\`${reporter}\` takes ${and(code(REPORTERS))}; \`${REPORTERS[0]}\` is the default. \`${option('check', '--json')}\` is \`${reporter} json\`: the whole report as JSON, with its \`schema\`, ${REPORT_SCHEMA}. \`github\` prints an annotation at the line of each finding, which GitHub Actions shows on the pull request.`,
    );
  });

  unit(
    'origin',
    {
      when: 'the check reports a line of the skill.',
      value: 'each finding about a line of the skill names the test that declares it: in `origin`, in the JSON report and after the finding in the table.',
    },
    async () => {
      const p = await built();
      edit(p);
      const ran = report(await cli(p.root, [command('check'), option('check', '--json')]));
      const problem = ran.proof?.configured ? ran.proof.problems[0] : undefined;
      const unitLine = JSON.parse(p.read('tmp/skill-units/3-wait-before-retry.json')).line;
      expect(problem?.origin).toEqual({ kind: 'test', file: '../skill.test.ts', line: unitLine, unit: 'wait-before-retry' });
      expect((await cli(p.root, [command('check')])).stdout).toContain(`skill.test.ts:${unitLine}`);
    },
  );

  unit('when-a-test-fails', {
    when: 'the test of a unit fails after a change to the code.',
    do: `find out which moved. When the code changed on purpose, change the sentence and the body to say what the code does now, then \`${command('check')} ${write}\`; when it did not, fix the code. Never change the body only so that it passes.`,
    evenWhen: 'the fix in the body is one line: a body that passes and a sentence that is false is the drift the skill is built to catch.',
  });
});
