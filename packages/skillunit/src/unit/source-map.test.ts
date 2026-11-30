import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { framesOf, mapUrlOf, sourceLines, type SourceMap } from './source-map.js';

const SOURCE = `import { unit } from './skillunit.js';

type Gone = { a: string };
interface AlsoGone { b: number }

for (const n of ['a', 'b']) {
  unit(\`computed-\${n}\`, {}, () => {});
}

const declare = (id: string) =>
  unit(id, {}, () => {});
`;

describe('a source map', () => {
  const out = ts.transpileModule(SOURCE, { fileName: 'a.cy.ts', compilerOptions: { target: ts.ScriptTarget.ES2015, module: ts.ModuleKind.ESNext, sourceMap: true } });
  const map = JSON.parse(out.sourceMapText!) as SourceMap;
  const at = (needle: string) => {
    const before = out.outputText.slice(0, out.outputText.indexOf(needle));
    return { line: before.split('\n').length, column: before.length - before.lastIndexOf('\n') };
  };

  it('gives the line of the source for a place in the file, and nothing for one it does not cover', () => {
    const loop = at('unit(`');
    const helper = at('unit(id');
    expect(loop.line).not.toBe(7);
    expect(sourceLines(map, [loop, helper, { line: 999, column: 1 }])).toEqual([{ source: 'a.cy.ts', line: 7 }, { source: 'a.cy.ts', line: 11 }, undefined]);
    // A place inside a segment is of the segment that starts before it.
    expect(sourceLines(map, [{ ...loop, column: loop.column + 2 }])).toEqual([{ source: 'a.cy.ts', line: 7 }]);
  });

  it('counts the sources and the lines over the whole file, with numbers of several digits and negative ones', () => {
    // Line 1: source 0, line 1; line 2: source 1, line 1001; line 3: source 0, line 2; line 4: a segment with no source.
    const two: SourceMap = { sources: ['a.js', 'b.js'], sourceRoot: 'src/', mappings: 'AAAA;ACw+BA;ADv+BA;A' };
    expect(sourceLines(two, [1, 2, 3, 4].map((line) => ({ line, column: 1 })))).toEqual([{ source: 'src/a.js', line: 1 }, { source: 'src/b.js', line: 1001 }, { source: 'src/a.js', line: 2 }, undefined]);
  });

  it('a source the map has no name for is none', () => {
    expect(sourceLines({ sources: [null], mappings: 'AAAA' }, [{ line: 1, column: 1 }])).toEqual([undefined]);
  });
});

describe('where a map is', () => {
  it('reads the last comment that starts a line, and not one in a string', () => {
    expect(mapUrlOf('x;\n//# sourceMappingURL=old.map\nconst s = "//# sourceMappingURL=no.map";\n//# sourceMappingURL=a.js.map\n')).toBe('a.js.map');
    expect(mapUrlOf('const s = "//# sourceMappingURL=no.map";')).toBeUndefined();
  });
});

describe('the frames of a stack', () => {
  it('of files the browser loaded, in V8 and in other engines', () => {
    const url = 'http://localhost:56523/__cypress/tests?p=cypress/e2e/a.cy.js';
    const v8 = ['Error', `    at helper (${url}:18:10)`, `    at eval (${url}:86:36)`, `    at ${url}:193:3`, '    at node:internal/x:1:1', '    at <anonymous>'].join('\n');
    expect(framesOf(v8)).toEqual([[18, 10], [86, 36], [193, 3]].map(([line, column]) => ({ file: url, line, column })));
    expect(framesOf(`helper@${url}:18:10\n@${url}:86:36`)).toEqual([[18, 10], [86, 36]].map(([line, column]) => ({ file: url, line, column })));
    // Vite serves a file that is outside its root, and the spec itself, at an address with an `@`.
    const vite = 'http://localhost:5173/__cypress/src//@fs/p/cypress/component/a.cy.js';
    expect(framesOf(`    at ${vite}:8:3\n    at f (${vite}:9:3)\nf@${vite}:10:3`)).toEqual([8, 9, 10].map((line) => ({ file: vite, line, column: 3 })));
    expect(framesOf(undefined)).toEqual([]);
  });
});
