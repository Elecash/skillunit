import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { auditRepository } from './auditor.js';
import { formatTerminalReport } from './format.js';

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

describe('scan — Phase 1A smallest useful checks (CLI + non-CLI)', () => {
  it('detects missing required CLI flags (citty & Commander) and clears after correction', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({ name: 'demo-cli', bin: { 'demo-cli': './bin.js' } }),
        'src/commands/deploy.ts': `
          import { program } from 'commander';
          program.command('deploy')
            .requiredOption('--env <name>', 'Target env')
            .requiredOption('--region <r>', 'Region')
            .option('--dry-run', 'Dry run');
        `,
        'SKILL.md': [
          '# demo-cli',
          '```bash',
          'demo-cli deploy --env prod',
          'demo-cli deploy --env prod --region us-east-1',
          '```',
        ].join('\n'),
      },
      (dir) => {
        const res = auditRepository({ root: dir });
        const req = res.findings.filter((f) => f.ruleId === 'cli/missing-required-flag');
        expect(req).toHaveLength(1);
        expect(req[0]!.status).toBe('confirmed');
        expect(req[0]!.docLocation.startLine).toBe(3);
        expect(req[0]!.explanation).toContain('--region');
        expect(req[0]!.sourceLocation?.path).toBe('src/commands/deploy.ts');

        // Apply minimal fix and assert warning clears
        writeFileSync(
          join(dir, 'SKILL.md'),
          ['# demo-cli', '```bash', 'demo-cli deploy --env prod --region us-east-1', '```'].join('\n'),
        );
        const fixed = auditRepository({ root: dir });
        expect(fixed.findings.filter((f) => f.status === 'confirmed')).toHaveLength(0);
      },
    );
  });

  it('checks imports against package.json exports and AST exports, plus return-shape mismatches', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({
          name: '@acme/router',
          exports: { '.': './dist/index.js', './match': './dist/match.js' },
        }),
        'src/match.ts': [
          'export interface RouteMatch { pattern: string; params: Record<string, string>; }',
          'export function parseRoute(p: string): RouteMatch | null { return null; }',
        ].join('\n'),
        'SKILL.md': [
          '# Router',
          '```ts',
          "import { parseRoute } from '@acme/router/nonexistent'",
          "import { parseRoute } from '@acme/router/match'",
          "const m = parseRoute('/a/1')",
          "// { path: '/a/1', pattern: '/a/:id', params: { id: '1' } }",
          '```',
        ].join('\n'),
      },
      (dir) => {
        const res = auditRepository({ root: dir });
        expect(res.findings.some((f) => f.ruleId === 'import/invalid-subpath' && f.status === 'confirmed')).toBe(true);
        const ret = res.findings.find((f) => f.ruleId === 'api/return-field-mismatch');
        expect(ret?.status).toBe('confirmed');
        expect(ret?.explanation).toContain('`path`');

        // Fix both and assert 0 confirmed findings
        writeFileSync(
          join(dir, 'SKILL.md'),
          [
            '# Router',
            '```ts',
            "import { parseRoute } from '@acme/router/match'",
            "const m = parseRoute('/a/1')",
            "// { pattern: '/a/:id', params: { id: '1' } }",
            '```',
          ].join('\n'),
        );
        const fixed = auditRepository({ root: dir });
        expect(fixed.findings.filter((f) => f.status === 'confirmed')).toHaveLength(0);
      },
    );
  });
});

