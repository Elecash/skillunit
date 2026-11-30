/**
 * Reads a frame of a stack: V8's `at f (file:1:2)` and `at file:1:2`, and `f@file:1:2` elsewhere.
 * The file is a path, as it is on the disk, or an address. A path may have spaces, `@` and
 * parentheses, so it is found by how it starts, not by the characters it may not have: the first
 * `(`, `at` or `@` that a `/`, a drive or a scheme comes after. This module imports nothing.
 */

/** The file as the stack has it; the line and the column start at 1. */
export interface Frame {
  file: string;
  line: number;
  column: number;
}

/** How a file starts: `/`, `\\`, or a scheme such as `file:` or the drive of Windows. */
const FILE = String.raw`((?:[\\/]|[A-Za-z][\w+.-]*:).*?)`;
const PLACE = String.raw`:(\d+):(\d+)`;
const V8_IN_FUNCTION = new RegExp(String.raw`^\s*at .*? \(${FILE}${PLACE}\)\s*$`);
const V8 = new RegExp(String.raw`^\s*at (?:async )?${FILE}${PLACE}\s*$`);
const OTHERS = new RegExp(String.raw`^.*?@${FILE}${PLACE}\s*$`);

export function frameOf(line: string): Frame | undefined {
  // Code of `eval` has no file of its own: what is there is the place of the `eval`.
  if (/^\s*at .*? \(eval at /.test(line)) return undefined;
  const m = /^\s*at /.test(line) ? (V8_IN_FUNCTION.exec(line) ?? V8.exec(line)) : OTHERS.exec(line);
  return m ? { file: m[1]!, line: Number(m[2]), column: Number(m[3]) } : undefined;
}
