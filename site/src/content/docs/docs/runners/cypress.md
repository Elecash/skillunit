---
title: "Generate SKILL.md with Cypress"
description: "Use SkillUnit with Cypress (skillunit/cypress and skillunit/cypress/plugin) to compile and validate SKILL.md agent skills from browser tests."
editUrl: "https://github.com/Elecash/skillunit/edit/main/site/src/content/docs/docs/runners/cypress.md"
---

SkillUnit provides a Cypress entry (`skillunit/cypress`) paired with a Node plugin (`skillunit/cypress/plugin`) tested with Cypress 16.4+.

## Prerequisites

- An ESM project (`"type": "module"` in `package.json`) with `cypress` installed (including the Cypress binary via `npx cypress install` if needed).
- A module to document, for example `src/index.js`:

```js
// src/index.js
export const DEFAULT_TIMEOUT = 10_000;

export function resolveTimeout(options = {}) {
  return options.timeout ?? DEFAULT_TIMEOUT;
}
```

## Quick setup

Because browsers cannot write unit records to disk directly, Cypress uses two halves:

1. Install SkillUnit and initialize `skillunit.yaml` at the project root:

```sh
npm install --save-dev skillunit
npx skillunit init skills/my-skill
```

2. Register the SkillUnit task in `cypress.config.js` at the project root. Set `supportFile: false` unless your project has a `cypress/support/e2e.js` support file:

```js
// cypress.config.js
import { defineConfig } from 'cypress';
import { skillunit } from 'skillunit/cypress/plugin';

export default defineConfig({
  e2e: {
    supportFile: false,
    setupNodeEvents(on, config) {
      skillunit(on, config);
    },
  },
});
```

3. Point `proof.run` in `skillunit.yaml` at Cypress:

```yaml
# skillunit.yaml
skill: ./skills/my-skill
proof:
  run: "npx cypress run --spec 'cypress/e2e/skill.cy.js'"
```

## Writing a skill unit in Cypress

Create `cypress/e2e/skill.cy.js`. The root `setup()` declares `SKILL.md` and its frontmatter. The `unit()` below checks the default timeout.

```js
// cypress/e2e/skill.cy.js
import { setup, unit } from 'skillunit/cypress';
import { DEFAULT_TIMEOUT, resolveTimeout } from '../../src/index.js';

setup('my-skill', {
  file: 'SKILL.md',
  title: 'My Skill',
  description: 'Default timeout behavior for requests.',
  frontmatter: {
    name: 'my-skill',
    description: 'Use when configuring request timeouts.',
  },
});

unit(
  'default-timeout',
  {
    when: 'a request sets no `timeout`.',
    value: `the request waits ${DEFAULT_TIMEOUT / 1000} seconds by default.`,
    values: { seconds: DEFAULT_TIMEOUT / 1000 },
  },
  () => {
    cy.wrap(null).then(() => resolveTimeout()).should('equal', DEFAULT_TIMEOUT);
  },
);
```

Build and verify:

```sh
npx skillunit proof --write
npx skillunit check --dry-run
```

## Cypress-specific behavior

- **Assertion counting:** Counts Cypress `expect`, `.should()`, and `assert`. Commands like `cy.get()` or `cy.contains()` without `.should()` do not count as assertions.
- **Context & config:** The unit body receives Cypress's `this` context as its second argument (for `ctx.skip()`); trailing arguments pass Cypress test configuration (such as `{ retries: 1 }`). Keep the body non-`async` when queueing `cy.*` commands.
- **Source maps:** Keep Cypress source maps enabled so SkillUnit resolves original spec line numbers and `#region` examples accurately.
- **Install from npm:** Install `skillunit` inside `node_modules` (do not symlink it from outside `node_modules`, or Cypress's bundler will follow the Node writer import).

See the full [Proof reference](/docs/proof/) and [CI & GitHub Actions guide](/docs/ci/) for more details.
