# <img src="https://raw.githubusercontent.com/Elecash/skillunit/main/docs/assets/logo.svg" alt="" width="32" height="32" align="absmiddle" /> SkillUnit

[![CI](https://github.com/Elecash/skillunit/actions/workflows/ci.yml/badge.svg)](https://github.com/Elecash/skillunit/actions/workflows/ci.yml) [![npm](https://img.shields.io/npm/v/skillunit)](https://www.npmjs.com/package/skillunit) [![MCP](https://img.shields.io/npm/v/%40skillunit%2Fmcp?label=%40skillunit%2Fmcp)](https://www.npmjs.com/package/@skillunit/mcp) [![Docs](https://img.shields.io/badge/docs-skillunit.dev-4ADE80)](https://skillunit.dev/docs/)

**Keep AI instructions in sync with your code.** SkillUnit checks `SKILL.md`, `AGENTS.md`, `CLAUDE.md` and other Markdown files with your existing test runner.

If your code allows five retries but your docs still say three, the test fails. You can update just the number and keep the surrounding prose.

## Quick start

Install SkillUnit in a project that uses Vitest. The second command installs an optional skill for your coding agent.

```sh
npm install --save-dev skillunit
npx skills add https://github.com/Elecash/skillunit --skill skillunit
```

Suppose `AGENTS.md` says how often your client retries a request.

```md
## Retries

The client retries failed requests up to 3 times.
```

Use the same constant as your client.

```js
// src/config.js
export const MAX_RETRIES = 3;
```

```ts
// retries.test.ts
import { unit } from 'skillunit/vitest';
import { MAX_RETRIES } from './src/config.js';

unit('retries', { target: './AGENTS.md#retries' }, (u) => {
  u.syncMatch(/up to \d+ times/, `up to ${MAX_RETRIES} times`);
});
```

Run `npx vitest run`. Change `MAX_RETRIES` to `5` and run it again to see the failure. Run `npx vitest run -u` to update the sentence in place. This example needs no configuration file or model key.

## Audit existing instructions

Add the [read-only MCP server](https://github.com/Elecash/skillunit/tree/main/packages/mcp#readme) to your coding agent. The audit method works with any language (optional static hints scan JS/TS only) and adds no dependencies to your project.

```sh
npx add-mcp @skillunit/mcp --name skillunit-audit
```

> Audit this repository’s skills and agent instructions against the code with SkillUnit.

Review each finding, skip or accept it, then ask your agent to apply the fixes or add tests as well.

## Learn more

[Supported runners](https://skillunit.dev/docs/proof/#runners) include Vitest, `node:test`, Jest, Mocha, Jasmine, Bun, Playwright Test and Cypress.

[Sync tables and examples](https://skillunit.dev/docs/proof/#update-one-block) · [Generate a skill](https://skillunit.dev/docs/example/) · [Test agent decisions](https://skillunit.dev/docs/questions/) · [Set up CI](https://skillunit.dev/docs/ci/)

## License

[MIT](https://github.com/Elecash/skillunit/blob/main/LICENSE) © Raúl Jiménez
