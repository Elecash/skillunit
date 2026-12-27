import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditRepository } from './auditor.js';

function withTempRepo(files: Record<string, string>, fn: (dir: string) => void) {
  const dir = mkdtempSync(join(tmpdir(), 'skillunit-scan-'));
  try {
    for (const [rel, content] of Object.entries(files)) {
      const full = join(dir, rel);
      mkdirSync(join(full, '..'), { recursive: true });
      writeFileSync(full, content, 'utf8');
    }
    fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe('scan — import hint rules', () => {
  it('flags invalid package.json subpaths and clears after correction', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({
          name: '@acme/router',
          exports: { '.': './dist/index.js', './match': './dist/match.js' },
        }),
        'src/match.ts': 'export function parseRoute(p: string) { return p; }\n',
        'SKILL.md': [
          '# Router',
          '```ts',
          "import { parseRoute } from '@acme/router/nonexistent'",
          "import { parseRoute } from '@acme/router/match'",
          '```',
        ].join('\n'),
      },
      (dir) => {
        const res = auditRepository({ root: dir });
        const invalid = res.findings.filter((f) => f.ruleId === 'import/invalid-subpath');
        expect(invalid).toHaveLength(1);
        expect(invalid[0]!.status).toBe('confirmed');
        expect(invalid[0]!.docLocation.startLine).toBe(3);

        writeFileSync(join(dir, 'SKILL.md'), "# Router\n```ts\nimport { parseRoute } from '@acme/router/match'\n```\n");
        expect(auditRepository({ root: dir }).findings).toHaveLength(0);
      },
    );
  });

  it('resolves cross-package subpath re-exports, ignores migration old columns, and flags missing symbols', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({
          name: 'my-kit',
          exports: { '.': './dist/index.js', './render': './packages/cli/src/render/index.ts' },
        }),
        'packages/cli/package.json': JSON.stringify({ name: '@my-kit/cli', private: true }),
        'packages/cli/src/render/components.tsx': 'export function Frame() { return null; }\nexport function Text() { return null; }\n',
        'packages/cli/src/render/component-set.tsx': 'export function defineComponentSet() { return null; }\n',
        'packages/cli/src/render/index.ts': [
          "export { Frame, Text } from './components.tsx';",
          "export * from './component-set.tsx';",
        ].join('\n'),
        'SKILL.md': [
          '# Kit',
          '| Old | Current |',
          '| --- | --- |',
          "| `import { Legacy } from 'my-kit/removed'` | `import { Frame } from 'my-kit/render'` |",
          '```tsx',
          "import { Frame, Text, defineComponentSet } from 'my-kit/render'",
          "import { DoesNotExist } from 'my-kit/render'",
          '```',
        ].join('\n'),
      },
      (dir) => {
        const res = auditRepository({ root: dir });
        expect(res.findings.filter((f) => f.ruleId === 'import/invalid-subpath')).toHaveLength(0);
        const missing = res.findings.filter((f) => f.ruleId === 'import/missing-export');
        expect(missing).toHaveLength(1);
        expect(missing[0]!.evidence).toContain('DoesNotExist');
        expect(missing[0]!.status).toBe('potential');
      },
    );
  });
});

