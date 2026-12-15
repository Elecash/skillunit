// Records every file system call and child process of this process while it runs, to show that a
// refused folder is not read. It patches `node:fs` and `node:child_process` and syncs their ES
// module exports, so the server's named imports see the patched functions.
import childProcess from 'node:child_process';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { isAbsolute, relative, resolve } from 'node:path';

/** One call: the function and the path it was given, or for a process its folder and arguments. */
export interface Access {
  fn: string;
  path: string;
  args?: readonly string[];
}

const FS_FUNCTIONS = [
  'accessSync',
  'existsSync',
  'lstatSync',
  'openSync',
  'opendirSync',
  'readFileSync',
  'readdirSync',
  'readlinkSync',
  'realpathSync',
  'statSync',
  'access',
  'lstat',
  'open',
  'opendir',
  'readFile',
  'readdir',
  'stat',
] as const;
const PROCESS_FUNCTIONS = ['execFileSync', 'execFile', 'spawnSync', 'spawn', 'execSync', 'exec'] as const;

type Patchable = Record<string, unknown>;

/** The folder a process works in: its `-C` argument (git), else its `cwd` option, else this process's. */
function processFolder(args: unknown[]): { path: string; args: string[] } {
  const argv = Array.isArray(args[1]) ? (args[1] as string[]) : [];
  const options = (Array.isArray(args[1]) ? args[2] : args[1]) as { cwd?: string } | undefined;
  const c = argv.indexOf('-C');
  const base = options?.cwd ?? process.cwd();
  return { path: c >= 0 && argv[c + 1] ? resolve(base, argv[c + 1]!) : resolve(base), args: [String(args[0]), ...argv] };
}

/** Starts recording. `stop()` restores the modules and returns what was called. */
export function traceAccess(): { stop: () => Access[] } {
  const seen: Access[] = [];
  const restore: Array<() => void> = [];
  const patch = (target: Patchable, name: string, record: (args: unknown[]) => Access | null) => {
    const original = target[name];
    if (typeof original !== 'function') return;
    const wrapped = function (this: unknown, ...args: unknown[]) {
      const access = record(args);
      if (access) seen.push(access);
      return (original as (...a: unknown[]) => unknown).apply(this, args);
    };
    Object.assign(wrapped, original);
    target[name] = wrapped;
    restore.push(() => {
      target[name] = original;
    });
  };
  const pathOf = (value: unknown): string | null =>
    typeof value === 'string' ? resolve(value) : value instanceof URL ? resolve(value.pathname) : Buffer.isBuffer(value) ? resolve(value.toString()) : null;
  for (const name of FS_FUNCTIONS) {
    patch(fs as unknown as Patchable, name, (args) => {
      const path = pathOf(args[0]);
      return path ? { fn: name, path } : null;
    });
  }
  for (const name of PROCESS_FUNCTIONS) patch(childProcess as unknown as Patchable, name, (args) => ({ fn: name, ...processFolder(args) }));
  syncBuiltinESMExports();
  return {
    stop: () => {
      restore.splice(0).forEach((undo) => undo());
      syncBuiltinESMExports();
      return seen;
    },
  };
}

const LISTS = new Set(['readdirSync', 'opendirSync', 'readdir', 'opendir']);

/**
 * The calls that read `folder`: any path inside it, a listing of it, and any process run in it
 * but the calls `allowed` says the rule makes. Asking the folder itself what it is (its real path,
 * whether it exists) is not reading it.
 */
export function readsOf(accesses: Access[], folder: string, allowed: (a: Access) => boolean = () => false): Access[] {
  const inside = (p: string) => {
    const rel = relative(folder, p);
    return rel !== '' && !rel.startsWith('..') && !isAbsolute(rel);
  };
  return accesses.filter((a) => {
    if (a.args) return (a.path === folder || inside(a.path)) && !allowed(a);
    return inside(a.path) || (a.path === folder && LISTS.has(a.fn));
  });
}
