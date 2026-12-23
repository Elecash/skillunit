import type { DeclaredHeadingTarget, Passage } from '../review.js';
import type { CandidateHeadingTarget } from '../targets.js';
import type { StaticOp } from './operations.js';
import { indexMarkdown, parseSections, resolveHeadingSection, sectionBlocks, type MarkdownSection } from './sections.js';
import { countSyncMatches } from './sync-match.js';

type Blocks = ReturnType<typeof sectionBlocks>;

/** Only an unambiguous inline match (or an explicit all option) identifies a passage. */
function inlineMatches(op: Extract<StaticOp, { kind: 'sync-match' }>, section: MarkdownSection, lines: string[], passages: Passage[]) {
  const hits: number[] = [];
  let total = 0;
  for (let i = section.start; i < section.end; i++) {
    const matches = countSyncMatches(lines[i]!, op.matcher);
    total += matches;
    if (total > 1 && !op.all) return [];
    if (matches) hits.push(i + 1);
  }
  return passages.filter((p) => hits.some((line) => p.start <= line && line <= p.end));
}

function matchingTable(tables: Blocks['tables'], column: string | number) {
  if (typeof column === 'number') {
    const first = tables[0];
    return first && column < first.headers.length ? first : undefined;
  }
  const wanted = column.trim().toLowerCase();
  return tables.find((t) => t.headers.some((h) => h.toLowerCase() === wanted));
}

// Markdown block offsets start at zero. Passage lines start at one and include both ends.
function matchedPassages(op: StaticOp, section: MarkdownSection, lines: string[], passages: Passage[], blocks: Blocks): Passage[] {
  const { codeBlocks, tables, lists } = blocks;
  switch (op.kind) {
    case 'sync-match':
      return inlineMatches(op, section, lines, passages);
    case 'sync-code':
    case 'sync-region':
    case 'section-code': {
      const matching = op.lang === undefined ? codeBlocks : codeBlocks.filter((b) => b.lang === op.lang);
      const selected = op.kind === 'section-code' ? matching : matching.slice(op.index, op.index + 1);
      return passages.filter((p) => p.kind === 'code' && selected.some((b) => p.start === b.openLine + 1 && p.end === b.closeLine + 1));
    }
    case 'sync-table':
    case 'section-table': {
      const table = op.kind === 'sync-table' ? tables[op.index] : matchingTable(tables, op.column);
      if (!table) return [];
      return passages.filter((p) => p.kind === 'table' && p.start === table.headerLine + 1 && p.end === table.endLine);
    }
    case 'sync-list': {
      const list = lists[op.index];
      if (!list) return [];
      return passages.filter((p) => p.kind === 'list-item' && p.start > list.startLine && p.end <= list.endLine);
    }
    case 'section-list':
      return passages.filter((p) => p.kind === 'list-item');
    case 'section-write':
      return passages;
    case 'section-read':
      return [];
  }
}

/**
 * Matches statically detected candidate heading targets against `lines` and `passages` of one file.
 * Only marks passages matched by specific, unambiguous ops; never claims verification or treats a
 * general section read as proof of every passage in the section.
 */
export function applyDeclaredHeadingTargets(
  lines: string[],
  passages: Passage[],
  candidates: readonly CandidateHeadingTarget[],
): DeclaredHeadingTarget[] {
  if (!candidates.length) return [];
  const index = indexMarkdown(lines);
  const sections = parseSections(lines, index.indices);
  const declared: DeclaredHeadingTarget[] = [];

  for (const cand of candidates) {
    const section = resolveHeadingSection(sections, cand.heading);
    if (!section) continue;

    const opLabels = new Set<DeclaredHeadingTarget['ops'][number]>();
    for (const op of cand.ops) {
      if (op.kind === 'section-table' || op.kind === 'section-code' || op.kind === 'section-list') opLabels.add('section-read');
      else opLabels.add(op.kind);
    }
    declared.push({
      unitId: cand.unitId,
      testFile: cand.testFile,
      line: cand.line,
      target: cand.target,
      sectionPath: section.path,
      ops: [...opLabels],
    });

    const sectionPassages = passages.filter((p) => p.start - 1 >= section.start && p.end - 1 < section.end);
    if (!sectionPassages.length) continue;

    const blocks = sectionBlocks(lines, section, index);
    const matches = new Set<Passage>();
    for (const op of cand.ops) {
      for (const p of matchedPassages(op, section, lines, sectionPassages, blocks)) matches.add(p);
    }

    const ref = { unitId: cand.unitId, testFile: cand.testFile, line: cand.line, target: cand.target };
    for (const p of matches) {
      if (p.tied) continue;
      p.targeted = true;
      p.declaredTargets = p.declaredTargets ? [...p.declaredTargets, ref] : [ref];
    }
  }

  return declared;
}