describe('scan — MCP catalog & enum hint rules', () => {
  it('compares prefix MCP catalogs statically and marks dynamic registrations as unknown', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({ name: 'mcp-demo' }),
        'src/mcp/tools.ts': [
          "server.tool('data_list', {});",
          "server.tool('data_get', {});",
          "server.tool('data_create', {});",
          "server.tool('data_delete', {});",
          "server.tool('data_stats', {});",
        ].join('\n'),
        'SKILL.md': '**Data** — `data_list`, `data_get`, `data_create`, `data_delete`.',
      },
      (dir) => {
        const res = auditRepository({ root: dir });
        const mcp = res.findings.find((f) => f.ruleId === 'mcp/catalog-omission');
        expect(mcp?.status).toBe('confirmed');
        expect(mcp?.explanation).toContain('`data_stats`');

        writeFileSync(
          join(dir, 'src/mcp/tools.ts'),
          "const names = ['data_list']; for (const n of names) server.tool(n, {});\nserver.tool('data_list', {}); server.tool('data_stats', {});",
        );
        expect(auditRepository({ root: dir }).findings.find((f) => f.ruleId === 'mcp/catalog-omission')?.status).toBe('unknown');
      },
    );
  });

  it('scopes exhaustive MCP heading catalogs to the owning server and flags ambiguity', () => {
    const serverFiles = {
      'package.json': JSON.stringify({ name: 'multi-mcp-demo', version: '1.0.0' }),
      'src/alpha-mcp.ts': [
        "const server = new McpServer({ name: 'alpha-api', version: '1.0.0' });",
        "server.tool('alpha_search', 'search', {}, async () => ({}));",
        "server.tool('alpha_get', 'get', {}, async () => ({}));",
        "server.tool('alpha_list', 'list', {}, async () => ({}));",
        "server.tool('alpha_create', 'create', {}, async () => ({}));",
        "server.tool('alpha_delete', 'delete', {}, async () => ({}));",
      ].join('\n'),
      'src/beta-mcp.ts': [
        "const beta = new McpServer({ name: 'beta-flows', version: '1.0.0' });",
        "beta.tool('beta_run', 'run', {}, async () => ({}));",
        "beta.tool('beta_plan', 'plan', {}, async () => ({}));",
        "beta.tool('beta_stop', 'stop', {}, async () => ({}));",
      ].join('\n'),
    };

    withTempRepo(
      {
        ...serverFiles,
        'SKILL.md': [
          '---',
          'name: alpha-tools',
          'description: Complete reference for all 3 alpha-api MCP tools.',
          '---',
          '## 1. `alpha_search`',
          '## 2. `alpha_get`',
          '## 3. `alpha_list`',
        ].join('\n'),
      },
      (dir) => {
        const res = auditRepository({ root: dir });
        expect(res.coverage.mcpToolsDiscovered).toBe(8);
        expect(res.coverage.mcpServersDiscovered).toHaveLength(2);
        const omissions = res.findings.filter((f) => f.ruleId === 'mcp/catalog-omission');
        expect(omissions).toHaveLength(1);
        expect(omissions[0]!.status).toBe('confirmed');
        expect(omissions[0]!.scope?.serverName).toBe('alpha-api');
        expect(omissions[0]!.explanation).toContain('alpha_create');
        expect(omissions[0]!.explanation).not.toContain('beta_run');
      },
    );

    // Partial list (no completeness claim) produces 0 findings
    withTempRepo(
      {
        ...serverFiles,
        'SKILL.md': [
          '---',
          'name: alpha-highlights',
          'description: Highlights of common alpha tools.',
          '---',
          '## 1. `alpha_search`',
          '## 2. `alpha_get`',
          '## 3. `alpha_list`',
        ].join('\n'),
      },
      (dir) => {
        expect(auditRepository({ root: dir }).findings).toHaveLength(0);
      },
    );

    // Overlapping servers -> status degrades to unknown
    withTempRepo(
      {
        'package.json': JSON.stringify({ name: 'overlap-mcp', version: '1.0.0' }),
        'src/server-one.ts': [
          "const s1 = new McpServer({ name: 'srv-one' });",
          "s1.tool('shared_read', 'r', {}, async () => ({}));",
          "s1.tool('shared_write', 'w', {}, async () => ({}));",
          "s1.tool('shared_list', 'l', {}, async () => ({}));",
          "s1.tool('only_one', 'o1', {}, async () => ({}));",
        ].join('\n'),
        'src/server-two.ts': [
          "const s2 = new McpServer({ name: 'srv-two' });",
          "s2.tool('shared_read', 'r', {}, async () => ({}));",
          "s2.tool('shared_write', 'w', {}, async () => ({}));",
          "s2.tool('shared_list', 'l', {}, async () => ({}));",
          "s2.tool('only_two', 'o2', {}, async () => ({}));",
        ].join('\n'),
        'SKILL.md': [
          '---',
          'name: shared-tools',
          'description: Complete reference for all 3 MCP tools.',
          '---',
          '## 1. `shared_read`',
          '## 2. `shared_write`',
          '## 3. `shared_list`',
        ].join('\n'),
      },
      (dir) => {
        const amb = auditRepository({ root: dir }).findings.find((f) => f.ruleId === 'mcp/catalog-omission');
        expect(amb?.status).toBe('unknown');
        expect(amb?.scope?.alternatives?.length).toBe(2);
      },
    );
  });

  it('checks static MCP tool input enum lists and respects hedging', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({ name: '@demo/mcp' }),
        'src/mcp/concept.ts': [
          'const TOPICS = { alpha: 1, beta: 2, gamma: 3, delta: 4, epsilon: 5 };',
          'export const GET_TOPIC_TOOL = {',
          "  name: 'get_topic',",
          "  description: 'Get topic guide',",
          '  inputSchema: { type: "object", properties: { topic: { type: "string", enum: Object.keys(TOPICS) } } },',
          '};',
        ].join('\n'),
        'SKILL.md': [
          '- `get_topic({ topic })` — guides for `alpha`, `beta`, `gamma`.',
          '- `get_topic({ topic })` — examples such as `alpha`, `beta`, `gamma`.',
        ].join('\n'),
      },
      (dir) => {
        const omissions = auditRepository({ root: dir }).findings.filter((f) => f.ruleId === 'mcp/enum-omission');
        expect(omissions).toHaveLength(1);
        expect(omissions[0]!.docLocation.startLine).toBe(1);
        expect(omissions[0]!.explanation).toContain('`delta`');
        expect(omissions[0]!.explanation).toContain('`epsilon`');
      },
    );
  });
});

