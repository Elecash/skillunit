---
title: "Generate SKILL.md with Cypress"
description: "Use SkillUnit with Cypress (skillunit/cypress and skillunit/cypress/plugin) to compile and validate SKILL.md agent skills from browser tests."
editUrl: "https://github.com/Elecash/skillunit/edit/main/site/src/content/docs/docs/runners/cypress.md"
---

SkillUnit provides a Cypress entry (`skillunit/cypress`) paired with a Node plugin (`skillunit/cypress/plugin`) tested with Cypress 16.4+.

## Quick setup

Because browsers cannot write unit records to disk directly, Cypress uses two halves:

1. Register the SkillUnit task in `cypress.config.js`:

```js
import { defineConfig } from 'cypress';
import { skillunit } from 'skillunit/cypress/plugin';

export default defineConfig({
  e2e: {
    setupNodeEvents(on, config) {
      skillunit(on, config);
    },
  },
});
```

2. Point `proof.run` in `skillunit.yaml` at Cypress:

```yaml
skill: ./skills/my-skill
proof:
  run: "npx cypress run --spec 'cypress/e2e/skill.cy.js'"
```

## Writing a skill unit in Cypress

Import `setup`, `unit`, `ask`, and helpers from `skillunit/cypress`:

```js
import { setup, unit } from 'skillunit/cypress';
import { DEFAULT_TIMEOUT, resolveTimeout } from '../../src/index.js';

setup('timeouts', {
  file: 'features/timeouts.md',
  title: 'Timeouts',
  when: 'Configure request timeouts',
  description: 'Default timeout behavior.',
});

unit(
  'default-timeout',
  {
    when: 'a request sets no `timeout`.',
    value: `it waits ${DEFAULT_TIMEOUT / 1000} seconds.`,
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
- **Source maps:** Keep Cypress source maps enabled so SkillUnit resolves original spec line numbers and `#region` examples accurately.
- **Install from npm:** Install `skillunit` inside `node_modules` (do not symlink it from outside `node_modules`, or Cypress's bundler will follow the Node writer import).

See the full [Proof reference](/docs/proof/) and [CI & GitHub Actions guide](/docs/ci/) for more details.
