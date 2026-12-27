import {
  ATX_HEADING,
  indexMarkdown,
  locateLists,
  locateTables,
  parseSections,
  resolveHeadingSection,
  slugifyHeading,
  type MarkdownIndex,
  type MarkdownSection,
} from '../markdown.js';

export { ATX_HEADING, indexMarkdown, parseSections, resolveHeadingSection, slugifyHeading, type MarkdownSection };

export function sectionBlocks(lines: string[], section: MarkdownSection, index: MarkdownIndex) {
  const indices = index.indices.filter((i) => i >= section.start && i < section.end);
  return {
    codeBlocks: index.codeBlocks.filter((b) => b.openLine >= section.start && b.closeLine < section.end),
    tables: locateTables(section, lines, indices),
    lists: locateLists(section, lines, indices),
  };
}
