/**
 * Where a line of a bundle comes from. A test in a browser runs from a bundle, so the stack of its
 * declaration names that: its source map says the file and the line in the project. This module
 * imports nothing, so it runs in the browser.
 */

/** A frame of a stack: the lines and the columns start at 1. */
export interface Frame {
  url: string;
  line: number;
  column: number;
}

/** A line of a source, as the source map names it. */
export interface SourceLine {
  source: string;
  line: number;
}

export interface SourceMap {
  sources: (string | null)[];
  sourceRoot?: string;
  mappings: string;
}

const FRAME = /(?:\(|@|\bat )(https?:\/\/[^()\s]+?):(\d+):(\d+)\)?\s*$/;

/** The frames of a stack that are in a file the browser loaded, the last call first. */
export function framesOf(stack: string | undefined): Frame[] {
  return (stack ?? '').split('\n').flatMap((line) => {
    const m = FRAME.exec(line);
    return m ? [{ url: m[1]!, line: Number(m[2]), column: Number(m[3]) }] : [];
  });
}

/** Where a file says its source map is, if it says: a `data:` URL, or a path from the file. */
export function mapUrlOf(text: string): string | undefined {
  return [...text.matchAll(/^\/\/[#@] sourceMappingURL=(\S+)\s*$/gm)].at(-1)?.[1];
}

const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** The numbers of one segment of `mappings`, in base 64 VLQ. */
function numbers(segment: string): number[] {
  const out: number[] = [];
  let value = 0;
  let shift = 0;
  for (const c of segment) {
    const digit = DIGITS.indexOf(c);
    value += (digit & 31) << shift;
    shift += 5;
    if (digit & 32) continue;
    out.push(value & 1 ? -(value >> 1) : value >> 1);
    value = shift = 0;
  }
  return out;
}

/** The lines of the sources that places of the file come from, in their order, without the ones that come from none. */
export function sourceLines(map: SourceMap, places: { line: number; column: number }[]): (SourceLine | undefined)[] {
  const found: (SourceLine | undefined)[] = places.map(() => undefined);
  // A source and a line are given as the difference from the segment before, over the whole file.
  let source = 0;
  let line = 0;
  map.mappings.split(';').forEach((segments, row) => {
    const here = places.map((p, i) => ({ ...p, i })).filter((p) => p.line === row + 1);
    let column = 0;
    for (const segment of segments ? segments.split(',') : []) {
      const [columns = 0, sources, lines = 0] = numbers(segment);
      column += columns;
      if (sources === undefined) continue;
      source += sources;
      line += lines;
      const name = map.sources[source];
      // The last segment that starts at the place or before it.
      for (const p of here) if (column <= p.column - 1 && name) found[p.i] = { source: `${map.sourceRoot ?? ''}${name}`, line: line + 1 };
    }
  });
  return found;
}
