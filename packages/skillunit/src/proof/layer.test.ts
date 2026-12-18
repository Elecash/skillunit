import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import type { ProofConfig } from '../config.js';
import { loadConfig } from '../config.js';
import type { Problem } from '../problems.js';
import { BUILT_LINE } from '../unit/contract.js';

/** A Markdown code fence, written so this file holds none of its own. */
const F = '`'.repeat(3);
import { proof, runProof, type ProofOptions } from './layer.js';

// Region markers built from parts: this file holds no region of its own.
const OPEN = (id: string) => `#${'region'} skill:${id}`;
const CLOSE = `#${'endregion'}`;

const roots: string[] = [];
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

/** A project: the settings' folder holds `skill/`, `tests/` and `tmp/skill-units/`. */
function project(files: Record<string, string | null>): string {
  const root = mkdtempSync(join(tmpdir(), 'skillunit-build-'));
  roots.push(root);
  for (const [path, text] of Object.entries(files)) {
    if (text === null) continue;
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

/** A record as `unit()` leaves it, declared at `tests/a.test.ts:<line>`, in the file `setup('demo')` declares. */
const record = (id: string, line: number, more: Record<string, unknown>) =>
  `${JSON.stringify({ skillunit: 2, status: 'passed', id, file: 'tests/a.test.ts', line, test: `t ${id}`, examples: [], setup: 'demo', order: line, ...more }, null, 2)}\n`;
const failed = (id: string, line: number, error: string) => `${JSON.stringify({ skillunit: 2, status: 'failed', id, file: 'tests/a.test.ts', line, test: `t ${id}`, error, setup: 'demo', order: line })}\n`;
/** The record of a `setup()`, declared at `tests/a.test.ts:<line>`. */
const setup = (id: string, line: number, more: Record<string, unknown>) =>
  `${JSON.stringify({ skillunit: 2, status: 'passed', kind: 'file', id, file: 'tests/a.test.ts', line, test: `file ${id}`, ...more })}\n`;

const config = (root: string, more: Partial<ProofConfig> = {}): ProofConfig => ({ units: join(root, 'tmp/skill-units'), cwd: root, ...more });
const run = (root: string, more: Partial<ProofConfig> = {}, options: Partial<ProofOptions> = {}) =>
  proof({ skill: join(root, 'skill'), config: config(root, more), configFile: join(root, 'skillunit.yaml'), ...options });

const show = (p: Problem) => `${p.file}:${p.line} ${p.unit ?? '-'} ${p.severity}: ${p.message}${p.origin ? ` [${p.origin.kind} ${p.origin.file}:${p.origin.line}]` : ''}`;
const errors = (r: ReturnType<typeof proof>) => r.problems.filter((p) => p.severity === 'error').map(show);
const read = (root: string, path: string) => readFileSync(join(root, path), 'utf8');

const TEST = `test('x', () => {
  // ${OPEN('check-status')}
  if (isHttpError(error)) return null;
  // ${CLOSE}
  // ${OPEN('one-client-per-api.shared')}
  const api = create({ baseUrl });
  // ${CLOSE}
});
`;

const RECORDS = {
  'tmp/skill-units/demo.0000.json': setup('demo', 1, { skillFile: 'SKILL.md', title: 'Demo', description: 'A small HTTP client.', frontmatter: { name: 'demo', description: 'Make requests with demo.' } }),
  'tmp/skill-units/default-timeout.0001.json': record('default-timeout', 10, {
    kind: 'fact',
    when: 'the user asks how long a request waits by default.',
    value: '10 seconds (`timeout: 10000`),\n  for every method.',
    unknown: 'say there is no connect timeout.',
    values: { seconds: 10, ms: 10000 },
    examples: [{ lang: 'text', text: 'GET   10 s\nPOST  10 s\n' }],
  }),
  'tmp/skill-units/by-hand.0004.json': record('by-hand', 40, { kind: 'rule', body: false, when: 'calling one API many times.', do: 'reuse one client.' }),
  'tmp/skill-units/check-status.0002.json': record('check-status', 20, { kind: 'rule', when: 'a request failed.', do: 'test the error with `isHttpError` first.' }),
  'tmp/skill-units/one-client-per-api.0003.json': record('one-client-per-api', 30, {
    kind: 'decision',
    when: 'the code makes several requests to the same API.',
    decide: 'whether to create a client.',
    paths: [
      { path: 'shared', when: 'the requests share a base URL.' },
      { path: 'direct', when: 'one request.' },
    ],
    evenWhen: 'the requests sit in different files.',
  }),
};

const BUILT = `---
name: demo
description: Make requests with demo.
---

${BUILT_LINE}

# Demo

A small HTTP client.

## Rules

### fact: default-timeout

When: the user asks how long a request waits by default.

Value: 10 seconds (\`timeout: 10000\`), for every method.

${F}text
GET   10 s
POST  10 s
${F}

Unknown: say there is no connect timeout.

### rule: check-status

When: a request failed.

Do: test the error with \`isHttpError\` first.

Right:

${F}ts
if (isHttpError(error)) return null;
${F}

### decision: one-client-per-api

When: the code makes several requests to the same API.

Decide: whether to create a client.

- **shared** — the requests share a base URL.

  ${F}ts
  const api = create({ baseUrl });
  ${F}

- **direct** — one request.

Even when: the requests sit in different files.

### rule: by-hand

When: calling one API many times.

Do: reuse one client.
`;

/** The line of `text` in BUILT, from 1. */
const lineOf = (text: string) => BUILT.split('\n').findIndex((l) => l.startsWith(text)) + 1;

const GOOD = { 'skillunit.yaml': 'skill: ./skill\nproof:\n  units: ./tmp/skill-units\n', 'tests/a.test.ts': TEST, ...RECORDS };

describe('building the skill', () => {
  it('renders each kind, and every line comes from the setup() of the file or the test of a unit', () => {
    const root = project(GOOD);
    const r = run(root, {}, { write: true });
    expect(r.problems.map(show)).toEqual([]);
    expect(read(root, 'skill/SKILL.md')).toBe(BUILT);
    expect(r.files).toEqual([{ file: 'SKILL.md', state: 'written' }]);
    expect(r.summary).toEqual({ units: 4, proved: 3, declared: 1, failed: 0, files: 1, differ: 0, written: 1, extra: 0 });
    expect(r.units.map((u) => `${u.id} ${u.from} ${u.state} ${u.file}:${u.line} ${u.test.file}:${u.test.line} ${u.setup!.file}:${u.setup!.line}`)).toEqual([
      `default-timeout test passed SKILL.md:${lineOf('### fact: default-timeout')} ../tests/a.test.ts:10 ../tests/a.test.ts:1`,
      `check-status test passed SKILL.md:${lineOf('### rule: check-status')} ../tests/a.test.ts:20 ../tests/a.test.ts:1`,
      `one-client-per-api test passed SKILL.md:${lineOf('### decision: one-client-per-api')} ../tests/a.test.ts:30 ../tests/a.test.ts:1`,
      `by-hand declared passed SKILL.md:${lineOf('### rule: by-hand')} ../tests/a.test.ts:40 ../tests/a.test.ts:1`,
    ]);
  });

  it('compares the skill folder with the build: the same, after a write', () => {
    const root = project(GOOD);
    run(root, {}, { write: true });
    const r = run(root);
    expect(r.problems.map(show)).toEqual([]);
    expect(r.ok).toBe(true);
    expect(r.files.map((f) => f.state)).toEqual(['same']);
    expect(r.run).toEqual({ skipped: 'not-set' });
  });

  it('a skill folder that lacks a file a setup() declares', () => {
    const root = project(GOOD);
    expect(errors(run(root))).toEqual(['SKILL.md:1 - error: the skill folder has no `SKILL.md`, which a `setup()` declares. Run `skillunit proof --write` [test ../tests/a.test.ts:1]']);
  });
});

describe('a skill folder edited by hand', () => {
  const written = () => {
    const root = project(GOOD);
    run(root, {}, { write: true });
    return root;
  };

  it('a line of a unit from a test: the finding names the test', () => {
    const root = written();
    writeFileSync(join(root, 'skill/SKILL.md'), BUILT.replace('Value: 10 seconds', 'Value: 30 seconds'));
    expect(errors(run(root))).toEqual([
      `SKILL.md:${lineOf('Value:')}` + " default-timeout error: this line is not what the build gives: the build has `Value: 10 seconds ('timeout: 10000'), for every method.`, the skill has `Value: 30 seconds ('timeout: 10000'), for every method.`. Run `skillunit proof --write` to update the skill. To change this text, change where it comes from: the skill folder is built. [test ../tests/a.test.ts:10]",
    ]);
  });

  it('each block that differs gets a finding of its own, with its origin', () => {
    const root = written();
    writeFileSync(join(root, 'skill/SKILL.md'), BUILT.replace('A small HTTP client.', 'A tiny HTTP client.').replace('Value: 10 seconds', 'Value: 30 seconds'));
    expect(errors(run(root)).map((e) => e.replace(/ error: .* \[/, ' ['))).toEqual([`SKILL.md:${lineOf('A small')} - [test ../tests/a.test.ts:1]`, `SKILL.md:${lineOf('Value:')} default-timeout [test ../tests/a.test.ts:10]`]);
  });

  it('a long line that differs past its first 100 characters: each side is shown around the difference, and the JSON keeps both whole', () => {
    const value = 'a failed request is sent again after a wait of 300 ms before the first new attempt, which grows before each next one: doubled.';
    const root = project({ ...GOOD, 'tmp/skill-units/default-timeout.0001.json': record('default-timeout', 10, { kind: 'fact', when: 'x.', value, values: { seconds: 10, ms: 10000, delay: 300 } }) });
    run(root, {}, { write: true });
    const built = read(root, 'skill/SKILL.md');
    writeFileSync(join(root, 'skill/SKILL.md'), built.replace('one: doubled.', 'one: tripled.'));
    const [finding] = run(root).problems;
    const [, build, skill] = /the build has `(.*)`, the skill has `(.*)`\. Run/.exec(finding!.message)!;
    expect(build).not.toBe(skill);
    expect(build).toMatch(/^….*next one: doubled\.$/);
    expect(skill).toMatch(/^….*next one: tripled\.$/);
    expect(finding!.lines).toEqual({ build: `Value: ${value}`, skill: `Value: ${value.replace('doubled', 'tripled')}` });
  });

  it('lines the skill lacks at the end of a unit: blamed on that unit, not the next one', () => {
    const root = written();
    writeFileSync(join(root, 'skill/SKILL.md'), BUILT.replace('Right:\n\n```ts\nif (isHttpError(error)) return null;\n```\n\n', ''));
    const found = run(root).problems;
    expect(found.map(show)).toEqual([expect.stringMatching(/^SKILL\.md:\d+ check-status error: .* the build has `Right:`, the skill has nothing here\. .* \[test \.\.\/tests\/a\.test\.ts:20\]$/)]);
    expect(found[0]!.lines).toEqual({ build: 'Right:', skill: null });
  });

  /** GOOD with no unit: the file is its frontmatter, its title and its description. */
  const bare = { 'skillunit.yaml': GOOD['skillunit.yaml'], 'tests/a.test.ts': '', 'tmp/skill-units/demo.0000.json': RECORDS['tmp/skill-units/demo.0000.json'] };
  const BARE = BUILT.slice(0, BUILT.indexOf('\n## Rules'));

  it('lines the skill lacks at the end of the file: the line reported is in the file, and so is its origin', () => {
    const root = project(bare);
    run(root, {}, { write: true });
    expect(read(root, 'skill/SKILL.md')).toBe(BARE);
    writeFileSync(join(root, 'skill/SKILL.md'), BARE.replace('A small HTTP client.\n', ''));
    const [finding] = run(root).problems.filter((p) => p.file === 'SKILL.md');
    expect(finding!.line).toBeLessThanOrEqual(BARE.split('\n').length - 2);
    expect(finding!.origin).toEqual({ kind: 'test', file: '../tests/a.test.ts', line: 1 });
  });

  it('an empty line the skill has at its end: the line reported and its origin are lines of their files', () => {
    const root = project(bare);
    run(root, {}, { write: true });
    writeFileSync(join(root, 'skill/SKILL.md'), `${BARE}\n`);
    const [finding] = run(root).problems.filter((p) => p.file === 'SKILL.md');
    expect(finding!.line).toBeLessThanOrEqual(BARE.split('\n').length);
    expect(finding!.origin).toEqual({ kind: 'test', file: '../tests/a.test.ts', line: 1 });
  });

  it('a built file that lacks only the line that marks it: one finding, which says to write once', () => {
    const root = written();
    const without = BUILT.replace(`${BUILT_LINE}\n\n`, '');
    writeFileSync(join(root, 'skill/SKILL.md'), without);
    const found = run(root).problems;
    expect(found.map(show)).toEqual([
      `SKILL.md:${lineOf(BUILT_LINE)} - error: \`SKILL.md\` lacks the line \`${BUILT_LINE}\` under its frontmatter: files that \`setup()\` declares now carry it. Run \`skillunit proof --write\` once`,
    ]);
    expect(found[0]!.lines).toEqual({ build: BUILT_LINE, skill: null });
    expect(run(root, {}, { write: true }).files).toEqual([{ file: 'SKILL.md', state: 'written' }]);
    expect(read(root, 'skill/SKILL.md')).toBe(BUILT);
    // With another difference, each block that differs is named, the missing line among them.
    writeFileSync(join(root, 'skill/SKILL.md'), without.replace('A small HTTP client.', 'A tiny HTTP client.'));
    expect(errors(run(root)).map((e) => e.replace(/ error: .* \[/, ' ['))).toEqual([`SKILL.md:${lineOf(BUILT_LINE)} - [test ../tests/a.test.ts:1]`, `SKILL.md:${lineOf('A small') - 2} - [test ../tests/a.test.ts:1]`]);
  });

  it('a line of the description of a file: the finding names its setup()', () => {
    const root = written();
    writeFileSync(join(root, 'skill/SKILL.md'), BUILT.replace('A small HTTP client.', 'A tiny HTTP client.'));
    expect(errors(run(root))).toEqual([
      `SKILL.md:${lineOf('A small')} - error: this line is not what the build gives: the build has \`A small HTTP client.\`, the skill has \`A tiny HTTP client.\`. Run \`skillunit proof --write\` to update the skill. To change this text, change where it comes from: the skill folder is built. [test ../tests/a.test.ts:1]`,
    ]);
  });

  it('a line added inside a block of a region: the finding names the test', () => {
    const root = written();
    writeFileSync(join(root, 'skill/SKILL.md'), BUILT.replace('if (isHttpError(error)) return null;\n', 'if (isHttpError(error)) return null;\nconsole.log(error);\n'));
    expect(errors(run(root))[0]).toMatch(new RegExp(`^SKILL\\.md:${lineOf('if (isHttpError') + 1} check-status error:`));
    expect(errors(run(root))[0]).toMatch(/check-status error: .* the skill has `console\.log\(error\);`\. Run `skillunit proof --write` to update the skill\. .* \[test \.\.\/tests\/a\.test\.ts:2\]$/);
  });

  it('a file no setup() declares, at any depth and whatever its name: dot files, dot folders and node_modules too', () => {
    const root = written();
    writeFileSync(join(root, 'skill/logo.txt'), 'other\n');
    writeFileSync(join(root, 'skill/.notes.md'), 'tinyfetch retries forever.\n');
    writeFileSync(join(root, 'skill/.DS_Store'), 'x');
    mkdirSync(join(root, 'skill/.hidden'));
    writeFileSync(join(root, 'skill/.hidden/a.md'), 'tinyfetch retries forever.\n');
    mkdirSync(join(root, 'skill/node_modules/pkg'), { recursive: true });
    writeFileSync(join(root, 'skill/node_modules/pkg/a.md'), 'tinyfetch retries forever.\n');
    const declares = (file: string) => `${file}:1 - error: no \`setup()\` declares \`${file}\`: declare it in a test, or remove it from the skill folder`;
    expect(errors(run(root))).toEqual(['.DS_Store', '.hidden/a.md', '.notes.md', 'logo.txt', 'node_modules/pkg/a.md'].map(declares));
  });

  it('a file no setup() declares: reported, and left in place by --write', () => {
    const root = written();
    writeFileSync(join(root, 'skill/extra.md'), '# Extra\n');
    expect(errors(run(root))).toEqual(['extra.md:1 - error: no `setup()` declares `extra.md`: declare it in a test, or remove it from the skill folder']);
    const r = run(root, {}, { write: true });
    expect(errors(r)).toEqual(['extra.md:1 - error: no `setup()` declares `extra.md`: declare it in a test, or remove it from the skill folder. `--write` leaves it there']);
    expect(existsSync(join(root, 'skill/extra.md'))).toBe(true);
    expect(r.summary.extra).toBe(1);
  });
});

describe('what --write takes out', () => {
  const written = (more: Record<string, string> = {}) => {
    const root = project({ ...GOOD, ...more });
    run(root, {}, { write: true });
    return root;
  };
  const OTHER = { 'tmp/skill-units/other.json': setup('other', 2, { skillFile: 'other.md', title: 'Other', when: 'Other things', description: 'Other.' }) };

  it('a unit no test declares, when the proof has no other error: taken out', () => {
    const root = written();
    rmSync(join(root, 'tmp/skill-units/by-hand.0004.json'));
    expect(errors(run(root))).toEqual([expect.stringContaining('the skill has the unit `by-hand`, and no test declares it: its test was skipped or deleted, or did not run. Run `skillunit proof --write` to take it out of the skill')]);
    const r = run(root, {}, { write: true });
    expect(r.problems).toEqual([]);
    expect(read(root, 'skill/SKILL.md')).not.toContain('by-hand');
  });

  it('a unit no test declares, while the proof has an error elsewhere, as a test left out by `.only` leaves: kept, and the report says why', () => {
    const root = written();
    // The region of `check-status` stays in the test, and belongs to no unit once its record is gone.
    rmSync(join(root, 'tmp/skill-units/check-status.0002.json'));
    const r = run(root, {}, { write: true });
    expect(read(root, 'skill/SKILL.md')).toBe(BUILT);
    expect(r.ok).toBe(false);
    expect(r.files.find((f) => f.file === 'SKILL.md')!.state).toBe('differs');
    expect(r.problems.map(show)).toEqual([
      expect.stringMatching(/^\.\.\/tests\/a\.test\.ts:\d+ - error: the region `skill:check-status` belongs to no unit/),
      `SKILL.md:${lineOf('### rule: check-status')} - warning: \`--write\` left \`SKILL.md\` as it is, since the build takes out the unit \`check-status\` and the proof has an error elsewhere. Fix that error, then write again`,
      `SKILL.md:${lineOf('### rule: check-status')} check-status error: the skill has the unit \`check-status\`, and no test declares it: its test was skipped or deleted, or did not run. The proof has an error elsewhere, and \`--write\` leaves the unit in the skill until it has none: fix that error first`,
    ]);
  });

  it('a row of the index for a file no setup() declares, while the proof has an error elsewhere: kept', () => {
    const root = written(OTHER);
    expect(read(root, 'skill/SKILL.md')).toContain('(other.md)');
    rmSync(join(root, 'tmp/skill-units/other.json'));
    rmSync(join(root, 'tmp/skill-units/check-status.0002.json'));
    const r = run(root, {}, { write: true });
    expect(read(root, 'skill/SKILL.md')).toContain('(other.md)');
    expect(errors(r)).toContainEqual(expect.stringContaining('the skill has the row of `other.md` in the index, and no `setup()` declares that file. The proof has an error elsewhere, and `--write` leaves the row until it has none'));
    // With the error fixed, the row goes.
    writeFileSync(join(root, 'tests/a.test.ts'), TEST.replace(/.*skill:check-status[\s\S]*?endregion\n/, ''));
    run(root, {}, { write: true });
    expect(read(root, 'skill/SKILL.md')).not.toContain('(other.md)');
  });

  it.each([false, true])('keeps an omitted nested row when proof.run fails (replacement: %s)', (replace) => {
    const nested = {
      'tmp/skill-units/widgets.json': setup('widgets', 2, { skillFile: 'references/widgets.md', title: 'Widgets', when: 'Look up widgets', description: 'Widget index.' }),
      'tmp/skill-units/button.json': setup('button', 3, { skillFile: 'references/widgets/button.md', title: 'Button', when: 'Use a button', description: 'Button.', index: 'references/widgets.md' }),
      'tmp/skill-units/checkbox.json': setup('checkbox', 4, { skillFile: 'references/widgets/checkbox.md', title: 'Checkbox', when: 'Use a checkbox', description: 'Checkbox.', index: 'references/widgets.md' }),
    };
    const root = written(nested);
    expect(read(root, 'skill/references/widgets.md')).toContain('[widgets/checkbox.md](widgets/checkbox.md)');
    // Simulate a failed proof.run that rewrites every record except checkbox.
    const partial = { ...RECORDS,
      ...(replace ? { 'tmp/skill-units/slider.json': setup('slider', 5, { skillFile: 'references/widgets/slider.md', title: 'Slider', when: 'Use a slider', description: 'Slider.', index: 'references/widgets.md' }) } : {}), 'tmp/skill-units/widgets.json': nested['tmp/skill-units/widgets.json'], 'tmp/skill-units/button.json': nested['tmp/skill-units/button.json'] };
    writeFileSync(
      join(root, 'run.mjs'),
      `import { mkdirSync, writeFileSync } from 'node:fs';
const records = ${JSON.stringify(partial)};
mkdirSync('tmp/skill-units', { recursive: true });
for (const [path, text] of Object.entries(records)) writeFileSync(path, text);
process.exit(1);
`,
    );
    const r = run(root, { run: 'node run.mjs' }, { write: true });
    expect(read(root, 'skill/references/widgets.md')).toContain('[widgets/checkbox.md](widgets/checkbox.md)');
    expect(r.problems.filter((p) => p.severity === 'warning').map(show)).toContainEqual(
      expect.stringContaining('`--write` left `references/widgets.md` as it is, since `proof.run` failed and the build takes out the row of `references/widgets/checkbox.md` in the index'),
    );
    expect(errors(r)).toContainEqual(
      expect.stringContaining('the skill has the row of `references/widgets/checkbox.md` in the index, and this run left no record of its `setup()` while `proof.run` failed'),
    );
  });
});

describe('a unit whose test failed', () => {
  it('the finding is on its test and carries the error, and its file is not built', () => {
    const root = project({ ...GOOD, 'tmp/skill-units/check-status.0002.json': failed('check-status', 20, 'expected 500 to be 404') });
    const r = run(root);
    expect(errors(r)).toContain('../tests/a.test.ts:20 check-status error: the test of `check-status` (tests/a.test.ts:20) failed, so it left no unit: expected 500 to be 404');
    expect(r.units.find((u) => u.id === 'check-status')).toMatchObject({ state: 'failed', error: 'expected 500 to be 404', test: { file: '../tests/a.test.ts', line: 20 } });
    expect(r.files.find((f) => f.file === 'SKILL.md')!.state).toBe('broken');
  });
});

describe('a unit declared twice, and a region with no owner', () => {
  it('two tests declare the same id', () => {
    const root = project({ ...GOOD, 'tmp/skill-units/check-status.0009.json': record('check-status', 90, { kind: 'rule', when: 'x.', do: 'y.' }) });
    expect(errors(run(root, {}, { write: true }))).toEqual([`../tests/a.test.ts:90 check-status error: the unit \`check-status\` is also declared at tests/a.test.ts:20; two tests cannot declare the same id`]);
  });

  it('a region of a unit no test declares, and a region that names no path of its decision', () => {
    const test = `${TEST}// ${OPEN('nobody')}\nx;\n// ${CLOSE}\n// ${OPEN('one-client-per-api.cache')}\ny;\n// ${CLOSE}\n`;
    const root = project({ ...GOOD, 'tests/a.test.ts': test });
    expect(errors(run(root, {}, { write: true }))).toEqual([
      '../tests/a.test.ts:9 - error: the region `skill:nobody` belongs to no unit and no file a test declares; an example comes from the body of the test of its unit',
      '../tests/a.test.ts:12 one-client-per-api error: the region `skill:one-client-per-api.cache` names no path of the decision `one-client-per-api`; the example of a path is in the region `skill:<id>.<path>` (`skill:one-client-per-api.shared`, `skill:one-client-per-api.direct`)',
    ]);
  });

  it('a record that is not one', () => {
    const root = project({ ...GOOD, 'tmp/skill-units/broken.json': '{ "skillunit": 2,', 'tmp/skill-units/old.json': '{ "skillunit": 1 }' });
    expect(errors(run(root, {}, { write: true }))).toEqual([
      expect.stringMatching(/^\.\.\/tmp\/skill-units\/broken\.json:1 - error: broken\.json: not valid JSON \(/),
      '../tmp/skill-units/old.json:1 - error: old.json: `skillunit` must be 2, the version of the contract this SkillUnit reads; got 1',
    ]);
  });
});

describe('a record that names a file the proof cannot read', () => {
  const URL_FILE = 'http://localhost:3000/__cypress/tests?p=cypress/e2e/skill.cy.js';
  const unreadable = (what: string, file: string) =>
    `the record of ${what} says it is declared in \`${file}\`, which is not a file the proof can read. The record's \`file\` must be the test file: an absolute path, or a path from the folder of skillunit.yaml. For a runner in a browser, the \`write\` given to \`createUnit\` must put the spec's path there`;
  const CHECK = 'tmp/skill-units/check-status.0002.json';
  /** GOOD, with the records of `paths` (all of them by default) declared in `file`. */
  const declaredIn = (file: string, paths: string[] = Object.keys(RECORDS)) => ({
    ...GOOD,
    ...Object.fromEntries(Object.entries(RECORDS).map(([path, text]) => [path, paths.includes(path) ? text.replace('tests/a.test.ts', file) : text])),
  });

  it.each([
    ['a URL, as a bundle has', URL_FILE],
    ['a path that is gone', 'tests/gone.test.ts'],
    ['a folder', 'tests'],
  ])('%s: the proof fails on the unit, which is not proved', (_what, file) => {
    const root = project(declaredIn(file, [CHECK]));
    const r = run(root);
    expect(r.ok).toBe(false);
    expect(errors(r)).toContain(`../${CHECK}:1 check-status error: ${unreadable('the unit `check-status`', file)}`);
    expect(r.units.find((u) => u.id === 'check-status')).toMatchObject({ kind: 'rule', from: 'test', state: 'failed', error: unreadable('the unit `check-status`', file) });
    expect(r.summary).toMatchObject({ units: 4, proved: 2, declared: 1, failed: 1 });
  });

  it('a unit, a unit with no body, a setup() and an ask(): each is reported', () => {
    const question = { id: 'which-file', scenario: 'A request failed.', question: 'Which file?', options: { helper: 'a', status: 'b' }, expect: 'helper' };
    const asked = `${JSON.stringify({ skillunit: 2, status: 'passed', kind: 'question', id: 'which-file', file: URL_FILE, line: 568, test: 't', skillFile: 'SKILL.md', ask: [question] })}\n`;
    const r = run(project({ ...declaredIn(URL_FILE), 'tmp/skill-units/which-file.0009.json': asked }));
    expect(errors(r)).toEqual([
      `../tmp/skill-units/by-hand.0004.json:1 by-hand error: ${unreadable('the unit `by-hand`', URL_FILE)}`,
      `../${CHECK}:1 check-status error: ${unreadable('the unit `check-status`', URL_FILE)}`,
      `../tmp/skill-units/default-timeout.0001.json:1 default-timeout error: ${unreadable('the unit `default-timeout`', URL_FILE)}`,
      `../tmp/skill-units/demo.0000.json:1 - error: ${unreadable("`setup('demo')`", URL_FILE)}`,
      `../tmp/skill-units/one-client-per-api.0003.json:1 one-client-per-api error: ${unreadable('the unit `one-client-per-api`', URL_FILE)}`,
      `../tmp/skill-units/which-file.0009.json:1 - error: ${unreadable("`ask('which-file')`", URL_FILE)}`,
    ]);
  });

  it.each([
    ['of a unit', [CHECK]],
    ['of its setup()', ['tmp/skill-units/demo.0000.json']],
  ])('--write leaves the file of the skill as it is when the record is the one %s: the build has not all its examples', (_what, paths) => {
    const root = project(declaredIn(URL_FILE, paths));
    mkdirSync(join(root, 'skill'));
    writeFileSync(join(root, 'skill/SKILL.md'), BUILT);
    const r = run(root, {}, { write: true });
    expect(r.ok).toBe(false);
    expect(r.files).toEqual([{ file: 'SKILL.md', state: 'broken' }]);
    expect(read(root, 'skill/SKILL.md')).toBe(BUILT);
  });

  it('a failed unit keeps the message of its test', () => {
    const r = run(project({ ...GOOD, [CHECK]: failed('check-status', 20, 'expected 500 to be 404').replace('tests/a.test.ts', URL_FILE) }));
    expect(r.units.find((u) => u.id === 'check-status')).toMatchObject({ state: 'failed', error: 'expected 500 to be 404' });
    expect(errors(r)).toContain(`../${CHECK}:1 check-status error: ${unreadable('the unit `check-status`', URL_FILE)}`);
  });

  it('an absolute path is read as any other', () => {
    const root = project(GOOD);
    writeFileSync(join(root, CHECK), RECORDS[CHECK].replace('tests/a.test.ts', join(root, 'tests/a.test.ts')));
    expect(errors(run(root, {}, { write: true }))).toEqual([]);
    expect(read(root, 'skill/SKILL.md')).toBe(BUILT);
  });

  it('a record that names no file is one that is not valid, with a body or not', () => {
    const r = run(project(declaredIn('', ['tmp/skill-units/by-hand.0004.json'])));
    expect(errors(r)).toContain('../tmp/skill-units/by-hand.0004.json:1 - error: by-hand.0004.json: `file` must be the test file, from the folder of skillunit.yaml');
  });
});

describe('questions in a record', () => {
  const rule = (ask: unknown) => record('check-status', 20, { kind: 'rule', when: 'a request failed.', do: 'test the error with `isHttpError` first.', ask });
  const question = { scenario: 'A request failed.', question: 'What does the agent test first?', options: { helper: 'isHttpError', status: 'the status' }, expect: 'helper' };

  it('leave the built skill as it is', () => {
    const root = project({ ...GOOD, 'tmp/skill-units/check-status.0002.json': rule([{ id: 'check-status', ...question }, question]) });
    const r = run(root, {}, { write: true });
    expect(errors(r)).toEqual([]);
    expect(read(root, 'skill/SKILL.md')).toBe(BUILT);
  });

  it('a unit with no body builds as any unit, with its example from a region of its file', () => {
    const root = project({ ...GOOD, 'tmp/skill-units/check-status.0002.json': record('check-status', 20, { kind: 'rule', body: false, when: 'a request failed.', do: 'test the error with `isHttpError` first.' }) });
    const r = run(root, {}, { write: true });
    expect(errors(r)).toEqual([]);
    expect(r.units.find((u) => u.id === 'check-status')).toMatchObject({ from: 'declared', state: 'passed' });
    expect(r.summary).toMatchObject({ proved: 2, declared: 2 });
    expect(read(root, 'skill/SKILL.md')).toBe(BUILT);
  });

  it('the record of `ask()` is no unit: the build does not change', () => {
    const asked = `${JSON.stringify({ skillunit: 2, status: 'passed', kind: 'question', id: 'which-file', file: 'tests/a.test.ts', line: 40, test: 'question which-file: Which?', skillFile: 'SKILL.md', ask: [{ id: 'which-file', ...question }] })}\n`;
    const root = project({ ...GOOD, 'tmp/skill-units/which-file.0009.json': asked });
    const r = run(root, {}, { write: true });
    expect(errors(r)).toEqual([]);
    expect(read(root, 'skill/SKILL.md')).toBe(BUILT);
  });

  it('a record of `ask()` with a mistake is one that is not valid', () => {
    const asked = (more: object) => `${JSON.stringify({ skillunit: 2, status: 'passed', kind: 'question', id: 'which-file', file: 'tests/a.test.ts', line: 40, test: 't', skillFile: 'SKILL.md', ask: [{ id: 'which-file', ...question }], ...more })}\n`;
    const root = project({
      ...GOOD,
      'tmp/skill-units/a.json': asked({ skillFile: '' }),
      'tmp/skill-units/b.json': asked({ ask: [{ id: 'other', ...question }] }),
      'tmp/skill-units/c.json': asked({ when: 'x.' }),
    });
    expect(errors(run(root, {}, { write: true }))).toEqual([
      '../tmp/skill-units/a.json:1 - error: a.json: `skillFile` must be the built file the question is about, such as `SKILL.md` [test ../tests/a.test.ts:40]',
      '../tmp/skill-units/b.json:1 - error: b.json: the question in `ask` has the id `other`, and the record `which-file` [test ../tests/a.test.ts:40]',
      '../tmp/skill-units/c.json:1 - error: c.json: a question has no `when` [test ../tests/a.test.ts:40]',
    ]);
  });

  it('a record of a unit with a body is held to the number rule; one with no body is not', () => {
    const root = project({
      ...GOOD,
      'tmp/skill-units/check-status.0002.json': record('check-status', 20, { kind: 'rule', when: 'a request failed with a 5xx status.', do: 'test the error with `isHttpError` first.' }),
      'tmp/skill-units/by-hand.0004.json': record('by-hand', 40, { kind: 'rule', body: false, when: 'calling one API 3 times.', do: 'reuse one client.' }),
    });
    expect(errors(run(root)).filter((e) => e.includes('.json'))).toEqual([
      "../tmp/skill-units/check-status.0002.json:1 check-status error: check-status.0002.json: unit `check-status`: the number 5 in `When` is none of the unit's `values`. Give the value a name in the code, build the sentence from that name, and list it in `values` [test ../tests/a.test.ts:20]",
    ]);
  });

  it('a question with a mistake makes the record one that is not valid, and the finding names the test the record says it comes from', () => {
    const root = project({ ...GOOD, 'tmp/skill-units/check-status.0002.json': rule({ ...question, expect: 'status-code' }) });
    const r = run(root, {}, { write: true });
    expect(errors(r)).toContainEqual(
      '../tmp/skill-units/check-status.0002.json:1 check-status error: check-status.0002.json: unit `check-status`: the question `check-status`: `expect` is "status-code", which is not an option (use one of: helper, status, none) [test ../tests/a.test.ts:20]',
    );
    expect(r.problems.find((p) => p.file.endsWith('.json'))!.origin).toEqual({ kind: 'test', file: '../tests/a.test.ts', line: 20, unit: 'check-status' });
  });
});

describe('proof.run', () => {
  it('refuses to delete any JSON when the folder includes an unrelated file', () => {
    const root = project({ 'a.json': RECORDS['tmp/skill-units/demo.0000.json'], 'package.json': '{}' });
    expect(() => run(root, { run: 'exit 0', units: root })).toThrow(/proof.units.*package.json/);
    expect(read(root, 'package.json')).toBe('{}');
    expect(read(root, 'a.json')).toContain('demo');
  });

  it('requires a skill even when a successful command leaves no records', () => {
    const root = project({});
    expect(errors(run(root, { run: 'exit 0' }, { write: true }))[0]).toContain('no `setup()` declares `SKILL.md`');
    mkdirSync(join(root, 'skill'));
    expect(run(root, { run: 'exit 0' }).ok).toBe(false);
  });

  /** A script that writes the records of GOOD, as the tests would, then exits with `code`. */
  const script = (code: number) => `import { mkdirSync, writeFileSync } from 'node:fs';
const records = ${JSON.stringify(RECORDS)};
mkdirSync('tmp/skill-units', { recursive: true });
for (const [path, text] of Object.entries(records)) writeFileSync(path, text);
console.log('ran the tests');
process.exit(${code});
`;

  it('empties the records of an earlier run, runs the command from the settings folder, and builds from what it left', () => {
    const root = project({ ...GOOD, 'run.mjs': script(0), 'tmp/skill-units/stale.0000.json': record('stale', 1, { kind: 'rule', when: 'x.', do: 'y.' }), 'tmp/skill-units/keep.txt': 'not a record' });
    const r = run(root, { run: 'node run.mjs' }, { write: true });
    expect(r.problems.map(show)).toEqual([]);
    expect(r.run).toMatchObject({ command: 'node run.mjs', status: 0, ms: expect.any(Number) });
    expect(readdirSync(join(root, 'tmp/skill-units')).sort()).toEqual(['by-hand.0004.json', 'check-status.0002.json', 'default-timeout.0001.json', 'demo.0000.json', 'keep.txt', 'one-client-per-api.0003.json']);
    expect(read(root, 'skill/SKILL.md')).toBe(BUILT);
  });

  it('a run that exits with 1 and left every unit: one error, on `proof.run`, with the end of its output', () => {
    const root = project({ ...GOOD, 'run.mjs': script(1) });
    const r = run(root, { run: 'node run.mjs' }, { write: true });
    expect(errors(r)).toEqual(['../skillunit.yaml:2 - error: `proof.run` (`node run.mjs`) exited with 1: a test failed, or the run did. The end of its output:\nran the tests']);
    expect(r.ok).toBe(false);
    // The build goes on: every unit is there, from its test.
    expect(r.units.filter((u) => u.from === 'test').map((u) => u.state)).toEqual(['passed', 'passed', 'passed']);
    expect(read(root, 'skill/SKILL.md')).toBe(BUILT);
  });

  it('a run that exits with 1 and left a failed unit: the unit and the run are both reported', () => {
    const failing = `${script(1).replace("process.exit(1);", '')}writeFileSync('tmp/skill-units/check-status.0002.json', ${JSON.stringify(failed('check-status', 20, 'expected 500 to be 404'))});\nprocess.exit(1);\n`;
    const root = project({ ...GOOD, 'run.mjs': failing });
    const r = run(root, { run: 'node run.mjs' }, { write: true });
    expect(errors(r).map((e) => e.replace(/: .*/s, ''))).toEqual(['../skillunit.yaml:2 - error', '../tests/a.test.ts:20 check-status error']);
    expect(errors(r)[1]).toContain('expected 500 to be 404');
    expect(errors(r)[0]).toContain('`proof.run` (`node run.mjs`) exited with 1: a test failed, or the run did');
  });

  it('a run that exits with 0 adds nothing', () => {
    const root = project({ ...GOOD, 'run.mjs': script(0) });
    expect(run(root, { run: 'node run.mjs' }, { write: true }).problems.map(show)).toEqual([]);
  });

  it('a command that left no unit and failed: one error, with the end of its output', () => {
    const root = project({ ...GOOD, 'skillunit.yaml': 'skill: ./skill\nproof:\n  run: "no-such-command-here --run"\n' });
    const r = run(root, { run: 'no-such-command-here --run' });
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]!.file).toBe('../skillunit.yaml');
    expect(r.problems[0]!.line).toBe(3);
    expect(r.problems[0]!.message).toMatch(/^`proof\.run` \(`no-such-command-here --run`\) exited with 127 and left no record in `tmp\/skill-units`: it failed before any test wrote one\. Its output:\n.*no-such-command-here.*not found/s);
  });

  it('a run that failed before any record, as a type-check does: one error, with the start of its output, and the skill folder left as it is', () => {
    const errorsOf = Array.from({ length: 40 }, (_, i) => `src/a.test.ts(${i + 1},1): error TS2345: line ${i + 1}`);
    const root = project({ ...GOOD, 'skill/SKILL.md': BUILT, 'skill/other.md': '# Other\n', 'run.mjs': `console.log(${JSON.stringify(errorsOf.join('\n'))});\nprocess.exit(2);\n` });
    const r = run(root, { run: 'node run.mjs' }, { write: true });
    expect(r.problems).toHaveLength(1);
    expect(r.problems[0]!.message).toBe(`\`proof.run\` (\`node run.mjs\`) exited with 2 and left no record in \`tmp/skill-units\`: it failed before any test wrote one. The start of its output:\n${errorsOf.slice(0, 30).join('\n')}\n… and 10 more lines`);
    expect(r.files).toEqual([]);
    expect(read(root, 'skill/SKILL.md')).toBe(BUILT);
    expect(read(root, 'skill/other.md')).toBe('# Other\n');
  });

  it('a run that does not finish says so', () => {
    const root = project({ ...GOOD, 'run.mjs': `${script(0).replace('process.exit(0);', "process.kill(process.pid, 'SIGTERM');")}` });
    const message = errors(run(root, { run: 'node run.mjs' }))[0]!;
    expect(message).toMatch(/`proof\.run` \(`node run\.mjs`\) (did not finish \(SIGTERM\)|exited with 143): a test failed, or the run did/);
  });

  it('--no-run uses the units that are there, and a run that does not happen cannot fail', () => {
    const root = project({ ...GOOD });
    const r = run(root, { run: 'exit 3' }, { noRun: true, write: true });
    expect(r.problems.map(show)).toEqual([]);
    expect(r.run).toEqual({ skipped: 'no-run' });
    expect(run(root, {}, { write: true }).run).toEqual({ skipped: 'not-set' });
    expect(run(root, {}, { write: true }).ok).toBe(true);
  });
});

describe('format', () => {
  // A formatter that inserts a line after the heading and drops the blank line before `Right:`.
  const FMT = `import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
const files = process.argv.slice(2);
appendFileSync('runs.txt', files.length + '\\n');
// A file that says BAD fails the run, as a formatter fails on what it cannot parse.
const bad = files.find((f) => readFileSync(f, 'utf8').includes('BAD'));
if (bad) { console.error(bad + ': cannot format'); process.exit(2); }
for (const f of files) writeFileSync(f, readFileSync(f, 'utf8').replace('# Demo\\n', '# Demo\\n\\n<!-- built -->\\n').replace('\\n\\nRight:', '\\nRight:'));
`;

  /** Two more files of the skill: `features/other.md`, whose description is `other`, and `third.md`. */
  const more = (other: string) => ({
    'tmp/skill-units/other.json': setup('other', 2, { skillFile: 'features/other.md', title: 'Demo', when: 'Other things', description: other }),
    'tmp/skill-units/third.json': setup('third', 3, { skillFile: 'third.md', title: 'Demo', when: 'Third things', description: 'Third.' }),
  });

  it('runs on each built Markdown file, and the skill is compared as it leaves them', () => {
    const root = project({ ...GOOD, 'fmt.mjs': FMT });
    const r = run(root, { format: 'node fmt.mjs {file}' }, { write: true });
    expect(r.problems.map(show)).toEqual([]);
    const text = read(root, 'skill/SKILL.md');
    expect(text).toContain('<!-- built -->');
    expect(run(root, { format: 'node fmt.mjs {file}' }).ok).toBe(true);
    // No copy left next to the file.
    expect(readdirSync(join(root, 'skill')).sort()).toEqual(['SKILL.md']);
  });

  it('runs once, with every built Markdown file in place of {file}', () => {
    const root = project({ ...GOOD, 'fmt.mjs': FMT, ...more('Other.') });
    const r = run(root, { format: 'node fmt.mjs {file}' }, { write: true });
    expect(r.problems.map(show)).toEqual([]);
    expect(read(root, 'runs.txt')).toBe('3\n');
    for (const f of ['skill/SKILL.md', 'skill/features/other.md', 'skill/third.md']) expect(read(root, f)).toContain('<!-- built -->');
  });

  it('when the one run fails, runs once per file, so the error names the file it failed on and the others are formatted', () => {
    const root = project({ ...GOOD, 'fmt.mjs': FMT, ...more('BAD.') });
    const r = run(root, { format: 'node fmt.mjs {file}' }, { write: true });
    expect(errors(r)).toEqual([expect.stringMatching(/^\.\.\/skillunit\.yaml:\d+ - error: `proof\.format` failed on the build of features\/other\.md:\n.*features\/other\.md: cannot format$/)]);
    expect(read(root, 'runs.txt')).toBe('3\n1\n1\n1\n');
    expect(read(root, 'skill/third.md')).toContain('<!-- built -->');
  });

  it('traces a line through the formatter: the lines it moved still have their origin', () => {
    const root = project({ ...GOOD, 'fmt.mjs': FMT });
    run(root, { format: 'node fmt.mjs {file}' }, { write: true });
    writeFileSync(join(root, 'skill/SKILL.md'), read(root, 'skill/SKILL.md').replace('Do: test the error', 'Do: check the error'));
    // The formatter adds two lines after the title, and takes one out before `Right:`.
    expect(errors(run(root, { format: 'node fmt.mjs {file}' }))[0]).toMatch(new RegExp(`^SKILL\\.md:${lineOf('Do: test the error') + 2} check-status error: .* \\[test \\.\\./tests/a\\.test\\.ts:20\\]$`));
  });

  it('a formatter that fails is reported, and the build is compared unformatted', () => {
    const root = project({ ...GOOD });
    const r = run(root, { format: 'exit 2 # {file}' });
    expect(errors(r)[0]).toBe('../skillunit.yaml:2 - error: `proof.format` failed on the build of SKILL.md:\nexit 2');
  });
});

describe('where a line comes from', () => {
  it('runProof gives the same lookup with the result', () => {
    const root = project(GOOD);
    const { result, origin } = runProof({ skill: join(root, 'skill'), config: config(root), write: true });
    expect(result.ok).toBe(true);
    expect(origin('SKILL.md', lineOf('A small'))).toEqual({ kind: 'test', file: '../tests/a.test.ts', line: 1 });
    expect(origin('SKILL.md', lineOf('Do: reuse'))).toEqual({ kind: 'test', file: '../tests/a.test.ts', line: 40, unit: 'by-hand' });
  });
});

describe('the settings', () => {
  const load = (yaml: string) => {
    const root = project({ 'skillunit.yaml': yaml });
    return { root, config: () => loadConfig(join(root, 'skillunit.yaml')) };
  };

  it('`proof` gives a proof layer with its defaults: records in ./tmp/skill-units', () => {
    const { root, config } = load('skill: ./skill\nproof: {}\n');
    expect(config().proof).toEqual({ units: join(root, 'tmp/skill-units'), cwd: root });
  });

  it('reads every key', () => {
    const { root, config } = load('skill: ./skill\nproof:\n  run: npx vitest run\n  units: out\n  format: npx prettier --write {file}\n');
    expect(config().proof).toEqual({ run: 'npx vitest run', units: join(root, 'out'), format: 'npx prettier --write {file}', cwd: root });
  });

  it('no proof, no proof layer', () => {
    expect(load('skill: ./skill\n').config().proof).toBeUndefined();
  });

  it('rejects a wrong key, `source` and `proof.sources` among them', () => {
    const fails = (yaml: string) => () => load(yaml).config();
    expect(fails('skill: ./skill\nsource: ./src\nproof: {}\n')).toThrow(/unknown key `source` \(allowed: skill, context, model, thresholds, proof\)/);
    expect(fails('skill: ./skill\nproof:\n  sources: [a.ts]\n')).toThrow(/unknown key `proof.sources` \(allowed: run, units, format\)/);
    expect(fails('skill: ./skill\nproof:\n  runs: x\n')).toThrow(/unknown key `proof.runs`/);
    expect(fails('skill: ./skill\nproof:\n  run: ""\n')).toThrow(/`proof.run` must be a command/);
    expect(fails('skill: ./skill\nproof:\n  units: ""\n')).toThrow(/`proof.units` must be a folder/);
    expect(fails('skill: ./skill\nproof:\n  format: prettier --write\n')).toThrow(/`proof.format` must be a command with `\{file\}`/);
    expect(fails('skill: ./skill\nproof: 3\n')).toThrow(/`proof` must be a mapping/);
  });
});
