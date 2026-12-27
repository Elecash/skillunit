/**
 * Pure relative path normalization and `file.md#heading-slug` target parsing.
 * Zero Node imports so browser bundles stay clean.
 */

export const TARGET_HEADING = /^[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*(?:\/[\p{L}\p{N}]+(?:-[\p{L}\p{N}]+)*)*$/u;

/** True when `path` is absolute or climbs out of its folder. */
export function leavesFolder(path: string): boolean {
  if (/^(?:\/|\\|[a-zA-Z]:)/.test(path)) return true;
  let depth = 0;
  for (const part of path.split(/[\\/]/)) {
    if (part === '' || part === '.') continue;
    if (part === '..') depth--;
    else depth++;
    if (depth < 0) return true;
  }
  return false;
}

/** Normalized path inside a skill folder, with `/` separators and no leading `./` or `..` segments. */
export function normalizeSkillPath(path: string): string {
  const parts: string[] = [];
  for (const part of path.split(/[\\/]/)) {
    if (part === '' || part === '.') continue;
    if (part === '..') parts.pop();
    else parts.push(part);
  }
  return parts.join('/');
}

/** Splits a target string into its normalized Markdown file path and optional heading slug (`file.md#heading`). */
export function parseTarget(target: string): { file: string; heading?: string } {
  const trimmed = target.trim();
  const hash = trimmed.indexOf('#');
  if (hash < 0) return { file: normalizeSkillPath(trimmed) };
  return {
    file: normalizeSkillPath(trimmed.slice(0, hash)),
    heading: trimmed.slice(hash + 1).toLowerCase(),
  };
}

/** True when `target` is a valid relative `.md` path (with optional `#heading` or `#parent/child`). */
export function validTarget(target: unknown): target is string {
  if (typeof target !== 'string') return false;
  const trimmed = target.trim();
  if (!trimmed || /[\r\n]/.test(trimmed)) return false;
  const hash = trimmed.indexOf('#');
  const rawFile = hash < 0 ? trimmed : trimmed.slice(0, hash);
  const rawHeading = hash < 0 ? undefined : trimmed.slice(hash + 1);
  if (!rawFile || leavesFolder(rawFile)) return false;
  const file = normalizeSkillPath(rawFile);
  if (!file || !/\.md$/i.test(file)) return false;
  if (rawHeading !== undefined) {
    if (!rawHeading || !TARGET_HEADING.test(rawHeading.toLowerCase())) return false;
  }
  return true;
}

/** Normalizes a valid target path while preserving any `#heading` suffix. */
export function normalizeTarget(target: string): string {
  const { file, heading } = parseTarget(target);
  return heading !== undefined ? `${file}#${heading}` : file;
}
