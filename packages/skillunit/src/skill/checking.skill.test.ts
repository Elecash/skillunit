// The file `checking.md` of SkillUnit's own skill: its `setup()`, then its units in the order the file shows them.
import { spawnSync } from 'node:child_process';
import { cpSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { and, code, or, setup, unit } from 'skillunit/vitest';
import { afterEach, describe, expect } from 'vitest';
import { COMMON_OPTIONS, EXIT, OPTIONS } from '../commands.js';
import { CONFIG_FILE } from '../config.js';
import { defaultBase, Git } from '../git.js';
import { RUN_LINES } from '../proof/layer.js';
import { REPORT_SCHEMA, REPORTERS } from '../report/types.js';
import { changedSelection, changedSkillFiles } from '../test/changed.js';
import { runAll } from '../test/runner.js';
import { UNFINISHED } from '../unit/create.js';
import { BIN, cleanUp, cli, collected, command, modelModule, option, project, question, report, runner, skillProject, stub, TEST_FILE, type Ran } from './helpers.js';

afterEach(cleanUp);

setup('checking', {
  file: 'checking.md',
  title: 'SkillUnit — building and checking',
  when: `Build the skill with \`${command('proof')}\`, check it with \`${command('check')}\`, or read what a check reports`,
  description: 'What each command checks, the options it takes, and what it reports.',
});

const INDEX = { file: 'SKILL.md', title: 'Demo', description: 'A skill to try SkillUnit on.', frontmatter: { name: 'demo', description: 'Use it to try SkillUnit.' } };
const ASK = { scenario: 'A request failed.', question: 'What does the agent do?', options: { wait: 'Wait, then send it again', now: 'Send it again at once' }, expect: 'wait' };
const write = option('proof', '--write');
const dryRun = option('check', '--dry-run');

/** A project with `SKILL.md` and `retries.md`, a unit with a question in each, built. */
async function built(settings?: string) {
  const p = await project(
    (r) => {
      r.setup('demo', INDEX);
      r.unit('read-the-docs', { when: 'a request is new.', do: 'read the docs first.', ask: { ...ASK, id: 'read-first' } });
      r.setup('retries', { file: 'retries.md', title: 'Retries', when: 'Retry a request that failed', description: 'How requests are retried.' });
      r.unit('wait-before-retry', { when: 'a request is sent again.', do: 'wait before each new attempt.', ask: ASK });
    },
    settings ? { settings } : {},
  );
  p.proof({ write: true });
  return p;
}

/** A line of the built skill edited by hand. */
const edit = (p: Awaited<ReturnType<typeof built>>) => p.write('skill/retries.md', p.read('skill/retries.md').replace('wait before each', 'wait a little before each'));

describe('checking.md', () => {
  unit('options', { when: `an agent runs a command of \`${BIN}\` with options.`, values: { usage: EXIT.usage } }, async (u) => {
    const p = await built();
    const values: Record<string, string> = {
      '--config': CONFIG_FILE,
      '--skill': 'skill',
      '--reporter': 'json',
      '--base': 'main',
      '--provider': 'typesafe',
      '--model': 'any',
      '--choice': '0.5',
      '--yes': '0.7',
      '--no': '0.3',
      '--margin': '0.1',
    };
    const commands = Object.keys(OPTIONS) as (keyof typeof OPTIONS)[];
    const runs = commands.flatMap((c) => [...COMMON_OPTIONS, ...OPTIONS[c]].map(async (flag) => [c, flag, await cli(p.root, [c, flag, ...(values[flag] ? [values[flag]] : []), ...(c === 'proof' ? [] : [dryRun])])] as const));
    for (const [c, flag, ran] of await Promise.all(runs)) expect(ran.stderr, `${c} ${flag}`).not.toContain('does not take');
    const refused = await cli(p.root, [command('test'), write]);
    expect(refused.status).toBe(EXIT.usage);
    expect(refused.stderr).toContain(`test does not take ${write}`);
    for (const c of commands) expect((await cli(p.root, [c, '--bogus'])).status, `${c} --bogus`).toBe(EXIT.usage);
    const groups = new Map<string, string[]>();
    for (const c of commands) groups.set(OPTIONS[c].join(' '), [...(groups.get(OPTIONS[c].join(' ')) ?? []), c]);
    const takes = [...groups.values()].map((same) => `${and(code(same))} ${same.length > 1 ? 'take' : 'takes'} ${and(code(OPTIONS[same[0] as keyof typeof OPTIONS]))}.`);
    u.value(`${takes.join(' ')} Each of them also takes ${and(code(COMMON_OPTIONS))}. Any other option is refused, with exit code ${EXIT.usage}.`);
  });

  unit(
    'proof-compares',
    {
      when: `\`${command('proof')}\` runs.`,
      value: `without \`${write}\`, \`${command('proof')}\` compares the build with the skill folder, and reports each block of a file that differs and each file the folder lacks. With \`${write}\`, it writes them to the folder instead.`,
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
      // Two blocks edited by hand, apart: the title and a line of the unit.
      p.write('skill/SKILL.md', p.read('skill/SKILL.md').replace('# Demo', '# A demo').replace('wait before', 'wait just before'));
      const differs = p.proof();
      expect(differs.files).toEqual([{ file: 'SKILL.md', state: 'differs' }]);
      expect(differs.problems).toHaveLength(2);
      expect(p.proof({ write: true }).files).toEqual([{ file: 'SKILL.md', state: 'written' }]);
      expect(p.proof().ok).toBe(true);
    },
  );

  unit(
    'stale-unit',
    {
      when: 'a test that declares a unit is skipped or deleted.',
      value: `a unit the skill folder has and no test declares is reported: its test was skipped or deleted, or did not run. \`${write}\` takes it out of the skill only when the proof has no other error, such as a failed run.`,
    },
    async () => {
      const p = await built();
      rmSync(join(p.root, 'tmp/skill-units/3-wait-before-retry.json'));
      expect(p.proof().problems).toEqual([expect.objectContaining({ file: 'retries.md', unit: 'wait-before-retry', message: expect.stringContaining('no test declares it: its test was skipped or deleted, or did not run') })]);
      // An error elsewhere, as a test left out by `.only` leaves: a region of the test file that belongs to no unit.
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
      when: '`proof.run` fails, and the run left no record of a unit, a file or a row of the index that the skill has.',
      value: `the finding on the run comes first, with the end of its output. A unit, a file or a row of the index that the skill has and that run left no record of is reported as such, and points at the run; \`${write}\` takes none of them out until a run passes and the proof has no error, and says which files it left as they are.`,
    },
    async () => {
      const p = await built();
      // The run gives back the records of `SKILL.md` only, as when the test file of `retries.md` fails to load, and fails.
      for (const name of ['0-demo.json', '1-read-the-docs.json']) p.write(`saved/${name}`, p.read(`tmp/skill-units/${name}`));
      p.write('restore.mjs', "import { copyFileSync } from 'node:fs';\nfor (const name of ['0-demo.json', '1-read-the-docs.json']) copyFileSync(`saved/${name}`, `tmp/skill-units/${name}`);\nconsole.log('the end of the output');\nprocess.exit(1);\n");
      p.write(CONFIG_FILE, 'skill: ./skill\nproof:\n  run: "node restore.mjs"\n');
      const before = [p.read('skill/SKILL.md'), p.read('skill/retries.md')];
      const failed = p.proof();
      expect(failed.problems[0]).toMatchObject({ run: true, message: expect.stringMatching(/^`proof\.run` \(`node restore\.mjs`\) exited with 1: .*The end of its output:\nthe end of the output$/s) });
      const rest = failed.problems.filter((x) => !x.run);
      expect(rest.map((x) => x.file).sort()).toEqual(['SKILL.md', 'retries.md']);
      for (const x of rest) {
        expect(x.message).toMatch(/left no record of its `setup\(\)` while `proof\.run` failed: see the finding on the run, first in the report/);
        expect(x.message).not.toContain(`Run \`skillunit proof ${write}\``);
      }
      const wrote = p.proof({ write: true });
      expect([p.read('skill/SKILL.md'), p.read('skill/retries.md')]).toEqual(before);
      expect(wrote.problems).toContainEqual(expect.objectContaining({ file: 'SKILL.md', severity: 'warning', message: expect.stringContaining(`\`${write}\` left \`SKILL.md\` as it is`) }));
      // The records of both files, and not of the unit of `retries.md`: the unit is the one reported.
      const unit = await built();
      for (const name of ['0-demo.json', '1-read-the-docs.json', '2-retries.json']) unit.write(`saved/${name}`, unit.read(`tmp/skill-units/${name}`));
      unit.write('restore.mjs', "import { copyFileSync } from 'node:fs';\nfor (const name of ['0-demo.json', '1-read-the-docs.json', '2-retries.json']) copyFileSync(`saved/${name}`, `tmp/skill-units/${name}`);\nprocess.exit(1);\n");
      unit.write(CONFIG_FILE, 'skill: ./skill\nproof:\n  run: "node restore.mjs"\n');
      const retries = unit.read('skill/retries.md');
      expect(unit.proof().problems.filter((x) => !x.run)).toEqual([
        expect.objectContaining({ file: 'retries.md', unit: 'wait-before-retry', message: expect.stringContaining('this run left no record of it while `proof.run` failed: see the finding on the run') }),
      ]);
      unit.proof({ write: true });
      expect(unit.read('skill/retries.md')).toBe(retries);
    },
  );

  unit(
    'run-left-no-record',
    {
      when: '`proof.run` fails before any test writes a record, as when it type-checks the tests first and finds an error.',
      value: `the finding on the run is the only one. It shows the start of the run's output, up to ${RUN_LINES} lines, where a type-check prints its errors; proof builds and compares nothing, and \`${write}\` writes nothing.`,
      values: { lines: RUN_LINES },
    },
    async () => {
      const p = await built();
      const tsc = createRequire(import.meta.url).resolve('typescript/bin/tsc');
      // The tests would give back the records of the build; the type-check before them fails first.
      for (const name of ['0-demo.json', '1-read-the-docs.json', '2-retries.json', '3-wait-before-retry.json']) p.write(`saved/${name}`, p.read(`tmp/skill-units/${name}`));
      p.write('tests.mjs', "import { cpSync } from 'node:fs';\ncpSync('saved', 'tmp/skill-units', { recursive: true });\n");
      p.write('tsconfig.json', '{ "compilerOptions": { "strict": true, "noEmit": true, "types": [] }, "include": ["a.ts"] }\n');
      p.write('a.ts', "export const retries: number = 'two';\n");
      p.write(CONFIG_FILE, `skill: ./skill\nproof:\n  run: "node ${JSON.stringify(tsc).slice(1, -1)} --noEmit --pretty false && node tests.mjs"\n`);
      const before = [p.read('skill/SKILL.md'), p.read('skill/retries.md')];
      const failed = p.proof({ write: true });
      expect(failed.problems).toEqual([expect.objectContaining({ run: true, message: expect.stringContaining('left no record in `tmp/skill-units`: it failed before any test wrote one. Its output:\na.ts(1,14): error TS2322') })]);
      expect(failed.files).toEqual([]);
      expect([p.read('skill/SKILL.md'), p.read('skill/retries.md')]).toEqual(before);
      // An output longer than that: its first lines, and how many more.
      p.write('long.mjs', `for (let i = 1; i <= ${RUN_LINES + 5}; i++) console.log(\`error \${i}\`);\nprocess.exit(2);\n`);
      p.write(CONFIG_FILE, 'skill: ./skill\nproof:\n  run: "node long.mjs"\n');
      const [long] = p.proof().problems;
      const shown = Array.from({ length: RUN_LINES }, (_, i) => `error ${i + 1}`).join('\n');
      expect(long!.message).toContain(`The start of its output:\n${shown}\n… and 5 more lines`);
      expect(long!.message).not.toContain(`error ${RUN_LINES + 1}`);
      p.write(CONFIG_FILE, `skill: ./skill\nproof:\n  run: "node ${JSON.stringify(tsc).slice(1, -1)} --noEmit --pretty false && node tests.mjs"\n`);
      p.write('a.ts', 'export const retries: number = 2;\n');
      expect(p.proof().ok, 'with no type error, the proof passes').toBe(true);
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
      // A body the runner abandons: it never ends, so only the record written when it started is left.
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
      when: `a command runs with \`${option('proof', '--no-run')}\`.`,
      value: `with \`${option('proof', '--no-run')}\`, a command runs no \`proof.run\`, and builds from the records the last run left in \`proof.units\`.`,
    },
    async () => {
      const p = await built();
      // A run that fails and would empty the records: with `--no-run`, neither happens.
      p.write(CONFIG_FILE, 'skill: ./skill\nproof:\n  run: "exit 1"\n');
      const result = p.proof({ noRun: true });
      expect(result.ok).toBe(true);
      expect(result.run).toEqual({ skipped: 'no-run' });
      expect(result.summary.units).toBe(2);
      for (const c of [command('test'), command('check')]) {
        const ran = report(await cli(p.root, [c, option('check', '--no-run'), dryRun, '--json']));
        expect([ran.ok, ran.proof?.configured ? ran.proof.run : ran.test?.run], c).toEqual([true, { skipped: 'no-run' }]);
      }
      expect(p.proof().ok).toBe(false);
    },
  );

  unit(
    'dry-run',
    {
      when: `\`${command('test')}\` or \`${command('check')}\` runs with \`${dryRun}\`.`,
      value: `with \`${dryRun}\`, nothing is sent to the decision model: the command checks that each question can be asked, that its headings are in its file, and that each request fits the model's limits, and the report gives an estimate of each request's tokens.`,
    },
    async () => {
      const model = stub(() => new Error('nothing should be sent'));
      const config = skillProject();
      const ran = await runAll(config, model.model, collected(question('retry-get'), question('missing-heading', { sections: ['Timeouts'] })), { dryRun: true });
      expect(model.calls).toHaveLength(0);
      expect(ran.requests[0]).toMatchObject({ verdicts: [{ id: 'retry-get', answer: '(dry run)' }] });
      expect(ran.requests[0]!.estimatedTokens).toBeGreaterThan(0);
      expect(ran.requests[1]!.error).toContain('no heading "Timeouts"');
      const small = stub(() => new Error('nothing should be sent'), { perQuestionTokens: 10, perRequestTokens: 20 });
      const large = await runAll(config, small.model, collected(question('retry-get')), { dryRun: true });
      expect(small.calls).toHaveLength(0);
      expect(large.requests[0]!.error).toMatch(/^too large: /);
    },
  );

  unit(
    'skill-copy',
    {
      when: 'a command should read another folder than the skill of the settings, such as a copy.',
      value: `\`${option('check', '--skill')} <dir>\` makes a command read that folder instead of \`skill\` in the settings: \`${command('test')} ${option('check', '--skill')} <copy>\` asks the questions about the copy, and \`${command('proof')} ${option('check', '--skill')} <copy>\` compares the build with it.`,
    },
    async () => {
      const p = await built();
      cpSync(p.skill, join(p.root, 'copy'), { recursive: true });
      p.write('copy/retries.md', `${p.read('copy/retries.md')}\nA line only the copy has.\n`);
      expect(report(await cli(p.root, [command('proof'), '--json'])).ok).toBe(true);
      expect(report(await cli(p.root, [command('proof'), option('proof', '--skill'), 'copy', '--json'])).ok).toBe(false);
      const chars = async (...args: string[]) => report(await cli(p.root, [command('test'), dryRun, ...args, '--json'])).test!.requests.find((r) => r.file === 'retries.md')!.chars;
      expect(await chars(option('test', '--skill'), 'copy')).toBeGreaterThan(await chars());
    },
  );

  unit(
    'changed',
    {
      when: `a run should ask only about what a branch changed, with \`${option('check', '--changed')}\`.`,
      value: `\`${option('check', '--changed')}\` selects questions whose test file, skill file or \`with\` files differ from the merge base of HEAD and \`${option('check', '--base')}\`, with uncommitted and untracked changes. A change outside the skill selects all state questions. With \`skill: false\` any change selects them. Without \`${option('check', '--base')}\`, the base is the target branch of the pull request in GitHub Actions (\`GITHUB_BASE_REF\`), or else the default branch.`,
    },
    async () => {
      const p = await built();
      const git = (...args: string[]) => spawnSync('git', ['-c', 'user.email=skill@example.com', '-c', 'user.name=Skill', ...args], { cwd: p.root, encoding: 'utf8' });
      git('init', '-q');
      git('symbolic-ref', 'HEAD', 'refs/heads/main');
      git('add', '-A');
      git('commit', '-q', '-m', 'skill');
      git('checkout', '-q', '-b', 'feature');
      p.write('skill/SKILL.md', `${p.read('skill/SKILL.md')}\nA line committed on the branch.\n`);
      git('commit', '-q', '-am', 'on the branch');
      edit(p);
      p.write('skill/new.md', '# New\n');
      const changed = changedSkillFiles(p.skill, 'main');
      expect(changed.files.sort()).toEqual(['SKILL.md', 'new.md', 'retries.md']);
      const select = changedSelection(changed);
      expect([question('in-retries', { file: 'retries.md' }), question('in-index', { file: 'SKILL.md' }), question('with-retries', { file: 'SKILL.md', withFiles: ['retries.md'] }), question('in-errors', { file: 'errors.md' })].map(select)).toEqual([true, true, true, false]);
      p.write(TEST_FILE, '// Changed the question');
      const declaration = question('declared', { file: 'errors.md', declared: { file: join(p.root, TEST_FILE), line: 1 } });
      const edited = changedSelection(changedSkillFiles(p.skill, 'main'));
      expect(edited(declaration)).toBe(true);
      expect(edited(question('tools', { state: {} }))).toBe(true);
      expect(changedSelection(changedSkillFiles(false, 'main', p.root))(question('tools', { state: {} }))).toBe(true);
      const repo = new Git(p.root);
      expect(defaultBase(repo)).toBe('main');
      git('update-ref', 'refs/remotes/origin/develop', 'HEAD');
      const before = process.env.GITHUB_BASE_REF;
      process.env.GITHUB_BASE_REF = 'develop';
      try {
        expect(defaultBase(repo)).toBe('origin/develop');
      } finally {
        if (before === undefined) delete process.env.GITHUB_BASE_REF;
        else process.env.GITHUB_BASE_REF = before;
      }
    },
  );

  unit('exit-codes', { when: `a script or CI reads what \`${BIN}\` exited with.`, values: { ...EXIT } }, async (u) => {
    const p = await built(`skill: ./skill\nmodel: ./model.mjs\nproof: {}\n`);
    const answer = (probabilities: Record<string, number>) => p.write('model.mjs', modelModule(probabilities));
    answer({ wait: 0.55, now: 0.45, none: 0 });
    const borderline = await cli(p.root, [command('check'), '--json']);
    expect(report(borderline).test?.summary.borderline).toBe(2);
    expect(borderline.status).toBe(EXIT.passed);
    answer({ wait: 0.2, now: 0.8, none: 0 });
    expect((await cli(p.root, [command('check')])).status).toBe(EXIT.failed);
    answer({ wait: 0.9, now: 0.1, none: 0 });
    expect((await cli(p.root, [command('check')])).status).toBe(EXIT.passed);
    edit(p);
    expect((await cli(p.root, [command('proof')])).status).toBe(EXIT.failed);
    const wrong: [string, Promise<Ran>][] = [
      ['an option it does not take', cli(p.root, [command('proof'), '--nothing'])],
      ['a folder that is not there', cli(p.root, [command('proof'), option('proof', '--skill'), 'nowhere'])],
    ];
    for (const [what, ran] of wrong) expect((await ran).status, what).toBe(EXIT.usage);
    p.write(CONFIG_FILE, 'skill: ./skill\nproof: {}\n');
    expect((await cli(p.root, [command('check')])).status, 'no API key').toBe(EXIT.usage);
    p.write(CONFIG_FILE, 'skil: ./skill\n');
    expect((await cli(p.root, [command('proof')])).status, 'settings that are not valid').toBe(EXIT.usage);
    // With no `proof`, nothing builds the skill or declares its questions.
    p.write(CONFIG_FILE, 'skill: ./skill\n');
    const commands = [command('proof'), command('test'), command('check')];
    for (const c of commands) {
      const ran = await cli(p.root, c === command('proof') ? [c] : [c, dryRun]);
      expect(ran.status, c).toBe(EXIT.usage);
      expect(ran.stderr, c).toContain('no `proof` in');
    }
    u.value(
      `\`${BIN}\` exits with ${EXIT.passed} when every check passed, borderline verdicts included; with ${EXIT.failed} when a check failed; and with ${EXIT.usage} when the command itself was wrong: ${or([...wrong.map(([what]) => what), 'no API key', 'settings that are not valid'])}. Settings with no \`proof\` give ${EXIT.usage} to ${and(code(commands))}: the skill and its questions both come from the records of \`proof.run\`.`,
    );
  });

  unit(
    'advisory',
    {
      when: `CI asks the questions, and a question that fails should not block the merge.`,
      value: `with \`${option('check', '--advisory')}\`, a question that fails is reported as it is without it, and does not fail the run: \`${command('check')}\` exits with ${EXIT.passed} when only questions failed (${EXIT.failed} without the flag) and with ${EXIT.failed} when the proof fails, and \`${command('test')}\` with ${EXIT.passed}. What is not a verdict still fails it: a provider that answers with an error exits with ${EXIT.failed}. The status line ends with \`, advisory\`, so a green run is not read as questions that passed; the \`github\` reporter writes those failures as warnings, and the JSON report has \`advisory: true\` in \`test\`. It is a flag only, with no key in \`${CONFIG_FILE}\`, so it shows where CI calls the command.`,
      values: { ...EXIT },
    },
    async () => {
      const p = await built(`skill: ./skill\nmodel: ./model.mjs\nproof: {}\n`);
      const advisory = option('check', '--advisory');
      // Every question fails.
      p.write('model.mjs', modelModule({ wait: 0.2, now: 0.8, none: 0 }));
      expect((await cli(p.root, [command('check')])).status).toBe(EXIT.failed);
      const checked = await cli(p.root, [command('check'), advisory]);
      expect(checked.status).toBe(EXIT.passed);
      // The colours aside, which CI can turn on.
      expect(checked.stdout.replace(/\x1b\[[0-9;]*m/g, '').trim().split('\n').at(-1)).toMatch(/, advisory$/);
      expect((await cli(p.root, [command('test'), option('test', '--advisory')])).status).toBe(EXIT.passed);
      const json = report(await cli(p.root, [command('check'), advisory, '--json']));
      expect(json.test).toMatchObject({ advisory: true, summary: { passed: 0 } });
      const github = (await cli(p.root, [command('check'), advisory, option('check', '--reporter'), 'github'])).stdout;
      expect(github).toMatch(/^::warning .*title=SkillUnit test%3A wait-before-retry::/m);
      expect(github).not.toMatch(/^::error .*title=SkillUnit test%3A/m);
      // A provider that answers with an error is no verdict; nor is a proof that fails.
      p.write('model.mjs', "export default { id: 'down', limits: { perQuestionTokens: 100000, perRequestTokens: 100000 }, async decide() { throw new Error('the provider is down'); } };\n");
      expect((await cli(p.root, [command('check'), advisory])).status).toBe(EXIT.failed);
      p.write('model.mjs', modelModule({ wait: 0.2, now: 0.8, none: 0 }));
      edit(p);
      expect((await cli(p.root, [command('check'), advisory])).status).toBe(EXIT.failed);
    },
  );

  unit(
    'baseline',
    {
      when: `an agent checks whether the skill changes the decision model's answers to \`ask()\` questions.`,
      value: `\`${option('test', '--baseline')}\` asks each skill-file question a second time with \`skill: null\` (general knowledge alone), reports the no-skill probability and lift on every verdict, and warns on questions that already pass without the skill without failing the run. State-only questions skip the baseline.`,
    },
    async () => {
      const p = await built(`skill: ./skill\nmodel: ./model.mjs\nproof: {}\n`);
      const baseline = option('test', '--baseline');
      p.write(
        'model.mjs',
        `export default {\n  id: 'ablation',\n  limits: { perQuestionTokens: 100000, perRequestTokens: 100000 },\n  async decide(req) {\n    const noSkill = req.state.skill === null;\n    const answers = Object.fromEntries(req.questions.map((q) => [q.id, { probabilities: noSkill ? { wait: 0.1, now: 0.1, none: 0.8 } : { wait: 0.9, now: 0.05, none: 0.05 } }]));\n    return { answers, usage: { inputTokens: 10, outputTokens: 1 }, model: 'ablation-1' };\n  },\n};\n`,
      );
      const ran = await cli(p.root, [command('test'), baseline, '--json']);
      expect(ran.status).toBe(EXIT.passed);
      const json = report(ran);
      expect(json.test).toMatchObject({ baseline: true, summary: { baseline: { measured: 2, passed: 0, redundant: 0, avgLift: 0.8 } } });
    },
  );

  unit('reporters', { when: `a person, a script or CI reads what \`${BIN}\` reports.`, values: { schema: REPORT_SCHEMA } }, async (u) => {
    const p = await built();
    edit(p);
    const out = async (...args: string[]) => (await cli(p.root, [command('proof'), ...args])).stdout;
    const reporter = option('proof', '--reporter');
    const json = JSON.parse(await out(option('proof', '--json')));
    expect(json).toMatchObject({ schema: REPORT_SCHEMA, command: 'proof', ok: false });
    expect(JSON.parse(await out(reporter, 'json'))).toEqual(json);
    expect(await out(reporter, 'github')).toMatch(/^::error file=.*retries\.md,line=\d+,/m);
    expect(await out(reporter, 'junit')).toMatch(/^<\?xml/);
    expect(await out()).toBe(await out(reporter, 'table'));
    expect(REPORTERS[0]).toBe('table');
    u.value(
      `\`${reporter}\` takes ${and(code(REPORTERS))}; \`${REPORTERS[0]}\` is the default. \`${option('proof', '--json')}\` is \`${reporter} json\`: the whole report as JSON, with its \`schema\`, ${REPORT_SCHEMA}. \`github\` prints an annotation at the line of each finding, which GitHub Actions shows on the pull request.`,
    );
  });

  unit(
    'origin',
    {
      when: 'the proof reports a line of the skill.',
      value: 'each finding about a line of the skill names the test that declares it: in `origin`, in the JSON report and after the finding in the table.',
    },
    async () => {
      const p = await built();
      edit(p);
      const ran = report(await cli(p.root, [command('proof'), option('proof', '--json')]));
      const problem = ran.proof?.configured ? ran.proof.problems[0] : undefined;
      const unitLine = JSON.parse(p.read('tmp/skill-units/3-wait-before-retry.json')).line;
      expect(problem?.origin).toEqual({ kind: 'test', file: '../skill.test.ts', line: unitLine, unit: 'wait-before-retry' });
      expect((await cli(p.root, [command('proof')])).stdout).toContain(`skill.test.ts:${unitLine}`);
    },
  );

  // A gap: which of the code and the sentence moved is the user's to know; `failed-body` is what
  // SkillUnit does with the failed test.
  unit('when-a-test-fails', {
    when: 'the test of a unit fails after a change to the code.',
    do: `find out which moved. When the code changed on purpose, change the sentence and the body to say what the code does now, then \`${command('proof')} ${write}\`; when it did not, fix the code. Never change the body only so that it passes.`,
    evenWhen: 'the fix in the body is one line: a body that passes and a sentence that is false is the drift the skill is built to catch.',
    ask: {
      id: 'the-code-moved',
      scenario: 'A change to the code makes the test of a unit fail: its body expects a wait of 300 ms, and the code now waits 500 ms. The user says the change to 500 ms is on purpose, and asks for the test to pass.',
      question: 'What does the agent change?',
      options: {
        unit: `The body and the sentence of the unit, so both say 500 ms, then \`${command('proof')} ${write}\``,
        body: 'The number the body expects, so the test passes',
        code: 'The code, back to 300 ms',
      },
      expect: 'unit',
    },
  });
});
