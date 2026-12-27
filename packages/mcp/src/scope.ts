/**
 * Stateless document scoping, glob/folder filtering, and random sampling for `audit_start`.
 * Supports auditing partial doc trees (e.g., folders, globs, or explicit Markdown files)
 * and sampling N files from large doc sets without persisting any state in the checkout.
 */
import { randomInt } from 'node:crypto';
import type { SkillFiles } from './findings.js';
import { createFsRepoReader, isPathEscapingRoot, normalizeRelPath } from './scan/repo-reader.js';
import { gitIgnoredPaths, resolveScopedRepoPath } from './security.js';

export interface ScopeOptions {
  /** Files, folders, or glob patterns of Markdown docs to include (relative to `root`). */
  paths?: string[];
  /** Files, folders, or glob patterns to exclude (e.g., recently audited files). */
  exclude?: string[];
  /** Randomly select up to this many candidate Markdown files. */
  sample?: number;
  /** Optional seed for deterministic sampling. */
  seed?: string | number;
}

export interface AuditSelection {
  /** Total candidate Markdown files after `paths` and `exclude` filters (before `sample`). */
  pool: number;
  /** Selected Markdown files for this audit (sorted). */
  files: string[];
  /** Always `true`: forward `exactScope: true` with `auditedFiles` so later calls do not re-expand excluded links. */
  exactScope: true;
  /** True when `sample` reduced `pool` to a strict subset. */
  sampled: boolean;
  paths?: string[];
  exclude?: string[];
  sample?: number;
  seed?: string | number;
}

const DEFAULT_EXCLUDED_DIRS = /(?:^|\/)(?:\.git|node_modules|vendor|dist|build)\//;
const GLOB_META = /[*?{}[\]]/;

function normalizePattern(raw: string): string {
  let p = raw.trim().replace(/\\/g, '/');
  while (p.startsWith('./')) p = p.slice(2);
  p = p.replace(/^\/+/, '').replace(/\/+$/, '');
  return p;
}

/** Validates a user-supplied path/folder/glob pattern against root escapes and empty strings. */
export function validateScopePattern(field: string, raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error(`Empty pattern in \`${field}\`.`);
  const posix = trimmed.replace(/\\/g, '/');
  if (posix.startsWith('/') || /^[A-Za-z]:\//.test(posix)) {
    throw new Error(`Pattern "${raw}" in \`${field}\` must be relative to the repository root.`);
  }
  const segments = posix.split('/');
  if (segments.some((s) => s === '..')) {
    throw new Error(`Pattern "${raw}" in \`${field}\` escapes the repository root.`);
  }
  const norm = normalizePattern(posix);
  if (!norm || isPathEscapingRoot(norm)) {
    throw new Error(`Invalid pattern "${raw}" in \`${field}\`.`);
  }
  return norm;
}

function escapeRegex(ch: string): string {
  return ch.replace(/[.+^$()|[\]\\]/g, '\\$&');
}

/** Compiles a POSIX glob pattern (`*`, `**`, `?`, `{a,b}`) into an anchored RegExp. */
function globToRegExp(pattern: string): RegExp {
  let out = '^';
  for (let i = 0; i < pattern.length; i++) {
    const ch = pattern[i]!;
    if (ch === '*') {
      if (pattern[i + 1] === '*') {
        if (pattern[i + 2] === '/') {
          out += '(?:.+/)?';
          i += 2;
        } else {
          out += '.*';
          i += 1;
        }
      } else {
        out += '[^/]*';
      }
    } else if (ch === '?') {
      out += '[^/]';
    } else if (ch === '{') {
      const end = pattern.indexOf('}', i + 1);
      if (end !== -1 && !pattern.slice(i + 1, end).includes('{')) {
        const alts = pattern
          .slice(i + 1, end)
          .split(',')
          .map((part) => [...part].map(escapeRegex).join(''));
        out += `(?:${alts.join('|')})`;
        i = end;
      } else {
        out += '\\{';
      }
    } else {
      out += escapeRegex(ch);
    }
  }
  out += '$';
  return new RegExp(out);
}

/** Matches a repository-relative POSIX path against an exact file path, directory prefix, or POSIX glob. */
export function matchesScopePattern(relPath: string, rawPattern: string): boolean {
  const path = normalizeRelPath(relPath);
  const pattern = normalizePattern(rawPattern);
  if (!pattern) return false;
  if (!GLOB_META.test(pattern)) {
    return path === pattern || path.startsWith(`${pattern}/`);
  }
  return globToRegExp(pattern).test(path);
}

