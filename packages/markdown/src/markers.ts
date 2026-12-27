/**
 * SkillUnit marker grammar shared between `skillunit` and `@skillunit/mcp`.
 * Supports block markers (`<!-- su:start id -->...<!-- su:end id -->` and legacy `<!-- skillunit:start/end -->`)
 * and inline value slots (`<!-- su:id -->value<!-- /su -->`).
 */
import { markdownLines, maskInlineCode } from './fences.js';

export const MARKER = /^<!--\s*(skillunit|su):(start|end)\s+([a-z0-9]+(?:-[a-z0-9]+)*)\s*-->$/;
export const MARKER_PREFIX = /^<!--\s*(?:skillunit:|su:(?:start|end)\b)/;
export const SU_COMMENT = /<!--\s*(?:su:([^>]*?)|\/su\s*)-->/g;
export const INLINE_SU = /<!--\s*su:[a-z0-9]+(?:-[a-z0-9]+)*\s*-->[\s\S]*?<!--\s*\/su\s*-->/;
export const VALID_MARKER_ID = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

export interface BlockMarker {
  kind: 'block';
  id: string;
  /** Zero-based lines of the opening and closing comments. */
  start: number;
  end: number;
}

export interface InlineSlot {
  kind: 'inline';
  id: string;
  /** Zero-based line containing the inline slot. */
  start: number;
  end: number;
  /** Character offsets in `lines[start]` for the content between `<!-- su:id -->` and `<!-- /su -->`. */
  valueStart: number;
  valueEnd: number;
  value: string;
}

export type TargetMarker = BlockMarker | InlineSlot;

/** Parses all block markers and inline value slots in a Markdown document outside frontmatter, fences, and inline code. */
export function parseTargets(lines: readonly string[]): TargetMarker[] {
  const markers: TargetMarker[] = [];
  const seen = new Set<string>();
  let open: { id: string; prefix: string; start: number } | undefined;

  const claimId = (id: string, lineNumber: number) => {
    if (seen.has(id)) throw new Error(`duplicate marker for ${id} on line ${lineNumber}`);
    seen.add(id);
  };

  for (const i of markdownLines(lines)) {
    const rawLine = lines[i]!;
    const trimmed = (i === 0 ? rawLine.replace(/^\uFEFF/, '') : rawLine).trim();
    const masked = maskInlineCode(rawLine);

    if (MARKER_PREFIX.test(trimmed)) {
      const match = MARKER.exec(trimmed);
      if (!match) throw new Error(`malformed SkillUnit marker on line ${i + 1}`);
      const prefix = match[1]!;
      const kind = match[2]!;
      const id = match[3]!;
      if (kind === 'start') {
        if (open) throw new Error(`nested block ${id} inside ${open.id} on line ${i + 1}`);
        claimId(id, i + 1);
        open = { id, prefix, start: i };
      } else {
        if (!open || open.id !== id || open.prefix !== prefix) {
          throw new Error(`unmatched end marker for ${id} on line ${i + 1}`);
        }
        markers.push({ kind: 'block', id, start: open.start, end: i });
        open = undefined;
      }
      continue;
    }

    const tokens: Array<{ isClose: boolean; id?: string; start: number; end: number }> = [];
    SU_COMMENT.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = SU_COMMENT.exec(masked)) !== null) {
      if (m[1] === undefined) {
        tokens.push({ isClose: true, start: m.index, end: m.index + m[0].length });
      } else {
        const id = m[1].trim();
        if (!VALID_MARKER_ID.test(id)) throw new Error(`malformed SkillUnit marker on line ${i + 1}`);
        tokens.push({ isClose: false, id, start: m.index, end: m.index + m[0].length });
      }
    }
    if (!tokens.length) continue;

    if (open) throw new Error(`nested marker inside ${open.id} on line ${i + 1}`);

    let t = 0;
    while (t < tokens.length) {
      const tok = tokens[t]!;
      if (tok.isClose) throw new Error(`unmatched <!-- /su --> on line ${i + 1}`);
      const id = tok.id!;
      const next = tokens[t + 1];
      if (next?.isClose) {
        claimId(id, i + 1);
        markers.push({
          kind: 'inline',
          id,
          start: i,
          end: i,
          valueStart: tok.end,
          valueEnd: next.start,
          value: rawLine.slice(tok.end, next.start),
        });
        t += 2;
        continue;
      }
      throw new Error(
        `unclosed inline slot ${id} on line ${i + 1}: close it with <!-- /su -->, or target a heading (file.md#heading-slug) with u.syncTable() / u.syncList()`,
      );
    }
  }
  if (open) throw new Error(`missing end marker for ${open.id}`);
  return markers;
}

/** Returns only block markers (`<!-- su:start/end -->` and `<!-- skillunit:start/end -->`). */
export function parseBlocks(lines: readonly string[]): BlockMarker[] {
  return parseTargets(lines).filter((m): m is BlockMarker => m.kind === 'block');
}
