/**
 * Read-only `u.section` view over a matched `#heading` Markdown section.
 * Structural Markdown parsing lives in `@skillunit/markdown` (via `../markdown.js`).
 */
import {
  extractCodeSpans,
  locateCodeBlocks,
  locateLists,
  locateTables,
  resolveItems,
  unfencedLineIndices,
  type CodeBlock,
  type MarkdownSection,
} from '../markdown.js';

export {
  extractCodeSpans,
  findSection,
  locateCodeBlocks,
  locateLists,
  locateTables,
  parseSections,
  resolveItems,
  slugifyHeading,
  splitTableCells,
  type CodeBlock,
  type LocatedCodeBlock,
  type LocatedList,
  type LocatedTable,
  type LocatedTableRow,
  type MarkdownSection,
} from '../markdown.js';

export interface SectionView {
  /** Heading title without leading `#`. */
  readonly heading: string;
  /** Normalized heading slug. */
  readonly slug: string;
  /** Trimmed raw Markdown body of the section (lines after the heading up to the next sibling/parent heading). */
  readonly text: string;
  /** All inline backticked code spans outside fenced code blocks, in document order. */
  codes(): string[];
  /** All `http://` and `https://` URLs anywhere in the section (prose, links, HTML attributes, code blocks), in order. */
  urls(): string[];
  /** All fenced code blocks in the section, optionally filtered by language (case-insensitive). */
  codeBlocks(lang?: string): CodeBlock[];
  /**
   * Items from a GFM table column in the section.
   * Pass a column header name (case-insensitive) or 0-based column index (defaults to `0`).
   * Extracts backticked tokens when any cell in the column contains backticks, otherwise trimmed cell text.
   */
  table(column?: string | number): string[];
  /** Trimmed Markdown list items (bulleted or numbered) in the section, outside fenced code blocks. */
  listItems(): string[];
}

const URL_PATTERN = /https?:\/\/[^\s<>"'`)\]]+/g;

/** Builds a read-only `SectionView` over a matched heading section. */
export function createSectionView(section: MarkdownSection, lines: readonly string[]): SectionView {
  const bodyLines = lines.slice(section.start, section.end);
  const rawBody = bodyLines.join('');
  const trimmedText = rawBody.trim();

  return {
    heading: section.title,
    slug: section.slug,
    text: trimmedText,

    codes(): string[] {
      return unfencedLineIndices(section, lines).flatMap((idx) => extractCodeSpans(lines[idx]!.replace(/\r?\n$/, '')));
    },

    urls(): string[] {
      const out: string[] = [];
      let m: RegExpExecArray | null;
      URL_PATTERN.lastIndex = 0;
      while ((m = URL_PATTERN.exec(rawBody)) !== null) {
        const cleaned = m[0].replace(/[.,;:!?]+$/, '');
        if (cleaned) out.push(cleaned);
      }
      return out;
    },

    codeBlocks(lang?: string): CodeBlock[] {
      const blocks = locateCodeBlocks(section, lines).map(({ lang: l, code }) => ({ lang: l, code }));
      if (lang === undefined) return blocks;
      const wanted = lang.toLowerCase();
      return blocks.filter((b) => b.lang === wanted);
    },

    table(column: string | number = 0): string[] {
      const tables = locateTables(section, lines);
      if (!tables.length) throw new Error(`no Markdown table found under #${section.slug}`);

      let colIdx = -1;
      let chosen = tables[0]!;
      if (typeof column === 'number') {
        if (!Number.isInteger(column) || column < 0 || column >= chosen.headers.length) {
          throw new Error(`table column index ${column} out of range under #${section.slug} (columns: ${chosen.headers.join(', ')})`);
        }
        colIdx = column;
      } else {
        const wanted = column.trim().toLowerCase();
        for (const t of tables) {
          const idx = t.headers.findIndex((h) => h.toLowerCase() === wanted);
          if (idx >= 0) {
            chosen = t;
            colIdx = idx;
            break;
          }
        }
        if (colIdx < 0) {
          const allHeaders = tables.flatMap((t) => t.headers).join(', ');
          throw new Error(`table column "${column}" not found under #${section.slug} (available: ${allHeaders})`);
        }
      }

      const entries = chosen.rows.map((row) => {
        const cell = row.cells[colIdx]?.text ?? '';
        return {
          codeSpans: extractCodeSpans(cell).map((s) => s.trim()).filter(Boolean),
          plain: cell.trim(),
        };
      });
      return resolveItems(entries);
    },

    listItems(): string[] {
      return locateLists(section, lines).flatMap((l) => l.items.map((item) => item.text));
    },
  };
}
