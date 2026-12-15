// A synthetic checkout made in a temporary folder, and a client connected to the server in-process.
// Every test builds its own; nothing reads a real project.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { createAuditMcpServer } from '../server.js';

const folders: string[] = [];
export const cleanUp = () => folders.splice(0).forEach((d) => rmSync(d, { recursive: true, force: true }));

/** The files of the fixture: a skill with a reference file, and the code it describes. */
export const FIXTURE_FILES: Record<string, string> = {
  'package.json': `${JSON.stringify({ name: 'acme-widget', version: '2.0.0', type: 'module', exports: { '.': './src/index.ts' } }, null, 2)}\n`,
  'src/index.ts': [
    'export interface WidgetOptions { mode: "fast" | "safe"; retries?: number }',
    'export function createWidget(options: WidgetOptions) {',
    '  return { id: "w-1", mode: options.mode };',
    '}',
    'export const DEFAULT_RETRIES = 3;',
    'export const DEFAULT_TIMEOUT_MS = 30000;',
    '',
  ].join('\n'),
  'skills/widget/SKILL.md': [
    '---',
    'name: widget',
    'description: Build widgets with acme-widget.',
    '---',
    '',
    '# Widget',
    '',
    '```ts',
    "import { createWidget, removedHelper } from 'acme-widget';",
    '```',
    '',
    'Default retries: 5.',
    'Requests time out after',
    '60 seconds.',
    'Widgets reconnect after 5 seconds.',
    '',
    'See [the API](references/api.md).',
    '',
  ].join('\n'),
  'skills/widget/references/api.md': [
    '# API',
    '',
    '`createWidget(options)` takes `mode`: `fast` or `safe`.',
    'It returns the widget.',
    '',
  ].join('\n'),
  '.env': 'API_SECRET=do-not-read\n',
};

/**
 * A new temporary folder, by its real path. The server answers with real paths, and on macOS
 * the temporary directory is a link (`/var` to `/private/var`).
 */
function tempFolder(prefix: string): string {
  return realpathSync(mkdtempSync(join(tmpdir(), prefix)));
}

/** A Git checkout of `FIXTURE_FILES` (`.env` stays untracked), plus `extra` files. */
export function fixture(extra: Record<string, string> = {}): string {
  const root = tempFolder('skillunit-mcp-fixture-');
  folders.push(root);
  for (const [file, text] of Object.entries({ ...FIXTURE_FILES, ...extra })) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, env, stdio: 'ignore' });
  git('init', '-q');
  git('config', 'user.email', 'fixture@example.com');
  git('config', 'user.name', 'Fixture');
  git('add', '--', ...Object.keys({ ...FIXTURE_FILES, ...extra }).filter((f) => f !== '.env'));
  git('commit', '-q', '-m', 'fixture');
  return root;
}

/** A folder outside every fixture, for paths the server must refuse. */
export function outsideFolder(): string {
  const dir = tempFolder('skillunit-mcp-outside-');
  folders.push(dir);
  writeFileSync(join(dir, 'SKILL.md'), '# Outside\n');
  return dir;
}

/** A digest of every file under `dir` but `.git`, to show the server wrote nothing. */
export function treeHash(dir: string): string {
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
  const hash = createHash('sha256');
  for (const f of files.sort()) hash.update(`${relative(dir, f)}\0${readFileSync(f, 'utf8')}\0`);
  return hash.digest('hex');
}

/** A client connected in-process to a new server that allows `roots`. */
export async function connect(...roots: string[]): Promise<Client> {
  const { server } = createAuditMcpServer({ allowedRoots: roots });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 'fixture-client', version: '1.0.0' });
  await client.connect(b);
  return client;
}

/** A finding the fixture's code contradicts: the default retries. */
export const retries = (more: Record<string, unknown> = {}) => ({
  id: 'default-retries',
  kind: 'contradiction',
  title: 'Default retries',
  explanation: 'The skill says 5; the code sets 3.',
  doc: 'skills/widget/SKILL.md:12',
  docQuote: 'Default retries: 5.',
  source: 'src/index.ts:5',
  sourceQuote: 'DEFAULT_RETRIES = 3',
  fix: { replacement: 'Default retries: 3.' },
  ...more,
});

/** A finding over two lines, with a quote that crosses the line break: the timeout. */
export const timeout = (more: Record<string, unknown> = {}) => ({
  id: 'request-timeout',
  kind: 'contradiction',
  title: 'Request timeout',
  explanation: 'The skill says 60 seconds; the code sets 30000 ms.',
  doc: 'skills/widget/SKILL.md:13-14',
  docQuote: 'time out after 60 seconds',
  source: 'src/index.ts:6',
  sourceQuote: 'DEFAULT_TIMEOUT_MS = 30000',
  fix: { replacement: 'Requests time out after 30 seconds.' },
  ...more,
});

/** A claim only running the code can settle. */
export const reconnect = (more: Record<string, unknown> = {}) => ({
  id: 'reconnect-delay',
  kind: 'needs_runtime',
  title: 'Reconnect delay',
  explanation: 'The reconnect delay depends on the live socket.',
  doc: 'skills/widget/SKILL.md:15',
  docQuote: 'reconnect after 5 seconds',
  ...more,
});

/** The structured result of a tool call. */
export async function call<T = Record<string, unknown>>(client: Client, name: string, args: Record<string, unknown>) {
  const result = await client.callTool({ name, arguments: args });
  return { isError: Boolean(result.isError), text: (result.content as { text: string }[])[0]!.text, data: result.structuredContent as T };
}
