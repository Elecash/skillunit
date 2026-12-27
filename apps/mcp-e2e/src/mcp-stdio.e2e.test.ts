import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, describe, expect, it } from 'vitest';
import { inspectMcp } from '../../../packages/skillunit/dist/inspect-mcp.js';
import {
  IGNORED_REASON,
  PROMPT_NAME,
  REPOSITORY_REFUSALS,
  ROOT_SOURCES,
  TOOL_NAMES,
  buildHandoffMessage,
  nameTheRepositoryMessage,
  noCheckoutMessage,
  rootRefusedMessage,
  type AuditReview,
  type StartResult,
} from '../../../packages/mcp/dist/index.js';
import { readsOf, type Access } from '../../../packages/mcp/src/testing/trace.js';

const WORKSPACE_ROOT = resolve(process.cwd(), '../..');
const MCP_BIN = resolve(WORKSPACE_ROOT, 'packages/mcp/bin/skillunit-mcp.js');
const SKILLUNIT_CLI = resolve(WORKSPACE_ROOT, 'packages/skillunit/dist/cli.js');
const MCP_PKG_DIR = resolve(WORKSPACE_ROOT, 'packages/mcp');
const TRACE_READS = resolve(process.cwd(), 'src/trace-reads.mjs');

const tempDirs: string[] = [];
const clients: Client[] = [];

