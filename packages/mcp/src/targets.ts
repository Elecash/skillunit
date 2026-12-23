// Discover literal heading targets in local tests. A declaration gives the agent a test to
// inspect before adding another one. It says nothing about whether that test passes.
import { createFsRepoReader } from './scan/repo-reader.js';
import { MAX_FILE_READ_BYTES, gitIgnoredPaths, isSensitivePath } from './security.js';
import { createTargetResolver } from './targets/resolve-path.js';
import { unitTargets } from './targets/unit-calls.js';
import type { StaticOp } from './targets/operations.js';

const JS_TS_EXT = /\.(?:[cm]?[jt]sx?)$/i;
const TEST_FILE_PATTERN = /(?:\.(?:test|spec|cy)\.[^./]+|(?:^|\/)(?:test|tests|__tests__|spec|specs|e2e)\/[^/]+)$/i;
const MAX_TEST_FILES = 200;

export interface CandidateHeadingTarget {
  unitId: string | null;
  testFile: string;
  line: number;
  heading: string;
  target: string;
  ops: StaticOp[];
}

/**
 * Scans local SkillUnit test files (read-only, bounded) for unambiguous literal `#heading` targets
 * pointing at any file in `auditedPaths`. Returns a map of audited Markdown path -> candidate targets.
 */
export function scanDeclaredHeadingTargets(root: string, auditedPaths: readonly string[]): Map<string, CandidateHeadingTarget[]> {
  const byFile = new Map<string, CandidateHeadingTarget[]>();
  if (!auditedPaths.length) return byFile;

  const reader = createFsRepoReader(root);
  const allRepoFiles = reader.listFiles();
  const allCandidates = allRepoFiles.filter((p) => JS_TS_EXT.test(p) && TEST_FILE_PATTERN.test(p) && !isSensitivePath(p));
  if (!allCandidates.length) return byFile;

  const allSkillYamls = allRepoFiles.filter((p) => (p === 'skillunit.yaml' || p.endsWith('/skillunit.yaml')) && !isSensitivePath(p));
  const ignored = gitIgnoredPaths(root, [...allCandidates, ...allSkillYamls]);
  const allowedYamlFiles = new Set(allSkillYamls.filter((p) => !ignored.has(p)));
  const resolveTarget = createTargetResolver(reader, auditedPaths, allowedYamlFiles);

  const candidates = allCandidates
    .filter((p) => !ignored.has(p))
    .sort((a, b) => {
      const aSkill = /skill/i.test(a) ? 0 : 1;
      const bSkill = /skill/i.test(b) ? 0 : 1;
      return aSkill - bSkill || a.localeCompare(b);
    })
    .slice(0, MAX_TEST_FILES);

  for (const relPath of candidates) {
    const read = reader.readFile(relPath, MAX_FILE_READ_BYTES);
    if ('skippedReason' in read) continue;
    for (const { file, heading, unitId, line, ops } of unitTargets(relPath, read.content)) {
      const resolved = resolveTarget(relPath, file);
      if (!resolved) continue;
      const list = byFile.get(resolved) ?? [];
      list.push({ unitId, testFile: relPath, line, heading, target: `${resolved}#${heading}`, ops });
      byFile.set(resolved, list);
    }
  }

  return byFile;
}
