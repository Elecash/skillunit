import { describe, expect, it } from 'vitest';
import { renderUnifiedDiff } from './diff.js';

describe('renderUnifiedDiff (RC1 #8 line endings and final newlines)', () => {
  it('returns empty string for byte-identical LF and CRLF inputs', () => {
    expect(renderUnifiedDiff('a.md', 'one\ntwo\n', 'one\ntwo\n')).toBe('');
    expect(renderUnifiedDiff('a.md', 'one\r\ntwo\r\n', 'one\r\ntwo\r\n')).toBe('');
    expect(renderUnifiedDiff('a.md', 'one\ntwo', 'one\ntwo')).toBe('');
  });

  it('exposes removing or adding only a final newline', () => {
    const removed = renderUnifiedDiff('references/api.md', 'line 1\nline 2\n', 'line 1\nline 2');
    expect(removed).not.toBe('');
    expect(removed).toContain('--- a/references/api.md');
    expect(removed).toContain('+++ b/references/api.md');
    expect(removed).toContain('-line 2');
    expect(removed).toContain('+line 2');
    expect(removed).toContain('\\ No newline at end of file');

    const added = renderUnifiedDiff('references/api.md', 'line 1\nline 2', 'line 1\nline 2\n');
    expect(added).not.toBe('');
    expect(added).toContain('\\ No newline at end of file');
  });

  it('exposes LF <-> CRLF line-ending-only changes', () => {
    const crlfToLf = renderUnifiedDiff('a.md', 'one\r\ntwo\r\n', 'one\ntwo\n');
    expect(crlfToLf).not.toBe('');
    expect(crlfToLf).toContain('-one\r');
    expect(crlfToLf).toContain('+one');

    const lfToCrlf = renderUnifiedDiff('a.md', 'one\ntwo\n', 'one\r\ntwo\r\n');
    expect(lfToCrlf).not.toBe('');
    expect(lfToCrlf).toContain('+one\r');
  });

  it('renders missing files and empty final heading updates cleanly', () => {
    const missing = renderUnifiedDiff('references/api.md', null, '# API\n');
    expect(missing).toContain('--- /dev/null');
    expect(missing).toContain('+++ b/references/api.md');
    expect(missing).toContain('+# API');

    const noNewline = renderUnifiedDiff('AGENTS.md', '## API', '## API\n\nDetails');
    expect(noNewline).toContain('-## API');
    expect(noNewline).toContain('+## API');
    expect(noNewline).toContain('+Details');
    expect(noNewline).toContain('\\ No newline at end of file');
  });
});
