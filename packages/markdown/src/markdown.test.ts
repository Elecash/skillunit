import { describe, expect, it } from 'vitest';
import {
  BUILT_LINE,
  bodyStart,
  extractCodeSpans,
  findSection,
  indexMarkdown,
  isBuilt,
  locateCodeBlocks,
  locateLists,
  locateTables,
  markdownLines,
  maskInlineCode,
  normalizeSkillPath,
  normalizeTarget,
  parseSections,
  parseTargets,
  resolveHeadingSection,
  slugifyHeading,
  splitTableCells,
  validTarget,
} from './index.js';

describe('@skillunit/markdown shared corpus', () => {
  it('handles YAML frontmatter (--- and ...), BOM, and BUILT_LINE detection', () => {
    const withBom = ['\uFEFF---', 'name: demo', '---', '', BUILT_LINE, '', '# Demo'];
    expect(bodyStart(withBom)).toBe(3);
    expect(isBuilt(withBom)).toBe(true);

    const dottedEnd = ['---', 'name: demo', '...', '', '# Manual'];
    expect(bodyStart(dottedEnd)).toBe(3);
    expect(isBuilt(dottedEnd)).toBe(false);

    // BUILT_LINE below a heading does not mark the file as built.
    expect(isBuilt(['# Manual', '', BUILT_LINE])).toBe(false);
  });

  it('parses duplicate headings, Unicode accents, nested headings, CRLF, and files without final newline', () => {
    const doc = [
      '# Guía de Diseño\r\n',
      '\r\n',
      '## Configuración\r\n',
      '\r\n',
      '### Ejemplos\r\n',
      '\r\n',
      'Config `a`.\r\n',
      '\r\n',
      '## Errores\r\n',
      '\r\n',
      '### Ejemplos\r\n',
      '\r\n',
      'Error `b`.',
    ];
    const sections = parseSections(doc);
    expect(sections.map((s) => [s.slug, s.path, s.headingLine, s.start, s.end])).toEqual([
      ['guía-de-diseño', 'guía-de-diseño', 0, 1, 13],
      ['configuración', 'guía-de-diseño/configuración', 2, 3, 8],
      ['ejemplos', 'guía-de-diseño/configuración/ejemplos', 4, 5, 8],
      ['errores', 'guía-de-diseño/errores', 8, 9, 13],
      ['ejemplos', 'guía-de-diseño/errores/ejemplos', 10, 11, 13],
    ]);
    expect(resolveHeadingSection(sections, 'ejemplos')).toBeNull();
    expect(() => findSection(sections, 'ejemplos', 'GUIDE.md')).toThrow(/ambiguous/);
    expect(findSection(sections, 'configuración/ejemplos').headingLine).toBe(4);
    expect(findSection(sections, 'errores/ejemplos').headingLine).toBe(10);
    expect(slugifyHeading('Keep `SKILL.md` in sync (zero config)')).toBe('keep-skillmd-in-sync-zero-config');
  });

  it('ignores headings and markers inside fenced code blocks and inline backticks', () => {
    const doc = [
      '# Top\n',
      '```md\n',
      '## Fake Heading\n',
      '<!-- su:fake -->1<!-- /su -->\n',
      '<!-- skillunit:start fake -->\n',
      '```\n',
      'Inline `<!-- su:quoted -->x<!-- /su -->` and real <!-- su:ver -->2<!-- /su -->.\n',
      '<!-- su:start note -->\n',
      'Body\n',
      '<!-- su:end note -->\n',
    ];
    expect(parseSections(doc).map((s) => s.slug)).toEqual(['top']);
    expect(parseTargets(doc)).toEqual([
      { kind: 'inline', id: 'ver', start: 6, end: 6, valueStart: 65, valueEnd: 66, value: '2' },
      { kind: 'block', id: 'note', start: 7, end: 9 },
    ]);
    expect(maskInlineCode('a `foo` b ``bar`` c')).toBe('a       b         c');
    expect(extractCodeSpans('use `a | b` and `` `nested` ``')).toEqual(['a | b', '`nested`']);
  });

  it('splits GFM table cells with escaped pipes and inline backticks accurately', () => {
    const row = "| `variant` | `'a' \\| 'b'` | `'c' | 'd'` | plain |";
    expect(splitTableCells(row).map((c) => c.text)).toEqual(['`variant`', "`'a' | 'b'`", "`'c' | 'd'`", 'plain']);

    const doc = [
      '## API\n',
      '\n',
      '| Prop | Type |\n',
      '| --- | --- |\n',
      "| `mode` | `'a' \\| 'b'` |\n",
      '\n',
      '```ts\n',
      'const x = 1;\n',
      '```\n',
      '\n',
      '- one\n',
      '  continued\n',
      '- two\n',
    ];
    const [sec] = parseSections(doc);
    const tables = locateTables(sec!, doc);
    expect(tables).toHaveLength(1);
    expect(tables[0]!.headers).toEqual(['Prop', 'Type']);
    expect(tables[0]!.rows[0]!.cells.map((c) => c.text)).toEqual(['`mode`', "`'a' | 'b'`"]);
    expect(locateCodeBlocks(sec!, doc)).toEqual([{ lang: 'ts', code: 'const x = 1;', openLine: 6, closeLine: 8 }]);
    expect(locateLists(sec!, doc)[0]!.items.map((x) => x.text)).toEqual(['one continued', 'two']);
    expect(indexMarkdown(doc).codeBlocks).toEqual([{ lang: 'ts', openLine: 6, closeLine: 8 }]);
    expect([...markdownLines(doc)]).not.toContain(7);
  });

  it('rejects malformed, nested, duplicate, and unclosed markers', () => {
    expect(() => parseTargets(['<!-- su:a -->open'])).toThrow(/unclosed inline slot/);
    expect(() => parseTargets(['<!-- /su -->'])).toThrow(/unmatched/);
    expect(() => parseTargets(['<!-- su:a -->1<!-- /su --> <!-- su:a -->2<!-- /su -->'])).toThrow(/duplicate marker/);
    expect(() => parseTargets(['<!-- su:start a -->', '<!-- su:b -->1<!-- /su -->', '<!-- su:end a -->'])).toThrow(/nested marker/);
    expect(() => parseTargets(['<!-- skillunit:start a -->', '<!-- su:end a -->'])).toThrow(/unmatched end marker/);
  });

  it('validates and normalizes target paths cleanly', () => {
    expect(validTarget('./AGENTS.md#retries')).toBe(true);
    expect(validTarget('docs/guide.md#parent/child')).toBe(true);
    expect(validTarget('docs/guia.md#configuración/ejemplos')).toBe(true);
    expect(validTarget('../escape.md')).toBe(false);
    expect(validTarget('README.md#bad space')).toBe(false);
    expect(normalizeTarget('./docs/../AGENTS.md#Retries')).toBe('AGENTS.md#retries');
    expect(normalizeSkillPath('./features\\sub\\..\\retries.md')).toBe('features/retries.md');
  });
});
