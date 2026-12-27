/**
 * End-to-end CLI contract & reporter verification for SkillUnit 1.0 (`skillunit init`,
 * `skillunit check`, `--dry-run`, `--write`, `--no-run`, exit codes 0/1/2, migration errors,
 * and one real error snapshot per reporter: table, json, junit, github).
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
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
