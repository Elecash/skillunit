import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs';
import { basename, isAbsolute, posix, relative, resolve, sep } from 'node:path';
import type { SnapshotIdentity } from './types.js';

export const MAX_EXCERPT_BYTES = 8 * 1024;
export const MAX_EXCERPT_LINES = 60;
export const MAX_FILE_READ_BYTES = 256 * 1024;

/** Patterns blocked in any path segment regardless of file extension. */
const ALWAYS_SENSITIVE_SEGMENT_PATTERNS: RegExp[] = [
  /^\.env($|\.)/i,
  /\.pem$/i,
  /\.key$/i,
  /\.p12$/i,
  /\.pfx$/i,
  /\.jks$/i,
  /^id_(rsa|dsa|ecdsa|ed25519)(\.pub)?$/i,
  /^\.npmrc$/i,
  /^\.netrc$/i,
  /^\.pypirc$/i,
];

/** Filename heuristics applied only to non-source/non-doc files (fail-closed on data/config/unknown/extensionless files). */
const HEURISTIC_SECRET_FILENAME =
  /(^|[._-])(secret|secrets|token|tokens|apikey|api_key|private[_-]?key|credentials?)([._-]|$)/i;

/** Standard source code and documentation extensions exempt from filename keyword heuristics. */
const NON_CREDENTIAL_EXTENSIONS = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.md',
  '.mdx',
  '.rst',
  '.adoc',
  '.py',
  '.go',
  '.rs',
  '.java',
  '.kt',
  '.kts',
  '.rb',
  '.php',
  '.cs',
  '.c',
  '.h',
  '.cc',
  '.cpp',
  '.hpp',
  '.swift',
  '.scala',
  '.ex',
  '.exs',
  '.erl',
  '.hs',
  '.lua',
  '.vue',
  '.svelte',
  '.astro',
  '.css',
  '.scss',
  '.sass',
  '.less',
  '.html',
  '.htm',
  '.sql',
  '.graphql',
  '.gql',
  '.proto',
  '.svg',
]);

function fileExtensionLower(filename: string): string {
  const dot = filename.lastIndexOf('.');
  if (dot <= 0) return '';
  return filename.slice(dot).toLowerCase();
}

export function isSensitivePath(relPath: string): boolean {
  const normalized = relPath.replace(/\\/g, '/').replace(/^\/+/, '');
  const segments = normalized.split('/').filter(Boolean);
  for (const seg of segments) {
    if (seg === '.git') return true;
    for (const pattern of ALWAYS_SENSITIVE_SEGMENT_PATTERNS) {
      if (pattern.test(seg)) return true;
    }
  }
  const fileName = segments.at(-1);
  if (!fileName) return false;
  if (HEURISTIC_SECRET_FILENAME.test(fileName)) {
    const ext = fileExtensionLower(fileName);
    if (!NON_CREDENTIAL_EXTENSIONS.has(ext)) return true;
  }
  return false;
}

export function normalizeAllowedRoots(roots: string[]): string[] {
  const resolved: string[] = [];
  for (const r of roots) {
    if (!r || !r.trim()) continue;
    const abs = resolve(r);
    if (!existsSync(abs)) continue;
    const real = realpathSync(abs);
    if (statSync(real).isDirectory() && !resolved.includes(real)) {
      resolved.push(real);
    }
  }
  return resolved;
}

export const isInsidePath = (root: string, path: string): boolean => {
  const rel = relative(root, path);
  return rel === '' || (!rel.startsWith('..') && !isAbsolute(rel));
};

const isInside = isInsidePath;

