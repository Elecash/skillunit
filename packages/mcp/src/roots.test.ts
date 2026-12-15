// Which folders the server reads, through a real MCP client: one block per line of the rule.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TOOL_NAMES } from './review.js';
import { CWD_REFUSALS, NAME_A_CHECKOUT, NO_CHECKOUT, ROOT_SOURCES, WORK_TREE_PROBE, noCheckoutMessage, pathOfRootUri, type RootSource } from './roots.js';
import type { StartResult } from './start.js';
import { call, cleanUp, connectWith, emptyFolder, fixture, host, outsideFolder, retries } from './testing/fixture.js';
import { readsOf, traceAccess, type Access } from './testing/trace.js';

afterEach(() => {
  vi.unstubAllEnvs();
  cleanUp();
});

const uri = (dir: string) => pathToFileURL(dir).href;
const { start, check, review } = TOOL_NAMES;

/** The call of each tool, with `root` when given. */
const everyTool = (root?: string) =>
  [
    [start, { hints: false }],
    [check, { findings: [retries()] }],
    [review, { findings: [retries()] }],
  ].map(([name, args]) => [name, root ? { ...(args as object), root } : args] as [string, Record<string, unknown>]);

async function startsIn(client: Client, root?: string) {
  const { data, text, isError } = await call<StartResult>(client, start, root ? { root, hints: false } : { hints: false });
  expect(isError, text).toBe(false);
  return { root: data.root, source: data.rootSource, text };
}

async function refusesOutside(client: Client) {
  for (const [name, args] of everyTool(outsideFolder())) {
    const { isError, text } = await call(client, name, args);
    expect(isError, name).toBe(true);
    expect(text, name).toContain('outside the allowed workspace roots');
  }
}

/** What `run` returns, and every file system call and process it made. */
async function traced<T>(run: () => Promise<T>): Promise<[T, Access[]]> {
  const trace = traceAccess();
  try {
    const result = await run();
    return [result, trace.stop()];
  } catch (err) {
    trace.stop();
    throw err;
  }
}

const sourceIs = (source: RootSource, text: string) => expect(text).toContain(`Allowed folders: ${ROOT_SOURCES[source]}.`);

describe('1. folders named by the user', () => {
  it('win over the host and the working directory, and the host is not asked', async () => {
    const named = fixture();
    const fromHost = host(uri(fixture()));
    const client = await connectWith({ roots: [named], host: fromHost, cwd: fixture() });
    const at = await startsIn(client);
    expect(at).toMatchObject({ root: named, source: 'user' });
    sourceIs('user', at.text);
    expect(fromHost.asked).toBe(0);
  });

  it('are read whether or not they are a repository', async () => {
    const plain = fixture({}, { git: false });
    expect(await startsIn(await connectWith({ roots: [plain] }))).toMatchObject({ root: plain, source: 'user' });
  });

  it('are the only ones, even when none exists', async () => {
    const missing = join(emptyFolder(), 'missing');
    const fromHost = host(uri(fixture()));
    const { isError, text } = await call(await connectWith({ roots: [missing], host: fromHost, cwd: fixture() }), start, { hints: false });
    expect(isError).toBe(true);
    expect(text).toContain(missing);
    expect(fromHost.asked).toBe(0);
  });

  it('bound the `root` argument', async () => {
    const named = fixture();
    const client = await connectWith({ roots: [named], host: host(uri(fixture())), cwd: fixture() });
    await refusesOutside(client);
  });
});

describe("2. the host's roots", () => {
  it('are used when no folder is named, the first is the default, and the working directory is not', async () => {
    const [a, b, cwd] = [fixture(), fixture(), fixture()];
    const fromHost = host(uri(a), uri(b));
    const client = await connectWith({ host: fromHost, cwd });
    const at = await startsIn(client);
    expect(at).toMatchObject({ root: a, source: 'host' });
    sourceIs('host', at.text);
    expect(await startsIn(client, b)).toMatchObject({ root: b, source: 'host' });
    const { isError, text } = await call(client, start, { root: cwd, hints: false });
    expect(isError).toBe(true);
    expect(text).toContain('outside the allowed workspace roots');
  });

  it('are asked on every call, so a change of workspace is seen', async () => {
    const [a, b] = [fixture(), fixture()];
    const fromHost = host(uri(a));
    const client = await connectWith({ host: fromHost });
    expect((await startsIn(client)).root).toBe(a);
    fromHost.roots = [uri(b)];
    expect((await startsIn(client)).root).toBe(b);
    expect((await call(client, check, { findings: [retries()] })).isError).toBe(false);
    expect(fromHost.asked).toBe(3);
  });

  it('resolve a URI with a space and a non-ASCII letter', async () => {
    const dir = fixture({}, { prefix: 'skillunit mcp ñ-' });
    const href = uri(dir);
    expect(href).toContain('%20');
    expect(href).toContain('%C3%B1');
    const client = await connectWith({ host: host(href) });
    expect(await startsIn(client)).toMatchObject({ root: dir, source: 'host' });
    expect((await call<{ ok: boolean }>(client, check, { findings: [retries()] })).data.ok).toBe(true);
  });

  it('count only `file:` URIs', async () => {
    const dir = fixture();
    const client = await connectWith({ host: host('https://example.com/repo', 'vscode-remote://ssh-remote+box/repo', uri(dir)) });
    expect(await startsIn(client)).toMatchObject({ root: dir, source: 'host' });
    expect(pathOfRootUri('file://remote-host/share/repo')).toBeNull();
  });

  it('bound the `root` argument', async () => {
    await refusesOutside(await connectWith({ host: host(uri(fixture())), cwd: fixture() }));
  });

  it('fall through to the working directory when the host names none that counts', async () => {
    const cwd = fixture();
    for (const fromHost of [host(), host('https://example.com/repo')]) {
      expect(await startsIn(await connectWith({ host: fromHost, cwd }))).toMatchObject({ root: cwd, source: 'cwd' });
    }
  });
});

