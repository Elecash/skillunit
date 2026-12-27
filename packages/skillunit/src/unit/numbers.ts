/**
 * Prose number verification: numbers typed into a unit backed by a test body must be derived from
 * code and listed in `values`. Zero Node imports.
 */
import type { UnitSpec } from './types.js';

/** The spec has a mistake that the test cannot run with. */
export class UnitSpecError extends Error {
  override name = 'UnitSpecError';
}

const ORDERED_LIST_PREFIX = /(^|\n)[ \t]*\d+[.)](?=[ \t]+)/g;
const NON_QUANTITY_TOKEN = /(?<![\p{L}\d_.])\d+(?:st|nd|rd|th|[dD]|[kK]|dm)\b/gu;
const NUMBER = /(?<![\p{L}\d_.]|\p{L}-)\d+(?:_\d+)*(?:\.\d+)?/gu;

/** The numbers of `text`, as written, in order. */
export function numbersIn(text: string): string[] {
  const cleaned = text.replace(ORDERED_LIST_PREFIX, '$1 ').replace(NON_QUANTITY_TOKEN, ' ');
  return cleaned.match(NUMBER) ?? [];
}

/** Two numbers are the same when they are equal once `_` is taken out. */
const numeric = (written: string) => Number(written.replaceAll('_', ''));

/** The text of a unit the number rule reads, by its label. */
type NumberedText = Pick<UnitSpec, 'when' | 'do' | 'value' | 'decide' | 'paths' | 'unknown' | 'evenWhen' | 'values'>;

/**
 * Throws a `UnitSpecError` when the text of a unit has a number that none of its `values` is.
 */
export function checkNumbers(id: string, spec: NumberedText): void {
  const allowed = new Set<number>();
  for (const v of Object.values(spec.values ?? {})) {
    if (typeof v === 'number') allowed.add(v);
    else if (typeof v === 'string') for (const n of numbersIn(v)) allowed.add(numeric(n));
  }
  const labels: [string, string | undefined][] = [
    ['`When`', spec.when],
    ['`Do`', spec.do],
    ['`Value`', spec.value],
    ['`Decide`', spec.decide],
    ...(spec.paths ?? []).map((p): [string, string] => [`the path \`${p.path}\``, p.when]),
    ['`Unknown`', spec.unknown],
    ['`Even when`', spec.evenWhen],
  ];
  for (const [label, text] of labels) {
    if (typeof text !== 'string') continue;
    const typed = numbersIn(text).find((n) => !allowed.has(numeric(n)));
    if (typed === undefined) continue;
    throw new UnitSpecError(
      `unit \`${id}\`: the number ${typed} in ${label} is none of the unit's \`values\`. Give the value a name in the code, build the sentence from that name, and list it in \`values\``,
    );
  }
}
