import { describe, expect, it } from 'vitest';
import { frameOf } from './frame.js';

/** Paths of a project: each is read whole, whatever is in it. */
const FILES = [
  '/home/me/p/a.test.js',
  '/home/me/My Project/a.test.js',
  '/home/me/@work/p/a.test.js',
  '/home/me/p (old)/a.test.js',
  '/home/me/p (old)',
  '/home/me/@a (/b) @/c d/a.test.js',
  '/home/me/at /x/a.test.js',
  '/home/me/a:1:2/a.test.js',
  'file:///home/me/@work/My%20Project/p%20(old)/a.test.js',
  'C:\\Users\\My Name\\@work\\a.test.js',
  'C:/Users/My Name/a.test.js',
  'http://localhost:56523/__cypress/tests?p=cypress/e2e/a (b).cy.js',
  'http://localhost:5173/__cypress/src//@fs/p/cypress/component/a.cy.js',
];

describe('a frame of a stack', () => {
  it.each(FILES)('%s', (file) => {
    const frame = { file, line: 7, column: 3 };
    for (const line of [
      `    at f (${file}:7:3)`,
      `    at Object.<anonymous> (${file}:7:3)`,
      `    at async f (${file}:7:3)`,
      `    at new Suite (${file}:7:3)`,
      `    at Object.run [as fn] (${file}:7:3)`,
      `    at ${file}:7:3`,
      `    at async ${file}:7:3`,
      `f@${file}:7:3`,
      `@${file}:7:3`,
      `  at f (${file}:7:3)  `,
    ]) {
      expect(frameOf(line), line).toEqual(frame);
    }
  });

  it.each(['Error: at f (x)', '    at <anonymous>', '    at Array.map (<anonymous>)', '    at native', '    at eval (eval at f (/p/a.test.js:1:2), <anonymous>:3:4)', '    at f (/p/a.test.js)', 'Error: expected 1:2:3', '[native code]', ''])(
    'is none: %s',
    (line) => expect(frameOf(line)).toBeUndefined(),
  );
});
