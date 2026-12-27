/**
 * End-to-end CLI contract & reporter verification for SkillUnit 1.0 (`skillunit init`,
 * `skillunit check`, `--dry-run`, `--write`, `--no-run`, exit codes 0/1/2, migration errors,
 * and one real error snapshot per reporter: table, json, junit, github).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { REPORT_SCHEMA } from './report/index.js';
import { BUILT_LINE } from './unit/contract.js';

const PKG_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CLI_BIN = resolve(PKG_DIR, 'dist/cli.js');
const VITEST_BIN = resolve(PKG_DIR, '../../node_modules/vitest/vitest.mjs');

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) rmSync(r, { recursive: true, force: true });
});

function tempProject(files: Record<string, string>, linkNodeModules = false): string {
  const dir = mkdtempSync(join(tmpdir(), 'skillunit-cli-'));
  roots.push(dir);
  if (linkNodeModules) {
    symlinkSync(resolve(PKG_DIR, '../../node_modules'), join(dir, 'node_modules'));
  }
  for (const [rel, text] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text, 'utf8');
  }
  return dir;
}

function runCli(cwd: string, args: string[]) {
  return spawnSync(process.execPath, [CLI_BIN, ...args], {
    cwd,
    encoding: 'utf8',
    env: { ...process.env, NO_COLOR: '1' },
  });
}

function driftedFixture() {
  return tempProject(
    {
      'package.json': JSON.stringify({ name: 'cli-demo', type: 'module', devDependencies: { vitest: '^5.0.0' } }),
      'vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.mjs'] } });\n`,
      'AGENTS.md': ['# Demo', '', '## Retries', '', 'Default retries: 2.', ''].join('\n'),
      'retries.test.mjs': [
        "import { unit } from 'skillunit/vitest';",
        "import { expect } from 'vitest';",
        "unit('default-retries', { target: './AGENTS.md#retries' }, (u) => {",
        '  const retries = 5;',
        '  expect(retries).toBe(5);',
        '  u.syncMatch(/Default retries: \\d+\\./, `Default retries: ${retries}.`);',
        '});',
        '',
      ].join('\n'),
      'skillunit.yaml': [
        'skill: .',
        `run: node ${JSON.stringify(VITEST_BIN)} run`,
        'units: ./tmp/skill-units',
        '',
      ].join('\n'),
    },
    true,
  );
}

describe('SkillUnit 1.0 CLI contracts', () => {
  it('init scaffolds flat skillunit.yaml without overwriting an existing config', () => {
    const dir = tempProject({
      'package.json': JSON.stringify({ name: 'demo', devDependencies: { vitest: '^5.0.0' } }),
      'tsconfig.json': '{}',
    });
    const first = runCli(dir, ['init', './docs']);
    expect(first.status).toBe(0);
    expect(first.stdout).toContain('created skillunit.yaml');
    const yaml = readFileSync(join(dir, 'skillunit.yaml'), 'utf8');
    expect(yaml).toContain('skill: ./docs');
    expect(yaml).toContain('run: "npx tsc --noEmit && npx vitest run skill.test"');
    expect(yaml).not.toContain('proof:');

    const second = runCli(dir, ['init', './other']);
    expect(second.status).toBe(2);
    expect(second.stderr).toContain('skillunit.yaml already exists');
    expect(readFileSync(join(dir, 'skillunit.yaml'), 'utf8')).toBe(yaml);
  });

  it('check, check --dry-run, check --write, and clean check --no-run enforce exact exit codes and byte-identical previews', () => {
    const dir = driftedFixture();
    const before = readFileSync(join(dir, 'AGENTS.md'), 'utf8');

    // 1. check fails with exit 1 on drift without changing disk.
    const checked = runCli(dir, ['check']);
    expect(checked.status).toBe(1);
    expect(checked.stdout).toContain('AGENTS.md');
    expect(checked.stdout).toContain('default-retries');
    expect(checked.stdout).toContain('skillunit check --write');
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(before);

    // 2. check --dry-run previews exact unified diff and exits 1 without writing.
    const dry = runCli(dir, ['check', '--dry-run', '--no-run']);
    expect(dry.status).toBe(1);
    expect(dry.stdout).toContain('Diff preview (--dry-run)');
    expect(dry.stdout).toContain('-Default retries: 2.');
    expect(dry.stdout).toContain('+Default retries: 5.');
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(before);

    // 3. check --write applies the exact previewed update and exits 0.
    const written = runCli(dir, ['check', '--write', '--no-run']);
    expect(written.status).toBe(0);
    expect(written.stdout).toContain('Wrote 1 file');
    const after = readFileSync(join(dir, 'AGENTS.md'), 'utf8');
    expect(after).toBe(before.replace('Default retries: 2.', 'Default retries: 5.'));

    // 4. Clean check and clean --write produce zero diff and exit 0.
    const clean = runCli(dir, ['check', '--no-run']);
    expect(clean.status).toBe(0);
    expect(clean.stdout).toContain('OK  check ok');
    const rewrite = runCli(dir, ['check', '--write', '--no-run']);
    expect(rewrite.status).toBe(0);
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(after);
  });

  it('never turns a failing assertion into a pass under --write', () => {
    const dir = driftedFixture();
    writeFileSync(
      join(dir, 'retries.test.mjs'),
      [
        "import { unit } from 'skillunit/vitest';",
        "import { expect } from 'vitest';",
        "unit('default-retries', { target: './AGENTS.md#retries' }, () => {",
        '  expect(1).toBe(2);',
        '});',
        '',
      ].join('\n'),
    );
    const res = runCli(dir, ['check', '--write']);
    expect(res.status).toBe(1);
    expect(res.stdout).toContain('default-retries');
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toContain('Default retries: 2.');
  });

  it('rejects --no-run with missing records, removed 0.7 commands/flags, conflicting flags, and legacy YAML with clear exit codes', () => {
    const dir = tempProject({
      'AGENTS.md': '# Demo\n',
      'skillunit.yaml': 'skill: .\nrun: echo ok\nunits: ./tmp/empty-units\n',
    });

    // Missing records under --no-run fails with exit 1 and actionable message.
    const missingRecords = runCli(dir, ['check', '--no-run']);
    expect(missingRecords.status).toBe(1);
    expect(missingRecords.stdout).toContain('no records found in `tmp/empty-units` with `--no-run`');

    // Removed commands -> exit 2 with migration guidance.
    const oldProof = runCli(dir, ['proof']);
    expect(oldProof.status).toBe(2);
    expect(oldProof.stderr).toContain('`skillunit proof` was replaced by `skillunit check`');

    const oldTest = runCli(dir, ['test']);
    expect(oldTest.status).toBe(2);
    expect(oldTest.stderr).toContain('`skillunit test` (decision-model questions) was removed in SkillUnit 1.0');

    // Removed model flags & incompatible flags -> exit 2.
    for (const badArgs of [
      ['check', '--provider', 'openai'],
      ['check', '--model', 'gpt-5'],
      ['check', '--baseline', 'a.json'],
      ['check', '--advisory'],
      ['check', '--changed'],
      ['check', '--write', '--dry-run'],
    ]) {
      const r = runCli(dir, badArgs);
      expect(r.status).toBe(2);
      expect(r.stderr).toContain('skillunit:');
    }

    // Legacy nested `proof:` YAML -> exit 2 (with JSON envelope when `--json` is passed).
    writeFileSync(join(dir, 'skillunit.yaml'), 'skill: .\nproof:\n  run: npx vitest run\n');
    const legacyYaml = runCli(dir, ['check', '--json']);
    expect(legacyYaml.status).toBe(2);
    expect(legacyYaml.stderr).toContain('`proof` was flattened');
    expect(JSON.parse(legacyYaml.stdout)).toMatchObject({
      schema: REPORT_SCHEMA,
      command: 'check',
      ok: false,
      error: { exit: 2 },
    });
  });

  it('renders one real drifted error across all four reporters (table, json, junit, github)', () => {
    const dir = driftedFixture();
    // Run tests once to populate records cleanly.
    const first = runCli(dir, ['check']);
    expect(first.status).toBe(1);

    // 1. table reporter
    const table = runCli(dir, ['check', '--no-run', '--reporter', 'table']);
    expect(table.status).toBe(1);
    expect(table.stderr).toBe('');
    expect(table.stdout).toContain('AGENTS.md:5');
    expect(table.stdout).toContain('default-retries');
    expect(table.stdout).toContain('from the test of `default-retries`, retries.test.mjs:3');
    expect(table.stdout).toContain('Run `skillunit check --write` to update it.');
    expect(table.stdout).toContain('FAILED  check 1 error, 0 warnings');

    // 2. json reporter
    const jsonOut = runCli(dir, ['check', '--no-run', '--reporter', 'json']);
    expect(jsonOut.status).toBe(1);
    expect(jsonOut.stderr).toBe('');
    const parsed = JSON.parse(jsonOut.stdout);
    expect(parsed).toMatchObject({
      schema: REPORT_SCHEMA,
      command: 'check',
      ok: false,
      proof: {
        ok: false,
        files: [{ file: 'AGENTS.md', state: 'differs' }],
        problems: [
          {
            file: 'AGENTS.md',
            line: 5,
            unit: 'default-retries',
            severity: 'error',
            origin: { kind: 'test', file: 'retries.test.mjs', line: 3, unit: 'default-retries' },
            lines: { build: 'Default retries: 5.', skill: 'Default retries: 2.' },
          },
        ],
      },
    });

    // 3. junit reporter
    const junit = runCli(dir, ['check', '--no-run', '--reporter', 'junit']);
    expect(junit.status).toBe(1);
    expect(junit.stderr).toBe('');
    expect(junit.stdout).toContain('<?xml version="1.0" encoding="UTF-8"?>');
    expect(junit.stdout).toContain('name="default-retries"');
    expect(junit.stdout).toContain('<failure');
    expect(junit.stdout).toContain('AGENTS.md:5');
    expect(junit.stdout).toContain('from the test of `default-retries`, retries.test.mjs:3');

    // 4. github reporter
    const github = runCli(dir, ['check', '--no-run', '--reporter', 'github']);
    expect(github.status).toBe(1);
    expect(github.stderr).toBe('');
    expect(github.stdout).toContain('::error file=AGENTS.md,line=5,title=SkillUnit check%3A default-retries::');
    expect(github.stdout).toContain('from the test of `default-retries`, retries.test.mjs:3');
    expect(github.stdout).toContain('::notice title=SkillUnit check::');
  });

  function sharedHybridFixture(opts?: {
    agents?: string;
    testCode?: string;
    extraFiles?: Record<string, string>;
    yaml?: string;
  }) {
    const defaultTest = [
      "import { setup, unit } from 'skillunit/vitest';",
      '',
      "unit('retries', { target: 'AGENTS.md#retries' }, (u) => {",
      "  u.syncMatch(/up to \\d+ times/, 'up to 5 times');",
      '});',
      '',
      "setup('ref', { file: 'references/api.md', title: 'API Reference', description: 'SDK docs.' });",
      "unit('methods', { when: 'looking for exports.' }, (u) => u.value('The client.'));",
      '',
    ].join('\n');
    return tempProject(
      {
        'package.json': JSON.stringify({ name: 'rc1-shared', type: 'module', devDependencies: { vitest: '^5.0.0' } }),
        'vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`,
        'AGENTS.md': opts?.agents ?? '## Retries\n\nRetry up to 3 times.\n',
        'case.skill.test.ts': opts?.testCode ?? defaultTest,
        'skillunit.yaml':
          opts?.yaml ??
          ['skill: .', `run: node ${JSON.stringify(VITEST_BIN)} run`, 'units: ./tmp/skill-units', ''].join('\n'),
        ...(opts?.extraFiles ?? {}),
      },
      true,
    );
  }

  it('RC1 #1: aborts configured --write batch with zero writes when an extra/orphan file blocks validation', () => {
    // 1a. Hybrid project with existing drifted AGENTS.md + references/api.md + orphaned old.md
    const dir = sharedHybridFixture();
    expect(runCli(dir, ['check', '--write']).status).toBe(0);
    const createdRef = readFileSync(join(dir, 'references/api.md'), 'utf8');
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe('## Retries\n\nRetry up to 5 times.\n');

    writeFileSync(join(dir, 'old.md'), createdRef);
    writeFileSync(join(dir, 'AGENTS.md'), '## Retries\n\nRetry up to 3 times.\n');
    writeFileSync(
      join(dir, 'case.skill.test.ts'),
      readFileSync(join(dir, 'case.skill.test.ts'), 'utf8').replace('The client.', 'The updated client.'),
    );

    const blocked = runCli(dir, ['check', '--write', '--json']);
    expect(blocked.status).toBe(1);
    const blockedJson = JSON.parse(blocked.stdout);
    expect(blockedJson.proof.summary.written).toBe(0);
    expect(blockedJson.proof.files.some((f: { file: string; state: string }) => f.file === 'old.md' && f.state === 'extra')).toBe(true);
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe('## Retries\n\nRetry up to 3 times.\n');
    expect(readFileSync(join(dir, 'references/api.md'), 'utf8')).toBe(createdRef);

    // 1b. Missing destination stays absent when blocked by old.md
    rmSync(join(dir, 'references/api.md'));
    const blockedMissing = runCli(dir, ['check', '--write', '--json']);
    expect(blockedMissing.status).toBe(1);
    expect(JSON.parse(blockedMissing.stdout).proof.summary.written).toBe(0);
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe('## Retries\n\nRetry up to 3 times.\n');
    expect(existsSync(join(dir, 'references/api.md'))).toBe(false);

    // Removing the blocker allows the batch to commit cleanly and repeat as a no-op.
    rmSync(join(dir, 'old.md'));
    const fixed = runCli(dir, ['check', '--write', '--json']);
    expect(fixed.status).toBe(0);
    expect(JSON.parse(fixed.stdout).proof.summary.written).toBe(2);
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe('## Retries\n\nRetry up to 5 times.\n');
    expect(readFileSync(join(dir, 'references/api.md'), 'utf8')).toContain('The updated client.');
    expect(runCli(dir, ['check']).status).toBe(0);
    const secondWrite = runCli(dir, ['check', '--write', '--json']);
    expect(secondWrite.status).toBe(0);
    expect(JSON.parse(secondWrite.stdout).proof.summary.written).toBe(0);

    // 1c. Dedicated full-generated skill with drifted SKILL.md + stray extra.md leaves SKILL.md untouched.
    const strictDir = tempProject(
      {
        'package.json': JSON.stringify({ name: 'strict-skill', type: 'module' }),
        'vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`,
        'skill.test.ts': [
          "import { setup, unit } from 'skillunit/vitest';",
          "setup('demo', { file: 'SKILL.md', title: 'Demo', description: 'Demo skill.', frontmatter: { name: 'demo', description: 'Use demo.' } });",
          "unit('rule-one', { when: 'starting.', value: 'Value A.' }, (u) => u.value('Value A.'));",
          '',
        ].join('\n'),
        'skillunit.yaml': ['skill: ./skill', `run: node ${JSON.stringify(VITEST_BIN)} run`, 'units: ./tmp/skill-units', ''].join('\n'),
      },
      true,
    );
    expect(runCli(strictDir, ['check', '--write']).status).toBe(0);
    const origSkill = readFileSync(join(strictDir, 'skill/SKILL.md'), 'utf8');
    writeFileSync(join(strictDir, 'skill/extra.md'), '# Stray file\n');
    writeFileSync(
      join(strictDir, 'skill.test.ts'),
      readFileSync(join(strictDir, 'skill.test.ts'), 'utf8').replaceAll('Value A.', 'Value B.'),
    );
    const strictBlocked = runCli(strictDir, ['check', '--write', '--json']);
    expect(strictBlocked.status).toBe(1);
    expect(JSON.parse(strictBlocked.stdout).proof.summary.written).toBe(0);
    expect(readFileSync(join(strictDir, 'skill/SKILL.md'), 'utf8')).toBe(origSkill);
    expect(existsSync(join(strictDir, 'skill/extra.md'))).toBe(true);
  });

  it('RC1 #2: rejects two writers claiming the same empty heading section across equal/different text and orders', () => {
    const cases: Array<{ name: string; agents: string; testCode: string }> = [
      {
        name: 'different text, left then right',
        agents: '## Public API\n',
        testCode: [
          "import { unit } from 'skillunit/vitest';",
          "unit('left', { target: 'AGENTS.md#public-api' }, (u) => u.markdown('Left body'));",
          "unit('right', { target: 'AGENTS.md#public-api' }, (u) => u.markdown('Right body'));",
          '',
        ].join('\n'),
      },
      {
        name: 'equal text, right then left',
        agents: '## Public API\n',
        testCode: [
          "import { unit } from 'skillunit/vitest';",
          "unit('right', { target: 'AGENTS.md#public-api' }, (u) => u.markdown('Same body'));",
          "unit('left', { target: 'AGENTS.md#public-api' }, (u) => u.markdown('Same body'));",
          '',
        ].join('\n'),
      },
      {
        name: 'empty section before sibling heading',
        agents: '## Public API\n## Other\n\nKeep me.\n',
        testCode: [
          "import { unit } from 'skillunit/vitest';",
          "unit('left', { target: 'AGENTS.md#public-api' }, (u) => u.markdown('Left body'));",
          "unit('right', { target: 'AGENTS.md#public-api' }, (u) => u.markdown('Right body'));",
          '',
        ].join('\n'),
      },
    ];

    for (const c of cases) {
      const dir = sharedHybridFixture({ agents: c.agents, testCode: c.testCode });
      for (const args of [['check', '--json'], ['check', '--dry-run', '--json'], ['check', '--write', '--json']]) {
        const r = runCli(dir, args);
        expect(r.status, `${c.name} (${args.join(' ')})`).toBe(1);
        const parsed = JSON.parse(r.stdout);
        expect(parsed.proof.summary.written).toBe(0);
        const overlap = parsed.proof.problems.find((p: { message: string }) => p.message.includes('overlapping write targets'));
        expect(overlap, `${c.name}: expected overlap diagnostic`).toBeDefined();
        expect(overlap.message).toContain('`left` (case.skill.test.ts:');
        expect(overlap.message).toContain('`right` (case.skill.test.ts:');
        expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(c.agents);
      }
    }

    // Control: two independent empty sections + read-only assertion alongside a single writer pass cleanly.
    const controlDir = sharedHybridFixture({
      agents: '## API A\n\n## API B\n\n## Notes\n\nUse `createClient()`.\n',
      testCode: [
        "import { expect } from 'vitest';",
        "import { unit } from 'skillunit/vitest';",
        "unit('write-a', { target: 'AGENTS.md#api-a' }, (u) => u.markdown('Body A'));",
        "unit('write-b', { target: 'AGENTS.md#api-b' }, (u) => u.markdown('Body B'));",
        "unit('read-notes', { target: 'AGENTS.md#notes' }, (u) => expect(u.section.codes()).toContain('createClient()'));",
        '',
      ].join('\n'),
    });
    expect(runCli(controlDir, ['check', '--write']).status).toBe(0);
    expect(runCli(controlDir, ['check']).status).toBe(0);
    expect(readFileSync(join(controlDir, 'AGENTS.md'), 'utf8')).toContain('Body A');
    expect(readFileSync(join(controlDir, 'AGENTS.md'), 'utf8')).toContain('Body B');
  });

  it('RC1 #4: keeps ownership stable when removing the final setup() or the final target', () => {
    const extraFiles: Record<string, string> = {
      'MANUAL.md': '# Hand-written guide\n\nKeep me.\n',
      'notes.yaml': 'key: value\n',
      'dist/generated.md': `${BUILT_LINE}\n\n# Build artifact\n`,
      'nested-repo/.git/HEAD': 'ref: refs/heads/main\n',
      'nested-repo/api.md': `${BUILT_LINE}\n\n# Nested repo generated doc\n`,
      'other-pkg/skillunit.yaml': 'skill: ./skill\n',
      'other-pkg/skill/SKILL.md': `---\nname: other\ndescription: Other.\n---\n\n${BUILT_LINE}\n\n# Other\n`,
      'other-pkg/skill/ref.md': `${BUILT_LINE}\n\n# Other ref\n`,
      'packages/sub/skillunit.yaml': 'skill: ../../skills/independent\n',
      'skills/independent/SKILL.md': `---\nname: independent\ndescription: Ind.\n---\n\n${BUILT_LINE}\n\n# Independent\n`,
      'skills/independent/extra-ref.md': `${BUILT_LINE}\n\n# Independent ref\n`,
    };

    // 4a. Remove the final setup() and its unit; retain the target.
    const dirA = sharedHybridFixture({ extraFiles });
    expect(runCli(dirA, ['check', '--write']).status).toBe(0);
    const refBefore = readFileSync(join(dirA, 'references/api.md'), 'utf8');

    writeFileSync(
      join(dirA, 'case.skill.test.ts'),
      [
        "import { unit } from 'skillunit/vitest';",
        "unit('retries', { target: 'AGENTS.md#retries' }, (u) => {",
        "  u.syncMatch(/up to \\d+ times/, 'up to 5 times');",
        '});',
        '',
      ].join('\n'),
    );
    const orphanCheck = runCli(dirA, ['check', '--json']);
    expect(orphanCheck.status).toBe(1);
    const orphanJson = JSON.parse(orphanCheck.stdout);
    expect(orphanJson.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file)).toEqual(['references/api.md']);
    expect(readFileSync(join(dirA, 'references/api.md'), 'utf8')).toBe(refBefore);

    // Combined with #1: drifted AGENTS.md + orphaned references/api.md under --write writes zero files.
    writeFileSync(join(dirA, 'AGENTS.md'), '## Retries\n\nRetry up to 3 times.\n');
    const orphanBlocked = runCli(dirA, ['check', '--write', '--json']);
    expect(orphanBlocked.status).toBe(1);
    expect(JSON.parse(orphanBlocked.stdout).proof.summary.written).toBe(0);
    expect(readFileSync(join(dirA, 'AGENTS.md'), 'utf8')).toBe('## Retries\n\nRetry up to 3 times.\n');

    // 4b. Separate fixture: remove only the target, keeping standalone setup('ref').
    const dirB = sharedHybridFixture({ extraFiles });
    expect(runCli(dirB, ['check', '--write']).status).toBe(0);
    writeFileSync(
      join(dirB, 'case.skill.test.ts'),
      [
        "import { setup, unit } from 'skillunit/vitest';",
        "setup('ref', { file: 'references/api.md', title: 'API Reference', description: 'SDK docs.' });",
        "unit('methods', { when: 'looking for exports.' }, (u) => u.value('The client.'));",
        '',
      ].join('\n'),
    );
    const reverseCheck = runCli(dirB, ['check', '--json']);
    expect(reverseCheck.status).toBe(0);
    const reverseJson = JSON.parse(reverseCheck.stdout);
    expect(reverseJson.proof.summary.extra).toBe(0);
    expect(reverseJson.proof.files).toEqual([{ file: 'references/api.md', state: 'same' }]);
  });

  describe.each([
    { variant: 'A (keep references/api.md setup)', keepSecondSetup: true, dest: '.agents/skills/sdk/references/api.md' },
    { variant: 'B (remove only setup)', keepSecondSetup: false, dest: '.agents/skills/sdk/references/api.md' },
    { variant: 'A (keep references/api.md setup)', keepSecondSetup: true, dest: '.claude/skills/sdk/references/api.md' },
    { variant: 'B (remove only setup)', keepSecondSetup: false, dest: '.claude/skills/sdk/references/api.md' },
    { variant: 'A (keep references/api.md setup)', keepSecondSetup: true, dest: 'docs/sdk/references/api.md' },
    { variant: 'B (remove only setup)', keepSecondSetup: false, dest: 'docs/sdk/references/api.md' },
  ])('RC2 orphan detection for $dest [$variant]', ({ keepSecondSetup, dest }) => {
    const neighborPath = join(dirname(dest), 'notes.md').split('\\').join('/');
    const neighborBody = '# Manual notes\n\nKeep this hand-written neighbor intact.\n';
    const targetBlock = [
      "unit('retries', { target: 'AGENTS.md#retries' }, (u) => {",
      "  u.syncMatch(/up to \\d+ times/, 'up to 5 times');",
      '});',
    ].join('\n');
    const secondSetupBlock = [
      "setup('ref', { file: 'references/api.md', title: 'API Reference', description: 'SDK docs.' });",
      "unit('methods', { when: 'looking for exports.' }, (u) => u.value('The client.'));",
    ].join('\n');
    const alternateBlock = [
      `setup('alternate', { file: ${JSON.stringify(dest)}, title: 'SDK Alternate Reference', description: 'Alternate SDK docs.' });`,
      "unit('exports', { when: 'checking alternate exports.' }, (u) => u.value('Alternate exports.'));",
    ].join('\n');
    const makeTestCode = (includeAlternate: boolean) =>
      [
        "import { setup, unit } from 'skillunit/vitest';",
        '',
        targetBlock,
        ...(keepSecondSetup ? ['', secondSetupBlock] : []),
        ...(includeAlternate ? ['', alternateBlock] : []),
        '',
      ].join('\n');

    function setupRemovedAlternateFixture() {
      const dir = sharedHybridFixture({
        agents: '## Retries\n\nRetry up to 3 times.\n',
        testCode: makeTestCode(true),
        extraFiles: { [neighborPath]: neighborBody },
      });

      // Step 1: initial write builds AGENTS.md + alternate (+ references/api.md in A) with real BUILT_LINE.
      const initWrite = runCli(dir, ['check', '--write', '--json']);
      expect(initWrite.status, initWrite.stdout + initWrite.stderr).toBe(0);
      const initJson = JSON.parse(initWrite.stdout);
      expect(initJson.proof.summary.written).toBe(keepSecondSetup ? 3 : 2);
      const generatedDest = readFileSync(join(dir, dest), 'utf8');
      expect(generatedDest).toContain(BUILT_LINE);
      expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe('## Retries\n\nRetry up to 5 times.\n');

      const cleanInit = runCli(dir, ['check', '--json']);
      expect(cleanInit.status, cleanInit.stdout + cleanInit.stderr).toBe(0);
      expect(JSON.parse(cleanInit.stdout).proof.summary.extra).toBe(0);

      const originalRef = keepSecondSetup ? readFileSync(join(dir, 'references/api.md'), 'utf8') : null;

      // Step 2 prep: remove only `alternate` and its unit; keep generated file on disk and AGENTS.md in sync.
      writeFileSync(join(dir, 'case.skill.test.ts'), makeTestCode(false));
      return { dir, generatedDest, originalRef };
    }

    it('reports the orphaned generated file as extra on a fresh check', () => {
      const { dir, generatedDest } = setupRemovedAlternateFixture();
      const fresh = runCli(dir, ['check', '--json']);
      expect(fresh.status, fresh.stdout + fresh.stderr).toBe(1);
      const json = JSON.parse(fresh.stdout);
      expect(json.proof.ok).toBe(false);
      expect(json.proof.summary.extra).toBe(1);
      expect(json.proof.summary.written).toBe(0);
      expect(json.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file)).toEqual([dest]);
      const errorProblems = json.proof.problems.filter((p: { severity: string }) => p.severity === 'error');
      expect(errorProblems).toHaveLength(1);
      expect(errorProblems[0].file).toBe(dest);
      expect(readFileSync(join(dir, dest), 'utf8')).toBe(generatedDest);
    });

    it('blocks --no-run --dry-run, --no-run --write, and fresh --write with zero writes, then recovers after removal', () => {
      const { dir, generatedDest, originalRef } = setupRemovedAlternateFixture();

      // Refresh records so --no-run commands run against post-removal records.
      runCli(dir, ['check', '--json']);

      // Step 3: restore AGENTS.md to 3 and snapshot every Markdown file.
      const driftedAgents = '## Retries\n\nRetry up to 3 times.\n';
      writeFileSync(join(dir, 'AGENTS.md'), driftedAgents);
      const trackedFiles = ['AGENTS.md', dest, neighborPath, ...(keepSecondSetup ? ['references/api.md'] : [])];
      const snapshot = () => Object.fromEntries(trackedFiles.map((f) => [f, readFileSync(join(dir, f), 'utf8')]));
      const before = snapshot();

      // 3a. check --no-run --dry-run --json (read-only preview)
      const dry = runCli(dir, ['check', '--no-run', '--dry-run', '--json']);
      const dryJson = JSON.parse(dry.stdout);
      const afterDry = snapshot();

      // 3b. check --no-run --write --json (run before asserting dry extra so RC1 write behavior is never hidden)
      const noRunWrite = runCli(dir, ['check', '--no-run', '--write', '--json']);
      const noRunWriteJson = JSON.parse(noRunWrite.stdout);
      const afterNoRunWrite = snapshot();

      expect({
        dryStatus: dry.status,
        dryExtra: dryJson.proof.summary.extra,
        dryWritten: dryJson.proof.summary.written,
        noRunWriteStatus: noRunWrite.status,
        noRunWriteExtra: noRunWriteJson.proof.summary.extra,
        noRunWriteWritten: noRunWriteJson.proof.summary.written,
      }).toEqual({
        dryStatus: 1,
        dryExtra: 1,
        dryWritten: 0,
        noRunWriteStatus: 1,
        noRunWriteExtra: 1,
        noRunWriteWritten: 0,
      });
      expect(dryJson.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file)).toEqual([dest]);
      expect(dryJson.proof.diffs.some((d: { file: string; diff: string }) => d.file === 'AGENTS.md' && d.diff.includes('+Retry up to 5 times.'))).toBe(true);
      expect(afterDry).toEqual(before);
      expect(noRunWriteJson.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file)).toEqual([dest]);
      expect(afterNoRunWrite).toEqual(before);
      expect(existsSync(join(dir, dest))).toBe(true);

      // 3c. fresh check --write --json
      const freshWrite = runCli(dir, ['check', '--write', '--json']);
      expect(freshWrite.status, freshWrite.stdout + freshWrite.stderr).toBe(1);
      const freshWriteJson = JSON.parse(freshWrite.stdout);
      expect(freshWriteJson.proof.summary.extra).toBe(1);
      expect(freshWriteJson.proof.summary.written).toBe(0);
      expect(freshWriteJson.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file)).toEqual([dest]);
      expect(snapshot()).toEqual(before);
      expect(readFileSync(join(dir, dest), 'utf8')).toBe(generatedDest);

      // Step 4: explicitly remove the orphan and verify clean recovery + idempotency.
      rmSync(join(dir, dest));
      const recovered = runCli(dir, ['check', '--write', '--json']);
      expect(recovered.status, recovered.stdout + recovered.stderr).toBe(0);
      expect(JSON.parse(recovered.stdout).proof.summary.written).toBe(1);
      expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe('## Retries\n\nRetry up to 5 times.\n');

      const afterCheck = runCli(dir, ['check', '--json']);
      expect(afterCheck.status, afterCheck.stdout + afterCheck.stderr).toBe(0);
      const afterCheckJson = JSON.parse(afterCheck.stdout);
      expect(afterCheckJson.proof.summary.extra).toBe(0);
      expect(afterCheckJson.proof.summary.written).toBe(0);

      const secondWrite = runCli(dir, ['check', '--write', '--json']);
      expect(secondWrite.status, secondWrite.stdout + secondWrite.stderr).toBe(0);
      const secondWriteJson = JSON.parse(secondWrite.stdout);
      expect(secondWriteJson.proof.summary.extra).toBe(0);
      expect(secondWriteJson.proof.summary.written).toBe(0);

      expect(readFileSync(join(dir, neighborPath), 'utf8')).toBe(neighborBody);
      if (keepSecondSetup) {
        expect(readFileSync(join(dir, 'references/api.md'), 'utf8')).toBe(originalRef);
      }
    });
  });

  describe('RC2 hybrid agent-tree ownership controls', () => {
    const bannerDoc = (title: string) => `${BUILT_LINE}\n\n# ${title}\n\nSeeded generated content.\n`;

    it('keeps hand-written Markdown, active setup output, and active target inside an agent skill clean with zero extras', () => {
      const skillDoc = '---\nname: sdk\ndescription: SDK skill.\n---\n\n## Retries\n\nRetry up to 5 times.\n';
      const manualNotes = '# Manual guide\n\nHand-written guidance.\n';
      const dir = sharedHybridFixture({
        agents: '## Retries\n\nRetry up to 5 times.\n',
        testCode: [
          "import { setup, unit } from 'skillunit/vitest';",
          "unit('root-retries', { target: 'AGENTS.md#retries' }, (u) => u.syncMatch(/up to \\d+ times/, 'up to 5 times'));",
          "unit('agent-retries', { target: '.agents/skills/sdk/SKILL.md#retries' }, (u) => u.syncMatch(/up to \\d+ times/, 'up to 5 times'));",
          "setup('agent-ref', { file: '.agents/skills/sdk/references/api.md', title: 'Agent API', description: 'Agent SDK docs.' });",
          "unit('agent-methods', { when: 'calling the SDK.' }, (u) => u.value('Use createClient().'));",
          '',
        ].join('\n'),
        extraFiles: {
          '.agents/skills/sdk/SKILL.md': skillDoc,
          '.agents/skills/sdk/notes.md': manualNotes,
        },
      });
      expect(runCli(dir, ['check', '--write']).status).toBe(0);
      const refBefore = readFileSync(join(dir, '.agents/skills/sdk/references/api.md'), 'utf8');

      const checked = runCli(dir, ['check', '--json']);
      expect(checked.status, checked.stdout + checked.stderr).toBe(0);
      const json = JSON.parse(checked.stdout);
      expect(json.proof.summary.extra).toBe(0);
      expect(readFileSync(join(dir, '.agents/skills/sdk/SKILL.md'), 'utf8')).toBe(skillDoc);
      expect(readFileSync(join(dir, '.agents/skills/sdk/notes.md'), 'utf8')).toBe(manualNotes);
      expect(readFileSync(join(dir, '.agents/skills/sdk/references/api.md'), 'utf8')).toBe(refBefore);
    });

    it('ignores excluded siblings, unrelated hidden dirs, hidden caches, dist, node_modules, and symlinks even when seeded with BUILT_LINE', () => {
      const outside = tempProject({
        'outside-dir/api.md': bannerDoc('Outside Dir'),
        'outside-file.md': bannerDoc('Outside File'),
        'symlinked-skills/sdk/api.md': bannerDoc('Symlinked Skills'),
      });
      const dir = sharedHybridFixture({
        agents: '## Retries\n\nRetry up to 5 times.\n',
        extraFiles: {
          '.agents/notes.md': bannerDoc('Agent Sibling'),
          '.claude/notes.md': bannerDoc('Claude Sibling'),
          '.claude/cache/orphan.md': bannerDoc('Claude Cache'),
          '.other/skills/sdk/orphan.md': bannerDoc('Other Hidden Root'),
          '.agents/skills-old/sdk/orphan.md': bannerDoc('Skills Old'),
          '.agents/skills/sdk/.cache/orphan.md': bannerDoc('Hidden Cache Inside Skill'),
          '.agents/skills/sdk/dist/orphan.md': bannerDoc('Dist Inside Skill'),
          '.agents/skills/sdk/node_modules/pkg/orphan.md': bannerDoc('Vendor Inside Skill'),
        },
      });
      mkdirSync(join(dir, '.agents/skills/sdk'), { recursive: true });
      mkdirSync(join(dir, '.claude/skills/sdk'), { recursive: true });
      mkdirSync(join(dir, 'nested-link/.agents'), { recursive: true });
      symlinkSync(join(outside, 'outside-dir'), join(dir, '.agents/skills/sdk/linked-dir'), 'dir');
      symlinkSync(join(outside, 'outside-file.md'), join(dir, '.claude/skills/sdk/linked-file.md'), 'file');
      symlinkSync(join(outside, 'symlinked-skills'), join(dir, 'nested-link/.agents/skills'), 'dir');

      expect(runCli(dir, ['check', '--write']).status).toBe(0);
      const checked = runCli(dir, ['check', '--json']);
      expect(checked.status, checked.stdout + checked.stderr).toBe(0);
      const json = JSON.parse(checked.stdout);
      expect(json.proof.summary.extra).toBe(0);
    });

    it('excludes nested .git dirs/files, separate configs pointing into agent trees, and independent generated skills while still flagging an adjacent owned orphan', () => {
      const adjacentOrphan = '.agents/skills/owned/references/orphan.md';
      const dir = sharedHybridFixture({
        agents: '## Retries\n\nRetry up to 5 times.\n',
        extraFiles: {
          // Nested .git directory inside .agents/skills
          '.agents/skills/git-dir/.git/HEAD': 'ref: refs/heads/main\n',
          '.agents/skills/git-dir/references/api.md': bannerDoc('Nested Git Dir'),
          // Nested .git file (worktree) inside .claude/skills
          '.claude/skills/git-wt/.git': 'gitdir: /tmp/fake-worktree\n',
          '.claude/skills/git-wt/references/api.md': bannerDoc('Nested Git Worktree'),
          // Nested .git file directly on intermediate .agents dir
          'sub-wt/.agents/.git': 'gitdir: /tmp/fake-intermediate-wt\n',
          'sub-wt/.agents/skills/sdk/references/api.md': bannerDoc('Intermediate Git Worktree'),
          // Separate skillunit.yaml directly on intermediate .claude dir
          'sub-cfg/.claude/skillunit.yaml': 'skill: .\n',
          'sub-cfg/.claude/skills/sdk/references/api.md': bannerDoc('Intermediate Config'),
          // Separate config outside agent tree pointing into .agents/skills (discovered after .agents/skills)
          '.agents/skills/external-owned/references/api.md': bannerDoc('External Config Target'),
          'packages/ext/skillunit.yaml': 'skill: ../../.agents/skills/external-owned\n',
          // Independently generated skill with its own generated SKILL.md inside .claude/skills
          '.claude/skills/independent/SKILL.md': `---\nname: ind\ndescription: Ind.\n---\n\n${BUILT_LINE}\n\n# Independent\n`,
          '.claude/skills/independent/references/api.md': bannerDoc('Independent Ref'),
          // Adjacent owned orphan that MUST be flagged
          [adjacentOrphan]: bannerDoc('Owned Orphan'),
        },
      });
      // Materialize references/api.md cleanly without orphan first, then restore orphan.
      rmSync(join(dir, adjacentOrphan));
      expect(runCli(dir, ['check', '--write']).status).toBe(0);
      writeFileSync(join(dir, adjacentOrphan), bannerDoc('Owned Orphan'));

      const checked = runCli(dir, ['check', '--json']);
      expect(checked.status, checked.stdout + checked.stderr).toBe(1);
      const json = JSON.parse(checked.stdout);
      expect(json.proof.summary.extra).toBe(1);
      expect(json.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file)).toEqual([adjacentOrphan]);

      // Drifted AGENTS.md must stay untouched while the orphan exists.
      writeFileSync(join(dir, 'AGENTS.md'), '## Retries\n\nRetry up to 3 times.\n');
      const blocked = runCli(dir, ['check', '--write', '--json']);
      expect(blocked.status).toBe(1);
      expect(JSON.parse(blocked.stdout).proof.summary.written).toBe(0);
      expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe('## Retries\n\nRetry up to 3 times.\n');
    });

    it('reports simultaneous orphans in both .agents/skills and .claude/skills in deterministic order and blocks writes', () => {
      const agentsOrphan = '.agents/skills/sdk/references/api.md';
      const claudeOrphan = '.claude/skills/sdk/references/api.md';
      const dir = sharedHybridFixture({
        agents: '## Retries\n\nRetry up to 5 times.\n',
      });
      expect(runCli(dir, ['check', '--write']).status).toBe(0);

      mkdirSync(dirname(join(dir, agentsOrphan)), { recursive: true });
      mkdirSync(dirname(join(dir, claudeOrphan)), { recursive: true });
      writeFileSync(join(dir, claudeOrphan), bannerDoc('Claude Orphan'));
      writeFileSync(join(dir, agentsOrphan), bannerDoc('Agents Orphan'));

      const checked = runCli(dir, ['check', '--json']);
      expect(checked.status, checked.stdout + checked.stderr).toBe(1);
      const json = JSON.parse(checked.stdout);
      expect(json.proof.summary.extra).toBe(2);
      expect(json.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file)).toEqual([
        agentsOrphan,
        claudeOrphan,
      ]);

      writeFileSync(join(dir, 'AGENTS.md'), '## Retries\n\nRetry up to 3 times.\n');
      const blocked = runCli(dir, ['check', '--write', '--json']);
      expect(blocked.status).toBe(1);
      const blockedJson = JSON.parse(blocked.stdout);
      expect(blockedJson.proof.summary.extra).toBe(2);
      expect(blockedJson.proof.summary.written).toBe(0);
      expect(blockedJson.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file)).toEqual([
        agentsOrphan,
        claudeOrphan,
      ]);
      expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe('## Retries\n\nRetry up to 3 times.\n');
    });
  });

  describe('RC3 nested-project and Git-boundary regressions', () => {
    const manualRetries = '## Retries\n\nRetry up to 3 times.\n';
    const currentRetries = '## Retries\n\nRetry up to 5 times.\n';
    const targetRetriesBlock = [
      "unit('retries', { target: 'AGENTS.md#retries' }, (u) => {",
      "  u.syncMatch(/up to \\d+ times/, 'up to 5 times');",
      '});',
    ].join('\n');
    const setupRefBlock = [
      "setup('ref', { file: 'references/api.md', title: 'API Reference', description: 'SDK docs.' });",
      "unit('methods', { when: 'looking for exports.' }, (u) => u.value('The client.'));",
    ].join('\n');
    const vitestRunFor = (file: string) => `node ${JSON.stringify(VITEST_BIN)} run ${file}`;

    function snapshotAllMarkdown(rootDir: string): Record<string, string> {
      const out: Record<string, string> = {};
      const walk = (at: string) => {
        for (const e of readdirSync(at, { withFileTypes: true })) {
          if (e.isSymbolicLink() || e.name === 'node_modules' || e.name === '.git' || e.name === 'tmp') continue;
          const full = join(at, e.name);
          if (e.isDirectory()) walk(full);
          else if (e.isFile() && /\.md$/i.test(e.name)) {
            const rel = full.slice(rootDir.length + 1).split('\\').join('/');
            out[rel] = readFileSync(full, 'utf8');
          }
        }
      };
      walk(rootDir);
      return Object.fromEntries(Object.entries(out).sort(([a], [b]) => a.localeCompare(b)));
    }

    function createPrivateWorkspace(files: Record<string, string>) {
      const ws = tempProject(files, true);
      return { ws, projectDir: join(ws, 'project') };
    }

    function setupRc3Case1Fixture(agentDir: '.agents' | '.claude') {
      const { ws, projectDir } = createPrivateWorkspace({
        'package.json': JSON.stringify({ name: 'rc3-ws', type: 'module', private: true, devDependencies: { vitest: '^5.1.1' } }),
        'WORKSPACE.md': currentRetries,
        'project/package.json': JSON.stringify({ name: 'rc3-project', type: 'module', private: true }),
        'project/vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`,
        'project/AGENTS.md': manualRetries,
        'project/case.skill.test.ts': ["import { setup, unit } from 'skillunit/vitest';", '', targetRetriesBlock, '', setupRefBlock, ''].join('\n'),
        'project/skillunit.yaml': ['skill: .', `run: ${vitestRunFor('case.skill.test.ts')}`, 'units: ./tmp/outer-units', ''].join('\n'),
      });

      // Generate references/api.md and sync AGENTS.md to 5, then remove setup() + unit leaving the orphan.
      expect(runCli(projectDir, ['check', '--write', '--json']).status).toBe(0);
      const generatedRef = readFileSync(join(projectDir, 'references/api.md'), 'utf8');
      expect(generatedRef).toContain(BUILT_LINE);
      writeFileSync(join(projectDir, 'case.skill.test.ts'), ["import { unit } from 'skillunit/vitest';", '', targetRetriesBlock, ''].join('\n'));

      const baselineCheck = runCli(projectDir, ['check', '--json']);
      expect(baselineCheck.status).toBe(1);
      expect(JSON.parse(baselineCheck.stdout).proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file)).toEqual([
        'references/api.md',
      ]);

      // Add nested project under project/.agents or project/.claude (WITHOUT a skills/ child) targeting workspace root (`../..`).
      const nestedDir = join(projectDir, agentDir);
      mkdirSync(nestedDir, { recursive: true });
      writeFileSync(join(nestedDir, 'vitest.config.mjs'), `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`);
      writeFileSync(
        join(nestedDir, 'skillunit.yaml'),
        ['skill: ../..', `run: ${vitestRunFor('workspace.test.ts')}`, 'units: ./tmp/nested-units', ''].join('\n'),
      );
      writeFileSync(
        join(nestedDir, 'workspace.test.ts'),
        ["import { unit } from 'skillunit/vitest';", '', targetRetriesBlock.replace('AGENTS.md', 'WORKSPACE.md'), ''].join('\n'),
      );
      const inner = runCli(nestedDir, ['check', '--json']);
      expect(inner.status, inner.stdout + inner.stderr).toBe(0);

      return { ws, projectDir, nestedDir, generatedRef };
    }

    describe.each(['.agents', '.claude'] as const)('RC3 #1: ancestor destination in %s/skillunit.yaml cannot hide outer orphans', (agentDir) => {
      it('still reports references/api.md as extra on fresh outer check', () => {
        const { ws, projectDir } = setupRc3Case1Fixture(agentDir);
        const before = snapshotAllMarkdown(ws);

        const fresh = runCli(projectDir, ['check', '--json']);
        expect(fresh.status, fresh.stdout + fresh.stderr).toBe(1);
        const json = JSON.parse(fresh.stdout);
        expect(json.proof.ok).toBe(false);
        expect(json.proof.summary.extra).toBe(1);
        expect(json.proof.summary.written).toBe(0);
        expect(json.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file)).toEqual(['references/api.md']);
        const errors = json.proof.problems.filter((p: { severity: string }) => p.severity === 'error');
        expect(errors).toHaveLength(1);
        expect(errors[0].file).toBe('references/api.md');
        expect(snapshotAllMarkdown(ws)).toEqual(before);
      });

      it('blocks --no-run --dry-run, --no-run --write, and fresh --write with zero writes, then recovers after orphan removal', () => {
        const { ws, projectDir } = setupRc3Case1Fixture(agentDir);
        // Refresh records before --no-run checks.
        runCli(projectDir, ['check', '--json']);

        writeFileSync(join(projectDir, 'AGENTS.md'), manualRetries);
        const before = snapshotAllMarkdown(ws);

        const dry = runCli(projectDir, ['check', '--no-run', '--dry-run', '--json']);
        const dryJson = JSON.parse(dry.stdout);
        const afterDry = snapshotAllMarkdown(ws);

        const noRunWrite = runCli(projectDir, ['check', '--no-run', '--write', '--json']);
        const noRunWriteJson = JSON.parse(noRunWrite.stdout);
        const afterNoRunWrite = snapshotAllMarkdown(ws);

        const freshWrite = runCli(projectDir, ['check', '--write', '--json']);
        const freshWriteJson = JSON.parse(freshWrite.stdout);
        const afterFreshWrite = snapshotAllMarkdown(ws);

        expect({
          dryStatus: dry.status,
          dryExtra: dryJson.proof.summary.extra,
          dryWritten: dryJson.proof.summary.written,
          noRunWriteStatus: noRunWrite.status,
          noRunWriteExtra: noRunWriteJson.proof.summary.extra,
          noRunWriteWritten: noRunWriteJson.proof.summary.written,
          freshWriteStatus: freshWrite.status,
          freshWriteExtra: freshWriteJson.proof.summary.extra,
          freshWriteWritten: freshWriteJson.proof.summary.written,
        }).toEqual({
          dryStatus: 1,
          dryExtra: 1,
          dryWritten: 0,
          noRunWriteStatus: 1,
          noRunWriteExtra: 1,
          noRunWriteWritten: 0,
          freshWriteStatus: 1,
          freshWriteExtra: 1,
          freshWriteWritten: 0,
        });
        expect(dryJson.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file)).toEqual(['references/api.md']);
        expect(dryJson.proof.diffs.some((d: { file: string; diff: string }) => d.file === 'AGENTS.md' && d.diff.includes('+Retry up to 5 times.'))).toBe(true);
        expect(afterDry).toEqual(before);
        expect(noRunWriteJson.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file)).toEqual(['references/api.md']);
        expect(afterNoRunWrite).toEqual(before);
        expect(freshWriteJson.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file)).toEqual(['references/api.md']);
        expect(afterFreshWrite).toEqual(before);

        // Explicitly remove confirmed orphan -> recovery updates only AGENTS.md; WORKSPACE.md stays untouched.
        rmSync(join(projectDir, 'references/api.md'));
        const recovered = runCli(projectDir, ['check', '--write', '--json']);
        expect(recovered.status, recovered.stdout + recovered.stderr).toBe(0);
        expect(JSON.parse(recovered.stdout).proof.summary.written).toBe(1);

        const cleanCheck = runCli(projectDir, ['check', '--json']);
        expect(cleanCheck.status, cleanCheck.stdout + cleanCheck.stderr).toBe(0);
        expect(JSON.parse(cleanCheck.stdout).proof.summary.extra).toBe(0);
        expect(JSON.parse(cleanCheck.stdout).proof.summary.written).toBe(0);

        const secondWrite = runCli(projectDir, ['check', '--write', '--json']);
        expect(secondWrite.status, secondWrite.stdout + secondWrite.stderr).toBe(0);
        expect(JSON.parse(secondWrite.stdout).proof.summary.extra).toBe(0);
        expect(JSON.parse(secondWrite.stdout).proof.summary.written).toBe(0);

        const expectedAfter = { ...before };
        delete expectedAfter['project/references/api.md'];
        expectedAfter['project/AGENTS.md'] = currentRetries;
        expect(snapshotAllMarkdown(ws)).toEqual(expectedAfter);
      });
    });

    it('RC3 #2: preserves ownership of a nested Git repo config output under .agents/skills/external without blocking outer updates', () => {
      const { ws, projectDir } = createPrivateWorkspace({
        'package.json': JSON.stringify({ name: 'rc3-git-ws', type: 'module', private: true, devDependencies: { vitest: '^5.1.1' } }),
        'project/package.json': JSON.stringify({ name: 'rc3-git-project', type: 'module', private: true }),
        'project/vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`,
        'project/AGENTS.md': currentRetries,
        'project/case.skill.test.ts': ["import { unit } from 'skillunit/vitest';", '', targetRetriesBlock, ''].join('\n'),
        'project/skillunit.yaml': ['skill: .', `run: ${vitestRunFor('case.skill.test.ts')}`, 'units: ./tmp/outer-units', ''].join('\n'),
        'project/tools/vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`,
        'project/tools/inner.test.ts': ["import { setup, unit } from 'skillunit/vitest';", '', setupRefBlock, ''].join('\n'),
        'project/tools/skillunit.yaml': [
          'skill: ../.agents/skills/external',
          `run: ${vitestRunFor('inner.test.ts')}`,
          'units: ./tmp/tools-units',
          '',
        ].join('\n'),
      });
      const toolsDir = join(projectDir, 'tools');
      const externalRef = join(projectDir, '.agents/skills/external/references/api.md');

      // 1. Before Git init: inner writes external reference, both projects pass.
      expect(runCli(toolsDir, ['check', '--write', '--json']).status).toBe(0);
      const generatedExternal = readFileSync(externalRef, 'utf8');
      expect(generatedExternal).toContain(BUILT_LINE);
      expect(runCli(toolsDir, ['check', '--json']).status).toBe(0);
      expect(runCli(projectDir, ['check', '--json']).status).toBe(0);
      const beforeGitSnap = snapshotAllMarkdown(ws);

      // 2. Initialize Git in tools/ keeping layout, declarations, and generated bytes identical.
      const gitInit = spawnSync('git', ['init', '-q'], {
        cwd: toolsDir,
        encoding: 'utf8',
        env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
      });
      expect(gitInit.status, gitInit.stderr).toBe(0);
      expect(snapshotAllMarkdown(ws)).toEqual(beforeGitSnap);

      // 3. Repeat both checks after Git init, plus drifted outer preview/write/recheck.
      const innerAfterGit = runCli(toolsDir, ['check', '--json']);
      const outerAfterGit = runCli(projectDir, ['check', '--json']);
      const outerAfterGitJson = JSON.parse(outerAfterGit.stdout);

      writeFileSync(join(projectDir, 'AGENTS.md'), manualRetries);
      const outerDry = runCli(projectDir, ['check', '--dry-run', '--json']);
      const outerDryJson = JSON.parse(outerDry.stdout);
      const outerWrite = runCli(projectDir, ['check', '--write', '--json']);
      const outerWriteJson = JSON.parse(outerWrite.stdout);

      expect({
        innerStatus: innerAfterGit.status,
        outerStatus: outerAfterGit.status,
        outerExtras: outerAfterGitJson.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file),
        dryStatus: outerDry.status,
        dryDiffFiles: outerDryJson.proof.diffs.map((d: { file: string }) => d.file),
        writeStatus: outerWrite.status,
        written: outerWriteJson.proof.summary.written,
      }).toEqual({
        innerStatus: 0,
        outerStatus: 0,
        outerExtras: [],
        dryStatus: 1,
        dryDiffFiles: ['AGENTS.md'],
        writeStatus: 0,
        written: 1,
      });
      expect(readFileSync(join(projectDir, 'AGENTS.md'), 'utf8')).toBe(currentRetries);
      expect(readFileSync(externalRef, 'utf8')).toBe(generatedExternal);

      // Recheck both projects and confirm idempotent second write.
      expect(runCli(toolsDir, ['check', '--json']).status).toBe(0);
      expect(runCli(projectDir, ['check', '--json']).status).toBe(0);
      const secondWrite = runCli(projectDir, ['check', '--write', '--json']);
      expect(secondWrite.status).toBe(0);
      expect(JSON.parse(secondWrite.stdout).proof.summary.written).toBe(0);
      expect(snapshotAllMarkdown(ws)).toEqual(beforeGitSnap);
    });

    it('RC3 Phase 2 controls: enforces strict-descendant nested skill exclusions across visible and agent dirs, near-prefix siblings, and invalid YAML', () => {
      const bannerDoc = (title: string) => `${BUILT_LINE}\n\n# ${title}\n\nSeeded generated content.\n`;

      const invalidCases: Array<{ name: string; nestedDir: string; yamlBody: (ws: string) => string }> = [
        { name: 'visible ancestor (../..)', nestedDir: 'packages/nested', yamlBody: () => 'skill: ../../..\n' },
        { name: 'visible equal root (../..)', nestedDir: 'packages/nested', yamlBody: () => 'skill: ../..\n' },
        { name: 'visible absolute ancestor', nestedDir: 'packages/nested', yamlBody: (ws) => `skill: ${JSON.stringify(ws)}\n` },
        { name: 'visible normalized ancestor', nestedDir: 'packages/nested', yamlBody: () => 'skill: ./../../project/..\n' },
        { name: 'visible outside sibling', nestedDir: 'packages/nested', yamlBody: () => 'skill: ../../../outside-sibling\n' },
        { name: '.agents equal root', nestedDir: '.agents', yamlBody: () => 'skill: ..\n' },
        { name: '.claude outside sibling', nestedDir: '.claude', yamlBody: () => 'skill: ../../outside-sibling\n' },
        { name: 'missing skill key', nestedDir: 'packages/nested', yamlBody: () => 'units: ./tmp/u\n' },
        { name: 'empty skill string', nestedDir: 'packages/nested', yamlBody: () => 'skill: "   "\n' },
        { name: 'non-string skill value', nestedDir: '.agents', yamlBody: () => 'skill: 42\n' },
        { name: 'malformed nested YAML', nestedDir: '.claude', yamlBody: () => 'skill: [unclosed\n' },
      ];

      for (const c of invalidCases) {
        const { ws, projectDir } = createPrivateWorkspace({
          'package.json': JSON.stringify({ name: 'rc3-p2', type: 'module', private: true, devDependencies: { vitest: '^5.1.1' } }),
          'outside-sibling/api.md': bannerDoc('Outside Sibling'),
          'project/package.json': JSON.stringify({ name: 'rc3-p2-proj', type: 'module', private: true }),
          'project/vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`,
          'project/AGENTS.md': currentRetries,
          'project/case.skill.test.ts': ["import { unit } from 'skillunit/vitest';", '', targetRetriesBlock, ''].join('\n'),
          'project/skillunit.yaml': ['skill: .', `run: ${vitestRunFor('case.skill.test.ts')}`, 'units: ./tmp/outer-units', ''].join('\n'),
          'project/references/api.md': bannerDoc('Outer Orphan'),
          'project/references/notes.md': '# Manual neighbor\n\nKeep intact.\n',
          [`project/${c.nestedDir}/inner-doc.md`]: bannerDoc('Inner Owned Doc'),
        });
        writeFileSync(join(projectDir, c.nestedDir, 'skillunit.yaml'), c.yamlBody(ws));

        const checked = runCli(projectDir, ['check', '--json']);
        expect(checked.status, `${c.name}: ${checked.stdout + checked.stderr}`).toBe(1);
        const json = JSON.parse(checked.stdout);
        expect(json.proof.summary.extra, c.name).toBe(1);
        expect(
          json.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file),
          c.name,
        ).toEqual(['references/api.md']);
      }

      // Valid strict descendant (.agents/skills/external) discovered BEFORE its config in z-nested/ excludes
      // only .agents/skills/external and still flags the near-prefix sibling .agents/skills/external-old/api.md.
      const { projectDir } = createPrivateWorkspace({
        'package.json': JSON.stringify({ name: 'rc3-p2-desc', type: 'module', private: true, devDependencies: { vitest: '^5.1.1' } }),
        'project/package.json': JSON.stringify({ name: 'rc3-p2-desc-proj', type: 'module', private: true }),
        'project/vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`,
        'project/AGENTS.md': currentRetries,
        'project/case.skill.test.ts': ["import { unit } from 'skillunit/vitest';", '', targetRetriesBlock, ''].join('\n'),
        'project/skillunit.yaml': ['skill: .', `run: ${vitestRunFor('case.skill.test.ts')}`, 'units: ./tmp/outer-units', ''].join('\n'),
        'project/.agents/skills/external/references/api.md': bannerDoc('External Live'),
        'project/.agents/skills/external-old/api.md': bannerDoc('Near-Prefix Orphan'),
        'project/.agents/skills/external-old/notes.md': '# Manual neighbor\n',
        'project/z-nested/inner-doc.md': bannerDoc('Inner Doc'),
        'project/z-nested/skillunit.yaml': 'skill: ../.agents/skills/../skills/external\n',
      });
      const checked = runCli(projectDir, ['check', '--json']);
      expect(checked.status, checked.stdout + checked.stderr).toBe(1);
      const json = JSON.parse(checked.stdout);
      expect(json.proof.summary.extra).toBe(1);
      expect(json.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file)).toEqual([
        '.agents/skills/external-old/api.md',
      ]);
    });

    describe.each([
      { marker: 'git-dir', destDir: '.agents/skills/external', siblingOrphan: '.agents/skills/external-old/api.md' },
      { marker: 'worktree-file', destDir: '.agents/skills/external', siblingOrphan: '.agents/skills/external-old/api.md' },
      { marker: 'git-dir', destDir: '.claude/skills/external', siblingOrphan: '.claude/skills/external-old/api.md' },
      { marker: 'worktree-file', destDir: '.claude/skills/external', siblingOrphan: '.claude/skills/external-old/api.md' },
      { marker: 'git-dir', destDir: 'docs/external', siblingOrphan: 'docs/external-old/api.md' },
    ] as const)('RC3 Phase 3 Git-boundary matrix [$marker -> $destDir]', ({ marker, destDir, siblingOrphan }) => {
      it('excludes the nested Git project output, catches adjacent external-old orphan, blocks writes, and recovers cleanly', () => {
        const bannerDoc = (title: string) => `${BUILT_LINE}\n\n# ${title}\n\nSeeded generated content.\n`;
        const { ws, projectDir } = createPrivateWorkspace({
          'package.json': JSON.stringify({ name: 'rc3-p3-ws', type: 'module', private: true, devDependencies: { vitest: '^5.1.1' } }),
          'project/package.json': JSON.stringify({ name: 'rc3-p3-proj', type: 'module', private: true }),
          'project/vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`,
          'project/AGENTS.md': currentRetries,
          'project/case.skill.test.ts': ["import { unit } from 'skillunit/vitest';", '', targetRetriesBlock, ''].join('\n'),
          'project/skillunit.yaml': ['skill: .', `run: ${vitestRunFor('case.skill.test.ts')}`, 'units: ./tmp/outer-units', ''].join('\n'),
          'project/tools/vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`,
          'project/tools/inner.test.ts': ["import { setup, unit } from 'skillunit/vitest';", '', setupRefBlock, ''].join('\n'),
          'project/tools/skillunit.yaml': [`skill: ../${destDir}`, `run: ${vitestRunFor('inner.test.ts')}`, 'units: ./tmp/tools-units', ''].join('\n'),
          'project/tools/internal-generated.md': bannerDoc('Inside Git Boundary'),
        });
        const toolsDir = join(projectDir, 'tools');
        const liveRef = join(projectDir, destDir, 'references/api.md');

        expect(runCli(toolsDir, ['check', '--write', '--json']).status).toBe(0);
        const liveRefText = readFileSync(liveRef, 'utf8');
        expect(liveRefText).toContain(BUILT_LINE);

        if (marker === 'git-dir') {
          const gitInit = spawnSync('git', ['init', '-q'], {
            cwd: toolsDir,
            encoding: 'utf8',
            env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
          });
          expect(gitInit.status, gitInit.stderr).toBe(0);
        } else {
          writeFileSync(join(toolsDir, '.git'), 'gitdir: /tmp/fake-worktree\n');
        }

        // 1. Clean live state: both checks pass, drifted outer preview/write updates ONLY AGENTS.md.
        expect(runCli(toolsDir, ['check', '--json']).status).toBe(0);
        const cleanOuter = runCli(projectDir, ['check', '--json']);
        expect(cleanOuter.status, cleanOuter.stdout + cleanOuter.stderr).toBe(0);
        expect(JSON.parse(cleanOuter.stdout).proof.summary.extra).toBe(0);

        writeFileSync(join(projectDir, 'AGENTS.md'), manualRetries);
        const cleanPreview = runCli(projectDir, ['check', '--dry-run', '--json']);
        expect(cleanPreview.status).toBe(1);
        expect(JSON.parse(cleanPreview.stdout).proof.diffs.map((d: { file: string }) => d.file)).toEqual(['AGENTS.md']);

        const cleanWrite = runCli(projectDir, ['check', '--write', '--json']);
        expect(cleanWrite.status, cleanWrite.stdout + cleanWrite.stderr).toBe(0);
        expect(JSON.parse(cleanWrite.stdout).proof.summary.written).toBe(1);
        expect(readFileSync(join(projectDir, 'AGENTS.md'), 'utf8')).toBe(currentRetries);
        expect(readFileSync(liveRef, 'utf8')).toBe(liveRefText);
        expect(runCli(toolsDir, ['check', '--json']).status).toBe(0);
        expect(runCli(projectDir, ['check', '--json']).status).toBe(0);
        expect(JSON.parse(runCli(projectDir, ['check', '--write', '--json']).stdout).proof.summary.written).toBe(0);

        // 2. Adjacent orphan under external-old/ blocks all write variants and recovers once removed.
        mkdirSync(dirname(join(projectDir, siblingOrphan)), { recursive: true });
        writeFileSync(join(projectDir, siblingOrphan), bannerDoc('Adjacent Orphan'));
        const freshOrphan = runCli(projectDir, ['check', '--json']);
        expect(freshOrphan.status).toBe(1);
        const freshOrphanJson = JSON.parse(freshOrphan.stdout);
        expect(freshOrphanJson.proof.ok).toBe(false);
        expect(freshOrphanJson.proof.summary.extra).toBe(1);
        expect(freshOrphanJson.proof.summary.written).toBe(0);
        expect(freshOrphanJson.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file)).toEqual([
          siblingOrphan,
        ]);

        writeFileSync(join(projectDir, 'AGENTS.md'), manualRetries);
        const snapBefore = snapshotAllMarkdown(ws);

        const dry = runCli(projectDir, ['check', '--no-run', '--dry-run', '--json']);
        expect(dry.status).toBe(1);
        const dryJson = JSON.parse(dry.stdout);
        expect(dryJson.proof.summary.extra).toBe(1);
        expect(dryJson.proof.summary.written).toBe(0);
        expect(dryJson.proof.diffs.some((d: { file: string; diff: string }) => d.file === 'AGENTS.md' && d.diff.includes('+Retry up to 5 times.'))).toBe(true);
        expect(snapshotAllMarkdown(ws)).toEqual(snapBefore);

        for (const args of [
          ['check', '--no-run', '--write', '--json'],
          ['check', '--write', '--json'],
        ]) {
          const blocked = runCli(projectDir, args);
          expect(blocked.status).toBe(1);
          const bJson = JSON.parse(blocked.stdout);
          expect(bJson.proof.summary.extra).toBe(1);
          expect(bJson.proof.summary.written).toBe(0);
          expect(bJson.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file)).toEqual([siblingOrphan]);
          expect(snapshotAllMarkdown(ws)).toEqual(snapBefore);
        }

        // Remove only the confirmed orphan -> write updates ONLY AGENTS.md, liveRef and tools/internal-generated.md untouched.
        rmSync(join(projectDir, siblingOrphan));
        const recovered = runCli(projectDir, ['check', '--write', '--json']);
        expect(recovered.status).toBe(0);
        expect(JSON.parse(recovered.stdout).proof.summary.written).toBe(1);
        expect(runCli(projectDir, ['check', '--json']).status).toBe(0);
        expect(JSON.parse(runCli(projectDir, ['check', '--write', '--json']).stdout).proof.summary.written).toBe(0);

        const expectedAfter = { ...snapBefore };
        delete expectedAfter[`project/${siblingOrphan}`];
        expectedAfter['project/AGENTS.md'] = currentRetries;
        expect(snapshotAllMarkdown(ws)).toEqual(expectedAfter);
      });
    });

    it('RC3 Phase 3 invalid-config variants at a Git boundary keep internal Git files excluded while still detecting outer orphans', () => {
      const bannerDoc = (title: string) => `${BUILT_LINE}\n\n# ${title}\n\nSeeded generated content.\n`;

      const variants: Array<{ name: string; setupConfig: (ws: string, toolsDir: string) => void; expectedExtras: string[] }> = [
        {
          name: 'ancestor destination at Git boundary',
          setupConfig: (_ws, toolsDir) => writeFileSync(join(toolsDir, 'skillunit.yaml'), 'skill: ../..\n'),
          expectedExtras: ['references/api.md'],
        },
        {
          name: 'missing config at Git boundary',
          setupConfig: () => {},
          expectedExtras: ['references/api.md'],
        },
        {
          name: 'malformed config at Git boundary',
          setupConfig: (_ws, toolsDir) => writeFileSync(join(toolsDir, 'skillunit.yaml'), 'skill: [broken\n'),
          expectedExtras: ['references/api.md'],
        },
        {
          name: 'symlinked config at Git boundary is ignored',
          setupConfig: (ws, toolsDir) => {
            writeFileSync(join(ws, 'external-config.yaml'), 'skill: ./project/.agents/skills/symlink-target\n');
            symlinkSync(join(ws, 'external-config.yaml'), join(toolsDir, 'skillunit.yaml'), 'file');
          },
          expectedExtras: ['.agents/skills/symlink-target/orphan.md', 'references/api.md'],
        },
      ];

      for (const v of variants) {
        const { ws, projectDir } = createPrivateWorkspace({
          'package.json': JSON.stringify({ name: 'rc3-p3-inv', type: 'module', private: true, devDependencies: { vitest: '^5.1.1' } }),
          'project/package.json': JSON.stringify({ name: 'rc3-p3-inv-proj', type: 'module', private: true }),
          'project/vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`,
          'project/AGENTS.md': currentRetries,
          'project/case.skill.test.ts': ["import { unit } from 'skillunit/vitest';", '', targetRetriesBlock, ''].join('\n'),
          'project/skillunit.yaml': ['skill: .', `run: ${vitestRunFor('case.skill.test.ts')}`, 'units: ./tmp/outer-units', ''].join('\n'),
          'project/references/api.md': bannerDoc('Outer Orphan'),
          'project/tools/.git': 'gitdir: /tmp/fake-worktree\n',
          'project/tools/internal-generated.md': bannerDoc('Inside Git Boundary'),
          ...(v.expectedExtras.includes('.agents/skills/symlink-target/orphan.md')
            ? { 'project/.agents/skills/symlink-target/orphan.md': bannerDoc('Symlink Target Orphan') }
            : {}),
        });
        v.setupConfig(ws, join(projectDir, 'tools'));

        const checked = runCli(projectDir, ['check', '--json']);
        expect(checked.status, `${v.name}: ${checked.stdout + checked.stderr}`).toBe(1);
        const json = JSON.parse(checked.stdout);
        expect(
          json.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file),
          v.name,
        ).toEqual(v.expectedExtras);
      }
    });

    describe.each([
      { label: 'non-string run (run: 42)', extraYaml: 'run: 42\n', innerPattern: /`run` must be a command/i, boundary: 'git-dir' as const },
      { label: 'non-string run (run: 42)', extraYaml: 'run: 42\n', innerPattern: /`run` must be a command/i, boundary: 'worktree-file' as const },
      { label: 'non-string run (run: 42)', extraYaml: 'run: 42\n', innerPattern: /`run` must be a command/i, boundary: 'no-git' as const },
      { label: 'unknown key (rnu)', extraYaml: 'rnu: vitest run\n', innerPattern: /unknown key `rnu`/i, boundary: 'git-dir' as const },
      { label: 'unknown key (rnu)', extraYaml: 'rnu: vitest run\n', innerPattern: /unknown key `rnu`/i, boundary: 'worktree-file' as const },
      { label: 'unknown key (rnu)', extraYaml: 'rnu: vitest run\n', innerPattern: /unknown key `rnu`/i, boundary: 'no-git' as const },
      { label: 'removed nested proof key', extraYaml: 'proof:\n  run: vitest run\n', innerPattern: /`proof` was flattened/i, boundary: 'git-dir' as const },
      { label: 'removed nested proof key', extraYaml: 'proof:\n  run: vitest run\n', innerPattern: /`proof` was flattened/i, boundary: 'worktree-file' as const },
      { label: 'removed nested proof key', extraYaml: 'proof:\n  run: vitest run\n', innerPattern: /`proof` was flattened/i, boundary: 'no-git' as const },
    ])('RC4 invalid nested config [$label | $boundary]', ({ extraYaml, innerPattern, boundary }) => {
      it('reports references/api.md as extra, blocks both write modes, and recovers once the orphan is removed', () => {
        const bannerDoc = (title: string) => `${BUILT_LINE}\n\n# ${title}\n\nSeeded generated content.\n`;
        const { ws, projectDir } = createPrivateWorkspace({
          'package.json': JSON.stringify({ name: 'rc4-ws', type: 'module', private: true, devDependencies: { vitest: '^5.1.1' } }),
          'project/package.json': JSON.stringify({ name: 'rc4-proj', type: 'module', private: true }),
          'project/vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`,
          'project/AGENTS.md': manualRetries,
          'project/references/notes.md': '# Manual notes\n\nKeep intact.\n',
          'project/case.skill.test.ts': ["import { setup, unit } from 'skillunit/vitest';", '', targetRetriesBlock, '', setupRefBlock, ''].join('\n'),
          'project/skillunit.yaml': ['skill: .', `run: ${vitestRunFor('case.skill.test.ts')}`, 'units: ./tmp/outer-units', ''].join('\n'),
        });

        // 1. Generate references/api.md and sync AGENTS.md from 3 to 5, then remove setup() + unit.
        expect(runCli(projectDir, ['check', '--write', '--json']).status).toBe(0);
        expect(readFileSync(join(projectDir, 'references/api.md'), 'utf8')).toContain(BUILT_LINE);
        expect(readFileSync(join(projectDir, 'AGENTS.md'), 'utf8')).toBe(currentRetries);
        writeFileSync(join(projectDir, 'case.skill.test.ts'), ["import { unit } from 'skillunit/vitest';", '', targetRetriesBlock, ''].join('\n'));

        // Baseline before adding nested config detects only references/api.md.
        const baseline = runCli(projectDir, ['check', '--json']);
        expect(baseline.status).toBe(1);
        expect(JSON.parse(baseline.stdout).proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file)).toEqual([
          'references/api.md',
        ]);

        // 2. Add invalid tools/skillunit.yaml pointing at ../references + bannered file inside tools/ + boundary marker.
        const toolsDir = join(projectDir, 'tools');
        mkdirSync(toolsDir, { recursive: true });
        writeFileSync(join(toolsDir, 'skillunit.yaml'), `skill: ../references\n${extraYaml}`);
        writeFileSync(join(toolsDir, 'internal-generated.md'), bannerDoc('Inside Invalid Nested Project'));
        if (boundary === 'git-dir') {
          const gitInit = spawnSync('git', ['init', '-q'], {
            cwd: toolsDir,
            encoding: 'utf8',
            env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
          });
          expect(gitInit.status, gitInit.stderr).toBe(0);
        } else if (boundary === 'worktree-file') {
          writeFileSync(join(toolsDir, '.git'), 'gitdir: /tmp/fake-worktree\n');
        }

        // Inner CLI must reject its invalid config with exit 2.
        const inner = runCli(toolsDir, ['check', '--json']);
        expect(inner.status, inner.stdout + inner.stderr).toBe(2);
        expect(inner.stderr + inner.stdout).toMatch(innerPattern);

        // 3. Capture outer fresh check (retries=5), --no-run --dry-run, --no-run --write, and fresh --write independently
        //    so an early assertion never hides incorrect writes on RC3.
        const beforeCheck = snapshotAllMarkdown(ws);
        const outerFresh = runCli(projectDir, ['check', '--json']);
        const outerFreshJson = JSON.parse(outerFresh.stdout);
        const afterOuterFresh = snapshotAllMarkdown(ws);

        writeFileSync(join(projectDir, 'AGENTS.md'), manualRetries);
        const beforeDrift = snapshotAllMarkdown(ws);

        const dry = runCli(projectDir, ['check', '--no-run', '--dry-run', '--json']);
        const dryJson = JSON.parse(dry.stdout);
        const afterDry = snapshotAllMarkdown(ws);

        writeFileSync(join(projectDir, 'AGENTS.md'), manualRetries);
        const noRunWrite = runCli(projectDir, ['check', '--no-run', '--write', '--json']);
        const noRunWriteJson = JSON.parse(noRunWrite.stdout);
        const afterNoRunWrite = snapshotAllMarkdown(ws);
        const noRunRetries = readFileSync(join(projectDir, 'AGENTS.md'), 'utf8') === currentRetries ? '5' : '3';

        writeFileSync(join(projectDir, 'AGENTS.md'), manualRetries);
        const freshWrite = runCli(projectDir, ['check', '--write', '--json']);
        const freshWriteJson = JSON.parse(freshWrite.stdout);
        const afterFreshWrite = snapshotAllMarkdown(ws);
        const freshRetries = readFileSync(join(projectDir, 'AGENTS.md'), 'utf8') === currentRetries ? '5' : '3';

        expect({
          outerStatus: outerFresh.status,
          outerOk: outerFreshJson.proof.ok,
          outerExtra: outerFreshJson.proof.summary.extra,
          outerWritten: outerFreshJson.proof.summary.written,
          dryStatus: dry.status,
          dryExtra: dryJson.proof.summary.extra,
          dryWritten: dryJson.proof.summary.written,
          noRunWrite: [noRunWrite.status, noRunWriteJson.proof.summary.written, noRunRetries],
          freshWrite: [freshWrite.status, freshWriteJson.proof.summary.written, freshRetries],
        }).toEqual({
          outerStatus: 1,
          outerOk: false,
          outerExtra: 1,
          outerWritten: 0,
          dryStatus: 1,
          dryExtra: 1,
          dryWritten: 0,
          noRunWrite: [1, 0, '3'],
          freshWrite: [1, 0, '3'],
        });

        const extrasOf = (j: any) => j.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file);
        expect(extrasOf(outerFreshJson)).toEqual(['references/api.md']);
        const outerErrors = outerFreshJson.proof.problems.filter((p: { severity: string }) => p.severity === 'error');
        expect(outerErrors).toHaveLength(1);
        expect(outerErrors[0].file).toBe('references/api.md');
        expect(afterOuterFresh).toEqual(beforeCheck);

        expect(extrasOf(dryJson)).toEqual(['references/api.md']);
        expect(dryJson.proof.diffs.some((d: { file: string; diff: string }) => d.file === 'AGENTS.md' && d.diff.includes('+Retry up to 5 times.'))).toBe(true);
        expect(afterDry).toEqual(beforeDrift);

        expect(extrasOf(noRunWriteJson)).toEqual(['references/api.md']);
        expect(afterNoRunWrite).toEqual(beforeDrift);

        expect(extrasOf(freshWriteJson)).toEqual(['references/api.md']);
        expect(afterFreshWrite).toEqual(beforeDrift);

        // 4. Remove ONLY references/api.md, leaving invalid tools/skillunit.yaml in place -> clean recovery.
        rmSync(join(projectDir, 'references/api.md'));
        const recovered = runCli(projectDir, ['check', '--write', '--json']);
        expect(recovered.status, recovered.stdout + recovered.stderr).toBe(0);
        expect(JSON.parse(recovered.stdout).proof.summary.written).toBe(1);

        const afterCheck = runCli(projectDir, ['check', '--json']);
        expect(afterCheck.status, afterCheck.stdout + afterCheck.stderr).toBe(0);
        expect(JSON.parse(afterCheck.stdout).proof.summary.extra).toBe(0);
        expect(JSON.parse(afterCheck.stdout).proof.summary.written).toBe(0);

        const secondWrite = runCli(projectDir, ['check', '--write', '--json']);
        expect(secondWrite.status, secondWrite.stdout + secondWrite.stderr).toBe(0);
        expect(JSON.parse(secondWrite.stdout).proof.summary.extra).toBe(0);
        expect(JSON.parse(secondWrite.stdout).proof.summary.written).toBe(0);

        const expectedAfter = { ...beforeDrift };
        delete expectedAfter['project/references/api.md'];
        expectedAfter['project/AGENTS.md'] = currentRetries;
        expect(snapshotAllMarkdown(ws)).toEqual(expectedAfter);
      });
    });

    it('RC4 Phase 2.7 controls: rejects broken/invalid units/format configs while honoring valid owners and catching adjacent references-old orphans', () => {
      const bannerDoc = (title: string) => `${BUILT_LINE}\n\n# ${title}\n\nSeeded generated content.\n`;
      const extrasOf = (j: any) => j.proof.files.filter((f: { state: string }) => f.state === 'extra').map((f: { file: string }) => f.file);

      // 1. Broken YAML, invalid units: 42, and format missing {file} all block writes and hide nested files.
      for (const [label, yaml] of [
        ['broken YAML', 'skill: [oops\n'],
        ['invalid units: 42', 'skill: ../references\nunits: 42\n'],
        ['format missing {file}', 'skill: ../references\nformat: "prettier --write"\n'],
      ] as const) {
        const { projectDir } = createPrivateWorkspace({
          'package.json': JSON.stringify({ name: 'rc4-ctrl-inv', type: 'module', private: true, devDependencies: { vitest: '^5.1.1' } }),
          'project/package.json': JSON.stringify({ name: 'rc4-ctrl-inv-proj', type: 'module', private: true }),
          'project/vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`,
          'project/AGENTS.md': manualRetries,
          'project/case.skill.test.ts': ["import { unit } from 'skillunit/vitest';", '', targetRetriesBlock, ''].join('\n'),
          'project/skillunit.yaml': ['skill: .', `run: ${vitestRunFor('case.skill.test.ts')}`, 'units: ./tmp/outer-units', ''].join('\n'),
          'project/references/api.md': bannerDoc('Outer Orphan'),
          'project/tools/.git': 'gitdir: /tmp/fake-wt\n',
          'project/tools/skillunit.yaml': yaml,
          'project/tools/internal-generated.md': bannerDoc('Inside Tools'),
        });
        expect(runCli(join(projectDir, 'tools'), ['check', '--json']).status, label).toBe(2);
        const blocked = runCli(projectDir, ['check', '--write', '--json']);
        expect(blocked.status, label).toBe(1);
        const json = JSON.parse(blocked.stdout);
        expect(extrasOf(json), label).toEqual(['references/api.md']);
        expect(json.proof.summary.written, label).toBe(0);
        expect(readFileSync(join(projectDir, 'AGENTS.md'), 'utf8'), label).toBe(manualRetries);
      }

      // 2. Valid owner targeting ../references: zero extras, outer updates only AGENTS.md, live ref unchanged;
      //    adding an adjacent orphan in references-old/api.md blocks writes and recovers cleanly.
      {
        const { projectDir } = createPrivateWorkspace({
          'package.json': JSON.stringify({ name: 'rc4-ctrl-owner', type: 'module', private: true, devDependencies: { vitest: '^5.1.1' } }),
          'project/package.json': JSON.stringify({ name: 'rc4-ctrl-owner-proj', type: 'module', private: true }),
          'project/vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`,
          'project/AGENTS.md': manualRetries,
          'project/case.skill.test.ts': ["import { unit } from 'skillunit/vitest';", '', targetRetriesBlock, ''].join('\n'),
          'project/skillunit.yaml': ['skill: .', `run: ${vitestRunFor('case.skill.test.ts')}`, 'units: ./tmp/outer-units', ''].join('\n'),
          'project/tools/vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`,
          'project/tools/inner.test.ts': [
            "import { setup, unit } from 'skillunit/vitest';",
            "setup('ref', { file: 'api.md', title: 'API Reference', description: 'SDK docs.' });",
            "unit('methods', { when: 'looking for exports.' }, (u) => u.value('The client.'));",
            '',
          ].join('\n'),
          'project/tools/skillunit.yaml': ['skill: ../references', `run: ${vitestRunFor('inner.test.ts')}`, 'units: ./tmp/tools-units', ''].join('\n'),
        });
        const toolsDir = join(projectDir, 'tools');
        expect(
          spawnSync('git', ['init', '-q'], {
            cwd: toolsDir,
            encoding: 'utf8',
            env: { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' },
          }).status,
        ).toBe(0);
        expect(runCli(toolsDir, ['check', '--write', '--json']).status).toBe(0);
        expect(runCli(toolsDir, ['check', '--json']).status).toBe(0);
        const liveRef = readFileSync(join(projectDir, 'references/api.md'), 'utf8');
        expect(liveRef).toContain(BUILT_LINE);

        const outerWrite = runCli(projectDir, ['check', '--write', '--json']);
        expect(outerWrite.status, outerWrite.stdout + outerWrite.stderr).toBe(0);
        const outerWriteJson = JSON.parse(outerWrite.stdout);
        expect(outerWriteJson.proof.summary.extra).toBe(0);
        expect(outerWriteJson.proof.summary.written).toBe(1);
        expect(readFileSync(join(projectDir, 'AGENTS.md'), 'utf8')).toBe(currentRetries);
        expect(readFileSync(join(projectDir, 'references/api.md'), 'utf8')).toBe(liveRef);

        // Adjacent orphan in references-old/api.md blocks drifted write, then recovers after removal.
        mkdirSync(join(projectDir, 'references-old'), { recursive: true });
        writeFileSync(join(projectDir, 'references-old/api.md'), bannerDoc('Adjacent References Old'));
        writeFileSync(join(projectDir, 'AGENTS.md'), manualRetries);
        const adjBlocked = runCli(projectDir, ['check', '--write', '--json']);
        expect(adjBlocked.status).toBe(1);
        expect(extrasOf(JSON.parse(adjBlocked.stdout))).toEqual(['references-old/api.md']);
        expect(JSON.parse(adjBlocked.stdout).proof.summary.written).toBe(0);
        expect(readFileSync(join(projectDir, 'AGENTS.md'), 'utf8')).toBe(manualRetries);

        rmSync(join(projectDir, 'references-old/api.md'));
        expect(runCli(projectDir, ['check', '--write', '--json']).status).toBe(0);
        expect(readFileSync(join(projectDir, 'AGENTS.md'), 'utf8')).toBe(currentRetries);
        expect(readFileSync(join(projectDir, 'references/api.md'), 'utf8')).toBe(liveRef);
      }

      // 3. Valid owner targeting ../elsewhere: ignores elsewhere/api.md, still flags references/api.md and blocks writes.
      {
        const { projectDir } = createPrivateWorkspace({
          'package.json': JSON.stringify({ name: 'rc4-ctrl-elsewhere', type: 'module', private: true, devDependencies: { vitest: '^5.1.1' } }),
          'project/package.json': JSON.stringify({ name: 'rc4-ctrl-elsewhere-proj', type: 'module', private: true }),
          'project/vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`,
          'project/AGENTS.md': manualRetries,
          'project/case.skill.test.ts': ["import { unit } from 'skillunit/vitest';", '', targetRetriesBlock, ''].join('\n'),
          'project/skillunit.yaml': ['skill: .', `run: ${vitestRunFor('case.skill.test.ts')}`, 'units: ./tmp/outer-units', ''].join('\n'),
          'project/references/api.md': bannerDoc('Unrelated Outer Orphan'),
          'project/tools/vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`,
          'project/tools/inner.test.ts': [
            "import { setup, unit } from 'skillunit/vitest';",
            "setup('ref', { file: 'api.md', title: 'Elsewhere API', description: 'Elsewhere docs.' });",
            "unit('methods', { when: 'looking for exports.' }, (u) => u.value('Elsewhere client.'));",
            '',
          ].join('\n'),
          'project/tools/skillunit.yaml': ['skill: ../elsewhere', `run: ${vitestRunFor('inner.test.ts')}`, 'units: ./tmp/tools-units', ''].join('\n'),
        });
        const toolsDir = join(projectDir, 'tools');
        writeFileSync(join(toolsDir, '.git'), 'gitdir: /tmp/fake-wt\n');
        expect(runCli(toolsDir, ['check', '--write', '--json']).status).toBe(0);
        expect(runCli(toolsDir, ['check', '--json']).status).toBe(0);
        expect(readFileSync(join(projectDir, 'elsewhere/api.md'), 'utf8')).toContain(BUILT_LINE);

        const blocked = runCli(projectDir, ['check', '--write', '--json']);
        expect(blocked.status).toBe(1);
        const json = JSON.parse(blocked.stdout);
        expect(extrasOf(json)).toEqual(['references/api.md']);
        expect(json.proof.summary.written).toBe(0);
        expect(readFileSync(join(projectDir, 'AGENTS.md'), 'utf8')).toBe(manualRetries);
      }
    });
  });

  it('RC1 #8 & #9: exposes final-newline-only diffs in preview and converges final headings in one update', () => {
    // 8a. Removing only the final newline from a generated reference must show a non-empty preview diff.
    const dir = sharedHybridFixture();
    expect(runCli(dir, ['check', '--write']).status).toBe(0);
    const origRef = readFileSync(join(dir, 'references/api.md'), 'utf8');
    expect(origRef.endsWith('\n')).toBe(true);

    const withoutNewline = origRef.slice(0, -1);
    writeFileSync(join(dir, 'references/api.md'), withoutNewline);

    const dryJson = runCli(dir, ['check', '--dry-run', '--json']);
    expect(dryJson.status).toBe(1);
    const parsed = JSON.parse(dryJson.stdout);
    expect(parsed.proof.diffs).toHaveLength(1);
    expect(parsed.proof.diffs[0].file).toBe('references/api.md');
    expect(parsed.proof.diffs[0].diff).toContain('\\ No newline at end of file');
    expect(readFileSync(join(dir, 'references/api.md'), 'utf8')).toBe(withoutNewline);

    const dryTable = runCli(dir, ['check', '--dry-run']);
    expect(dryTable.status).toBe(1);
    expect(dryTable.stdout).toContain('Diff preview (--dry-run)');
    expect(dryTable.stdout).toContain('\\ No newline at end of file');

    expect(runCli(dir, ['check', '--write']).status).toBe(0);
    expect(readFileSync(join(dir, 'references/api.md'), 'utf8')).toBe(origRef);
    const cleanDry = runCli(dir, ['check', '--dry-run', '--json']);
    expect(cleanDry.status).toBe(0);
    expect(JSON.parse(cleanDry.stdout).proof.diffs).toEqual([]);

    // 9. Empty final heading without trailing newline converges in one update (preview -> apply -> check -> apply).
    const hDir = sharedHybridFixture({
      agents: '## API',
      testCode: [
        "import { unit } from 'skillunit/vitest';",
        "unit('api', { target: 'AGENTS.md#api' }, (u) => u.markdown('Details'));",
        '',
      ].join('\n'),
    });
    const preview = runCli(hDir, ['check', '--dry-run', '--json']);
    expect(preview.status).toBe(1);
    expect(JSON.parse(preview.stdout).proof.diffs[0].diff).toContain('+Details');
    expect(readFileSync(join(hDir, 'AGENTS.md'), 'utf8')).toBe('## API');

    const firstWrite = runCli(hDir, ['check', '--write', '--json']);
    expect(firstWrite.status).toBe(0);
    expect(JSON.parse(firstWrite.stdout).proof.summary.written).toBe(1);
    expect(readFileSync(join(hDir, 'AGENTS.md'), 'utf8')).toBe('## API\n\nDetails');

    expect(runCli(hDir, ['check']).status).toBe(0);
    const secondWrite = runCli(hDir, ['check', '--write', '--json']);
    expect(secondWrite.status).toBe(0);
    expect(JSON.parse(secondWrite.stdout).proof.summary.written).toBe(0);
    expect(readFileSync(join(hDir, 'AGENTS.md'), 'utf8')).toBe('## API\n\nDetails');
  });

  it('RC1 #6: forwards explicit --config and --skill to the runner without touching default locations', () => {
    // 6a. Target-only project whose only config is `custom.yaml`
    const targetOnly = sharedHybridFixture({
      testCode: [
        "import { unit } from 'skillunit/vitest';",
        "unit('retries', { target: 'AGENTS.md#retries' }, (u) => {",
        "  u.syncMatch(/up to \\d+ times/, 'up to 5 times');",
        '});',
        '',
      ].join('\n'),
      yaml: '',
      extraFiles: {
        'custom.yaml': ['skill: .', `run: node ${JSON.stringify(VITEST_BIN)} run`, 'units: ./custom-units', ''].join('\n'),
      },
    });
    rmSync(join(targetOnly, 'skillunit.yaml'));

    const missingCfg = runCli(targetOnly, ['check', '--config', 'does-not-exist.yaml']);
    expect(missingCfg.status).toBe(2);
    expect(missingCfg.stderr).toContain('config file not found');

    const previewTarget = runCli(targetOnly, ['check', '--config', 'custom.yaml', '--dry-run', '--json']);
    expect(previewTarget.status).toBe(1);
    expect(JSON.parse(previewTarget.stdout).proof.diffs[0].file).toBe('AGENTS.md');
    expect(runCli(targetOnly, ['check', '--config', 'custom.yaml', '--write']).status).toBe(0);
    expect(readFileSync(join(targetOnly, 'AGENTS.md'), 'utf8')).toBe('## Retries\n\nRetry up to 5 times.\n');
    expect(runCli(targetOnly, ['check', '--config', 'custom.yaml']).status).toBe(0);
    expect(existsSync(join(targetOnly, 'tmp'))).toBe(false);

    // 6b. Hybrid project with conflicting default `skillunit.yaml`, custom skill & units dirs,
    // relative & absolute `--config`, `--skill` override, `u.section` read, and runner in a subdirectory.
    const hybridCustom = tempProject(
      {
        'package.json': JSON.stringify({ name: 'rc1-6-hybrid', type: 'module', devDependencies: { vitest: '^5.0.0' } }),
        'vitest.config.mjs': `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.ts'] } });\n`,
        // Default sentinel locations that MUST remain untouched
        'skillunit.yaml': ['skill: ./default-docs', 'run: exit 99', 'units: ./default-units', ''].join('\n'),
        'default-docs/AGENTS.md': '## Guidance\n\nWRONG_DEFAULT_TOKEN\n\n## Retries\n\nRetry up to 1 times.\n',
        'default-units/sentinel.txt': 'do-not-touch\n',
        // Custom skill docs & override docs
        'custom-docs/AGENTS.md': '## Guidance\n\nUse `createClient()`.\n\n## Retries\n\nRetry up to 3 times.\n',
        'override-docs/AGENTS.md': '## Guidance\n\nUse `createClient()`.\n\n## Retries\n\nRetry up to 2 times.\n',
        'sub/case.skill.test.ts': [
          "import { expect } from 'vitest';",
          "import { setup, unit } from 'skillunit/vitest';",
          "unit('guidance', { target: 'AGENTS.md#guidance' }, (u) => {",
          "  expect(u.section.codes()).toContain('createClient()');",
          '});',
          "unit('retries', { target: 'AGENTS.md#retries' }, (u) => {",
          "  u.syncMatch(/up to \\d+ times/, 'up to 5 times');",
          '});',
          "setup('ref', { file: 'references/api.md', title: 'API Reference', description: 'SDK docs.' });",
          "unit('methods', { when: 'looking for exports.' }, (u) => u.value('The client.'));",
          '',
        ].join('\n'),
        'configs/run-in-sub.mjs': [
          "import { spawnSync } from 'node:child_process';",
          "import { resolve } from 'node:path';",
          "const repoRoot = resolve(import.meta.dirname, '..');",
          "process.chdir(resolve(repoRoot, 'sub'));",
          `const r = spawnSync(process.execPath, [${JSON.stringify(VITEST_BIN)}, 'run', '--root', repoRoot], { stdio: 'inherit' });`,
          'process.exit(r.status ?? 1);',
          '',
        ].join('\n'),
        'configs/custom.yaml': [
          'skill: ../custom-docs',
          'run: node run-in-sub.mjs',
          'units: ../out/custom-units',
          '',
        ].join('\n'),
      },
      true,
    );

    // Relative --config path
    const relPreview = runCli(hybridCustom, ['check', '--config', 'configs/custom.yaml', '--dry-run', '--json']);
    expect(relPreview.status).toBe(1);
    const relParsed = JSON.parse(relPreview.stdout);
    expect(relParsed.proof.diffs.map((d: { file: string }) => d.file).sort()).toEqual(['AGENTS.md', 'references/api.md']);
    expect(readFileSync(join(hybridCustom, 'default-docs/AGENTS.md'), 'utf8')).toContain('Retry up to 1 times.');
    expect(readFileSync(join(hybridCustom, 'default-units/sentinel.txt'), 'utf8')).toBe('do-not-touch\n');

    // Absolute --config path with --write
    const absConfig = join(hybridCustom, 'configs/custom.yaml');
    expect(runCli(hybridCustom, ['check', '--config', absConfig, '--write']).status).toBe(0);
    expect(readFileSync(join(hybridCustom, 'custom-docs/AGENTS.md'), 'utf8')).toContain('Retry up to 5 times.');
    expect(readFileSync(join(hybridCustom, 'custom-docs/references/api.md'), 'utf8')).toContain('The client.');
    expect(runCli(hybridCustom, ['check', '--config', absConfig]).status).toBe(0);
    // Default locations still completely untouched
    expect(readFileSync(join(hybridCustom, 'default-docs/AGENTS.md'), 'utf8')).toContain('Retry up to 1 times.');
    expect(readFileSync(join(hybridCustom, 'default-units/sentinel.txt'), 'utf8')).toBe('do-not-touch\n');

    // --skill precedence over custom.yaml's `skill:`
    expect(runCli(hybridCustom, ['check', '--config', 'configs/custom.yaml', '--skill', './override-docs', '--write']).status).toBe(0);
    expect(readFileSync(join(hybridCustom, 'override-docs/AGENTS.md'), 'utf8')).toContain('Retry up to 5 times.');
    expect(readFileSync(join(hybridCustom, 'override-docs/references/api.md'), 'utf8')).toContain('The client.');
    expect(runCli(hybridCustom, ['check', '--config', 'configs/custom.yaml', '--skill', './override-docs']).status).toBe(0);
  });

  it('RC1 #7: direct test run in configured projects emits all hybrid targets for check --no-run while keeping zero-config record-free', () => {
    // 7a. Hybrid project with runner invocation counter: npm test -> check --no-run runs tests only once!
    const dir = sharedHybridFixture({
      extraFiles: {
        'run-counter.mjs': [
          "import { appendFileSync } from 'node:fs';",
          "import { spawnSync } from 'node:child_process';",
          "appendFileSync('runs.log', 'run\\n');",
          `const r = spawnSync(process.execPath, [${JSON.stringify(VITEST_BIN)}, 'run'], { stdio: 'inherit' });`,
          'process.exit(r.status ?? 1);',
          '',
        ].join('\n'),
      },
      yaml: ['skill: .', 'run: node run-counter.mjs', 'units: ./tmp/skill-units', ''].join('\n'),
    });
    // First materialize clean Markdown so both AGENTS.md (5) and references/api.md match code, then wipe records & counter.
    expect(runCli(dir, ['check', '--write']).status).toBe(0);
    const freshCheck = JSON.parse(runCli(dir, ['check', '--json']).stdout);
    rmSync(join(dir, 'tmp/skill-units'), { recursive: true, force: true });
    rmSync(join(dir, 'runs.log'), { force: true });

    // Run normal test suite directly (simulating `npm test` in CI without SKILLUNIT_PROOF=1)
    const direct = spawnSync(process.execPath, ['run-counter.mjs'], {
      cwd: dir,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1', SKILLUNIT_PROOF: undefined, SKILLUNIT_WRITE: undefined },
    });
    expect(direct.status, direct.stdout + direct.stderr).toBe(0);
    expect(readFileSync(join(dir, 'runs.log'), 'utf8')).toBe('run\n');

    // Reuse records via `skillunit check --no-run --json` -> starts NO runner, matches unit IDs/files/statuses of fresh check!
    const reused = runCli(dir, ['check', '--no-run', '--json']);
    expect(reused.status, reused.stdout + reused.stderr).toBe(0);
    expect(readFileSync(join(dir, 'runs.log'), 'utf8')).toBe('run\n');
    const reusedJson = JSON.parse(reused.stdout);
    expect(reusedJson.proof.run).toEqual({ skipped: 'no-run' });
    expect(reusedJson.proof.summary.extra).toBe(0);
    const shape = (r: any) =>
      r.proof.units.map((u: any) => ({ id: u.id, file: u.file, state: u.state })).sort((a: any, b: any) => a.id.localeCompare(b.id));
    expect(shape(reusedJson)).toEqual(shape(freshCheck));

    // Edit ONLY the target Markdown after recording and rerun `--no-run` -> detects drift with exit 1, still 1 runner invocation!
    writeFileSync(join(dir, 'AGENTS.md'), '## Retries\n\nRetry up to 3 times.\n');
    const driftReused = runCli(dir, ['check', '--no-run', '--json']);
    expect(driftReused.status).toBe(1);
    expect(readFileSync(join(dir, 'runs.log'), 'utf8')).toBe('run\n');
    const driftJson = JSON.parse(driftReused.stdout);
    expect(driftJson.proof.problems.some((p: { file: string; unit?: string }) => p.file === 'AGENTS.md' && p.unit === 'retries')).toBe(true);
    expect(driftJson.proof.summary.extra).toBe(0);

    // 7b. Target-only configured project with custom config path (`SKILLUNIT_CONFIG=custom.yaml`)
    const targetCustom = sharedHybridFixture({
      agents: '## Retries\n\nRetry up to 5 times.\n',
      testCode: [
        "import { unit } from 'skillunit/vitest';",
        "unit('retries', { target: 'AGENTS.md#retries' }, (u) => {",
        "  u.syncMatch(/up to \\d+ times/, 'up to 5 times');",
        '});',
        '',
      ].join('\n'),
      extraFiles: {
        'custom.yaml': ['skill: .', `run: node ${JSON.stringify(VITEST_BIN)} run`, 'units: ./custom-units', ''].join('\n'),
      },
    });
    rmSync(join(targetCustom, 'skillunit.yaml'));
    const directCustom = spawnSync(process.execPath, [VITEST_BIN, 'run'], {
      cwd: targetCustom,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1', SKILLUNIT_PROOF: undefined, SKILLUNIT_WRITE: undefined, SKILLUNIT_CONFIG: join(targetCustom, 'custom.yaml') },
    });
    expect(directCustom.status, directCustom.stdout + directCustom.stderr).toBe(0);
    const cleanCustom = runCli(targetCustom, ['check', '--config', 'custom.yaml', '--no-run']);
    expect(cleanCustom.status, cleanCustom.stdout + cleanCustom.stderr).toBe(0);
    writeFileSync(join(targetCustom, 'AGENTS.md'), '## Retries\n\nRetry up to 2 times.\n');
    expect(runCli(targetCustom, ['check', '--config', 'custom.yaml', '--no-run']).status).toBe(1);

    // 7c. Zero-config run (no skillunit.yaml) creates NO record directory and still detects drift inline.
    const zeroCfg = sharedHybridFixture({
      agents: '## Retries\n\nRetry up to 3 times.\n',
      testCode: [
        "import { unit } from 'skillunit/vitest';",
        "unit('retries', { target: 'AGENTS.md#retries' }, (u) => {",
        "  u.syncMatch(/up to \\d+ times/, 'up to 5 times');",
        '});',
        '',
      ].join('\n'),
    });
    rmSync(join(zeroCfg, 'skillunit.yaml'));
    const zeroDrift = spawnSync(process.execPath, [VITEST_BIN, 'run'], {
      cwd: zeroCfg,
      encoding: 'utf8',
      env: { ...process.env, NO_COLOR: '1', SKILLUNIT_PROOF: undefined, SKILLUNIT_WRITE: undefined, SKILLUNIT_CONFIG: undefined, SKILLUNIT_UNITS: undefined, SKILLUNIT_SKILL: undefined, SKILLUNIT_ROOT: undefined },
    });
    expect(zeroDrift.status).toBe(1);
    expect(existsSync(join(zeroCfg, 'tmp'))).toBe(false);
  });
});