describe('3. the folder the server starts in', () => {
  it('is used when it is inside a Git repository', async () => {
    const cwd = fixture();
    const at = await startsIn(await connectWith({ cwd }));
    expect(at).toMatchObject({ root: cwd, source: 'cwd' });
    sourceIs('cwd', at.text);
    const sub = join(cwd, 'skills');
    expect(await startsIn(await connectWith({ cwd: sub }))).toMatchObject({ root: sub, source: 'cwd' });
  });

  it('bounds the `root` argument', async () => {
    await refusesOutside(await connectWith({ cwd: fixture() }));
  });
});

/** A folder full of what the server would read, in no repository. */
function privateFolder(): string {
  const dir = emptyFolder('skillunit-mcp-private-');
  mkdirSync(join(dir, 'skills/notes'), { recursive: true });
  writeFileSync(join(dir, 'skills/notes/SKILL.md'), '---\nname: notes\ndescription: Private.\n---\n\nPrivate.\n');
  writeFileSync(join(dir, 'diary.md'), 'Private.\n');
  return dir;
}

/** The one call line 3 makes in a folder before it allows it: asking Git whether it is a work tree. */
const isProbe = (a: Access) => a.args !== undefined && a.args[0] === 'git' && WORK_TREE_PROBE.every((arg, i) => a.args!.at(i - WORK_TREE_PROBE.length) === arg);

describe('4. nothing', () => {
  const cases: Array<[string, () => { cwd: string; home?: string; why: string; probe: boolean }]> = [
    ['a working directory outside any repository', () => ({ cwd: privateFolder(), why: CWD_REFUSALS.notRepo, probe: true })],
    [
      'the home folder, even a repository',
      () => {
        const home = fixture();
        return { cwd: home, home, why: CWD_REFUSALS.home, probe: false };
      },
    ],
    [
      'a folder of a repository whose top is the home folder',
      () => {
        const home = fixture();
        const cwd = join(home, 'skills');
        return { cwd, home, why: CWD_REFUSALS.repoAtHome, probe: true };
      },
    ],
    ['the root of the file system', () => ({ cwd: '/', why: CWD_REFUSALS.fsRoot, probe: false })],
  ];

  for (const [name, make] of cases) {
    it(`is read from ${name}: every tool answers so, with no file of the folder read`, async () => {
      const { cwd, home, why, probe } = make();
      const client = await connectWith({ cwd, home: home ?? emptyFolder(), host: host() });
      expect((await client.listTools()).tools).toHaveLength(Object.keys(TOOL_NAMES).length);
      const message = `Error: ${noCheckoutMessage(cwd, why)}`;
      for (const [tool, args] of [...everyTool(), ...everyTool(cwd), ...everyTool(join(cwd, 'skills'))]) {
        const [result, accesses] = await traced(() => call(client, tool, args));
        expect(result.isError, tool).toBe(true);
        expect(result.text, tool).toBe(message);
        expect(result.data, tool).toBeUndefined();
        expect(readsOf(accesses, cwd, isProbe), tool).toEqual([]);
        expect(accesses.filter(isProbe), tool).toHaveLength(probe ? 1 : 0);
        // The folder it started in is inside the home folder here; what it asked of that folder is checked above.
        if (home) expect(readsOf(accesses, home, isProbe).filter((a) => a.path !== cwd), tool).toEqual([]);
      }
    });
  }

  it('is read from a folder outside any repository when `GIT_DIR` in the environment names one', async () => {
    const cwd = privateFolder();
    vi.stubEnv('GIT_DIR', join(fixture(), '.git'));
    const client = await connectWith({ cwd, home: emptyFolder(), host: host() });
    const [result, accesses] = await traced(() => call(client, start, { hints: false }));
    expect(result.isError).toBe(true);
    expect(result.text).toBe(`Error: ${noCheckoutMessage(cwd, CWD_REFUSALS.notRepo)}`);
    expect(readsOf(accesses, cwd, isProbe)).toEqual([]);
  });

  it('says how to name a checkout', () => {
    expect(noCheckoutMessage('/x', CWD_REFUSALS.notRepo)).toMatch(new RegExp(`^${NO_CHECKOUT}: .* ${NAME_A_CHECKOUT.replace(/[.*+?^${}()|[\]\\`]/g, '\\$&')}$`));
  });

  it('would be caught by the trace: the same calls read an allowed folder', async () => {
    const cwd = fixture();
    const client = await connectWith({ cwd });
    const [, accesses] = await traced(async () => {
      await call(client, start, {});
      await call(client, check, { findings: [retries()] });
    });
    const reads = readsOf(accesses, cwd, isProbe);
    expect(reads.some((a) => a.fn === 'readdirSync')).toBe(true);
    expect(reads.some((a) => a.fn === 'readFileSync' && a.path.endsWith('SKILL.md'))).toBe(true);
    expect(reads.some((a) => a.args?.includes('ls-files'))).toBe(true);
  });
});
