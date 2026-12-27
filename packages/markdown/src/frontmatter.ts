/**
 * YAML frontmatter and SkillUnit generated-file banner helpers.
 * Pure string logic with zero Node imports so browser bundles stay clean.
 */

/** Marker placed at the top of files generated wholly by `setup()`. */
export const BUILT_LINE = "<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->";

/** Returns the 0-based line index after leading YAML frontmatter (`---` ... `---` / `...`), or `0` when absent. */
export function bodyStart(lines: readonly string[]): number {
  const first = lines[0]?.replace(/^\uFEFF/, '').trim();
  if (first !== '---') return 0;
  const end = lines.findIndex((l, n) => n > 0 && (l.trim() === '---' || l.trim() === '...'));
  return end > 0 ? end + 1 : 0;
}

/** True when the first non-blank line after optional frontmatter is `BUILT_LINE`. */
export function isBuilt(lines: readonly string[]): boolean {
  let i = bodyStart(lines);
  while (i < lines.length && lines[i]!.trim() === '') i++;
  return lines[i]?.replace(/^\uFEFF/, '').trim() === BUILT_LINE;
}
