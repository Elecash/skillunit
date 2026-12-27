import { execFileSync, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { join, normalize, relative, resolve } from 'node:path';
import { GIT_SAFE_OPTIONS, gitEnv, isInsidePath } from '../security.js';

export interface RepoReader {
  readonly mode: 'git' | 'fs';
  readonly root: string;
  readonly commit: string | null;
  listFiles(): string[];
  fileExists(relPath: string): boolean;
  readFile(relPath: string, maxBytes: number): { content: string; bytes: number } | { skippedReason: string };
  /** Optional bulk prefetch (used by git reader to batch reads via `git cat-file --batch`). */
  prefetchFiles?(relPaths: string[], maxBytes: number): void;
}

const IGNORED_DIRS = new Set([
  '.git',
  'node_modules',
  'dist',
  'build',
  'coverage',
  '.next',
  '.turbo',
  '.nx',
  'target',
  'vendor',
  '__fixtures__',
]);

const GIT_BATCH_MAX_FILES = 250;
const GIT_BATCH_MAX_BYTES = 16 * 1024 * 1024;

export function normalizeRelPath(p: string): string {
  return normalize(p).replace(/\\/g, '/').replace(/^\.\//, '');
}

export function isPathEscapingRoot(relPath: string): boolean {
  const norm = normalizeRelPath(relPath);
  return norm.startsWith('../') || norm === '..' || norm.startsWith('/');
}

/**
 * Git-object-store reader: reads exclusively via `git ls-tree` and batched `git cat-file --batch`
 * (using blob OIDs from the verified commit tree). Completely ignores working tree modifications
 * and symlinks outside the tree.
 */
export function createGitRepoReader(root: string, commit: string): RepoReader {
  const absRoot = resolve(root);
  const env = gitEnv();
  const verified = execFileSync('git', [...GIT_SAFE_OPTIONS, '-C', absRoot, 'rev-parse', '--verify', `${commit}^{commit}`], {
    encoding: 'utf8',
    env,
  }).trim();

  const lsOut = execFileSync('git', [...GIT_SAFE_OPTIONS, '-C', absRoot, 'ls-tree', '-r', '-l', verified], {
    encoding: 'utf8',
    env,
    maxBuffer: 32 * 1024 * 1024,
  });

  const fileSizes = new Map<string, number>();
  const fileOids = new Map<string, string>();
  const symlinkPaths = new Set<string>();
  const allFiles: string[] = [];
  const dirSet = new Set<string>();
  const blobCache = new Map<string, { content: string; bytes: number }>();

  for (const line of lsOut.split('\n')) {
    if (!line.trim()) continue;
    // Format: <mode> <type> <object> <size>\t<file>
    const tab = line.indexOf('\t');
    if (tab === -1) continue;
    const meta = line.slice(0, tab).trim().split(/\s+/);
    const mode = meta[0] ?? '';
    const oid = meta[2] ?? '';
    const sizeStr = meta[3] ?? '0';
    const rel = normalizeRelPath(line.slice(tab + 1));
    if (mode === '120000') {
      symlinkPaths.add(rel);
      continue;
    }
    const size = sizeStr === '-' ? 0 : Number(sizeStr);
    fileSizes.set(rel, Number.isFinite(size) ? size : 0);
    if (oid) fileOids.set(rel, oid);
    allFiles.push(rel);

    // Pre-index all parent directories for O(1) directory existence checks
    let slash = rel.indexOf('/');
    while (slash !== -1) {
      dirSet.add(rel.slice(0, slash));
      slash = rel.indexOf('/', slash + 1);
    }
  }

  function runGitBatch(items: Array<{ rel: string; oid: string }>) {
    if (items.length === 0) return;
    // Deduplicate OIDs within the batch so identical blobs are only fetched once
    const uniqueOids: string[] = [];
    const seen = new Set<string>();
    for (const it of items) {
      if (!blobCache.has(it.oid) && !seen.has(it.oid)) {
        seen.add(it.oid);
        uniqueOids.push(it.oid);
      }
    }
    if (uniqueOids.length === 0) return;

    const res = spawnSync('git', [...GIT_SAFE_OPTIONS, '-C', absRoot, 'cat-file', '--batch'], {
      input: uniqueOids.join('\n') + '\n',
      env,
      maxBuffer: GIT_BATCH_MAX_BYTES * 2 + 4 * 1024 * 1024,
    });
    if (res.status !== 0 || !res.stdout) return;

    const buf = Buffer.isBuffer(res.stdout) ? res.stdout : Buffer.from(res.stdout);
    let offset = 0;
    let idx = 0;
    while (offset < buf.length && idx < uniqueOids.length) {
      const nl = buf.indexOf(0x0a, offset);
      if (nl === -1) break;
      const header = buf.subarray(offset, nl).toString('utf8');
      offset = nl + 1;
      const oid = uniqueOids[idx++]!;
      if (header.endsWith(' missing')) continue;
      const parts = header.split(' ');
      const byteLen = Number(parts[2]);
      if (!Number.isFinite(byteLen) || byteLen < 0 || offset + byteLen > buf.length) break;
      const content = buf.subarray(offset, offset + byteLen).toString('utf8');
      blobCache.set(oid, { content, bytes: byteLen });
      // git cat-file --batch appends a trailing LF after object contents
      offset += byteLen + 1;
    }
  }

  function prefetchFiles(relPaths: string[], maxBytes: number) {
    let batch: Array<{ rel: string; oid: string }> = [];
    let batchBytes = 0;

    for (const raw of relPaths) {
      const norm = normalizeRelPath(raw);
      if (isPathEscapingRoot(norm) || symlinkPaths.has(norm)) continue;
      const size = fileSizes.get(norm);
      const oid = fileOids.get(norm);
      if (size === undefined || !oid || size > maxBytes) continue;
      if (blobCache.has(oid)) continue;

      if (batch.length >= GIT_BATCH_MAX_FILES || batchBytes + size > GIT_BATCH_MAX_BYTES) {
        runGitBatch(batch);
        batch = [];
        batchBytes = 0;
      }
      batch.push({ rel: norm, oid });
      batchBytes += size;
    }
    if (batch.length > 0) runGitBatch(batch);
  }

  return {
    mode: 'git',
    root: absRoot,
    commit: verified,
    listFiles: () => allFiles,
    prefetchFiles,
    fileExists: (relPath: string) => {
      const norm = normalizeRelPath(relPath).replace(/\/$/, '');
      if (isPathEscapingRoot(norm)) return false;
      return fileSizes.has(norm) || dirSet.has(norm);
    },
    readFile: (relPath: string, maxBytes: number) => {
      const norm = normalizeRelPath(relPath);
      if (isPathEscapingRoot(norm)) return { skippedReason: 'path escapes repository root' };
      if (symlinkPaths.has(norm)) return { skippedReason: 'symlink skipped for safety' };
      const size = fileSizes.get(norm);
      if (size === undefined) return { skippedReason: 'file not found in snapshot' };
      if (size > maxBytes) {
        return { skippedReason: `exceeds size limit (${size} > ${maxBytes} bytes)` };
      }
      const oid = fileOids.get(norm);
      if (oid && blobCache.has(oid)) {
        return blobCache.get(oid)!;
      }
      const buf = oid
        ? execFileSync('git', [...GIT_SAFE_OPTIONS, '-C', absRoot, 'cat-file', 'blob', oid], {
            env,
            maxBuffer: maxBytes + 64 * 1024,
          })
        : execFileSync('git', [...GIT_SAFE_OPTIONS, '-C', absRoot, 'show', `${verified}:${norm}`], {
            env,
            maxBuffer: maxBytes + 64 * 1024,
          });
      const entry = { content: buf.toString('utf8'), bytes: buf.length };
      if (oid) blobCache.set(oid, entry);
      return entry;
    },
  };
}

/**
 * Local filesystem reader with strict symlink, cycle, path-escape, and size limits.
 */
export function createFsRepoReader(root: string): RepoReader {
  const absRoot = resolve(root);
  const realRoot = existsSync(absRoot) ? realpathSync(absRoot) : absRoot;
  const cachedFiles: string[] = [];
  const visitedDirs = new Set<string>();

  function walk(dir: string) {
    let realDir: string;
    try {
      realDir = realpathSync(dir);
    } catch {
      return;
    }
    if (!isInsidePath(realRoot, realDir)) return;
    if (visitedDirs.has(realDir)) return;
    visitedDirs.add(realDir);

    let entries;
    try {
      entries = readdirSync(dir, { withFileTypes: true });
    } catch {
      return;
    }

    for (const ent of entries) {
      if (IGNORED_DIRS.has(ent.name)) continue;
      const full = join(dir, ent.name);
      if (ent.isSymbolicLink()) continue; // never follow symlinks
      if (ent.isDirectory()) {
        walk(full);
      } else if (ent.isFile()) {
        cachedFiles.push(normalizeRelPath(relative(absRoot, full)));
      }
    }
  }

  walk(absRoot);
  cachedFiles.sort();
  const fileSet = new Set(cachedFiles);

  return {
    mode: 'fs',
    root: absRoot,
    commit: null,
    listFiles: () => cachedFiles,
    fileExists: (relPath: string) => {
      const norm = normalizeRelPath(relPath);
      if (isPathEscapingRoot(norm)) return false;
      if (fileSet.has(norm)) return true;
      const full = resolve(absRoot, norm);
      if (!isInsidePath(absRoot, full)) return false;
      try {
        const st = lstatSync(full);
        if (st.isSymbolicLink()) return false;
        return st.isFile() || st.isDirectory();
      } catch {
        return false;
      }
    },
    readFile: (relPath: string, maxBytes: number) => {
      const norm = normalizeRelPath(relPath);
      if (isPathEscapingRoot(norm)) return { skippedReason: 'path escapes repository root' };
      const full = resolve(absRoot, norm);
      if (!isInsidePath(absRoot, full)) return { skippedReason: 'path escapes repository root' };
      try {
        const st = lstatSync(full);
        if (st.isSymbolicLink()) return { skippedReason: 'symlink skipped for safety' };
        if (!st.isFile()) return { skippedReason: 'not a regular file' };
        if (st.size > maxBytes) {
          return { skippedReason: `exceeds size limit (${st.size} > ${maxBytes} bytes)` };
        }
        const buf = readFileSync(full);
        return { content: buf.toString('utf8'), bytes: buf.length };
      } catch {
        return { skippedReason: 'unreadable or missing file' };
      }
    },
  };
}
