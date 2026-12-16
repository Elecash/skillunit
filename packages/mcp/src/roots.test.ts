// Which folder the server reads, through a real MCP client: one block per line of the rule.
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TOOL_NAMES } from './review.js';
import {
  CALL_WITH_ROOT,
  NO_CHECKOUT,
  REPOSITORY_REFUSALS,
  ROOT_SOURCES,
  USER_CAN_FIX,
  WORK_TREE_PROBE,
  nameTheRepositoryMessage,
  noCheckoutMessage,
  pathOfRootUri,
  rootRefusedMessage,
  type RootSource,
} from './roots.js';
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

/** Every tool answers `message` for `root`, with no result. */
async function answers(client: Client, message: string, root?: string) {
  for (const [name, args] of everyTool(root)) {
    const { isError, text, data } = await call(client, name, args);
    expect(isError, name).toBe(true);
    expect(text, name).toBe(`Error: ${message}`);
    expect(data, name).toBeUndefined();
  }
}

async function refusesOutside(client: Client, outside = outsideFolder()) {
  for (const [name, args] of everyTool(outside)) {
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

/** The one call the rule makes in a folder before it reads it as a repository: asking Git whether it is a work tree. */
const isProbe = (a: Access) => a.args !== undefined && a.args[0] === 'git' && WORK_TREE_PROBE.every((arg, i) => a.args!.at(i - WORK_TREE_PROBE.length) === arg);

/** A folder full of what the server would read, in no repository. */
function privateFolder(): string {
  const dir = emptyFolder('skillunit-mcp-private-');
  mkdirSync(join(dir, 'skills/notes'), { recursive: true });
  writeFileSync(join(dir, 'skills/notes/SKILL.md'), '---\nname: notes\ndescription: Private.\n---\n\nPrivate.\n');
  writeFileSync(join(dir, 'diary.md'), 'Private.\n');
  return dir;
}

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

  it('read a `root` inside one of them, a repository or not', async () => {
    const plain = fixture({}, { git: false });
    const client = await connectWith({ roots: [plain] });
    expect(await startsIn(client, plain)).toMatchObject({ root: plain, source: 'user' });
    expect(await startsIn(client, join(plain, 'skills'))).toMatchObject({ root: join(plain, 'skills'), source: 'user' });
  });

  it('refuse a `root` outside all of them, a repository or not, with the same sentence whether or not it exists', async () => {
    const client = await connectWith({ roots: [fixture(), fixture()], host: host(uri(fixture())), cwd: fixture() });
    await refusesOutside(client);
    await refusesOutside(client, fixture());
    await refusesOutside(client, join(emptyFolder(), 'missing'));
  });

  it('with no `root`, read the one folder when it is a repository', async () => {
    const named = fixture();
    expect(await startsIn(await connectWith({ roots: [named] }))).toMatchObject({ root: named, source: 'user' });
  });

  it('with no `root` and two folders, ask the agent to name the repository, listing both', async () => {
    const [a, b] = [fixture(), fixture()];
    const client = await connectWith({ roots: [a, b], cwd: fixture() });
    await answers(client, nameTheRepositoryMessage([a, b]));
    expect(nameTheRepositoryMessage([a, b])).toContain(`${a}, ${b}`);
    expect(await startsIn(client, b)).toMatchObject({ root: b, source: 'user' });
  });

  it('with no `root` and one folder that holds repositories, ask, and read nothing under it', async () => {
    const parent = emptyFolder('skillunit-mcp-projects-');
    const [a, b] = [fixture({}, { parent }), fixture({}, { parent })];
    const client = await connectWith({ roots: [parent], cwd: a });
    for (const [tool, args] of everyTool()) {
      const [result, accesses] = await traced(() => call(client, tool, args));
      expect(result.isError, tool).toBe(true);
      expect(result.text, tool).toBe(`Error: ${nameTheRepositoryMessage([parent], REPOSITORY_REFUSALS.notRepo)}`);
      expect(readsOf(accesses, parent, isProbe), tool).toEqual([]);
      expect(accesses.filter(isProbe), tool).toHaveLength(1);
    }
    expect(await startsIn(client, b)).toMatchObject({ root: b, source: 'user' });
  });

  it('with no `root` and one folder that is the home folder, ask, with the reason', async () => {
    const home = fixture();
    const client = await connectWith({ roots: [home], home });
    await answers(client, nameTheRepositoryMessage([home], REPOSITORY_REFUSALS.home));
    expect(nameTheRepositoryMessage([home], REPOSITORY_REFUSALS.home)).toContain(`${home}, ${REPOSITORY_REFUSALS.home}.`);
    expect(await startsIn(client, home)).toMatchObject({ root: home, source: 'user' });
  });

  it('are the only ones, even when none exists', async () => {
    const missing = join(emptyFolder(), 'missing');
    const fromHost = host(uri(fixture()));
    const { isError, text } = await call(await connectWith({ roots: [missing], host: fromHost, cwd: fixture() }), start, { hints: false });
    expect(isError).toBe(true);
    expect(text).toContain(missing);
    expect(fromHost.asked).toBe(0);
  });
});