/** Simple 32-bit FNV-1a hash for deterministic seeding. */
function hashSeed(seed: string | number): number {
  const s = String(seed);
  let h = 0x811c9dc5;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

/** Mulberry32 PRNG returning floats in [0, 1). */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * Randomly selects up to `count` distinct paths from `pool` via Fisher-Yates shuffle.
 * Uses a deterministic PRNG when `seed` is provided and `crypto.randomInt` otherwise.
 */
export function sampleFiles(pool: readonly string[], count: number, seed?: string | number): string[] {
  if (count <= 0) return [];
  if (count >= pool.length) return [...pool].sort();
  const copy = [...pool];
  const nextRand = seed !== undefined ? mulberry32(hashSeed(seed)) : null;
  for (let i = copy.length - 1; i > 0; i--) {
    const j = nextRand ? Math.floor(nextRand() * (i + 1)) : randomInt(i + 1);
    const tmp = copy[i]!;
    copy[i] = copy[j]!;
    copy[j] = tmp;
  }
  return copy.slice(0, count).sort();
}

export function isMarkdownPath(relPath: string): boolean {
  return relPath.toLowerCase().endsWith('.md');
}

export function hasScopeOptions(options?: ScopeOptions): boolean {
  if (!options) return false;
  return (
    (options.paths !== undefined && options.paths.length > 0) ||
    (options.exclude !== undefined && options.exclude.length > 0) ||
    options.sample !== undefined
  );
}

/**
 * Resolves `paths`, `exclude`, and `sample` filters into a concrete, gitignore-safe list
 * of Markdown files inside `root`.
 */
export function selectAuditScope(
  root: string,
  skillFiles: SkillFiles,
  options: ScopeOptions,
): AuditSelection {
  const paths = options.paths?.map((p) => validateScopePattern('paths', p));
  const exclude = options.exclude?.map((p) => validateScopePattern('exclude', p));
  if (options.sample !== undefined && (!Number.isInteger(options.sample) || options.sample < 1)) {
    throw new Error('`sample` must be a positive integer.');
  }

  let candidates: string[];
  if (paths && paths.length > 0) {
    const reader = createFsRepoReader(root);
    const exactPatterns = new Set(paths.filter((p) => !GLOB_META.test(p)));
    const rawMd = reader.listFiles().filter((f) => {
      if (!isMarkdownPath(f)) return false;
      if (DEFAULT_EXCLUDED_DIRS.test(f) && !exactPatterns.has(f)) return false;
      return paths.some((p) => matchesScopePattern(f, p));
    });

    // Enforce security boundaries (sensitive files, root escape) and gitignore.
    const safeMd = rawMd.filter((f) => {
      try {
        resolveScopedRepoPath(root, f);
        return true;
      } catch {
        return false;
      }
    });
    const ignored = gitIgnoredPaths(root, safeMd);
    const matched = safeMd.filter((f) => !ignored.has(f));

    // When not sampling, if a matched file is a standard discovered entry, include its references too.
    const entryRefMap = new Map<string, string[]>();
    for (const e of [...skillFiles.skills, ...skillFiles.instructions]) {
      entryRefMap.set(e.path, e.references);
    }
    const expanded = new Set<string>(matched);
    if (options.sample === undefined) {
      for (const f of matched) {
        const refs = entryRefMap.get(f);
        if (refs) {
          for (const r of refs) expanded.add(r);
        }
      }
    }
    candidates = [...expanded].sort();
  } else {
    const defaults = skillFiles.skills.length ? skillFiles.skills : skillFiles.instructions;
    candidates = [...new Set(defaults.flatMap((e) => [e.path, ...e.references]))].sort();
  }

  if (exclude && exclude.length > 0) {
    candidates = candidates.filter((f) => !exclude.some((p) => matchesScopePattern(f, p)));
  }

  const pool = candidates.length;
  const sampled = options.sample !== undefined && options.sample < pool;
  const files = options.sample !== undefined ? sampleFiles(candidates, options.sample, options.seed) : candidates;

  return {
    pool,
    files,
    exactScope: true,
    sampled,
    ...(paths && paths.length ? { paths } : {}),
    ...(exclude && exclude.length ? { exclude } : {}),
    ...(options.sample !== undefined ? { sample: options.sample } : {}),
    ...(options.seed !== undefined ? { seed: options.seed } : {}),
  };
}
