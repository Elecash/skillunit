/** Never run: the typecheck compiles it, so the types of each entry give its runner's own context, from the built package. */
import type { TestInfo } from '@playwright/test';
import type { TestContext } from 'node:test';
import { defineConfig } from 'cypress';
import * as bun from 'skillunit/bun';
import * as cypress from 'skillunit/cypress';
import { skillunit } from 'skillunit/cypress/plugin';
import * as jasmine from 'skillunit/jasmine';
import * as jest from 'skillunit/jest';
import * as mocha from 'skillunit/mocha';
import * as node from 'skillunit/node-test';
import * as playwright from 'skillunit/playwright';

const spec = { when: 'x.', do: 'y.' };

node.unit('a', spec, (u, t) => {
  const context: TestContext = t;
  u.example('text', context.name);
}, { timeout: 50 });
jest.unit('a', spec, (u) => u.example('text', 'x'), 5000);
mocha.unit('a', spec, (_u, ctx) => {
  ctx.timeout(50);
  ctx.skip();
});
jasmine.unit('a', spec, (_u, self) => self.client, 5000);
bun.unit('a', spec, (_u, ctx) => {
  const none: undefined = ctx;
  return none;
});
playwright.unit('a', spec, (_u, info) => {
  const context: TestInfo = info;
  context.skip();
}, { tag: '@skill' });

cypress.unit('a', spec, (_u, ctx) => ctx.skip(), { retries: 1 });
defineConfig({
  e2e: {
    setupNodeEvents(on, config) {
      skillunit(on, config);
    },
  },
});

for (const entry of [node, jest, mocha, jasmine, bun, playwright, cypress]) {
  entry.unit.skip('b', spec);
  entry.setup('tinylib', { file: 'SKILL.md', title: 'T', description: 'D.', frontmatter: { name: 'tinylib', description: 'D.' } });
  entry.ask('c', { scenario: 's.', question: 'q?', expect: 'yes' });
  const text: string = entry.and(entry.code(['a', 'b']));
  entry.or([text]);
}
