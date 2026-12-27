/**
 * End-to-end verification of SkillUnit 1.0 hybrid authoring:
 * one manual document combining Verify (`u.section`), Sync (`u.syncMatch`, `u.syncRegion`),
 * Generate (`#heading` body via `u.table`), and untouched human prose — alongside a standalone
 * generated `references/api.md` via `setup()` — plus batch safety, conflict detection, rollback,
 * hybrid orphan detection, and zero-config Vitest execution.
 */
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, describe, expect, it } from 'vitest';
import { loadConfig } from './config.js';
import { runProof } from './proof/layer.js';
import { BUILT_LINE } from './unit/contract.js';

const ROOT_DIR = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const VITEST_BIN = resolve(ROOT_DIR, '../../node_modules/vitest/vitest.mjs');
const OPEN = (id: string) => `#${'region'} skill:${id}`;
const CLOSE = `#${'endregion'}`;

const roots: string[] = [];
afterAll(() => {
  for (const r of roots) {
    try {
      chmodSync(join(r, 'readonly.md'), 0o644);
    } catch {
      // ignore if absent
    }
    rmSync(r, { recursive: true, force: true });
  }
});

function workspace(files: Record<string, string>, linkNodeModules = false): string {
  const dir = mkdtempSync(join(tmpdir(), 'skillunit-hybrid-'));
  roots.push(dir);
  if (linkNodeModules) {
    symlinkSync(resolve(ROOT_DIR, '../../node_modules'), join(dir, 'node_modules'));
  }
  for (const [rel, text] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, text, 'utf8');
  }
  return dir;
}

const HYBRID_AGENTS = [
  '# Acme SDK',
  '',
  '## When to use the SDK',
  '',
  'Use `createClient()` for all authenticated API calls instead of raw `fetch`.',
  '',
  '## Retries',
  '',
  'Transient 5xx responses retry up to 3 times before failing. Never retry non-idempotent POST writes.',
  '',
  '## Public API',
  '',
  '| Export | Kind |',
  '| --- | --- |',
  '| `createClient` | function |',
  '| `DEFAULT_RETRIES` | constant |',
  '',
  '## Examples',
  '',
  'Initialize a client with custom retries:',
  '',
  '```ts',
  'const client = createClient({ retries: 3 });',
  'await client.ping();',
  '```',
  '',
  '## Design rationale',
  '',
  'This section is 100% human-authored architectural guidance and stays untouched byte-for-byte.',
  '',
].join('\n');

const SDK_SOURCE = (retries: number, extraExport = false) =>
  [
    `export const DEFAULT_RETRIES = ${retries};`,
    'export function createClient(opts = {}) {',
    '  const retries = opts.retries ?? DEFAULT_RETRIES;',
    '  return { retries, async ping() { return { ok: true, retries }; } };',
    '}',
    ...(extraExport ? ['export function resetPool() { return true; }'] : []),
    'export const PUBLIC_EXPORTS = [',
    "  ['createClient', 'function'],",
    "  ['DEFAULT_RETRIES', 'constant'],",
    ...(extraExport ? ["  ['resetPool', 'function'],"] : []),
    '];',
    '',
  ].join('\n');