function realpathOrNull(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/**
 * Validates that `requestedPath` (or the default first allowed root) stays inside at least one
 * allowed root, rejecting traversal and escaping symlinks. A path outside them is refused before
 * anything else is asked of it, so the answer does not say whether it exists.
 */
export function resolveAllowedWorkspaceRoot(
  requestedPath: string | undefined,
  allowedRoots: string[],
): string {
  const canonicalAllowed = normalizeAllowedRoots(allowedRoots);
  if (canonicalAllowed.length === 0) {
    throw new Error('No allowed workspace roots are configured for @skillunit/mcp.');
  }
  const candidate = requestedPath ? resolve(requestedPath) : canonicalAllowed[0]!;
  const realCandidate = realpathOrNull(candidate);
  if (!canonicalAllowed.some((root) => isInside(root, realCandidate ?? candidate))) {
    throw new Error(
      `Access denied: "${requestedPath ?? candidate}" is outside the allowed workspace roots (${canonicalAllowed.join(', ')}).`,
    );
  }
  if (realCandidate === null) {
    throw new Error(`Checkout path does not exist: ${requestedPath ?? candidate}`);
  }
  if (!statSync(realCandidate).isDirectory()) {
    throw new Error(`Checkout path is not a directory: ${requestedPath ?? candidate}`);
  }
  return realCandidate;
}

/**
 * Resolves a repository-relative path strictly inside `root`, rejecting `..`,
 * absolute paths, escaping symlinks, and sensitive credential files.
 */
export function resolveScopedRepoPath(root: string, relPath: string): {
  absPath: string;
  normalizedRel: string;
} {
  if (!relPath || typeof relPath !== 'string') {
    throw new Error('File path must be a non-empty relative path.');
  }
  if (relPath.includes('\0')) {
    throw new Error('File path contains null bytes.');
  }
  const unixPath = relPath.replace(/\\/g, '/');
  if (unixPath.startsWith('/') || isAbsolute(relPath)) {
    throw new Error(`Absolute file paths are not permitted: "${relPath}".`);
  }
  const normalized = posix.normalize(unixPath);
  if (normalized === '..' || normalized.startsWith('../') || normalized === '.') {
    throw new Error(`Path traversal rejected: "${relPath}".`);
  }
  if (isSensitivePath(normalized)) {
    throw new Error(`Access denied: "${normalized}" matches a sensitive credential exclusion rule.`);
  }

  const realRoot = realpathSync(root);
  const parts = normalized.split('/');
  let current = realRoot;
  for (const part of parts) {
    current = resolve(current, part);
    if (existsSync(current)) {
      const lstat = lstatSync(current);
      if (lstat.isSymbolicLink()) {
        const targetReal = realpathSync(current);
        const relCheck = relative(realRoot, targetReal);
        if (relCheck.startsWith('..') || isAbsolute(relCheck)) {
          throw new Error(`Symlink escape rejected: "${normalized}" points outside the checkout root.`);
        }
      }
    }
  }
  const finalRel = relative(realRoot, current);
  if (finalRel.startsWith('..') || isAbsolute(finalRel)) {
    throw new Error(`Path escapes checkout root: "${relPath}".`);
  }
  return { absPath: current, normalizedRel: normalized };
}

/**
 * Which of `relPaths` git ignores in the checkout at `root`, in one call. A tracked file is never
 * ignored, and an untracked one is ignored only when a `.gitignore`, `.git/info/exclude` or
 * `core.excludesFile` names it. Empty when `root` is not in a Git repository or git cannot answer.
 */
export function gitIgnoredPaths(root: string, relPaths: string[]): Set<string> {
  if (relPaths.length === 0) return new Set();
  const out = runGitSafe(root, ['--literal-pathspecs', 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', ...relPaths]);
  if (out === null) return new Set();
  const asked = new Set(relPaths);
  return new Set(out.split('\0').filter((p) => asked.has(p)));
}

export function validateCommitRef(commit: string): string {
  const trimmed = commit.trim();
  if (!/^[0-9a-fA-F]{7,40}$/.test(trimmed)) {
    throw new Error(`Invalid commit SHA "${commit}". Expected a 7-40 character hexadecimal Git commit hash.`);
  }
  return trimmed;
}

/**
 * Options before every git command, so the audited repository's configuration runs nothing and
 * git writes nothing: no fsmonitor hook, and no opportunistic index refresh (which would write
 * `.git/index` and run the `post-index-change` hook).
 */
export const GIT_SAFE_OPTIONS = ['-c', 'core.fsmonitor=false', '--no-optional-locks'] as const;

/**
 * The variables that tie git to one repository, as `git rev-parse --local-env-vars` lists them.
 * Git is asked about the folder given with `-C`, never about a repository the environment names:
 * with `GIT_DIR` set, every folder would answer as a work tree.
 */
const GIT_REPOSITORY_ENV = [
  'GIT_ALTERNATE_OBJECT_DIRECTORIES',
  'GIT_CONFIG',
  'GIT_CONFIG_PARAMETERS',
  'GIT_CONFIG_COUNT',
  'GIT_OBJECT_DIRECTORY',
  'GIT_DIR',
  'GIT_WORK_TREE',
  'GIT_IMPLICIT_WORK_TREE',
  'GIT_GRAFT_FILE',
  'GIT_INDEX_FILE',
  'GIT_NO_REPLACE_OBJECTS',
  'GIT_REPLACE_REF_BASE',
  'GIT_PREFIX',
  'GIT_SHALLOW_FILE',
  'GIT_COMMON_DIR',
] as const;

export function gitEnv(): NodeJS.ProcessEnv {
  const env = { ...process.env };
  for (const name of GIT_REPOSITORY_ENV) delete env[name];
  return env;
}

export function runGitSafe(root: string, args: string[], maxBuffer = 8 * 1024 * 1024): string | null {
  try {
    return execFileSync('git', [...GIT_SAFE_OPTIONS, '-C', root, ...args], {
      encoding: 'utf8',
      env: gitEnv(),
      maxBuffer,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
  } catch {
    return null;
  }
}

export function inspectSnapshot(root: string, pinnedCommit?: string): SnapshotIdentity {
  const realRoot = realpathSync(root);
  const displayName = basename(realRoot);
  const insideGit = runGitSafe(realRoot, ['rev-parse', '--is-inside-work-tree'])?.trim() === 'true'
    || runGitSafe(realRoot, ['rev-parse', '--is-bare-repository'])?.trim() === 'true';

  if (pinnedCommit) {
    const validated = validateCommitRef(pinnedCommit);
    if (!insideGit) {
      throw new Error(`Cannot audit pinned commit "${validated}": "${realRoot}" has no Git repository.`);
    }
    const fullSha = runGitSafe(realRoot, ['rev-parse', '--verify', `${validated}^{commit}`])?.trim();
    if (!fullSha) {
      throw new Error(`Pinned commit "${validated}" was not found in "${realRoot}".`);
    }
    return {
      root: realRoot,
      displayName,
      mode: 'pinned_commit',
      gitAvailable: true,
      commit: fullSha,
      branch: null,
      dirty: false,
      uncommittedFiles: [],
      fingerprint: `commit:${fullSha}`,
      stale: false,
      staleReason: null,
    };
  }

  if (!insideGit) {
    return {
      root: realRoot,
      displayName,
      mode: 'working_tree',
      gitAvailable: false,
      commit: null,
      branch: null,
      dirty: false,
      uncommittedFiles: [],
      fingerprint: computeNonGitFingerprint(realRoot),
      stale: false,
      staleReason: null,
    };
  }

  const head = runGitSafe(realRoot, ['rev-parse', 'HEAD'])?.trim() ?? null;
  const branchRaw = runGitSafe(realRoot, ['rev-parse', '--abbrev-ref', 'HEAD'])?.trim() ?? null;
  const branch = branchRaw && branchRaw !== 'HEAD' ? branchRaw : null;
  const porcelain = runGitSafe(realRoot, ['status', '--porcelain']) ?? '';
  const uncommittedFiles = porcelain
    .split('\n')
    .filter(Boolean)
    .map((line) => line.slice(3).trim())
    .filter((p) => p && !isSensitivePath(p))
    .slice(0, 50);

  const hash = createHash('sha256');
  hash.update(head ?? 'no-head');
  hash.update('\0');
  hash.update(porcelain);
  for (const file of uncommittedFiles.slice(0, 20)) {
    const full = resolve(realRoot, file.split('/').join(sep));
    try {
      const st = statSync(full);
      hash.update(`${file}:${st.mtimeMs}:${st.size}\n`);
    } catch {
      hash.update(`${file}:deleted\n`);
    }
  }

  return {
    root: realRoot,
    displayName,
    mode: 'working_tree',
    gitAvailable: true,
    commit: head,
    branch,
    dirty: uncommittedFiles.length > 0,
    uncommittedFiles,
    fingerprint: `wt:${hash.digest('hex').slice(0, 16)}`,
    stale: false,
    staleReason: null,
  };
}

function computeNonGitFingerprint(root: string): string {
  const hash = createHash('sha256');
  for (const candidate of ['SKILL.md', 'package.json', 'skills/SKILL.md']) {
    const full = resolve(root, candidate);
    try {
      const st = statSync(full);
      hash.update(`${candidate}:${st.mtimeMs}:${st.size}\n`);
    } catch {
      // ignore missing
    }
  }
  return `fs:${hash.digest('hex').slice(0, 16)}`;
}

export function readSnapshotFile(
  root: string,
  relPath: string,
  pinnedCommit: string | null,
): string | null {
  const { absPath, normalizedRel } = resolveScopedRepoPath(root, relPath);
  if (pinnedCommit) {
    const out = runGitSafe(root, ['show', `${pinnedCommit}:${normalizedRel}`], MAX_FILE_READ_BYTES * 2);
    if (out === null) return null;
    if (Buffer.byteLength(out, 'utf8') > MAX_FILE_READ_BYTES) {
      return out.slice(0, MAX_FILE_READ_BYTES);
    }
    return out;
  }
  if (!existsSync(absPath)) return null;
  const st = statSync(absPath);
  if (!st.isFile()) return null;
  if (st.size > MAX_FILE_READ_BYTES) {
    return readFileSync(absPath, 'utf8').slice(0, MAX_FILE_READ_BYTES);
  }
  return readFileSync(absPath, 'utf8');
}

export function readBoundedExcerpt(
  root: string,
  relPath: string,
  startLine: number,
  endLine: number,
  pinnedCommit: string | null,
  contextLines = 2,
): {
  text: string;
  totalLines: number;
  clampedStart: number;
  clampedEnd: number;
  truncated: boolean;
  omittedLines: number;
} | null {
  const content = readSnapshotFile(root, relPath, pinnedCommit);
  if (content === null) return null;
  const lines = content.split(/\r?\n/);
  const totalLines = lines.length;
  const from = Math.max(1, startLine - contextLines);
  const desiredEnd = Math.min(totalLines, Math.max(startLine, endLine) + contextLines);
  const to = Math.min(desiredEnd, from + MAX_EXCERPT_LINES - 1);
  const numbered: string[] = [];
  let byteCount = 0;
  let byteTruncated = false;
  let lastIncluded = from - 1;
  for (let i = from; i <= to; i++) {
    const lineStr = `${i}: ${lines[i - 1] ?? ''}`;
    byteCount += Buffer.byteLength(lineStr, 'utf8') + 1;
    if (byteCount > MAX_EXCERPT_BYTES) {
      byteTruncated = true;
      break;
    }
    numbered.push(lineStr);
    lastIncluded = i;
  }
  const omittedLines = Math.max(0, desiredEnd - lastIncluded);
  const truncated = byteTruncated || omittedLines > 0;
  if (truncated) {
    numbered.push(
      `... (${omittedLines > 0 ? `${omittedLines} more line(s)` : 'remaining lines'} omitted by display cap; total file lines: ${totalLines})`,
    );
  }
  return {
    text: numbered.join('\n'),
    totalLines,
    clampedStart: from,
    clampedEnd: Math.max(from, lastIncluded),
    truncated,
    omittedLines,
  };
}