describe('scan — safety limits & git reader', () => {
  it('enforces link cycles, path escape, symlink skipping, and size limits cleanly', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({ name: 'limits-demo' }),
        'SKILL.md': ['[Ref A](./a.md)', '[Escape](../../etc/passwd.md)'].join('\n'),
        'a.md': '[Back to skill](./SKILL.md)\n[Big](./big.md)',
        'big.md': 'x'.repeat(2048),
      },
      (dir) => {
        try {
          symlinkSync(join(dir, 'a.md'), join(dir, 'sym.md'));
        } catch {
          // ignore if OS disallows symlink
        }
        const res = auditRepository({ root: dir, limits: { maxMarkdownBytes: 1024 } });
        expect(res.coverage.markdownFilesAnalyzed).toEqual(['SKILL.md', 'a.md']);
        expect(res.coverage.skippedFiles.some((s) => s.path === 'big.md' && s.reason.includes('size limit'))).toBe(true);
      },
    );
  });

  it('batched git reader matches filesystem reader and isolates committed snapshot from working tree edits', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({ name: '@git/demo', exports: { '.': './src/index.ts' } }),
        'src/index.ts': 'export const ok = 1;\n',
        'SKILL.md': "```ts\nimport { ok } from '@git/demo/missing'\n```\n",
      },
      (dir) => {
        execFileSync('git', ['init', '-q'], { cwd: dir });
        execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
        execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
        execFileSync('git', ['add', '.'], { cwd: dir });
        execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
        const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();

        const fsReport = auditRepository({ root: dir });
        writeFileSync(join(dir, 'SKILL.md'), "```ts\nimport { ok } from '@git/demo'\n```\n", 'utf8');

        const gitReport = auditRepository({ root: dir, commit: sha });
        expect(gitReport.counts.confirmed).toBe(fsReport.counts.confirmed);
        expect(gitReport.counts.confirmed).toBe(1);
        expect(auditRepository({ root: dir }).counts.confirmed).toBe(0);
      },
    );
  });
});