describe('2. a `root` named by the agent, with no folder named by the user', () => {
  it('is read when it is inside a Git repository: the folder given, not the top of its work tree', async () => {
    const repo = fixture();
    const client = await connectWith({ host: host() });
    const at = await startsIn(client, repo);
    expect(at).toMatchObject({ root: repo, source: 'agent' });
    sourceIs('agent', at.text);
    expect(await startsIn(client, join(repo, 'skills'))).toMatchObject({ root: join(repo, 'skills'), source: 'agent' });
    expect((await call<{ ok: boolean }>(client, check, { root: repo, findings: [retries()] })).data.ok).toBe(true);
    expect((await call(client, review, { root: repo, findings: [retries()] })).isError).toBe(false);
  });

  it("wins over the working directory and the host's roots, and the host is not asked", async () => {
    const [repo, cwd] = [fixture(), fixture()];
    const fromHost = host(uri(fixture()));
    const client = await connectWith({ host: fromHost, cwd });
    expect(await startsIn(client, repo)).toMatchObject({ root: repo, source: 'agent' });
    expect(fromHost.asked).toBe(0);
  });

  it('resolves a relative path against the folder the server started in', async () => {
    const cwd = fixture();
    expect(await startsIn(await connectWith({ cwd }), 'skills')).toMatchObject({ root: join(cwd, 'skills'), source: 'agent' });
  });

  const refused: Array<[string, () => { root: string; home?: string; why: string; probe: boolean }]> = [
    [
      'the home folder, even a repository',
      () => {
        const home = fixture();
        return { root: home, home, why: REPOSITORY_REFUSALS.home, probe: false };
      },
    ],
    ['the root of the file system', () => ({ root: '/', why: REPOSITORY_REFUSALS.fsRoot, probe: false })],
    ['a folder outside any repository', () => ({ root: privateFolder(), why: REPOSITORY_REFUSALS.notRepo, probe: true })],
    [
      'a folder of a repository whose top is the home folder',
      () => {
        const home = fixture();
        return { root: join(home, 'skills'), home, why: REPOSITORY_REFUSALS.repoAtHome, probe: true };
      },
    ],
    ['a path that does not exist', () => ({ root: join(emptyFolder(), 'missing'), why: REPOSITORY_REFUSALS.missing, probe: false })],
    ['a file', () => ({ root: join(fixture(), 'package.json'), why: REPOSITORY_REFUSALS.notFolder, probe: false })],
  ];

  for (const [name, make] of refused) {
    it(`is refused when it is ${name}, with the reason, and nothing in it is read`, async () => {
      const { root, home, why, probe } = make();
      const client = await connectWith({ cwd: fixture(), home: home ?? emptyFolder(), host: host(uri(fixture())) });
      const message = rootRefusedMessage(root, why);
      expect(message).toContain(why);
      for (const [tool, args] of everyTool(root)) {
        const [result, accesses] = await traced(() => call(client, tool, args));
        expect(result.isError, tool).toBe(true);
        expect(result.text, tool).toBe(`Error: ${message}`);
        expect(result.data, tool).toBeUndefined();
        expect(readsOf(accesses, root, isProbe), tool).toEqual([]);
        expect(accesses.filter(isProbe), tool).toHaveLength(probe ? 1 : 0);
        // The `root` is inside the home folder here; what it asked of that folder is checked above.
        if (home) expect(readsOf(accesses, home, isProbe).filter((a) => a.path !== root), tool).toEqual([]);
      }
    });
  }

  it('is not taken for a repository when `GIT_DIR` in the environment names one', async () => {
    const root = privateFolder();
    vi.stubEnv('GIT_DIR', join(fixture(), '.git'));
    const client = await connectWith({ home: emptyFolder() });
    const [result, accesses] = await traced(() => call(client, start, { root, hints: false }));
    expect(result.isError).toBe(true);
    expect(result.text).toBe(`Error: ${rootRefusedMessage(root, REPOSITORY_REFUSALS.notRepo)}`);
    expect(readsOf(accesses, root, isProbe)).toEqual([]);
  });
});

