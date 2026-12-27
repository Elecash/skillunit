/**
 * `skillunit/node-test` in a real `node --test` run: verifies that target units check Markdown
 * inline (no silent false green when running `node --test` directly, with or without `skillunit.yaml`)
 * and update drifted Markdown on `SKILLUNIT_WRITE=1` or `--test-update-snapshots`.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const TSX = pathToFileURL(require.resolve('tsx')).href;
const ENTRY = fileURLToPath(new URL('../node-test.ts', import.meta.url));

const roots: string[] = [];
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));

describe('skillunit/node-test', () => {
  it('verifies target units inline under plain `node --test` (with or without skillunit.yaml) and updates on SKILLUNIT_WRITE=1 or --test-update-snapshots', () => {
    const root = mkdtempSync(join(tmpdir(), 'skillunit-node-test-'));
    roots.push(root);
    const skill = [
      '# CLI Skill',
      '',
      '## Options',
      '',
      'Default limit is 10 items.',
      '',
      '| Flag        | Default    | Notes        |',
      '| ----------- | ---------- | ------------ |',
      '| `--quality` | `draft`    | Render tier  |',
      '| `--format`  | `mp4`      | Video format |',
      '',
    ].join('\n');
    writeFileSync(join(root, 'SKILL.md'), skill);
    mkdirSync(join(root, 'tests'), { recursive: true });
    writeFileSync(
      join(root, 'tests/skill.test.mjs'),
      [
        `import assert from 'node:assert/strict';`,
        `import { unit } from ${JSON.stringify(ENTRY)};`,
        `unit('options', { target: 'SKILL.md#options' }, (u) => {`,
        `  assert.ok(u.section.text.includes('Default limit'));`,
        `  u.syncMatch(/Default limit is \\d+ items/, 'Default limit is 25 items');`,
        `  u.syncTable({ keyColumn: 'Flag', column: 'Default', values: { '--quality': '\`standard\`', '--format': '\`mp4\`' } });`,
        `});`,
        '',
      ].join('\n'),
    );

    const runNodeTest = (extraArgs: string[] = [], extraEnv: Record<string, string | undefined> = {}) =>
      spawnSync(process.execPath, ['--import', TSX, '--test', ...extraArgs, 'tests/skill.test.mjs'], {
        cwd: root,
        encoding: 'utf8',
        env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', SKILLUNIT_PROOF: undefined, SKILLUNIT_WRITE: undefined, ...extraEnv },
      });

    // 1. Plain `node --test` with zero skillunit.yaml catches drift and writes no record directory.
    const drifted = runNodeTest();
    expect(drifted.status, drifted.stdout + drifted.stderr).toBe(1);
    expect(drifted.stdout + drifted.stderr).toContain('SKILLUNIT_WRITE=1');
    expect(readFileSync(join(root, 'SKILL.md'), 'utf8')).toBe(skill);
    expect(existsSync(join(root, 'tmp'))).toBe(false);
    expect(existsSync(join(root, 'node_modules/.cache/skillunit'))).toBe(false);

    // 2. With `skillunit.yaml` present, plain `node --test` still catches drift inline (no silent false green)
    //    and records the target unit into `tmp/skill-units` for `skillunit check --no-run`.
    writeFileSync(join(root, 'skillunit.yaml'), 'skill: .\nunits: ./tmp/skill-units\n');
    const driftedWithConfig = runNodeTest();
    expect(driftedWithConfig.status, driftedWithConfig.stdout + driftedWithConfig.stderr).toBe(1);
    expect(existsSync(join(root, 'tmp/skill-units'))).toBe(true);

    // 3. `SKILLUNIT_WRITE=1 node --test` auto-updates drifted Markdown in place.
    const written = runNodeTest([], { SKILLUNIT_WRITE: '1' });
    expect(written.status, written.stdout + written.stderr).toBe(0);
    const updated = readFileSync(join(root, 'SKILL.md'), 'utf8');
    expect(updated).toContain('Default limit is 25 items.');
    expect(updated).toContain('| `--quality` | `standard` | Render tier  |');

    // 4. Subsequent plain `node --test` passes cleanly.
    const clean = runNodeTest();
    expect(clean.status, clean.stdout + clean.stderr).toBe(0);

    // 5. Re-introducing drift and running `--test-update-snapshots` also heals in place.
    writeFileSync(join(root, 'SKILL.md'), updated.replace('25 items', '99 items'));
    const viaFlag = runNodeTest(['--test-update-snapshots']);
    expect(viaFlag.status, viaFlag.stdout + viaFlag.stderr).toBe(0);
    expect(readFileSync(join(root, 'SKILL.md'), 'utf8')).toContain('Default limit is 25 items.');
  });

  it('resolves targets from git root when run in a subdirectory, detects skill:sync hints, and serializes parallel writes to one file', () => {
    const root = mkdtempSync(join(tmpdir(), 'skillunit-node-sub-'));
    roots.push(root);
    mkdirSync(join(root, '.git'));
    mkdirSync(join(root, 'tests'), { recursive: true });
    writeFileSync(join(root, 'package.json'), JSON.stringify({ name: 'demo', scripts: { 'skill:sync': 'node --test' } }));
    writeFileSync(
      join(root, 'SKILL.md'),
      ['# Demo', '', '## Section A', '', 'Count: 1', '', '## Section B', '', 'Count: 1', ''].join('\n'),
    );
    writeFileSync(
      join(root, 'tests/a.test.mjs'),
      `import { unit } from ${JSON.stringify(ENTRY)};\nunit('a', { target: 'SKILL.md#section-a' }, (u) => { u.syncMatch(/Count: \\d+/, 'Count: 10'); });\n`,
    );
    writeFileSync(
      join(root, 'tests/b.test.mjs'),
      `import { unit } from ${JSON.stringify(ENTRY)};\nunit('b', { target: 'SKILL.md#section-b' }, (u) => { u.syncMatch(/Count: \\d+/, 'Count: 20'); });\n`,
    );

    const runFromSubdir = (extraArgs: string[] = [], extraEnv: Record<string, string | undefined> = {}) =>
      spawnSync(process.execPath, ['--import', TSX, '--test', ...extraArgs, 'a.test.mjs', 'b.test.mjs'], {
        cwd: join(root, 'tests'),
        encoding: 'utf8',
        env: { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0', SKILLUNIT_PROOF: undefined, SKILLUNIT_WRITE: undefined, ...extraEnv },
      });

    // 1. Running from `tests/` resolves `SKILL.md` at `.git` root and prints the detected `npm run skill:sync` hint.
    const drifted = runFromSubdir();
    expect(drifted.status, drifted.stdout + drifted.stderr).toBe(1);
    expect(drifted.stdout + drifted.stderr).toContain('npm run skill:sync');

    // 2. SKILLUNIT_UPDATE_HINT overrides the detected hint.
    const customHint = runFromSubdir([], { SKILLUNIT_UPDATE_HINT: 'pnpm custom:sync' });
    expect(customHint.status).toBe(1);
    expect(customHint.stdout + customHint.stderr).toContain('pnpm custom:sync');

    // 3. Parallel multi-file write to the same SKILL.md updates BOTH sections without clobbering and leaves no lockfile.
    const synced = runFromSubdir(['--test-update-snapshots']);
    expect(synced.status, synced.stdout + synced.stderr).toBe(0);
    const content = readFileSync(join(root, 'SKILL.md'), 'utf8');
    expect(content).toContain('## Section A\n\nCount: 10');
    expect(content).toContain('## Section B\n\nCount: 20');
    expect(existsSync(join(root, 'SKILL.md.skillunit.lock'))).toBe(false);

    // 4. Subsequent verification from subdirectory passes cleanly.
    const clean = runFromSubdir();
    expect(clean.status, clean.stdout + clean.stderr).toBe(0);
  });
});
