import { dirname, posix } from 'node:path';
import { isPathEscapingRoot, normalizeRelPath, type RepoReader } from './repo-reader.js';
import type { SkippedFile } from './types.js';

export interface DiscoveredMarkdownFile {
  path: string;
  content: string;
  bytes: number;
  isEntrySkill: boolean;
  referencedFrom: string | null;
}

export interface DiscoveryResult {
  skillsDiscovered: string[];
  files: DiscoveredMarkdownFile[];
  skippedFiles: SkippedFile[];
  incompleteReasons: string[];
}

const DEFAULT_MAX_MD_FILES = 256;
const DEFAULT_MAX_MD_BYTES = 256 * 1024;
const DEFAULT_MAX_REF_DEPTH = 4;

const REPO_META_DOCS = new Set([
  'readme.md',
  'changelog.md',
  'contributing.md',
  'code_of_conduct.md',
  'security.md',
  'claude.md',
  'agents.md',
  'license.md',
  'skill.md',
]);

const EXCLUDED_DIRS =
  /(?:^|\/)(?:node_modules|vendor|dist|build|__tests__|__fixtures__|__snapshots__|fixtures|testdata|test|tests|evals\/fixtures|\.git)\//;

/**
 * Matches `SKILL.md` files anywhere in the repository, excluding tests, fixtures,
 * snapshots, vendored trees, build outputs, and `node_modules`:
 * - root `SKILL.md`
 * - standard trees (`skills/`, `.agents/skills/`, `.claude/skills/`, `.cursor/skills/`)
 * - singular `skill/SKILL.md`, `integrations/<name>/SKILL.md`, package-local `SKILL.md`, etc.
 */
export function isStandardSkillPath(relPath: string): boolean {
  const p = normalizeRelPath(relPath);
  if (EXCLUDED_DIRS.test(p)) return false;
  return p === 'SKILL.md' || p.endsWith('/SKILL.md');
}

/**
 * Matches `CLAUDE.md` and `AGENTS.md` instruction files anywhere in the repository,
 * with the same excluded-directory rules as `isStandardSkillPath`.
 */
export function isInstructionPath(relPath: string): boolean {
  const p = normalizeRelPath(relPath);
  if (EXCLUDED_DIRS.test(p)) return false;
  return (
    p === 'CLAUDE.md' ||
    p.endsWith('/CLAUDE.md') ||
    p === 'AGENTS.md' ||
    p.endsWith('/AGENTS.md')
  );
}

function stripInlineCodeSpans(line: string): string {
  // Replace inline code spans (`...`, ``...``, etc.) with spaces of equal length
  return line.replace(/(`+)[^`]*?\1/g, (m) => ' '.repeat(m.length));
}

const RELATIVE_MD_SPAN = /^(?:\.\.?\/)*[A-Za-z0-9@._-]+(?:\/[A-Za-z0-9@._-]+)*\.md$/;

function extractBacktickMarkdownPaths(line: string): string[] {
  const targets: string[] = [];
  for (const m of line.matchAll(/(`+)([^`]+?)\1/g)) {
    const raw = m[2]!.trim().split('#')[0]!.split('?')[0]!.trim();
    if (!raw || /^https?:\/\//i.test(raw) || /^mailto:/i.test(raw)) continue;
    if (!RELATIVE_MD_SPAN.test(raw)) continue;
    const base = posix.basename(raw).toLowerCase();
    if (REPO_META_DOCS.has(base)) continue;
    targets.push(raw);
  }
  return targets;
}