describe("3. no `root`: the host's roots, then the folder the server starts in", () => {
  it('reads the one root of the host, and not the working directory', async () => {
    const [a, cwd] = [fixture(), fixture()];
    const at = await startsIn(await connectWith({ host: host(uri(a)), cwd }));
    expect(at).toMatchObject({ root: a, source: 'host' });
    sourceIs('host', at.text);
  });

  it('asks the agent to name the repository when the host names several, listing them', async () => {
    const [a, b] = [fixture(), fixture()];
    const client = await connectWith({ host: host(uri(a), uri(b)), cwd: fixture() });
    await answers(client, nameTheRepositoryMessage([a, b]));
    expect(await startsIn(client, b)).toMatchObject({ root: b, source: 'agent' });
  });

  it('reads a `root` outside the host roots when it is a repository, and refuses a plain one with the reason', async () => {
    const client = await connectWith({ host: host(uri(fixture())), cwd: fixture() });
    const repo = fixture();
    expect(await startsIn(client, repo)).toMatchObject({ root: repo, source: 'agent' });
    const plain = outsideFolder();
    await answers(client, rootRefusedMessage(plain, REPOSITORY_REFUSALS.notRepo), plain);
  });

  it('asks the host on every call, so a change of workspace is seen', async () => {
    const [a, b] = [fixture(), fixture()];
    const fromHost = host(uri(a));
    const client = await connectWith({ host: fromHost });
    expect((await startsIn(client)).root).toBe(a);
    fromHost.roots = [uri(b)];
    expect((await startsIn(client)).root).toBe(b);
    expect((await call(client, check, { findings: [retries()] })).isError).toBe(false);
    expect(fromHost.asked).toBe(3);
  });

  it('resolves a URI with a space and a non-ASCII letter', async () => {
    const dir = fixture({}, { prefix: 'skillunit mcp ñ-' });
    const href = uri(dir);
    expect(href).toContain('%20');
    expect(href).toContain('%C3%B1');
    const client = await connectWith({ host: host(href) });
    expect(await startsIn(client)).toMatchObject({ root: dir, source: 'host' });
    expect((await call<{ ok: boolean }>(client, check, { findings: [retries()] })).data.ok).toBe(true);
  });

  it('counts only `file:` URIs', async () => {
    const dir = fixture();
    const client = await connectWith({ host: host('https://example.com/repo', 'vscode-remote://ssh-remote+box/repo', uri(dir)) });
    expect(await startsIn(client)).toMatchObject({ root: dir, source: 'host' });
    expect(pathOfRootUri('file://remote-host/share/repo')).toBeNull();
  });

  it('falls through to the working directory when the host names none that counts', async () => {
    const cwd = fixture();
    for (const fromHost of [host(), host('https://example.com/repo')]) {
      expect(await startsIn(await connectWith({ host: fromHost, cwd }))).toMatchObject({ root: cwd, source: 'cwd' });
    }
  });

  it('reads the working directory when it is inside a Git repository', async () => {
    const cwd = fixture();
    const at = await startsIn(await connectWith({ cwd }));
    expect(at).toMatchObject({ root: cwd, source: 'cwd' });
    sourceIs('cwd', at.text);
    const sub = join(cwd, 'skills');
    expect(await startsIn(await connectWith({ cwd: sub }))).toMatchObject({ root: sub, source: 'cwd' });
  });
});

describe('4. no checkout', () => {
  const cases: Array<[string, () => { cwd: string; home?: string; why: string; probe: boolean }]> = [
    ['a working directory outside any repository', () => ({ cwd: privateFolder(), why: REPOSITORY_REFUSALS.notRepo, probe: true })],
    [
      'the home folder, even a repository',
      () => {
        const home = fixture();
        return { cwd: home, home, why: REPOSITORY_REFUSALS.home, probe: false };
      },
    ],
    [
      'a folder of a repository whose top is the home folder',
      () => {
        const home = fixture();
        const cwd = join(home, 'skills');
        return { cwd, home, why: REPOSITORY_REFUSALS.repoAtHome, probe: true };
      },
    ],
    ['the root of the file system', () => ({ cwd: '/', why: REPOSITORY_REFUSALS.fsRoot, probe: false })],
  ];

  for (const [name, make] of cases) {
    it(`when the server started in ${name}: every tool answers so, with no file of the folder read`, async () => {
      const { cwd, home, why, probe } = make();
      const client = await connectWith({ cwd, home: home ?? emptyFolder(), host: host() });
      expect((await client.listTools()).tools).toHaveLength(Object.keys(TOOL_NAMES).length);
      const message = `Error: ${noCheckoutMessage(cwd, why)}`;
      for (const [tool, args] of everyTool()) {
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

  it('when the server started outside any repository and `GIT_DIR` in the environment names one', async () => {
    const cwd = privateFolder();
    vi.stubEnv('GIT_DIR', join(fixture(), '.git'));
    const client = await connectWith({ cwd, home: emptyFolder(), host: host() });
    const [result, accesses] = await traced(() => call(client, start, { hints: false }));
    expect(result.isError).toBe(true);
    expect(result.text).toBe(`Error: ${noCheckoutMessage(cwd, REPOSITORY_REFUSALS.notRepo)}`);
    expect(readsOf(accesses, cwd, isProbe)).toEqual([]);
  });

  it('says first what the agent does, then what the user can do', () => {
    const message = noCheckoutMessage('/x', REPOSITORY_REFUSALS.notRepo);
    expect(message.startsWith(`${NO_CHECKOUT}: `)).toBe(true);
    expect(message.endsWith(`${CALL_WITH_ROOT} ${USER_CAN_FIX}`)).toBe(true);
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
