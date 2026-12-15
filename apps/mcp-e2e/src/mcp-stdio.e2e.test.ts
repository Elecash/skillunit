import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { afterEach, describe, expect, it } from 'vitest';
import { inspectMcp } from '../../../packages/skillunit/dist/inspect-mcp.js';
import {
  CWD_REFUSALS,
  IGNORED_REASON,
  PROMPT_NAME,
  ROOT_SOURCES,
  TOOL_NAMES,
  noCheckoutMessage,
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
function fixtureRepo(extra: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'skillunit-mcp-e2e-'));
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
    writeFileSync(join(fixture, 'skillunit.yaml'), ['skill: ./skills/demo', 'proof:', '  run: "node --test test/default-retries.skill.test.mjs"'].join('\n') + '\n');

    execFileSync(process.execPath, [SKILLUNIT_CLI, 'proof', '--write'], { cwd: fixture, encoding: 'utf8' });
    const updated = readFileSync(join(fixture, 'skills/demo/SKILL.md'), 'utf8');
    expect(updated).toContain('Default retries: 3.');
    expect(updated).not.toContain('Default retries: 5.');
    execFileSync(process.execPath, [SKILLUNIT_CLI, 'proof'], { cwd: fixture, encoding: 'utf8' });
  });
});

/**
 * A client of the built server started the way a host with no workspace starts it: no `--root`,
 * no SKILLUNIT_MCP_ROOTS, in `cwd`, with `home` as HOME. Every file system call and process of the
 * server is recorded; `accesses()` reads them once the server has exited.
 */
async function startedIn(cwd: string, home: string) {
  const log = join(mkdtempSync(join(tmpdir(), 'skillunit-mcp-trace-')), 'trace.json');
  tempDirs.push(dirname(log));
  const env: Record<string, string> = { ...(process.env as Record<string, string>), HOME: home, SKILLUNIT_TRACE_LOG: log };
  delete env.SKILLUNIT_MCP_ROOTS;
  const transport = new StdioClientTransport({ command: process.execPath, args: ['--import', TRACE_READS, MCP_BIN], cwd, env, stderr: 'pipe' });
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
  it('reads the Git repository it starts in, and refuses a root outside it', async () => {
    const repo = realpathSync(fixtureRepo());
    const { client } = await startedIn(repo, emptyDir('skillunit-mcp-home-'));
    clients.push(client);
    const { data, text } = await call<StartResult>(client, TOOL_NAMES.start, { hints: false });
    expect(data).toMatchObject({ root: repo, rootSource: 'cwd' });
    expect(data.skills.map((s) => s.path)).toEqual(['skills/widget/SKILL.md']);
    expect(text).toContain(ROOT_SOURCES.cwd);
    const outside = await call(client, TOOL_NAMES.check, { root: emptyDir('skillunit-mcp-outside-'), findings });
    expect(outside.isError).toBe(true);
    expect(outside.text).toContain('outside the allowed workspace roots');
  });

  const probe = (a: Access) => a.args?.slice(-2).join(' ') === '--is-inside-work-tree --show-toplevel';
  const cases: Array<[string, () => { cwd: string; home: string; why: string }]> = [
    [
      'a folder outside any repository',
      () => {
        const cwd = emptyDir('skillunit-mcp-private-');
        mkdirSync(join(cwd, 'skills/notes'), { recursive: true });
        writeFileSync(join(cwd, 'skills/notes/SKILL.md'), '---\nname: notes\ndescription: Private.\n---\n\nPrivate.\n');
        return { cwd, home: emptyDir('skillunit-mcp-home-'), why: CWD_REFUSALS.notRepo };
      },
    ],
    [
      'the home folder, a repository here',
      () => {
        const home = realpathSync(fixtureRepo());
        return { cwd: home, home, why: CWD_REFUSALS.home };
      },
    ],
    ['the root of the file system', () => ({ cwd: '/', home: emptyDir('skillunit-mcp-home-'), why: CWD_REFUSALS.fsRoot })],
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
        [TOOL_NAMES.start, { root: cwd }],
      ] as const) {
        const result = await call(client, tool, args);
        expect(result.isError, tool).toBe(true);
        expect(result.text, tool).toBe(`Error: ${noCheckoutMessage(cwd, why)}`);
      }
      const seen = await accesses();
      expect(seen.some(probe) || why !== CWD_REFUSALS.notRepo).toBe(true);
      // The server loads its own code from the workspace and Node's folder, which for `/` are inside the folder.
      const ownCode = [WORKSPACE_ROOT, dirname(process.execPath)].map((d) => d.toLowerCase());
      const theirs = seen.filter((a) => a.args || !ownCode.some((d) => !relative(d, a.path.toLowerCase()).startsWith('..')));
      expect(readsOf(theirs, cwd, probe)).toEqual([]);
      expect(readsOf(theirs, home, probe)).toEqual([]);
    });
  }
});