const HYBRID_TEST = (includeSetup: boolean, exampleRetries: number) =>
  [
    "import { setup, unit } from 'skillunit/vitest';",
    "import { expect } from 'vitest';",
    "import { createClient, DEFAULT_RETRIES, PUBLIC_EXPORTS } from './sdk.mjs';",
    '',
    '// 1. Verify: read-only assertion on manual prose',
    "unit('when-to-use', { target: './AGENTS.md#when-to-use-the-sdk' }, (u) => {",
    "  expect(u.section.codes()).toContain('createClient()');",
    '});',
    '',
    '// 2. Sync: inline value inside manual sentence',
    "unit('default-retries', { target: './AGENTS.md#retries' }, (u) => {",
    '  const client = createClient();',
    '  expect(client.retries).toBe(DEFAULT_RETRIES);',
    '  u.syncMatch(/retry up to \\d+ times/, `retry up to ${DEFAULT_RETRIES} times`);',
    '});',
    '',
    '// 3. Generate: whole section body owned from code exports',
    "unit('public-api', { target: './AGENTS.md#public-api' }, (u) => {",
    '  expect(PUBLIC_EXPORTS.length).toBeGreaterThan(0);',
    '  u.table({',
    "    headers: ['Export', 'Kind'],",
    '    rows: PUBLIC_EXPORTS.map(([name, kind]) => [`\\`${name}\\``, kind]),',
    '  });',
    '});',
    '',
    '// 4. Sync executable example from #region',
    "unit('quick-example', { target: './AGENTS.md#examples' }, async (u) => {",
    `  // ${OPEN('quick-example')}`,
    `  const client = createClient({ retries: ${exampleRetries} });`,
    '  await client.ping();',
    `  // ${CLOSE}`,
    `  expect(client.retries).toBe(${exampleRetries});`,
    "  u.syncRegion({ lang: 'ts' });",
    '});',
    ...(includeSetup
      ? [
          '',
          '// 5. Full generated companion reference file alongside manual AGENTS.md',
          "setup('api-ref', {",
          "  file: 'references/api.md',",
          "  title: 'Acme SDK — API Reference',",
          "  description: 'Generated directly from public exports.',",
          '});',
          "unit('api-exports', { when: 'checking exported symbols.' }, (u) => {",
          '  expect(PUBLIC_EXPORTS.length).toBeGreaterThan(0);',
          "  u.value(`Exports: ${PUBLIC_EXPORTS.map(([n]) => `\\`${n}\\``).join(', ')}.`);",
          '});',
        ]
      : []),
    '',
  ].join('\n');

const VITEST_CONFIG = `import { defineConfig } from 'vitest/config';\nexport default defineConfig({ test: { include: ['**/*.test.mjs'] } });\n`;