function extractRelativeMarkdownLinks(content: string): string[] {
  const targets: string[] = [];
  const seen = new Set<string>();
  const add = (raw: string) => {
    if (!seen.has(raw)) {
      seen.add(raw);
      targets.push(raw);
    }
  };
  const lines = content.split('\n');
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;

  for (const line of lines) {
    const fm = line.match(/^\s*(`{3,}|~{3,})/);
    if (fm) {
      const marker = fm[1]!;
      if (!inFence) {
        inFence = true;
        fenceChar = marker[0]!;
        fenceLen = marker.length;
        continue;
      } else if (marker[0] === fenceChar && marker.length >= fenceLen) {
        inFence = false;
        continue;
      }
    }
    if (inFence) continue;
    const clean = stripInlineCodeSpans(line);
    const linkRe = /\[[^\]]+\]\(([^)\s]+)\)/g;
    for (const m of clean.matchAll(linkRe)) {
      const raw = m[1]!.split('#')[0]!.split('?')[0]!.trim();
      if (!raw || /^https?:\/\//i.test(raw) || /^mailto:/i.test(raw)) continue;
      if (!raw.toLowerCase().endsWith('.md')) continue;
      add(raw);
    }
    for (const raw of extractBacktickMarkdownPaths(line)) {
      add(raw);
    }
  }
  return targets;
}

export function discoverSkillsAndReferences(
  reader: RepoReader,
  options: {
    explicitSkillPaths?: string[];
    /** Entry-file predicate when `explicitSkillPaths` is omitted. Default: `isStandardSkillPath`. */
    entryMatcher?: (relPath: string) => boolean;
    maxMarkdownFiles?: number;
    maxMarkdownBytes?: number;
    maxReferenceDepth?: number;
    /** Follow outgoing Markdown links from entries. Default: true. */
    followReferences?: boolean;
    /** Files to leave out, as if they were not there: neither read nor followed. */
    exclude?: ReadonlySet<string>;
  } = {},
): DiscoveryResult {
  const maxFiles = options.maxMarkdownFiles ?? DEFAULT_MAX_MD_FILES;
  const maxBytes = options.maxMarkdownBytes ?? DEFAULT_MAX_MD_BYTES;
  const maxDepth = options.maxReferenceDepth ?? DEFAULT_MAX_REF_DEPTH;
  const followReferences = options.followReferences ?? true;
  const matchEntry = options.entryMatcher ?? isStandardSkillPath;

  const allRepoFiles = reader.listFiles();
  const entryPaths: string[] = [];

  if (options.explicitSkillPaths && options.explicitSkillPaths.length > 0) {
    for (const ep of options.explicitSkillPaths) {
      entryPaths.push(normalizeRelPath(ep));
    }
  } else {
    for (const f of allRepoFiles) {
      if (matchEntry(f)) entryPaths.push(f);
    }
  }

  entryPaths.sort();
  reader.prefetchFiles?.(entryPaths, maxBytes);
  const skillsDiscovered: string[] = [];
  const files: DiscoveredMarkdownFile[] = [];
  const skippedFiles: SkippedFile[] = [];
  const incompleteReasons: string[] = [];
  const visited = new Set<string>();

  const queue: Array<{ path: string; depth: number; isEntry: boolean; from: string | null }> =
    entryPaths.map((p) => ({ path: p, depth: 0, isEntry: true, from: null }));

  while (queue.length > 0) {
    const item = queue.shift()!;
    const norm = normalizeRelPath(item.path);

    if (isPathEscapingRoot(norm)) {
      skippedFiles.push({ path: item.path, reason: 'path escapes repository root' });
      continue;
    }
    if (visited.has(norm)) continue;
    visited.add(norm);
    if (options.exclude?.has(norm)) continue;

    if (files.length >= maxFiles) {
      skippedFiles.push({ path: norm, reason: `exceeds maxMarkdownFiles (${maxFiles})` });
      incompleteReasons.push(`Markdown file limit (${maxFiles}) reached`);
      continue;
    }

    const read = reader.readFile(norm, maxBytes);
    if ('skippedReason' in read) {
      skippedFiles.push({ path: norm, reason: read.skippedReason });
      if (item.isEntry) {
        incompleteReasons.push(`Entry skill unreadable: ${norm} (${read.skippedReason})`);
      }
      continue;
    }

    if (item.isEntry) skillsDiscovered.push(norm);
    files.push({
      path: norm,
      content: read.content,
      bytes: read.bytes,
      isEntrySkill: item.isEntry,
      referencedFrom: item.from,
    });

    if (followReferences && item.depth < maxDepth) {
      const baseDir = dirname(norm) === '.' ? '' : dirname(norm);
      const refs = extractRelativeMarkdownLinks(read.content);
      for (const ref of refs) {
        const resolved = baseDir ? posix.normalize(posix.join(baseDir, ref)) : posix.normalize(ref);
        if (isPathEscapingRoot(resolved)) {
          skippedFiles.push({ path: ref, reason: `reference from ${norm} escapes repository root` });
          continue;
        }
        if (!visited.has(resolved) && reader.fileExists(resolved)) {
          queue.push({ path: resolved, depth: item.depth + 1, isEntry: false, from: norm });
        }
      }
    }
  }

  return { skillsDiscovered, files, skippedFiles, incompleteReasons };
}
