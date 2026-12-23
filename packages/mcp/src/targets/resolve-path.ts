import { posix } from 'node:path';
import type { RepoReader } from '../scan/repo-reader.js';
import { MAX_FILE_READ_BYTES, resolveScopedRepoPath } from '../security.js';

/** Parses `skill:` from `skillunit.yaml` content without importing a YAML parser. */
function parseSkillYamlDir(raw: string): string | false | null {
  for (const line of raw.split(/\r?\n/)) {
    const m = /^\s*skill\s*:\s*(.+?)\s*(?:#.*)?$/.exec(line);
    if (!m) continue;
    const value = m[1]!.trim().replace(/^["']|["']$/g, '');
    if (value === 'false') return false;
    return value || null;
  }
  return null;
}

function* ancestors(file: string) {
  let dir = posix.dirname(file);
  while (dir !== '.' && dir !== '/') {
    yield dir;
    dir = posix.dirname(dir);
  }
  yield '';
}

/** The YAML cache belongs to one scan of one checkout. */
export function createTargetResolver(reader: RepoReader, auditedPaths: readonly string[], allowedYamlFiles: ReadonlySet<string>) {
  const { root } = reader;
  const audited = new Set(auditedPaths);
  const yamlCache = new Map<string, string | false | null>();
  const readSkillYaml = (yamlRel: string): string | false | null => {
    if (yamlCache.has(yamlRel)) return yamlCache.get(yamlRel)!;
    let result: string | false | null = null;
    try {
      resolveScopedRepoPath(root, yamlRel);
      const read = reader.readFile(yamlRel, MAX_FILE_READ_BYTES);
      if (!('skippedReason' in read)) {
        result = parseSkillYamlDir(read.content);
      }
    } catch {
      result = null;
    }
    yamlCache.set(yamlRel, result);
    return result;
  };

  function scopedPath(base: string, file: string): string | null {
    try {
      return resolveScopedRepoPath(root, base ? posix.join(base, file) : file).normalizedRel;
    } catch {
      return null;
    }
  }

  return (testFile: string, file: string): string | null => {
    // An explicit skill directory takes precedence over any package boundary.
    let nearestPackage: string | undefined;
    for (const dir of ancestors(testFile)) {
      const yaml = posix.join(dir, 'skillunit.yaml');
      if (allowedYamlFiles.has(yaml)) {
        const skill = readSkillYaml(yaml);
        if (!skill) return null;
        const path = scopedPath(posix.join(dir, skill), file);
        return path && audited.has(path) ? path : null;
      }
      if (nearestPackage === undefined && reader.fileExists(posix.join(dir, 'package.json'))) nearestPackage = dir;
    }

    // A package-local file shadows the root even when it is outside the audit.
    const local = scopedPath(nearestPackage ?? '', file);
    if (local && reader.fileExists(local)) return audited.has(local) ? local : null;
    if (!nearestPackage) return null;
    const fallback = scopedPath('', file);
    return fallback && audited.has(fallback) ? fallback : null;
  };
}