describe('hybrid authoring (Verify, Sync, Generate + standalone setup())', () => {
  it('detects drift across Sync, Generate, and executable example together, previews exact unified diffs, updates idempotently, and preserves manual prose byte-for-byte', () => {
    const dir = workspace(
      {
        'package.json': JSON.stringify({ name: 'acme-hybrid', type: 'module' }),
        'vitest.config.mjs': VITEST_CONFIG,
        'sdk.mjs': SDK_SOURCE(3, false),
        'AGENTS.md': HYBRID_AGENTS,
        'skill.test.mjs': HYBRID_TEST(true, 3),
        'skillunit.yaml': [
          'skill: .',
          `run: node ${JSON.stringify(VITEST_BIN)} run`,
          'units: ./tmp/skill-units',
          '',
        ].join('\n'),
      },
      true,
    );

    const cfgFile = join(dir, 'skillunit.yaml');
    const cfg = loadConfig(cfgFile);

    // First --write creates standalone references/api.md cleanly without touching manual sections of AGENTS.md.
    const initial = runProof({ skill: cfg.skill, config: cfg.proof, configFile: cfgFile, write: true });
    expect(initial.result.problems).toEqual([]);
    expect(initial.result.ok).toBe(true);
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(HYBRID_AGENTS);
    const apiRef = readFileSync(join(dir, 'references/api.md'), 'utf8');
    expect(apiRef).toContain(BUILT_LINE);
    expect(apiRef).toContain('# Acme SDK — API Reference');
    expect(apiRef).toContain('`createClient`, `DEFAULT_RETRIES`');

    // Now change the retry constant (3 -> 5), add a public export (resetPool), and update the executable example (3 -> 5).
    writeFileSync(join(dir, 'sdk.mjs'), SDK_SOURCE(5, true), 'utf8');
    writeFileSync(join(dir, 'skill.test.mjs'), HYBRID_TEST(true, 5), 'utf8');

    // Dry-run check detects drift in both AGENTS.md (3 units) and references/api.md and leaves disk untouched.
    const preview = runProof({ skill: cfg.skill, config: cfg.proof, configFile: cfgFile, dryRun: true });
    expect(preview.result.ok).toBe(false);
    expect(preview.result.problems.map((p) => p.unit)).toEqual(
      expect.arrayContaining(['default-retries', 'public-api', 'quick-example', 'api-exports']),
    );
    expect(preview.result.diffs?.map((d) => d.file)).toEqual(['AGENTS.md', 'references/api.md']);
    const agentsDiff = preview.result.diffs!.find((d) => d.file === 'AGENTS.md')!.diff;
    expect(agentsDiff).toContain('-Transient 5xx responses retry up to 3 times');
    expect(agentsDiff).toContain('+Transient 5xx responses retry up to 5 times');
    expect(agentsDiff).toContain('+| `resetPool` | function |');
    expect(agentsDiff).toContain('+const client = createClient({ retries: 5 });');
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(HYBRID_AGENTS);

    // Apply once with --write.
    const applied = runProof({ skill: cfg.skill, config: cfg.proof, configFile: cfgFile, write: true });
    expect(applied.result.ok).toBe(true);
    expect(applied.result.problems).toEqual([]);
    const updatedAgents = readFileSync(join(dir, 'AGENTS.md'), 'utf8');
    expect(updatedAgents).toContain('Transient 5xx responses retry up to 5 times before failing. Never retry non-idempotent POST writes.');
    expect(updatedAgents).toContain('| `resetPool` | function |');
    expect(updatedAgents).toContain('const client = createClient({ retries: 5 });');
    // Untouched human prose matches byte-for-byte.
    expect(updatedAgents).toContain(
      '## Design rationale\n\nThis section is 100% human-authored architectural guidance and stays untouched byte-for-byte.\n',
    );
    expect(readFileSync(join(dir, 'references/api.md'), 'utf8')).toContain('`resetPool`');

    // Re-check and re-write produce zero changes (idempotent).
    const recheck = runProof({ skill: cfg.skill, config: cfg.proof, configFile: cfgFile, noRun: true });
    expect(recheck.result.ok).toBe(true);
    expect(recheck.result.summary.differ).toBe(0);
    const rewrite = runProof({ skill: cfg.skill, config: cfg.proof, configFile: cfgFile, noRun: true, write: true });
    expect(rewrite.result.ok).toBe(true);
    expect(rewrite.result.summary.written).toBe(0);
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(updatedAgents);
  });

  it('works with zero-config Vitest (vitest run / vitest run -u) on the 5-section hybrid AGENTS.md', () => {
    const dir = workspace(
      {
        'package.json': JSON.stringify({ name: 'acme-zero-config', type: 'module' }),
        'vitest.config.mjs': VITEST_CONFIG,
        'sdk.mjs': SDK_SOURCE(5, true),
        'AGENTS.md': HYBRID_AGENTS,
        'skill.test.mjs': HYBRID_TEST(false, 5),
      },
      true,
    );
    execFileSync('git', ['init', '-q'], { cwd: dir });

    // Normal vitest run fails on the 3 stale sections without mutating AGENTS.md.
    const checkRun = spawnSync('node', [VITEST_BIN, 'run'], { cwd: dir, encoding: 'utf8' });
    expect(checkRun.status).not.toBe(0);
    expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(HYBRID_AGENTS);

    // vitest run -u updates all 3 stale sections cleanly.
    const updateRun = spawnSync('node', [VITEST_BIN, 'run', '-u'], { cwd: dir, encoding: 'utf8' });
    expect(updateRun.status).toBe(0);
    const updated = readFileSync(join(dir, 'AGENTS.md'), 'utf8');
    expect(updated).toContain('retry up to 5 times');
    expect(updated).toContain('| `resetPool` | function |');
    expect(updated).toContain('const client = createClient({ retries: 5 });');
    expect(updated).toContain('This section is 100% human-authored architectural guidance and stays untouched byte-for-byte.');

    // Second vitest run passes cleanly.
    const passRun = spawnSync('node', [VITEST_BIN, 'run'], { cwd: dir, encoding: 'utf8' });
    expect(passRun.status).toBe(0);
  });

  it('rejects whole-file setup() + target on the same file, keeps batch atomic on conflict, and detects hybrid orphan built files without flagging manual docs', () => {
    // 1. Two-file batch where file 2 has a writer conflict leaves file 1 untouched on --write.
    const conflictDir = workspace({
      'a.md': '## Retries\n\nDefault: 1.\n',
      'b.md': '## API\n\n### Sub\n\nBody.\n',
      'tests/t.test.ts': '',
      'tmp/skill-units/u1.json': `${JSON.stringify({
        skillunit: 3,
        status: 'passed',
        id: 'update-a',
        file: 'tests/t.test.ts',
        line: 3,
        test: 'unit update-a',
        target: 'a.md#retries',
        kind: 'fact',
        sync: [{ kind: 'match', pattern: 'Default: \\d+\\.', replacement: 'Default: 9.' }],
        examples: [],
      })}\n`,
      'tmp/skill-units/u2.json': `${JSON.stringify({
        skillunit: 3,
        status: 'passed',
        id: 'write-parent',
        file: 'tests/t.test.ts',
        line: 10,
        test: 'unit write-parent',
        target: 'b.md#api',
        kind: 'fact',
        value: 'Parent body.',
        examples: [],
      })}\n`,
      'tmp/skill-units/u3.json': `${JSON.stringify({
        skillunit: 3,
        status: 'passed',
        id: 'write-child',
        file: 'tests/t.test.ts',
        line: 15,
        test: 'unit write-child',
        target: 'b.md#sub',
        kind: 'fact',
        value: 'Child body.',
        examples: [],
      })}\n`,
    });
    const conflictRes = runProof({
      skill: conflictDir,
      config: { units: join(conflictDir, 'tmp/skill-units'), cwd: conflictDir },
      write: true,
    });
    expect(conflictRes.result.ok).toBe(false);
    expect(conflictRes.result.problems.some((p) => /overlapping write/.test(p.message) && p.message.includes('write-parent') && p.message.includes('write-child'))).toBe(true);
    // File 1 must stay byte-identical because file 2 conflicted!
    expect(readFileSync(join(conflictDir, 'a.md'), 'utf8')).toBe('## Retries\n\nDefault: 1.\n');

    // 2. Whole-file setup() colliding with target unit on the same file is rejected explicitly.
    const sameFileDir = workspace({
      'AGENTS.md': '## Retries\n\nDefault: 3.\n',
      'tests/t.test.ts': '',
      'tmp/skill-units/f1.json': `${JSON.stringify({
        skillunit: 3,
        status: 'passed',
        kind: 'file',
        id: 'agents-doc',
        file: 'tests/t.test.ts',
        line: 2,
        test: 'file agents-doc',
        skillFile: 'AGENTS.md',
        title: 'Agents',
        description: 'Generated.',
      })}\n`,
      'tmp/skill-units/u1.json': `${JSON.stringify({
        skillunit: 3,
        status: 'passed',
        id: 'retries',
        file: 'tests/t.test.ts',
        line: 8,
        test: 'unit retries',
        target: 'AGENTS.md#retries',
        kind: 'fact',
        verified: true,
        examples: [],
      })}\n`,
    });
    const sameFileRes = runProof({
      skill: sameFileDir,
      config: { units: join(sameFileDir, 'tmp/skill-units'), cwd: sameFileDir },
      write: true,
    });
    expect(sameFileRes.result.ok).toBe(false);
    expect(sameFileRes.result.problems.some((p) => p.message.includes("setup('agents-doc')") && p.message.includes('retries'))).toBe(true);
    expect(readFileSync(join(sameFileDir, 'AGENTS.md'), 'utf8')).toBe('## Retries\n\nDefault: 3.\n');

    // 3. Hybrid orphan generated file (`BUILT_LINE`) is flagged as `extra`, while hand-written docs are ignored.
    const orphanDir = workspace({
      'AGENTS.md': '## Retries\n\nDefault: 3.\n',
      'MANUAL_NOTES.md': '# Architecture Notes\n\nHand-written.\n',
      'references/old-generated.md': `${BUILT_LINE}\n\n# Old API\n\nDeleted setup.\n`,
      'tests/t.test.ts': '',
      'tmp/skill-units/u1.json': `${JSON.stringify({
        skillunit: 3,
        status: 'passed',
        id: 'retries',
        file: 'tests/t.test.ts',
        line: 4,
        test: 'unit retries',
        target: 'AGENTS.md#retries',
        kind: 'fact',
        verified: true,
        examples: [],
      })}\n`,
      'tmp/skill-units/f1.json': `${JSON.stringify({
        skillunit: 3,
        status: 'passed',
        kind: 'file',
        id: 'api-ref',
        file: 'tests/t.test.ts',
        line: 10,
        test: 'file api-ref',
        skillFile: 'references/api.md',
        title: 'API',
        description: 'Current API.',
      })}\n`,
    });
    const orphanRes = runProof({
      skill: orphanDir,
      config: { units: join(orphanDir, 'tmp/skill-units'), cwd: orphanDir },
      write: true,
    });
    expect(orphanRes.result.files.filter((f) => f.state === 'extra').map((f) => f.file)).toEqual(['references/old-generated.md']);
    expect(orphanRes.result.files.map((f) => f.file)).not.toContain('MANUAL_NOTES.md');
  });

  it('rolls back earlier written files when a subsequent write in the batch fails with an I/O error', () => {
    const dir = workspace({
      'a.md': '## Retries\n\nDefault: 1.\n',
      'readonly.md': '## Timeout\n\nTimeout: 5s.\n',
      'tests/t.test.ts': '',
      'tmp/skill-units/u1.json': `${JSON.stringify({
        skillunit: 3,
        status: 'passed',
        id: 'update-a',
        file: 'tests/t.test.ts',
        line: 3,
        test: 'unit update-a',
        target: 'a.md#retries',
        kind: 'fact',
        sync: [{ kind: 'match', pattern: 'Default: \\d+\\.', replacement: 'Default: 9.' }],
        examples: [],
      })}\n`,
      'tmp/skill-units/u2.json': `${JSON.stringify({
        skillunit: 3,
        status: 'passed',
        id: 'update-ro',
        file: 'tests/t.test.ts',
        line: 9,
        test: 'unit update-ro',
        target: 'readonly.md#timeout',
        kind: 'fact',
        sync: [{ kind: 'match', pattern: 'Timeout: \\d+s\\.', replacement: 'Timeout: 30s.' }],
        examples: [],
      })}\n`,
    });
    chmodSync(join(dir, 'readonly.md'), 0o444);
    const res = runProof({
      skill: dir,
      config: { units: join(dir, 'tmp/skill-units'), cwd: dir },
      write: true,
    });
    // Only assert rollback when OS enforces 0o444 (non-root user).
    if (!res.result.ok) {
      expect(res.result.problems.some((p) => p.message.includes('failed to write `readonly.md`') && p.message.includes('restored 1 earlier file'))).toBe(true);
      expect(readFileSync(join(dir, 'a.md'), 'utf8')).toBe('## Retries\n\nDefault: 1.\n');
    }
    chmodSync(join(dir, 'readonly.md'), 0o644);
  });
});
