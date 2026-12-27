/**
 * ATX heading parsing, GitHub-style slugification, and `#section` / `#parent/child` resolution.
 */
import { markdownLines } from './fences.js';

export const ATX_HEADING = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/;

export interface MarkdownSection {
  /** Heading level (1–6). */
  level: number;
  /** Heading text without leading `#` or trailing `#`. */
  title: string;
  /** GitHub-style heading slug, e.g. `delivery-formats`. */
  slug: string;
  /** Full slash-joined heading hierarchy path, e.g. `url-pattern/examples`. */
  path: string;
  /** Zero-based line index of the ATX heading line. */
  headingLine: number;
  /** Zero-based first body line (`headingLine + 1`). */
  start: number;
  /** Zero-based exclusive end line (next heading of level `<= level`, or `lines.length`). */
  end: number;
}

/** GitHub-style slug for an ATX heading title. Preserves Unicode letters and digits. */
export function slugifyHeading(title: string): string {
  const plain = title
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[`*_~]/g, '')
    .trim()
    .toLowerCase();
  return plain
    .replace(/[^\p{L}\p{N}\s_-]+/gu, '')
    .replace(/[\s_]+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
}

/** Parses every ATX heading section in a Markdown document outside frontmatter and fenced code blocks. */
export function parseSections(lines: readonly string[], unfencedIndices?: readonly number[]): MarkdownSection[] {
  const indices = unfencedIndices ?? [...markdownLines(lines)];
  const sections: MarkdownSection[] = [];
  const stack: MarkdownSection[] = [];
  for (const i of indices) {
    const raw = i === 0 ? lines[i]!.replace(/^\uFEFF/, '') : lines[i]!;
    const clean = raw.replace(/\r?\n$/, '');
    const m = ATX_HEADING.exec(clean);
    if (!m) continue;
    const level = m[1]!.length;
    const title = m[2]!.trim();
    const slug = slugifyHeading(title);
    if (!slug) continue;
    while (stack.length && stack[stack.length - 1]!.level >= level) {
      stack.pop()!.end = i;
    }
    const path = stack.length ? `${stack[stack.length - 1]!.path}/${slug}` : slug;
    const section: MarkdownSection = {
      level,
      title,
      slug,
      path,
      headingLine: i,
      start: i + 1,
      end: lines.length,
    };
    sections.push(section);
    stack.push(section);
  }
  return sections;
}

/** Resolves a heading slug or `#parent/child` path ONLY when unambiguous (`matches.length === 1`). */
export function resolveHeadingSection(sections: readonly MarkdownSection[], ref: string): MarkdownSection | null {
  const needle = ref.toLowerCase();
  const matches = needle.includes('/')
    ? sections.filter((s) => s.path === needle || s.path.endsWith(`/${needle}`))
    : sections.filter((s) => s.slug === needle);
  return matches.length === 1 ? matches[0]! : null;
}

/** Finds a heading section by slug (`delivery-formats`) or slash-joined suffix (`url-pattern/examples`), throwing on missing or ambiguous matches. */
export function findSection(sections: readonly MarkdownSection[], ref: string, fileLabel?: string): MarkdownSection {
  const needle = ref.toLowerCase();
  const matches = needle.includes('/')
    ? sections.filter((s) => s.path === needle || s.path.endsWith(`/${needle}`))
    : sections.filter((s) => s.slug === needle);
  const where = fileLabel ? ` in ${fileLabel}` : '';
  if (matches.length === 1) return matches[0]!;
  if (matches.length === 0) {
    const available = sections.map((s) => `#${s.slug}`).slice(0, 12).join(', ');
    throw new Error(`heading #${ref} not found${where}${available ? ` (available: ${available})` : ''}`);
  }
  const options = matches.map((s) => `#${s.path}`).join(', ');
  throw new Error(`heading #${ref} is ambiguous${where}; disambiguate with one of: ${options}`);
}
