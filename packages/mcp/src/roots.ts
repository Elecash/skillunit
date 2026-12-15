/**
 * Which folders the server may read, decided on every tool call and kept nowhere. Nothing reads a
 * folder before `allowedRoots` has answered for it.
 */
import { realpathSync } from 'node:fs';
import { parse, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeAllowedRoots, resolveAllowedWorkspaceRoot, runGitSafe } from './security.js';

/** Where the allowed folders came from, in the order the rule asks. */
export const ROOT_SOURCES = {
  user: 'named with `--root` or `SKILLUNIT_MCP_ROOTS`',
  host: "the host's workspace roots",
  cwd: 'the folder the server started in, inside a Git work tree',
} as const;

export type RootSource = keyof typeof ROOT_SOURCES;

/** The CLI option and the environment variable that name the folders, line 1 of the rule. */
export const ROOT_OPTION = '--root';
export const ROOTS_ENV = 'SKILLUNIT_MCP_ROOTS';

/** The request that asks the host for its roots, line 2 of the rule. */
export const HOST_ROOTS_METHOD = 'roots/list';

/** The only URI scheme of a host root that counts. */
export const HOST_ROOT_SCHEME = 'file:';

/** How long a tool call waits for the host's `roots/list` before it goes on without it. */
export const HOST_ROOTS_TIMEOUT_MS = 5_000;

/** The one Git command asked of the folder the server started in, before it is allowed. */
export const WORK_TREE_PROBE = ['rev-parse', '--is-inside-work-tree', '--show-toplevel'] as const;

/** Why the folder the server started in is not read. */
export const CWD_REFUSALS = {
  fsRoot: 'is the root of the file system',
  home: 'is the home folder',
  notRepo: 'is not inside a Git repository',
  repoAtHome: 'is inside a Git repository whose top is the home folder or the root of the file system',
} as const;

export const NO_CHECKOUT = 'No checkout to read';

/** How the user names a checkout, as the error of line 4 says it. */
export const NAME_A_CHECKOUT = `Start the server inside the repository to audit, or pass \`${ROOT_OPTION} <dir>\` in its configuration.`;

export const noCheckoutMessage = (cwd: string, why: string): string =>
  `${NO_CHECKOUT}: no \`${ROOT_OPTION}\` was given, the host named no workspace folder, and the folder the server started in, ${cwd}, ${why}. The server reads no other folder. ${NAME_A_CHECKOUT}`;

export class NoCheckoutError extends Error {
  constructor(cwd: string, why: string) {
    super(noCheckoutMessage(cwd, why));
    this.name = 'NoCheckoutError';
  }
}

export interface RootsContext {
  /** Folders named with `--root` or `SKILLUNIT_MCP_ROOTS`. */
  userRoots: string[];
  /** Asks the host for its roots, as URIs; `null` when the client did not declare `roots`. */
  hostRoots: (() => Promise<string[]>) | null;
  cwd: string;
  home: string;
}

export interface AllowedRoots {
  source: RootSource;
  /** Real paths; the first is the default of every tool. */
  roots: string[];
}

/** The folder a `file:` URI names, or `null` for any other URI or one that does not parse. */
export function pathOfRootUri(uri: string): string | null {
  if (!uri.toLowerCase().startsWith(HOST_ROOT_SCHEME)) return null;
  try {
    return fileURLToPath(uri);
  } catch {
    return null;
  }
}

async function askHost(ask: RootsContext['hostRoots']): Promise<string[]> {
  if (!ask) return [];
  let uris: string[];
  try {
    uris = await ask();
  } catch {
    return [];
  }
  return normalizeAllowedRoots(uris.map(pathOfRootUri).filter((p): p is string => p !== null));
}

function realOrSame(path: string): string {
  try {
    return realpathSync(path);
  } catch {
    return resolve(path);
  }
}

/** Line 3: the working directory when it is plausibly a project; otherwise why it is not. */
function workTreeAt(cwd: string, home: string): { root: string } | { why: string } {
  const real = realOrSame(cwd);
  const isFsRoot = (p: string) => parse(p).root === p;
  if (isFsRoot(real)) return { why: CWD_REFUSALS.fsRoot };
  const realHome = realOrSame(home);
  if (real === realHome) return { why: CWD_REFUSALS.home };
  const [inside, top] = (runGitSafe(real, [...WORK_TREE_PROBE]) ?? '').split('\n');
  if (inside !== 'true' || !top) return { why: CWD_REFUSALS.notRepo };
  const realTop = realOrSame(top);
  if (realTop === realHome || isFsRoot(realTop)) return { why: CWD_REFUSALS.repoAtHome };
  return { root: real };
}

/** The rule: which folders this call may read. Throws `NoCheckoutError` when there is none. */
export async function allowedRoots(context: RootsContext): Promise<AllowedRoots> {
  if (context.userRoots.length) return { source: 'user', roots: normalizeAllowedRoots(context.userRoots) };
  const host = await askHost(context.hostRoots);
  if (host.length) return { source: 'host', roots: host };
  const cwd = workTreeAt(context.cwd, context.home);
  if ('why' in cwd) throw new NoCheckoutError(context.cwd, cwd.why);
  return { source: 'cwd', roots: [cwd.root] };
}

/** The checkout a tool reads: `requested`, or the first allowed folder, after the rule has answered. */
export async function resolveCheckout(requested: string | undefined, context: RootsContext): Promise<{ root: string; source: RootSource }> {
  const allowed = await allowedRoots(context);
  if (!allowed.roots.length) {
    throw new Error(`None of the folders named with \`${ROOT_OPTION}\` or \`${ROOTS_ENV}\` exists: ${context.userRoots.join(', ')}.`);
  }
  return { root: resolveAllowedWorkspaceRoot(requested, allowed.roots), source: allowed.source };
}
