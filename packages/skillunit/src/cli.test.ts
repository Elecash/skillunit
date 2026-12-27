/**
 * End-to-end CLI contract & reporter verification for SkillUnit 1.0 (`skillunit init`,
 * `skillunit check`, `--dry-run`, `--write`, `--no-run`, exit codes 0/1/2, migration errors,
 * and one real error snapshot per reporter: table, json, junit, github).
 */
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { REPORT_SCHEMA } from './report/index.js';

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
});
