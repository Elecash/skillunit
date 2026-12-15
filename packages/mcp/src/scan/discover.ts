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

const DEFAULT_MAX_MD_FILES = 64;
const DEFAULT_MAX_MD_BYTES = 256 * 1024;
const DEFAULT_MAX_REF_DEPTH = 4;

/**
 * Matches standard skill locations anywhere in the repository (excluding tests, fixtures,
 * vendored trees, and node_modules):
 * - root `SKILL.md`
 * - `(any-dir/)?(skills|.agents/skills|.claude/skills|.cursor/skills)/**\/SKILL.md`
 */
export function isStandardSkillPath(relPath: string): boolean {
  const p = normalizeRelPath(relPath);
  if (
    /(?:^|\/)(?:node_modules|vendor|dist|build|__tests__|__fixtures__|fixtures|test|tests|evals\/fixtures)\//.test(
      p,
    )
  ) {
    return false;
  }
  if (p === 'SKILL.md') return true;
  if (/(?:^|\/)(?:skills|\.agents\/skills|\.claude\/skills|\.cursor\/skills)\/(?:.+\/)?SKILL\.md$/.test(p)) {
    return true;
  }
  return false;
}

function stripInlineCodeSpans(line: string): string {
  // Replace inline code spans (`...`, ``...``, etc.) with spaces of equal length
  return line.replace(/(`+)[^`]*?\1/g, (m) => ' '.repeat(m.length));
}

function extractRelativeMarkdownLinks(content: string): string[] {
  const targets: string[] = [];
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
      targets.push(raw);
    }
  }
  return targets;
}

export function discoverSkillsAndReferences(
  reader: RepoReader,
  options: {
    explicitSkillPaths?: string[];
    maxMarkdownFiles?: number;
    maxMarkdownBytes?: number;
    maxReferenceDepth?: number;
    /** Files to leave out, as if they were not there: neither read nor followed. */
    exclude?: ReadonlySet<string>;
  } = {},
): DiscoveryResult {
  const maxFiles = options.maxMarkdownFiles ?? DEFAULT_MAX_MD_FILES;
  const maxBytes = options.maxMarkdownBytes ?? DEFAULT_MAX_MD_BYTES;
  const maxDepth = options.maxReferenceDepth ?? DEFAULT_MAX_REF_DEPTH;

  const allRepoFiles = reader.listFiles();
  const entryPaths: string[] = [];

  if (options.explicitSkillPaths && options.explicitSkillPaths.length > 0) {
    for (const ep of options.explicitSkillPaths) {
      entryPaths.push(normalizeRelPath(ep));
    }
  } else {
    for (const f of allRepoFiles) {
      if (isStandardSkillPath(f)) entryPaths.push(f);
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

    if (item.depth < maxDepth) {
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