describe('scan — npx package vs bin, MCP catalogs, links & safety limits', () => {
  it('flags npx unscoped bin when package is scoped, and clears when scoped', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({ name: '@org/grabber', bin: { grabber: './cli.js' } }),
        'skills/grabber/SKILL.md': '```bash\nnpx grabber https://example.com\n```',
      },
      (dir) => {
        const res = auditRepository({ root: dir });
        expect(res.findings.some((f) => f.ruleId === 'cli/npx-package-name' && f.status === 'confirmed')).toBe(true);

        writeFileSync(
          join(dir, 'skills/grabber/SKILL.md'),
          '```bash\nnpx @org/grabber https://example.com\n```',
        );
        expect(auditRepository({ root: dir }).counts.confirmed).toBe(0);
      },
    );
  });

  it('compares whole MCP catalogs statically and marks dynamic registrations as unknown', () => {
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

        // Dynamic tool registration -> status must degrade to 'unknown'
        writeFileSync(
          join(dir, 'src/mcp/tools.ts'),
          "const names = ['data_list']; for (const n of names) server.tool(n, {});\nserver.tool('data_list', {}); server.tool('data_stats', {});",
        );
        const dyn = auditRepository({ root: dir });
        expect(dyn.findings.find((f) => f.ruleId === 'mcp/catalog-omission')?.status).toBe('unknown');
      },
    );
  });

  it('enforces link cycles, path escape, symlink skipping, and size limits cleanly', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({ name: 'limits-demo' }),
        'SKILL.md': [
          '[Ref A](./a.md)',
          '[Escape](../../etc/passwd.md)',
          '[Missing](./does-not-exist.md)',
        ].join('\n'),
        'a.md': '[Back to skill](./SKILL.md)\n[Big](./big.md)',
        'big.md': 'x'.repeat(2048),
      },
      (dir) => {
        // Create symlink inside repo pointing to a.md — reader must skip it
        try {
          symlinkSync(join(dir, 'a.md'), join(dir, 'sym.md'));
        } catch {
          // ignore if OS disallows symlink
        }
        const res = auditRepository({
          root: dir,
          limits: { maxMarkdownBytes: 1024 },
        });
        expect(res.coverage.markdownFilesAnalyzed).toEqual(['SKILL.md', 'a.md']);
        expect(res.coverage.skippedFiles.some((s) => s.path === 'big.md' && s.reason.includes('size limit'))).toBe(true);
        expect(res.findings.filter((f) => f.ruleId === 'doc/broken-local-link').length).toBeGreaterThanOrEqual(2);
      },
    );
  });
});

describe('scan — Phase 1.1 subpath re-exports, grouping, verified checks, MCP enums & batched git', () => {
  it('resolves cross-package exports subpaths and re-exports, clears valid imports, and flags a genuinely missing symbol', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({
          name: 'my-kit',
          exports: {
            '.': './dist/index.js',
            './render': './packages/cli/src/render/index.ts',
          },
        }),
        'packages/cli/package.json': JSON.stringify({ name: '@my-kit/cli', private: true }),
        'packages/cli/src/render/components.tsx':
          'export function Frame() { return null; }\nexport function Text() { return null; }\n',
        'packages/cli/src/render/component-set.tsx':
          'export function defineComponentSet() { return null; }\n',
        'packages/cli/src/render/index.ts': [
          "export { Frame, Text } from './components.tsx';",
          "export * from './component-set.tsx';",
        ].join('\n'),
        'SKILL.md': [
          '# Kit',
          '```tsx',
          "import { Frame, Text, defineComponentSet } from 'my-kit/render'",
          "import { DoesNotExist } from 'my-kit/render'",
          '```',
        ].join('\n'),
      },
      (dir) => {
        const res = auditRepository({ root: dir });
        const missing = res.findings.filter((f) => f.ruleId === 'import/missing-export');
        expect(missing).toHaveLength(1);
        expect(missing[0]!.evidence).toContain('DoesNotExist');
        expect(missing[0]!.status).toBe('potential');
        // Valid symbols must be verified, NOT flagged
        expect(res.counts.verified).toBeGreaterThanOrEqual(1);
        expect(res.verifiedChecks.some((v) => v.ruleId === 'import/verified' && v.explanation.includes('Frame'))).toBe(true);
      },
    );
  });

  it('groups repeated occurrences in terminal output while keeping every location in JSON', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({ name: '@acme/fetcher', bin: { fetcher: './cli.js' } }),
        'SKILL.md': [
          '```bash',
          'npx fetcher https://a.example',
          'npx fetcher https://b.example',
          'npx fetcher https://c.example',
          '```',
        ].join('\n'),
      },
      (dir) => {
        const res = auditRepository({ root: dir });
        expect(res.findings.filter((f) => f.ruleId === 'cli/npx-package-name')).toHaveLength(3);
        const term = formatTerminalReport(res);
        expect(term).toContain('cli/npx-package-name (3 occurrences)');
        expect(term).toContain('1 distinct cause(s)');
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
        const res = auditRepository({ root: dir });
        const omissions = res.findings.filter((f) => f.ruleId === 'mcp/enum-omission');
        expect(omissions).toHaveLength(1);
        expect(omissions[0]!.docLocation.startLine).toBe(1);
        expect(omissions[0]!.explanation).toContain('`delta`');
        expect(omissions[0]!.explanation).toContain('`epsilon`');
      },
    );
  });

  it('batched git reader matches filesystem reader and isolates committed snapshot from working tree edits', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({ name: '@git/demo', bin: { demo: './cli.js' } }),
        'SKILL.md': '```bash\nnpx demo --help\n```\n',
      },
      (dir) => {
        execFileSync('git', ['init', '-q'], { cwd: dir });
        execFileSync('git', ['config', 'user.email', 'test@example.com'], { cwd: dir });
        execFileSync('git', ['config', 'user.name', 'Test'], { cwd: dir });
        execFileSync('git', ['add', '.'], { cwd: dir });
        execFileSync('git', ['commit', '-q', '-m', 'init'], { cwd: dir });
        const sha = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: dir, encoding: 'utf8' }).trim();

        const fsReport = auditRepository({ root: dir });
        // Modify working tree AFTER commit; git mode must ignore working tree changes!
        writeFileSync(join(dir, 'SKILL.md'), '```bash\nnpx @git/demo --help\n```\n', 'utf8');

        const gitReport = auditRepository({ root: dir, commit: sha });
        expect(gitReport.counts.confirmed).toBe(fsReport.counts.confirmed);
        expect(gitReport.counts.confirmed).toBe(1);
        expect(auditRepository({ root: dir }).counts.confirmed).toBe(0);
      },
    );
  });
});

