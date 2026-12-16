/**
 * Which folder the server reads, decided on every tool call and kept nowhere. Nothing reads a
 * folder before `resolveCheckout` has answered for it.
 */
import { realpathSync, statSync } from 'node:fs';
import { parse, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { normalizeAllowedRoots, resolveAllowedWorkspaceRoot, runGitSafe } from './security.js';

/** Who named the checkout, in the order the rule asks. */
export const ROOT_SOURCES = {
  user: 'named with `--root` or `SKILLUNIT_MCP_ROOTS`',
  agent: 'named by the agent with `root`, inside a Git work tree',
  host: "the host's workspace roots",
  cwd: 'the folder the server started in, inside a Git work tree',
} as const;

export type RootSource = keyof typeof ROOT_SOURCES;

/** The CLI option and the environment variable that name the folders, line 1 of the rule. */
export const ROOT_OPTION = '--root';
export const ROOTS_ENV = 'SKILLUNIT_MCP_ROOTS';

/** The request that asks the host for its roots, line 3 of the rule. */
export const HOST_ROOTS_METHOD = 'roots/list';

/** The only URI scheme of a host root that counts. */
export const HOST_ROOT_SCHEME = 'file:';

/** How long a tool call waits for the host's `roots/list` before it goes on without it. */
export const HOST_ROOTS_TIMEOUT_MS = 5_000;

/** The one Git command asked of a folder before it is read as a repository. */
export const WORK_TREE_PROBE = ['rev-parse', '--is-inside-work-tree', '--show-toplevel'] as const;

/** Why a folder is not read as a repository: a `root` of the agent, or the folder the server started in. */
export const REPOSITORY_REFUSALS = {
  missing: 'does not exist',
  fsRoot: 'is the root of the file system',
  home: 'is the home folder',
  notFolder: 'is not a folder',
  notRepo: 'is not inside a Git repository',
  repoAtHome: 'is inside a Git repository whose top is the home folder or the root of the file system',
} as const;

/** What the agent does when the server knows no repository: the sentence every error ends with. */
export const PASS_THE_REPOSITORY = 'Pass the repository you are working in.';

export const NO_CHECKOUT = 'No checkout to read';

/** What the agent does, first in the error of line 3. */
export const CALL_WITH_ROOT = 'Call this tool again with `root` set to the absolute path of the repository you are working in.';

/** What the user can do, last in the error of line 3. */
export const USER_CAN_FIX = `To fix one repository for every call, the user can pass \`${ROOT_OPTION} <dir>\` in the server's configuration.`;

export const noCheckoutMessage = (cwd: string, why: string): string =>
  `${NO_CHECKOUT}: no \`root\` was given, and the server knows no repository to use (the folder it started in, ${cwd}, ${why}). ${CALL_WITH_ROOT} ${USER_CAN_FIX}`;

export class NoCheckoutError extends Error {
  constructor(cwd: string, why: string) {
    super(noCheckoutMessage(cwd, why));
    this.name = 'NoCheckoutError';
  }
}

export const SEVERAL_FOLDERS = 'Several folders are allowed';
export const ONE_FOLDER = 'The one folder allowed';

/** What the agent does when no `root` was given and the server cannot pick a folder. */
export const CALL_WITH_A_REPOSITORY = 'Call this tool again with `root` set to the repository you are working in.';

/** No `root`, and several folders, or one that is no repository (`why`): the agent names the repository. */
export const nameTheRepositoryMessage = (folders: string[], why?: string): string =>
  `${folders.length > 1 || !why ? `${SEVERAL_FOLDERS}: ${folders.join(', ')}` : `${ONE_FOLDER}, ${folders[0]}, ${why}`}. ${CALL_WITH_A_REPOSITORY}`;

export const ROOT_REFUSED = 'Not read';

/** A `root` of the agent that is not a repository the server reads. */
export const rootRefusedMessage = (root: string, why: string): string => `${ROOT_REFUSED}: ${root} ${why}. ${PASS_THE_REPOSITORY}`;

export interface RootsContext {
  /** Folders named with `--root` or `SKILLUNIT_MCP_ROOTS`. */
  userRoots: string[];
  /** Asks the host for its roots, as URIs; `null` when the client did not declare `roots`. */
  hostRoots: (() => Promise<string[]>) | null;
  cwd: string;
  home: string;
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

function realOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

const isFsRoot = (p: string) => parse(p).root === p;

/**
 * `path` when it is plausibly a project: it exists, is a folder inside a Git work tree, is not the
 * home folder or the root of the file system, and the top of its work tree is neither. Otherwise
 * why not. It asks the folder only its real path, whether it is a folder, and `WORK_TREE_PROBE`.
 */
export function repositoryAt(path: string, home: string): { root: string } | { why: string } {
  const real = realOrNull(path);
  if (real === null) return { why: REPOSITORY_REFUSALS.missing };
  if (isFsRoot(real)) return { why: REPOSITORY_REFUSALS.fsRoot };
  const realHome = realOrNull(home) ?? resolve(home);
  if (real === realHome) return { why: REPOSITORY_REFUSALS.home };
  if (!statSync(real).isDirectory()) return { why: REPOSITORY_REFUSALS.notFolder };
  const [inside, top] = (runGitSafe(real, [...WORK_TREE_PROBE]) ?? '').split('\n');
  if (inside !== 'true' || !top) return { why: REPOSITORY_REFUSALS.notRepo };
  const realTop = realOrNull(top) ?? resolve(top);
  if (realTop === realHome || isFsRoot(realTop)) return { why: REPOSITORY_REFUSALS.repoAtHome };
  return { root: real };
}

/** Line 1: the folders the user named bound every call. */
function fromUserFolders(requested: string | undefined, context: RootsContext): string {
  if (requested) return resolveAllowedWorkspaceRoot(requested, context.userRoots);
  const folders = normalizeAllowedRoots(context.userRoots);
  if (!folders.length) {
    throw new Error(`None of the folders named with \`${ROOT_OPTION}\` or \`${ROOTS_ENV}\` exists: ${context.userRoots.join(', ')}.`);
  }
  if (folders.length > 1) throw new Error(nameTheRepositoryMessage(folders));
  const one = repositoryAt(folders[0]!, context.home);
  if ('why' in one) throw new Error(nameTheRepositoryMessage(folders, one.why));
  return one.root;
}

/** The checkout a tool reads, and who named it. Throws with what the agent does when there is none. */
export async function resolveCheckout(requested: string | undefined, context: RootsContext): Promise<{ root: string; source: RootSource }> {
  if (context.userRoots.length) return { root: fromUserFolders(requested, context), source: 'user' };
  if (requested) {
    const at = resolve(context.cwd, requested);
    const repository = repositoryAt(at, context.home);
    if ('why' in repository) throw new Error(rootRefusedMessage(at, repository.why));
    return { root: repository.root, source: 'agent' };
  }
  const host = await askHost(context.hostRoots);
  if (host.length === 1) return { root: host[0]!, source: 'host' };
  if (host.length > 1) throw new Error(nameTheRepositoryMessage(host));
  const cwd = repositoryAt(context.cwd, context.home);
  if ('why' in cwd) throw new NoCheckoutError(context.cwd, cwd.why);
  return { root: cwd.root, source: 'cwd' };
}
