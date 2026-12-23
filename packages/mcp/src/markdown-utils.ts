// Shared Markdown boundaries for passage grouping and heading targets. All indices are zero-based.
export const FENCE = /^\s*(`{3,}|~{3,})/;
export const TABLE_DELIMITER = /^\s*\|?\s*:?-+:?\s*(?:\|\s*:?-+:?\s*)*\|?\s*$/;

/** The line after the YAML front matter, as the core finds it. */
export function bodyStart(lines: string[]): number {
  if (lines[0]?.trim() !== '---') return 0;
  const end = lines.findIndex((l, n) => n > 0 && (l.trim() === '---' || l.trim() === '...'));
  return end > 0 ? end + 1 : 0;
}

interface Fence {
  openLine: number;
  closeLine: number | null;
  lang: string;
}

/** An unclosed fence hides the rest of the file, but cannot be a sync target. */
export function* codeFences(lines: string[]): Generator<Fence> {
  let open: { marker: string; openLine: number; lang: string } | undefined;
  for (let i = bodyStart(lines); i < lines.length; i++) {
    const line = lines[i]!;
    const match = FENCE.exec(line);
    if (!match) continue;
    const marker = match[1]!;
    const info = line.slice(match[0].length).trim();
    if (!open) {
      open = { marker, openLine: i, lang: info.split(/\s+/, 1)[0]!.toLowerCase() };
    } else if (marker[0] === open.marker[0] && marker.length >= open.marker.length && !info) {
      yield { openLine: open.openLine, closeLine: i, lang: open.lang };
      open = undefined;
    }
  }
  if (open) yield { openLine: open.openLine, closeLine: null, lang: open.lang };
}

export function fencesOf(lines: string[]): Map<number, number> {
  const fences = new Map<number, number>();
  for (const { openLine, closeLine } of codeFences(lines)) fences.set(openLine, closeLine ?? lines.length - 1);
  return fences;
}