describe('scan — Phase 1.3A/B link code-spans, Commander addOption/scopes, TS snippet checker & MCP invocations', () => {
  it('ignores Markdown link syntax inside inline code spans and fences while catching real broken links', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({ name: 'link-demo' }),
        'docs/real.md': '# Real doc\n',
        'SKILL.md': [
          '# Header',
          'Template: `[Prev](prev.md)` and `[text](url)` and `` `[nested](foo.md)` ``.',
          '```markdown',
          '[Fenced](fenced-missing.md)',
          '```',
          'Real valid link: [Real](./docs/real.md).',
          'Real broken link: [Broken](./docs/does-not-exist.md).',
        ].join('\n'),
      },
      (dir) => {
        const res = auditRepository({ root: dir });
        const broken = res.findings.filter((f) => f.ruleId === 'doc/broken-local-link');
        expect(broken).toHaveLength(1);
        expect(broken[0]!.docLocation.startLine).toBe(7);
        expect(broken[0]!.evidence).toContain('./docs/does-not-exist.md');
        expect(res.summaryByCategory.linksAndPaths.verified).toBe(1);
        expect(res.summaryByCategory.linksAndPaths.confirmed).toBe(1);
      },
    );
  });

  it('handles Commander .addOption(new Option(...)), nested scopes, variadic positionals, dynamic options, and shell ellipses', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({ name: 'cmd-demo', bin: { 'cmd-demo': './cli.js' } }),
        'src/cli.ts': [
          "import { Command, Option } from 'commander';",
          'const program = new Command();',
          "const setup = program.command('setup')",
          "  .addOption(new Option('--target <t>', 'target').choices(['a', 'b']))",
          "  .addOption(new Option('--skip-agents', 'skip').hideHelp().default(false));",
          "program.command('status').option('--no-input', 'non-interactive').option('--json', 'json');",
          "const runtime = program.command('runtime');",
          "runtime.command('status').option('--json', 'json');",
          "program.command('check [paths...]').option('--json', 'json');",
          "const dynOpt = new Option('--dyn', 'dynamic');",
          "program.command('dyn').option('--known', 'k').addOption(dynOpt);",
        ].join('\n'),
        'SKILL.md': [
          '# CLI',
          '```bash',
          'cmd-demo setup --target a --skip-agents',
          'cmd-demo setup --target a ...other flags... --skip-agents',
          'cmd-demo status --json --no-input',
          'cmd-demo check ./a ./b --json',
          'cmd-demo dyn --known --maybe-dynamic',
          'cmd-demo setup --actually-bogus',
          '```',
        ].join('\n'),
      },
      (dir) => {
        const res = auditRepository({ root: dir });
        const confirmed = res.findings.filter((f) => f.status === 'confirmed');
        expect(confirmed).toHaveLength(1);
        expect(confirmed[0]!.ruleId).toBe('cli/unknown-flag');
        expect(confirmed[0]!.explanation).toContain('--actually-bogus');
        // Dynamic option command must degrade to `unknown`, never false `confirmed`
        const unk = res.findings.filter((f) => f.status === 'unknown' && f.ruleId === 'cli/unknown-flag');
        expect(unk).toHaveLength(1);
        expect(unk[0]!.explanation).toContain('--maybe-dynamic');
      },
    );
  });

  it('type-checks self-contained TS snippets in memory (catching args, options, literal unions, return fields) and abstains cleanly', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({
          name: '@acme/sdk',
          version: '2.0.0',
          exports: { '.': './src/index.ts' },
        }),
        'src/index.ts': [
          "export type FormatMode = 'compact' | 'pretty';",
          'export interface ConnectOptions { host: string; port?: number; mode?: FormatMode; }',
          'export interface ConnectionInfo { id: string; connected: boolean; }',
          'export function connect(opts: ConnectOptions, timeoutMs: number): ConnectionInfo {',
          "  return { id: opts.host, connected: true };",
          '}',
          'export function overloaded(a: string): string;',
          'export function overloaded(a: number): number;',
          'export function overloaded(a: string | number): string | number { return a; }',
        ].join('\n'),
        'SKILL.md': [
          '# SDK',
          'Valid example:',
          '```ts',
          "import { connect } from '@acme/sdk';",
          "const c = connect({ host: 'localhost', mode: 'pretty' }, 5000);",
          'console.log(c.id, c.connected);',
          '```',
          'Invalid examples:',
          '```ts',
          "import { connect } from '@acme/sdk';",
          "const c1 = connect({ host: 'localhost' });",
          "const c2 = connect({ host: 'localhost', bogusProp: true }, 1000);",
          "const c3 = connect({ host: 'localhost', mode: 'verbose' }, 1000);",
          'console.log(c3.nonExistentField);',
          '```',
          'Abstain on missing external dep:',
          '```ts',
          "import { connect } from '@acme/sdk';",
          "import { externalHelper } from 'third-party-uninstalled';",
          'connect(externalHelper());',
          '```',
          'Abstain on pseudocode ellipsis & truncated snippet:',
          '```ts',
          "import { connect } from '@acme/sdk';",
          'connect({ host: "a", ... }, 1000);',
          '```',
          '```ts',
          "import { connect } from '@acme/sdk';",
          'connect({ host: "a"',
          '```',
        ].join('\n'),
      },
      (dir) => {
        const res = auditRepository({ root: dir });
        const tsFindings = res.findings.filter((f) => f.ruleId.startsWith('ts/'));
        const ruleIds = tsFindings.map((f) => f.ruleId);
        expect(ruleIds).toContain('ts/invalid-argument-count');
        expect(ruleIds).toContain('ts/unknown-option-property');
        expect(ruleIds).toContain('ts/invalid-literal-union');
        expect(ruleIds).toContain('ts/missing-return-property');
        expect(tsFindings).toHaveLength(4);
        expect(res.verifiedChecks.some((v) => v.ruleId === 'ts/snippet-verified')).toBe(true);
        expect(res.summaryByCategory.byContractFamily.tsSnippets.confirmed).toBe(4);
        expect(res.summaryByCategory.byContractFamily.tsSnippets.verified).toBe(1);
      },
    );
  });

  it('validates concrete MCP tool invocations against static schemas separately from catalog/enum omissions', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({ name: '@acme/mcp' }),
        'src/mcp/tools.ts': [
          "const MODES = { fast: 1, safe: 2, strict: 3, audit: 4 };",
          'export const RUN_TOOL = {',
          "  name: 'run_check',",
          "  description: 'Run check',",
          '  inputSchema: {',
          "    type: 'object',",
          '    properties: {',
          "      target: { type: 'string' },",
          "      mode: { type: 'string', enum: Object.keys(MODES) },",
          '    },',
          "    required: ['target'],",
          '  },',
          '};',
        ].join('\n'),
        'SKILL.md': [
          '# MCP',
          '- `run_check({ mode })` — examples such as `fast`, `safe`.',
          '- Valid call: `run_check({ target: "a.json", mode: "strict" })`.',
          '- Bad enum: `run_check({ target: "a.json", mode: "turbo" })`.',
          '- Missing required: `run_check({ mode: "fast" })`.',
          '- Unknown arg: `run_check({ target: "a.json", bogus: true })`.',
        ].join('\n'),
      },
      (dir) => {
        const res = auditRepository({ root: dir });
        // Hedged partial list must NOT trigger mcp/enum-omission
        expect(res.findings.filter((f) => f.ruleId === 'mcp/enum-omission')).toHaveLength(0);
        const inv = res.findings.filter((f) => f.ruleId === 'mcp/invalid-invocation');
        expect(inv).toHaveLength(3);
        expect(res.verifiedChecks.some((v) => v.ruleId === 'mcp/invocation-verified')).toBe(true);
      },
    );
  });

  it('explicitly reports zero contract checks on workflow-only quiet repositories', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({ name: 'workflow-only' }),
        'docs/guide.md': '# Guide\n',
        'SKILL.md': 'Always write tests first. See [Guide](./docs/guide.md).\n',
      },
      (dir) => {
        const res = auditRepository({ root: dir });
        expect(res.summaryByCategory.contracts.verified).toBe(0);
        expect(res.summaryByCategory.linksAndPaths.verified).toBe(1);
        const term = formatTerminalReport(res);
        expect(term).toContain('0 API/CLI/MCP contract checks matched local source facts');
      },
    );
  });
});

