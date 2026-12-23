export const MAX_REGEX_LENGTH = 200;
const ALLOWED_REGEX_FLAGS = /^[gimu]*$/;
const UNSAFE_REGEX_META = new Set(['.', '*', '+', '?', '^', '$', '(', ')', '{', '}', '|', ']']);

export type SyncMatchMatcher =
  | { kind: 'literal'; text: string; ignoreCase: boolean }
  | { kind: 'prefix-digits-suffix'; prefix: string; suffix: string; ignoreCase: boolean };

function isAsciiDigit(code: number): boolean {
  return code >= 48 && code <= 57;
}

function isAsciiWordChar(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95;
}

/**
 * Conservatively parses a JS regex literal into a linear matcher without constructing a `RegExp`.
 * Only recognizes pure literal text (with safe punctuation escapes) or a literal prefix + one
 * digit class (`\d+` or `[0-9]+`) + literal suffix (where the suffix does not start with a digit).
 * Arbitrary or ambiguous patterns return `null` so their passages remain unknown.
 */
export function parseSyncMatchRegex(text: string): SyncMatchMatcher | null {
  if (!text.startsWith('/')) return null;
  const lastSlash = text.lastIndexOf('/');
  if (lastSlash <= 0) return null;
  const source = text.slice(1, lastSlash);
  const flags = text.slice(lastSlash + 1);
  if (!source || source.length > MAX_REGEX_LENGTH || !ALLOWED_REGEX_FLAGS.test(flags)) return null;
  if (/[\r\n]/.test(source)) return null;

  const ignoreCase = flags.includes('i');
  let hasDigits = false;
  let prefix = '';
  let suffix = '';
  const append = (ch: string) => {
    if (hasDigits) suffix += ch;
    else prefix += ch;
  };

  for (let i = 0; i < source.length; i++) {
    const ch = source[i]!;
    if (ch === '\\') {
      if (i + 1 >= source.length) return null;
      const next = source[i + 1]!;
      if (next === 'd' && source[i + 2] === '+') {
        if (hasDigits) return null;
        const after = source[i + 3];
        if (after === '?' || after === '+' || after === '*') return null;
        hasDigits = true;
        i += 2;
        continue;
      }
      if (isAsciiWordChar(next)) return null;
      append(next);
      i += 1;
      continue;
    }
    if (ch === '[') {
      if (!hasDigits && source.startsWith('[0-9]+', i)) {
        const after = source[i + 6];
        if (after === '?' || after === '+' || after === '*') return null;
        hasDigits = true;
        i += 5;
        continue;
      }
      return null;
    }
    if (UNSAFE_REGEX_META.has(ch)) return null;
    append(ch);
  }

  if (!hasDigits) {
    return prefix.length > 0 ? { kind: 'literal', text: prefix, ignoreCase } : null;
  }
  if (suffix.length > 0 && isAsciiDigit(suffix.charCodeAt(0))) return null;
  return { kind: 'prefix-digits-suffix', prefix, suffix, ignoreCase };
}

/** Linear-time non-overlapping match counter for conservative `syncMatch` patterns (no `RegExp`). */
export function countSyncMatches(line: string, matcher: SyncMatchMatcher): number {
  const hay = matcher.ignoreCase ? line.toLowerCase() : line;
  if (matcher.kind === 'literal') {
    const needle = matcher.ignoreCase ? matcher.text.toLowerCase() : matcher.text;
    if (!needle.length) return 0;
    let count = 0;
    let pos = 0;
    while (pos <= hay.length - needle.length) {
      const idx = hay.indexOf(needle, pos);
      if (idx === -1) break;
      count++;
      pos = idx + needle.length;
    }
    return count;
  }

  const pre = matcher.ignoreCase ? matcher.prefix.toLowerCase() : matcher.prefix;
  const suf = matcher.ignoreCase ? matcher.suffix.toLowerCase() : matcher.suffix;
  let lastRunStart = -1;
  let lastRunEnd = -1;
  const digitRunEnd = (start: number): number => {
    if (start >= lastRunStart && start < lastRunEnd) return lastRunEnd;
    let end = start;
    while (end < hay.length && isAsciiDigit(hay.charCodeAt(end))) end++;
    if (end > start) {
      lastRunStart = start;
      lastRunEnd = end;
    }
    return end;
  };

  let count = 0;
  let pos = 0;
  if (pre.length === 0) {
    while (pos < hay.length) {
      if (!isAsciiDigit(hay.charCodeAt(pos))) {
        pos++;
        continue;
      }
      const digitsEnd = digitRunEnd(pos);
      if (hay.startsWith(suf, digitsEnd)) {
        count++;
        pos = digitsEnd + suf.length;
      } else {
        pos = digitsEnd;
      }
    }
    return count;
  }

  while (pos <= hay.length - pre.length) {
    const idx = hay.indexOf(pre, pos);
    if (idx === -1) break;
    const digitsStart = idx + pre.length;
    const digitsEnd = digitRunEnd(digitsStart);
    if (digitsEnd > digitsStart && hay.startsWith(suf, digitsEnd)) {
      count++;
      pos = digitsEnd + suf.length;
    } else {
      pos = idx + 1;
    }
  }
  return count;
}