afterEach(async () => {
  for (const c of clients.splice(0)) await c.close();
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function hashTree(dir: string): string {
  const files: string[] = [];
  const walk = (d: string) => {
    for (const entry of readdirSync(d)) {
      if (entry === '.git') continue;
      const full = join(d, entry);
      if (statSync(full).isDirectory()) walk(full);
      else files.push(full);
    }
  };
  walk(dir);
  const h = createHash('sha256');
  for (const f of files.sort()) h.update(`${relative(dir, f)}\0${readFileSync(f, 'utf8')}\0`);
  return h.digest('hex');
}

/** A synthetic Git checkout: a skill that says 5 retries and 60 seconds, code that says 3 and 30000 ms. */
function fixtureRepo(extra: Record<string, string> = {}, parent = tmpdir()): string {
  const dir = mkdtempSync(join(parent, 'skillunit-mcp-e2e-'));
  tempDirs.push(dir);
  const files: Record<string, string> = {
    'package.json': JSON.stringify({ name: 'acme-widget', version: '2.0.0', type: 'module', exports: { '.': './src/index.ts' } }, null, 2),
    'src/index.ts': ['export function createWidget() {', '  return { id: "w-1" };', '}', 'export const DEFAULT_RETRIES = 3;', 'export const DEFAULT_TIMEOUT_MS = 30000;', ''].join('\n'),
    'skills/widget/SKILL.md': ['---', 'name: widget', 'description: Build widgets.', '---', '', '# Widget', '', 'Default retries: 5.', 'Requests time out after 60 seconds.', 'Widgets reconnect after 5 seconds.', ''].join('\n'),
    ...extra,
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  for (const args of [['init', '-q'], ['add', '.'], ['-c', 'user.email=e2e@example.com', '-c', 'user.name=E2E', 'commit', '-q', '-m', 'fixture']]) {
    execFileSync('git', args, { cwd: dir, env, stdio: 'ignore' });
  }
  return dir;
}

const findings = [
  {
    id: 'default-retries',
    kind: 'contradiction',
    title: 'Default retries',
    explanation: 'The skill says 5; the code sets 3.',
    doc: 'skills/widget/SKILL.md:8',
    docQuote: 'Default retries: 5.',
    source: 'src/index.ts:4',
    sourceQuote: 'DEFAULT_RETRIES = 3',
    fix: { replacement: 'Default retries: 3.' },
  },
  {
    id: 'request-timeout',
    kind: 'contradiction',
    title: 'Request timeout',
    explanation: 'The skill says 60 seconds; the code sets 30000 ms.',
    doc: 'skills/widget/SKILL.md:9',
    docQuote: 'time out after 60 seconds',
    source: 'src/index.ts:5',
    sourceQuote: 'DEFAULT_TIMEOUT_MS = 30000',
    fix: { replacement: 'Requests time out after 30 seconds.' },
  },
  {
    id: 'reconnect-delay',
    kind: 'needs_runtime',
    title: 'Reconnect delay',
    explanation: 'Depends on the live socket.',
    doc: 'skills/widget/SKILL.md:10',
    docQuote: 'reconnect after 5 seconds',
  },
];

/** A client of a new process of the built server. */
async function serverProcess(root: string): Promise<Client> {
  const transport = new StdioClientTransport({ command: process.execPath, args: [MCP_BIN, '--root', root], stderr: 'pipe' });
  const client = new Client({ name: 'mcp-e2e', version: '1.0.0' });
  await client.connect(transport);
  clients.push(client);
  return client;
}

async function call<T>(client: Client, name: string, args: Record<string, unknown>) {
  const res = await client.callTool({ name, arguments: args });
  return { isError: Boolean(res.isError), data: res.structuredContent as T, text: (res.content as { text: string }[])[0]!.text };
}

type Checked = { ok: boolean; results: Array<{ id: string; ok: boolean; field?: string; current?: { text: string } }> };

describe('the built stdio server', () => {
  it('gives the same answers in two processes: start in A, check in B, review in both', async () => {
    const repo = fixtureRepo();
    const before = hashTree(repo);
    const a = await serverProcess(repo);
    const b = await serverProcess(repo);

    const start = await call<{ skills: { path: string }[]; commit: string }>(a, TOOL_NAMES.start, {});
    expect(start.data.skills.map((s) => s.path)).toEqual(['skills/widget/SKILL.md']);

    const checked = await call<Checked>(b, TOOL_NAMES.check, { findings });
    expect(checked.data.ok).toBe(true);

    const inA = await call<{ review: AuditReview }>(a, TOOL_NAMES.review, { findings, notChecked: ['The CLI.'] });
    const inB = await call<{ review: AuditReview }>(b, TOOL_NAMES.review, { findings, notChecked: ['The CLI.'] });
    expect(inA.isError).toBe(false);
    expect(inA.data.review.reviewId).toMatch(/^rev-/);
    expect(inB.data.review.reviewId).toBe(inA.data.review.reviewId);
    expect(inB.data.review).toEqual(inA.data.review);
    expect(hashTree(repo)).toBe(before);

    // A cited line changes: that finding is rejected with the new text, the others pass.
    const skill = join(repo, 'skills/widget/SKILL.md');
    writeFileSync(skill, readFileSync(skill, 'utf8').replace('60 seconds', '45 seconds'));
    const again = await call<Checked>(b, TOOL_NAMES.check, { findings });
    expect(again.data.results.map((r) => [r.id, r.ok])).toEqual([
      ['default-retries', true],
      ['request-timeout', false],
      ['reconnect-delay', true],
    ]);
    expect(again.data.results[1]).toMatchObject({ field: 'docQuote', current: { text: 'Requests time out after 45 seconds.' } });
  });

  it('RC1 #3: preserves exact MCP scope across separate stdio server processes, handoff recheck, and clean review', async () => {
    const repo = fixtureRepo({
      'SKILL.md': [
        '---',
        'name: root-skill',
        'description: Root skill.',
        '---',
        '',
        'Default retries: 5.',
        '',
        'See [API](api.md).',
        '',
      ].join('\n'),
      'api.md': [
        '# API',
        '',
        'Default retries: 5.',
        '',
        'See [Details](details.md).',
        '',
      ].join('\n'),
      'details.md': '# Details\n\nDefault retries: 5.\n',
    });
    rmSync(join(repo, 'skills'), { recursive: true, force: true });
    const before = hashTree(repo);

    // Server process A starts a scoped audit excluding api.md and details.md.
    const a = await serverProcess(repo);
    const start = await call<StartResult>(a, TOOL_NAMES.start, {
      paths: ['SKILL.md'],
      exclude: ['api.md', 'details.md'],
      hints: false,
    });
    expect(start.isError).toBe(false);
    expect(start.data.selection).toMatchObject({ files: ['SKILL.md'], exactScope: true });
    expect(start.data.passages.map((p) => p.path)).toEqual(['SKILL.md']);

    const scopeArgs = {
      auditedFiles: start.data.selection!.files,
      exactScope: start.data.selection!.exactScope,
    };

    // Server process B (completely fresh stdio process) checks and reviews with the forwarded scope.
    const b = await serverProcess(repo);
    const rejectedExcluded = await call<Checked>(b, TOOL_NAMES.check, {
      ...scopeArgs,
      findings: [
        {
          id: 'api-retries',
          kind: 'contradiction',
          title: 'API retries',
          explanation: 'api.md says 5; code says 3.',
          doc: 'api.md:3',
          docQuote: 'Default retries: 5.',
          source: 'src/index.ts:4',
          sourceQuote: 'DEFAULT_RETRIES = 3',
        },
      ],
    });
    expect(rejectedExcluded.data.ok).toBe(false);
    expect(rejectedExcluded.data.results[0]).toMatchObject({ ok: false, field: 'doc' });

    const clean = await call<{ review: AuditReview }>(b, TOOL_NAMES.review, {
      ...scopeArgs,
      findings: [],
    });
    expect(clean.isError).toBe(false);
    expect(clean.data.review.stats).toMatchObject({ auditedFiles: 1, staleFiles: 0, staleSharePct: 0 });
    expect(clean.data.review.passages!.map((p) => p.path)).toEqual(['SKILL.md']);
    expect(clean.text).not.toMatch(/(?<!references\/)api\.md/);
    expect(clean.text).not.toContain('details.md');

    const skillFinding = {
      id: 'skill-retries',
      kind: 'contradiction',
      severity: 'blocking',
      title: 'Skill retries',
      explanation: 'SKILL.md says 5; code says 3.',
      doc: 'SKILL.md:6',
      docQuote: 'Default retries: 5.',
      source: 'src/index.ts:4',
      sourceQuote: 'DEFAULT_RETRIES = 3',
      fix: { replacement: 'Default retries: 3.' },
    };
    const revA = await call<{ review: AuditReview }>(a, TOOL_NAMES.review, {
      ...scopeArgs,
      findings: [skillFinding],
    });
    const revB = await call<{ review: AuditReview }>(b, TOOL_NAMES.review, {
      ...scopeArgs,
      findings: [skillFinding],
    });
    expect(revA.isError).toBe(false);
    expect(revB.data.review.reviewId).toBe(revA.data.review.reviewId);
    expect(revB.data.review.stats).toMatchObject({ auditedFiles: 1, staleFiles: 1, staleSharePct: 100 });
    expect(revB.data.review.passages!.map((p) => p.path)).toEqual(['SKILL.md']);

    const handoff = buildHandoffMessage(revB.data.review, {
      acceptedIds: ['skill-retries'],
      skippedIds: [],
      protect: 'all',
      files: ['SKILL.md'],
    });
    const handoffArgs = JSON.parse(/```json\n([\s\S]*)\n```/.exec(handoff)![1]!);
    expect(handoffArgs.auditedFiles).toEqual(['SKILL.md']);
    expect(handoffArgs.exactScope).toBe(true);

    // Server process C (recheck after restart) accepts the handoff payload and still rejects api.md.
    const c = await serverProcess(repo);
    const recheck = await call<Checked>(c, TOOL_NAMES.check, handoffArgs);
    expect(recheck.data.ok).toBe(true);
    expect(hashTree(repo)).toBe(before);
  });

  it('lists exactly three tools and the prompt, and only the review has UI metadata', async () => {
    const client = await serverProcess(fixtureRepo());
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(Object.values(TOOL_NAMES).sort());
    for (const t of tools) {
      const hasUi = Boolean(t._meta && Object.keys(t._meta).some((k) => k === 'ui' || k.startsWith('ui/') || k.endsWith('/ui')));
      expect(hasUi, t.name).toBe(t.name === TOOL_NAMES.review);
    }
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual([PROMPT_NAME]);
    const prompt = await client.getPrompt({ name: PROMPT_NAME, arguments: {} });
    expect(JSON.stringify(prompt.messages)).toContain(TOOL_NAMES.start);
    const { resources } = await client.listResources();
    expect(resources).toHaveLength(1);
    const html = await client.readResource({ uri: resources[0]!.uri });
    expect((html.contents[0] as { text: string }).text).toContain('<div id="app">');
  });

  it('passes skillunit/inspect-mcp', async () => {
    const snapshot = await inspectMcp({ command: process.execPath, args: [MCP_BIN, '--root', fixtureRepo()] });
    expect(snapshot.serverInfo.name).toBe('skillunit-audit');
    expect(snapshot.tools.map((t) => t.name).sort()).toEqual(Object.values(TOOL_NAMES).sort());
    expect(snapshot.instructions).toContain(TOOL_NAMES.start);
  });

  it('packs with the bundled App and the bin (npm pack)', () => {
    const packDir = mkdtempSync(join(tmpdir(), 'skillunit-mcp-pack-'));
    tempDirs.push(packDir);
    const tgzName = execFileSync('npm', ['pack', '--pack-destination', packDir, '--cache', join(packDir, '.npm-cache'), '--silent'], { cwd: MCP_PKG_DIR, encoding: 'utf8' })
      .trim()
      .split('\n')
      .pop()!;
    const tgzPath = join(packDir, tgzName);
    expect(existsSync(tgzPath)).toBe(true);
    const listing = execFileSync('tar', ['-tzf', tgzPath], { encoding: 'utf8' }).trim().split('\n');
    for (const file of ['package/bin/skillunit-mcp.js', 'package/dist/cli.js', 'package/dist/index.js', 'package/dist/assets/audit-app.html', 'package/README.md']) {
      expect(listing).toContain(file);
    }
    expect(listing.some((f) => f.includes('/testing/') || f.endsWith('.test.js'))).toBe(false);
  });
});

describe('a skill folder git ignores', () => {
  it('is left out by the built server, and a finding on it is rejected', async () => {
    // `git add .` in the fixture skips the ignored folder, as a commit in the project would.
    const local = '.claude/skills/local/SKILL.md';
    const repo = fixtureRepo({ '.gitignore': '.claude/\n', [local]: ['---', 'name: local', 'description: Local notes.', '---', '', 'Default retries: 5.', ''].join('\n') });
    expect(execFileSync('git', ['ls-files', '--', local], { cwd: repo, encoding: 'utf8' })).toBe('');
    const client = await serverProcess(repo);
    const { data, text } = await call<StartResult>(client, TOOL_NAMES.start, { hints: false });
    expect(data.skills.map((s) => s.path)).toEqual(['skills/widget/SKILL.md']);
    expect(data.ignored).toEqual([local]);
    expect(text).toContain(IGNORED_REASON);
    const checked = await call<Checked>(client, TOOL_NAMES.check, { findings: [findings[0], { ...findings[0], id: 'local-retries', doc: `${local}:6` }] });
    expect(checked.data.results.map((r) => [r.ok, r.field])).toEqual([[true, undefined], [false, 'doc']]);
  });
});

describe('Fix & protect, as the handoff asks it', () => {
  it('protects a fixed passage with a SkillUnit target block in a disposable fixture', () => {
    const fixture = mkdtempSync(join(tmpdir(), 'skillunit-protect-fixture-'));
    tempDirs.push(fixture);
    mkdirSync(join(fixture, 'skills/demo'), { recursive: true });
    mkdirSync(join(fixture, 'src'), { recursive: true });
    mkdirSync(join(fixture, 'test'), { recursive: true });
    writeFileSync(join(fixture, 'package.json'), JSON.stringify({ name: 'disposable-protect-fixture', private: true, type: 'module' }, null, 2));
    writeFileSync(join(fixture, 'src/config.js'), 'export const DEFAULT_RETRIES = 3;\n');
    writeFileSync(
      join(fixture, 'skills/demo/SKILL.md'),
      ['---', 'name: demo', 'description: Disposable fixture skill.', '---', '', '# Demo', '', '<!-- skillunit:start default-retries -->', 'Default retries: 5.', '<!-- skillunit:end default-retries -->'].join('\n') + '\n',
    );
    const nodeTestImport = JSON.stringify(resolve(WORKSPACE_ROOT, 'packages/skillunit/dist/node-test.js'));
    writeFileSync(
      join(fixture, 'test/default-retries.skill.test.mjs'),
      [
        "import assert from 'node:assert/strict';",
        `import { unit } from ${nodeTestImport};`,
        "import { DEFAULT_RETRIES } from '../src/config.js';",
        '',
        "unit('default-retries', { target: 'SKILL.md', values: { retries: DEFAULT_RETRIES } }, (u) => {",
        '  assert.equal(typeof DEFAULT_RETRIES, "number");',
        '  u.value(`Default retries: ${DEFAULT_RETRIES}.`);',
        '});',
      ].join('\n') + '\n',
    );
    writeFileSync(join(fixture, 'skillunit.yaml'), ['skill: ./skills/demo', 'run: "node --test test/default-retries.skill.test.mjs"'].join('\n') + '\n');

    execFileSync(process.execPath, [SKILLUNIT_CLI, 'check', '--write'], { cwd: fixture, encoding: 'utf8' });
    const updated = readFileSync(join(fixture, 'skills/demo/SKILL.md'), 'utf8');
    expect(updated).toContain('Default retries: 3.');
    expect(updated).not.toContain('Default retries: 5.');
    execFileSync(process.execPath, [SKILLUNIT_CLI, 'check'], { cwd: fixture, encoding: 'utf8' });
  });

  it('recognizes a real passing heading-target u.syncMatch test on a second audit without recommending duplicate tests', async () => {
    const repo = fixtureRepo({
      'SKILL.md': ['---', 'name: demo', 'description: Demo skill.', '---', '', '## Default', '', 'Default retries: 3.', ''].join('\n'),
      'src/config.js': 'export const DEFAULT_RETRIES = 3;\n',
      'test/default.test.mjs': [
        "import { unit } from 'skillunit/node-test';",
        "import { DEFAULT_RETRIES } from '../src/config.js';",
        '',
        "unit('default-retries', { target: './SKILL.md#default' }, (u) => {",
        '  u.syncMatch(/Default retries: \\d+\\./, `Default retries: ${DEFAULT_RETRIES}.`);',
        '});',
        '',
      ].join('\n'),
    });
    // Remove fixture's default skills/widget so SKILL.md is the only skill, and symlink local skillunit.
    rmSync(join(repo, 'skills'), { recursive: true, force: true });
    mkdirSync(join(repo, 'node_modules'), { recursive: true });
    symlinkSync(resolve(WORKSPACE_ROOT, 'packages/skillunit'), join(repo, 'node_modules/skillunit'), 'dir');

    // 1. Real test passes initially.
    const pass1 = spawnSync(process.execPath, ['--test', 'test/default.test.mjs'], { cwd: repo, encoding: 'utf8' });
    expect(pass1.status, pass1.stdout + pass1.stderr).toBe(0);

    // 2. Changing source fails the real test.
    writeFileSync(join(repo, 'src/config.js'), 'export const DEFAULT_RETRIES = 5;\n');
    const fail = spawnSync(process.execPath, ['--test', 'test/default.test.mjs'], { cwd: repo, encoding: 'utf8' });
    expect(fail.status).not.toBe(0);

    // 3. Restoring source makes the test pass again.
    writeFileSync(join(repo, 'src/config.js'), 'export const DEFAULT_RETRIES = 3;\n');
    const pass2 = spawnSync(process.execPath, ['--test', 'test/default.test.mjs'], { cwd: repo, encoding: 'utf8' });
    expect(pass2.status, pass2.stdout + pass2.stderr).toBe(0);

    // 4. Fresh audit recognizes the declared heading target without overstating verification or suggesting duplication.
    const client = await serverProcess(repo);
    const start = await call<StartResult>(client, TOOL_NAMES.start, { hints: false });
    expect(start.data.passages).toEqual([
      expect.objectContaining({
        path: 'SKILL.md',
        total: 1,
        tied: 0,
        targeted: 1,
        untied: [],
      }),
    ]);

    const rev = await call<{ review: AuditReview }>(client, TOOL_NAMES.review, {
      findings: [],
      auditedFiles: ['SKILL.md'],
    });
    expect(rev.isError).toBe(false);
    expect(rev.data.review.passages![0]).toMatchObject({ path: 'SKILL.md', total: 1, tied: 0, targeted: 1, untied: [] });
    expect(rev.text).toContain('## Declared targets (not run)');
    expect(rev.text).toContain('test/default.test.mjs:4');
    expect(rev.text).not.toContain('## Protection unknown');
    expect(rev.text).not.toContain('Protect the rest of the skill files');
  });
});

/**
 * A client of the built server started the way a host with no workspace starts it: no `--root`,
 * no SKILLUNIT_MCP_ROOTS, in `cwd`, with `home` as HOME. Every file system call and process of the
 * server is recorded; `accesses()` reads them once the server has exited.
 */
async function startedIn(cwd: string, home: string, args: string[] = []) {
  const log = join(mkdtempSync(join(tmpdir(), 'skillunit-mcp-trace-')), 'trace.json');
  tempDirs.push(dirname(log));
  const env: Record<string, string> = { ...(process.env as Record<string, string>), HOME: home, SKILLUNIT_TRACE_LOG: log };
  delete env.SKILLUNIT_MCP_ROOTS;
  const transport = new StdioClientTransport({ command: process.execPath, args: ['--import', TRACE_READS, MCP_BIN, ...args], cwd, env, stderr: 'pipe' });
  const client = new Client({ name: 'mcp-e2e', version: '1.0.0' });
  await client.connect(transport);
  return {
    client,
    accesses: async (): Promise<Access[]> => {
      await client.close();
      for (let i = 0; i < 100 && !existsSync(log); i++) await new Promise((r) => setTimeout(r, 50));
      return JSON.parse(readFileSync(log, 'utf8')) as Access[];
    },
  };
}

function emptyDir(prefix: string): string {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  tempDirs.push(dir);
  return realpathSync(dir);
}

describe('the built server with no --root', () => {
  it('reads the Git repository it starts in, and refuses a root that is no repository', async () => {
    const repo = realpathSync(fixtureRepo());
    const { client } = await startedIn(repo, emptyDir('skillunit-mcp-home-'));
    clients.push(client);
    const { data, text } = await call<StartResult>(client, TOOL_NAMES.start, { hints: false });
    expect(data).toMatchObject({ root: repo, rootSource: 'cwd' });
    expect(data.skills.map((s) => s.path)).toEqual(['skills/widget/SKILL.md']);
    expect(text).toContain(ROOT_SOURCES.cwd);
    const plain = emptyDir('skillunit-mcp-outside-');
    const outside = await call(client, TOOL_NAMES.check, { root: plain, findings });
    expect(outside.isError).toBe(true);
    expect(outside.text).toBe(`Error: ${rootRefusedMessage(plain, REPOSITORY_REFUSALS.notRepo)}`);
  });

  const probe = (a: Access) => a.args?.slice(-2).join(' ') === '--is-inside-work-tree --show-toplevel';
  const cases: Array<[string, () => { cwd: string; home: string; why: string }]> = [
    [
      'a folder outside any repository',
      () => {
        const cwd = emptyDir('skillunit-mcp-private-');
        mkdirSync(join(cwd, 'skills/notes'), { recursive: true });
        writeFileSync(join(cwd, 'skills/notes/SKILL.md'), '---\nname: notes\ndescription: Private.\n---\n\nPrivate.\n');
        return { cwd, home: emptyDir('skillunit-mcp-home-'), why: REPOSITORY_REFUSALS.notRepo };
      },
    ],
    [
      'the home folder, a repository here',
      () => {
        const home = realpathSync(fixtureRepo());
        return { cwd: home, home, why: REPOSITORY_REFUSALS.home };
      },
    ],
    ['the root of the file system', () => ({ cwd: '/', home: emptyDir('skillunit-mcp-home-'), why: REPOSITORY_REFUSALS.fsRoot })],
  ];
  for (const [name, make] of cases) {
    it(`started in ${name}, lists its tools, answers every call with the error, and reads no file there`, async () => {
      const { cwd, home, why } = make();
      const { client, accesses } = await startedIn(cwd, home);
      const { tools } = await client.listTools();
      expect(tools.map((t) => t.name).sort()).toEqual(Object.values(TOOL_NAMES).sort());
      for (const [tool, args] of [
        [TOOL_NAMES.start, {}],
        [TOOL_NAMES.check, { findings }],
        [TOOL_NAMES.review, { findings }],
      ] as const) {
        const result = await call(client, tool, args);
        expect(result.isError, tool).toBe(true);
        expect(result.text, tool).toBe(`Error: ${noCheckoutMessage(cwd, why)}`);
      }
      // The same folder named by the agent is refused for the same reason.
      const named = await call(client, TOOL_NAMES.start, { root: cwd });
      expect(named.isError).toBe(true);
      expect(named.text).toBe(`Error: ${rootRefusedMessage(cwd, why)}`);
      const seen = await accesses();
      expect(seen.some(probe) || why !== REPOSITORY_REFUSALS.notRepo).toBe(true);
      const theirs = notOwnCode(seen);
      expect(readsOf(theirs, cwd, probe)).toEqual([]);
      expect(readsOf(theirs, home, probe)).toEqual([]);
    });
  }
});

/** The server's own code, which it loads from the workspace and Node's folder: inside `/`, and not a read of the user's folders. */
const notOwnCode = (seen: Access[]) => {
  const ownCode = [WORKSPACE_ROOT, dirname(process.execPath)].map((d) => d.toLowerCase());
  return seen.filter((a) => a.args || !ownCode.some((d) => !relative(d, a.path.toLowerCase()).startsWith('..')));
};

describe('the built server started in /, as a host with no workspace starts it', () => {
  const probe = (a: Access) => a.args?.slice(-2).join(' ') === '--is-inside-work-tree --show-toplevel';

  it('with no --root, reads the repository the agent names, and refuses the home folder with nothing read', async () => {
    const repo = realpathSync(fixtureRepo());
    const home = realpathSync(fixtureRepo());
    const { client, accesses } = await startedIn('/', home);
    const { data, text, isError } = await call<StartResult>(client, TOOL_NAMES.start, { root: repo, hints: false });
    expect(isError, text).toBe(false);
    expect(data).toMatchObject({ root: repo, rootSource: 'agent' });
    expect(text).toContain(ROOT_SOURCES.agent);
    expect((await call<Checked>(client, TOOL_NAMES.check, { root: repo, findings })).data.ok).toBe(true);
    const refused = await call(client, TOOL_NAMES.start, { root: home, hints: false });
    expect(refused.isError).toBe(true);
    expect(refused.text).toBe(`Error: ${rootRefusedMessage(home, REPOSITORY_REFUSALS.home)}`);
    expect(readsOf(notOwnCode(await accesses()), home, probe)).toEqual([]);
  });

  it('with --root naming a folder that holds two repositories and no root, asks, and reads nothing there', async () => {
    const parent = emptyDir('skillunit-mcp-projects-');
    fixtureRepo({}, parent);
    fixtureRepo({}, parent);
    const { client, accesses } = await startedIn('/', emptyDir('skillunit-mcp-home-'), ['--root', parent]);
    for (const [tool, args] of [
      [TOOL_NAMES.start, {}],
      [TOOL_NAMES.check, { findings }],
      [TOOL_NAMES.review, { findings }],
    ] as const) {
      const result = await call(client, tool, args);
      expect(result.isError, tool).toBe(true);
      expect(result.text, tool).toBe(`Error: ${nameTheRepositoryMessage([parent], REPOSITORY_REFUSALS.notRepo)}`);
    }
    const seen = await accesses();
    expect(seen.filter(probe)).toHaveLength(3);
    expect(readsOf(notOwnCode(seen), parent, probe)).toEqual([]);
  });
});