describe('scan — Phase 1.4.1 per-server MCP scoping, FP fixes & claim accounting', () => {
  it('scopes exhaustive MCP catalogs to the owning server (ignoring sibling servers), clears when corrected, abstains on partial lists, and flags multi-server ambiguity', () => {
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

    // 1. Exhaustive claim missing 2 of Alpha's 5 tools (must NOT include Beta's 3 tools!)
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
        expect(omissions[0]!.explanation).toContain('alpha_delete');
        expect(omissions[0]!.explanation).not.toContain('beta_run');
      },
    );

    // 2. Corrected 5-tool catalog clears cleanly
    withTempRepo(
      {
        ...serverFiles,
        'SKILL.md': [
          '---',
          'name: alpha-tools',
          'description: Complete reference for all 5 alpha-api MCP tools.',
          '---',
          '## 1. `alpha_search`',
          '## 2. `alpha_get`',
          '## 3. `alpha_list`',
          '## 4. `alpha_create`',
          '## 5. `alpha_delete`',
        ].join('\n'),
      },
      (dir) => {
        const res = auditRepository({ root: dir });
        expect(res.findings.filter((f) => f.ruleId === 'mcp/catalog-omission')).toHaveLength(0);
        expect(res.verifiedChecks.some((v) => v.ruleId === 'mcp/catalog-verified')).toBe(true);
      },
    );

    // 3. Deliberately partial list (no completeness claim) produces 0 false alarms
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
        const res = auditRepository({ root: dir });
        expect(res.findings.filter((f) => f.ruleId === 'mcp/catalog-omission')).toHaveLength(0);
        expect(res.claimAccounting?.omissions.byReason['skipped-partial-mcp-list']).toBe(1);
      },
    );

    // 4. Multi-server fixture with overlapping names flags ambiguity as unknown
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
        const res = auditRepository({ root: dir });
        const amb = res.findings.find((f) => f.ruleId === 'mcp/catalog-omission');
        expect(amb?.status).toBe('unknown');
        expect(amb?.scope?.ambiguityReason).toBeTruthy();
        expect(amb?.scope?.alternatives?.length).toBe(2);
      },
    );
  });

  it('eliminates migration-table, JS-vs-dts, scoped-plugin-table, CLI-synopsis-pipe, and root-site-route false alarms while keeping real errors', () => {
    withTempRepo(
      {
        'package.json': JSON.stringify({
          name: '@demo/core',
          version: '3.0.0',
          exports: { '.': './index.js', './extra': './extra.js' },
          types: './index.d.ts',
          bin: { 'demo-tool': './cli.js' },
        }),
        'index.d.ts': 'export function stream(el: unknown, opts?: { scale?: number; fps?: number }): void;\n',
        'index.js': '/** @param {object} [opts] @param {number} [opts.fps] */\nexport function stream(el, opts = {}) { const { fps, ...rest } = opts; return rest.scale; }\n',
        'extra.js': 'export const extra = 1;\n',
        'cli.js': [
          "import { program } from 'commander';",
          "program.command('setup').option('-y, --yes', 'yes').option('-a, --agent <a...>', 'a').option('-s, --scope <s...>', 's');",
        ].join('\n'),
        'packages/plug-a/package.json': JSON.stringify({ name: '@demo/plug-a', exports: { '.': './index.js' } }),
        'packages/plug-a/index.js': 'export const a = 1;\n',
        'packages/plug-b/package.json': JSON.stringify({ name: '@demo/plug-b', exports: { '.': './index.js' } }),
        'packages/plug-b/index.js': 'export const b = 1;\n',
        'packages/plug-c/package.json': JSON.stringify({ name: '@demo/plug-c', exports: { '.': './index.js' } }),
        'packages/plug-c/index.js': 'export const c = 1;\n',
        'packages/plug-d/package.json': JSON.stringify({ name: '@demo/plug-d', exports: { '.': './index.js', './sub': './sub.js' } }),
        'packages/plug-d/index.js': 'export const d = 1;\n',
        'packages/plug-d/sub.js': 'export const sub = 1;\n',
        'SKILL.md': [
          '# Demo',
          '',
          '### Migration from v2',
          '| Old | v3 |',
          '| --- | --- |',
          "| `import x from '@demo/core/removed-v2'` | `import { stream } from '@demo/core'` |",
          '',
          '## Plugins',
          '| Package | Import |',
          '| --- | --- |',
          "| `@demo/plug-a` | `import { a } from '@demo/plug-a'` |",
          "| `@demo/plug-b` | `import { b } from '@demo/plug-b'` |",
          "| `@demo/plug-c` | `import { c } from '@demo/plug-c'` |",
          "| `@demo/plug-d` | `import { sub } from '@demo/plug-d/sub'` |",
          '',
          '```ts',
          "import { stream } from '@demo/core';",
          'stream({}, { scale: 2, fps: 30 });',
          '```',
          '',
          '```bash',
          'demo-tool setup [-a cursor,claude-code] [-s global|project]',
          '```',
          '',
          'Docs site route: [Columns](/docs/columns/runtime/) and broken local file: [Missing](./MISSING.md).',
        ].join('\n'),
      },
      (dir) => {
        const res = auditRepository({ root: dir });
        // Zero false contract alarms across all 4 idioms!
        expect(res.summaryByCategory.contracts.confirmed).toBe(0);
        expect(res.summaryByCategory.contracts.potential).toBe(0);
        // Root site route skipped; real broken relative `./MISSING.md` still caught!
        const brokenLinks = res.findings.filter((f) => f.ruleId === 'doc/broken-local-link');
        expect(brokenLinks).toHaveLength(1);
        expect(brokenLinks[0]!.evidence).toContain('./MISSING.md');
        // Omissions explicitly accounted for!
        expect(res.claimAccounting?.omissions.byReason['skipped-migration-old-column']).toBe(1);
        expect(res.claimAccounting?.omissions.byReason['skipped-cli-synopsis']).toBe(1);
        expect(res.claimAccounting?.omissions.byReason['skipped-root-site-route']).toBe(1);
        expect(res.claimAccounting?.verificationDepth.tsCompilation).toBe(1);
      },
    );
  });
});
