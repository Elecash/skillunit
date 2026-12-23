import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteDir = path.resolve(__dirname, '..');
const repoRoot = path.resolve(siteDir, '..');
const sourceDocsDir = path.join(repoRoot, 'docs');
const targetDocsDir = path.join(siteDir, 'src', 'content', 'docs', 'docs');
const publicDir = path.join(siteDir, 'public');
const publicDocsDir = path.join(publicDir, 'docs');
const publicRunnersDir = path.join(publicDocsDir, 'runners');

const SITE_URL = 'https://skillunit.dev';

const DOCS_META = {
  'index.md': {
    title: 'Quick Start',
    description:
      'Get started with SkillUnit in minutes: install the package and skill, let your coding agent write your skill tests, or set up by hand.',
  },
  'style-guide.md': {
    title: 'Writing the Tests of a Skill',
    description:
      'Best practices for authoring SkillUnit tests: building the list from source code, writing proved units, declared units, and decision questions.',
  },
  'units.md': {
    title: 'The Kinds of Unit: Fact, Rule & Decision',
    description:
      'Learn how SkillUnit facts, rules, and decisions map from TypeScript or JavaScript unit tests into structured SKILL.md instructions.',
  },
  'proof.md': {
    title: 'Proof — Compile SKILL.md or Target Blocks from Unit Tests',
    description:
      'Reference for target blocks in existing Markdown, setup() (including nested indexes), unit(), key(), exportNames(), test runners, and the JSON unit contract.',
  },
  'questions.md': {
    title: 'Questions for the Decision Model & MCP Servers',
    description:
      'Test SKILL.md guidelines, in-memory JSON state, and local stdio MCP servers (skillunit/inspect-mcp) using closed questions and decision models.',
  },
  'configuration.md': {
    title: 'Configuration (skillunit.yaml)',
    description:
      'Complete reference for skillunit.yaml: skill path (or skill: false for MCP/state-only suites), proof.run, thresholds, credentials, and decision models.',
  },
  'cli.md': {
    title: 'Command Line (CLI) Reference',
    description:
      'Reference for skillunit init, proof, test, and check commands, flags, reporters, exit codes, dry runs, and borderline verdicts.',
  },
  'ci.md': {
    title: 'CI & GitHub Actions',
    description:
      'Stop SKILL.md drift in pull requests with GitHub Actions, safe fork PR handling via --dry-run, and decision-model cost control.',
  },
};

const DOC_SLUGS = new Map([
  ['index.md', '/docs/'],
  ['style-guide.md', '/docs/style-guide/'],
  ['units.md', '/docs/units/'],
  ['proof.md', '/docs/proof/'],
  ['questions.md', '/docs/questions/'],
  ['configuration.md', '/docs/configuration/'],
  ['cli.md', '/docs/cli/'],
  ['ci.md', '/docs/ci/'],
]);

function rewriteLinksForHtml(markdown) {
  let out = markdown;

  out = out.replace(
    /\]\(([a-z0-9-]+\.md)(#[a-z0-9-]+)?\)/gi,
    (match, file, hash = '') => {
      const route = DOC_SLUGS.get(file);
      if (!route) return match;
      return `](${route}${hash})`;
    },
  );

  out = out.replace(
    /\]\(https:\/\/github\.com\/Elecash\/skillunit\/blob\/main\/docs\/([a-z0-9-]+\.md)(#[a-z0-9-]+)?\)/gi,
    (match, file, hash = '') => {
      const route = DOC_SLUGS.get(file);
      if (!route) return match;
      return `](${route}${hash})`;
    },
  );

  out = out.replace(
    /\]\(https:\/\/github\.com\/Elecash\/skillunit#quick-start\)/g,
    '](/docs/)',
  );

  return out;
}

function rewriteLinksForMarkdown(markdown) {
  let out = markdown;

  // Rewrite relative docs/*.md links to absolute skillunit.dev/docs/*.md URLs.
  out = out.replace(
    /\]\(([a-z0-9-]+\.md)(#[a-z0-9-]+)?\)/gi,
    (match, file, hash = '') => {
      if (!DOC_SLUGS.has(file)) return match;
      return `](${SITE_URL}/docs/${file}${hash})`;
    },
  );

  // Rewrite GitHub docs/*.md links to skillunit.dev/docs/*.md URLs.
  out = out.replace(
    /\]\(https:\/\/github\.com\/Elecash\/skillunit\/blob\/main\/docs\/([a-z0-9-]+\.md)(#[a-z0-9-]+)?\)/gi,
    (match, file, hash = '') => {
      if (!DOC_SLUGS.has(file)) return match;
      return `](${SITE_URL}/docs/${file}${hash})`;
    },
  );

  // Rewrite Starlight internal routes (/docs/foo/ or /docs/runners/bar/) to .md URLs.
  out = out.replace(
    /\]\(\/docs\/(runners\/[a-z0-9-]+|[a-z0-9-]+)\/(#[a-z0-9-]+)?\)/gi,
    (_, slug, hash = '') => `](${SITE_URL}/docs/${slug}.md${hash})`,
  );
  out = out.replace(
    /\]\(\/docs\/(#[a-z0-9-]+)?\)/gi,
    (_, hash = '') => `](${SITE_URL}/docs/index.md${hash})`,
  );

  return out;
}

function stripLeadingH1(markdown) {
  return markdown.replace(/^#\s+[^\n]+\n+/, '');
}

function parseFrontmatter(markdown) {
  const match = markdown.match(/^---\n([\s\S]*?)\n---\n+([\s\S]*)$/);
  if (!match) return { title: '', body: markdown };
  const titleMatch = match[1].match(/^title:\s*(.+)$/m);
  const title = titleMatch ? titleMatch[1].trim().replace(/^["']|["']$/g, '') : '';
  return { title, body: match[2] };
}

fs.mkdirSync(targetDocsDir, { recursive: true });
fs.rmSync(publicDocsDir, { recursive: true, force: true });
fs.mkdirSync(publicRunnersDir, { recursive: true });

const fullDocsSections = [];

// 1. Sync root /docs/*.md -> Starlight content + public/docs/*.md (raw Markdown for agents)
for (const [filename, meta] of Object.entries(DOCS_META)) {
  const srcPath = path.join(sourceDocsDir, filename);
  const raw = fs.readFileSync(srcPath, 'utf8');
  const withoutH1 = stripLeadingH1(raw);
  const htmlBody = rewriteLinksForHtml(withoutH1);
  const mdBody = rewriteLinksForMarkdown(withoutH1).trim();

  const frontmatter = [
    '---',
    `title: ${JSON.stringify(meta.title)}`,
    `description: ${JSON.stringify(meta.description)}`,
    `editUrl: ${JSON.stringify(`https://github.com/Elecash/skillunit/edit/main/docs/${filename}`)}`,
    '---',
    '',
  ].join('\n');

  fs.writeFileSync(path.join(targetDocsDir, filename), frontmatter + htmlBody, 'utf8');

  const publicMd = `# ${meta.title}\n\n> ${meta.description}\n\n${mdBody}\n`;
  fs.writeFileSync(path.join(publicDocsDir, filename), publicMd, 'utf8');

  fullDocsSections.push(
    `# ${meta.title}\nSource: ${SITE_URL}/docs/${filename}\n\n${mdBody}`,
  );
}

// 2. Emit clean .md mirrors for site-authored pages (example.md + runners/*.md)
const extraPages = [
  {
    src: path.join(targetDocsDir, 'example.md'),
    dest: path.join(publicDocsDir, 'example.md'),
    urlPath: '/docs/example.md',
  },
  ...fs
    .readdirSync(path.join(targetDocsDir, 'runners'))
    .filter((f) => f.endsWith('.md'))
    .sort()
    .map((file) => ({
      src: path.join(targetDocsDir, 'runners', file),
      dest: path.join(publicRunnersDir, file),
      urlPath: `/docs/runners/${file}`,
    })),
];

for (const page of extraPages) {
  const raw = fs.readFileSync(page.src, 'utf8');
  const { title, body } = parseFrontmatter(raw);
  const mdBody = rewriteLinksForMarkdown(body).trim();
  const publicMd = `# ${title}\n\n${mdBody}\n`;
  fs.writeFileSync(page.dest, publicMd, 'utf8');
  fullDocsSections.push(`# ${title}\nSource: ${SITE_URL}${page.urlPath}\n\n${mdBody}`);
}

// 3. Generate llms.txt linking directly to the clean .md endpoints
const llmsTxt = `# SkillUnit

> SkillUnit keeps agent instructions in sync with code using your existing test runner.

- **Existing Markdown**. Use \`unit(id, { target: "./AGENTS.md#retries" }, body)\` to check a heading in any Markdown document. Read it with \`u.section\` or sync specific values with \`u.syncMatch\`, \`u.syncRegion\`, \`u.syncTable\`, \`u.syncList\` and \`u.syncCodeBlock\`. Vitest can check and update these targets without HTML markers, a config file or a model key.
- **Generated skills**. Declare \`SKILL.md\` and any reference files with \`setup()\`. Configure \`proof.run\` in \`skillunit.yaml\`. Run \`skillunit proof --write\` to generate the files and \`skillunit proof\` to check them.
- **Optional decision tests**. Ask closed questions about Markdown or JSON state, including MCP tool descriptions from \`inspectMcp\`. A decision model tests the guidance. It cannot guarantee that an agent will follow it.

Supported test runners: Vitest, node:test, Jest, Mocha, Jasmine, Bun, Playwright Test, Cypress, any JS runner via \`createUnit()\`, and any other language via the JSON unit contract.
Supported decision models: TypeSafe (default), OpenAI Decisions, Gemini Decisions, Cloudflare Workers AI (Clef), or a custom adapter.
Compatible with AI coding agents that read Agent Skills (SKILL.md / agentskills.io / skills.sh): Claude Code, Cursor, Codex, GitHub Copilot, Windsurf, Cline, Antigravity.

Install: \`npm install --save-dev skillunit\`
Agent skill install: \`npx skills add https://github.com/Elecash/skillunit --skill skillunit\`
Audit existing instructions in SKILL.md, AGENTS.md or CLAUDE.md by adding the MCP server \`@skillunit/mcp\` to a coding agent (\`npx add-mcp @skillunit/mcp --name skillunit-audit\`) and naming the files you want to audit. The agent finds contradictions. The server checks citations and shows a review without running project code or editing the checkout.
License: MIT

## Documentation

- [Quick Start](https://skillunit.dev/docs/index.md): 3-step agent setup, installation, \`skillunit init\`, and manual setup
- [Example: tinyfetch](https://skillunit.dev/docs/example.md): complete test-to-SKILL.md walkthrough
- [Benchmarks](https://skillunit.dev/benchmarks/): ten-project author-independent blind study on Claude Opus 5.5 and Sonnet 5.5 (1,920 runs) comparing existing skills, \`target\` blocks, and full SkillUnit builds, with CI drift checks and links to upstream fixes
- [Writing the tests of a skill](https://skillunit.dev/docs/style-guide.md): which units to write, what their bodies check, and when a unit gets a question
- [The kinds of unit](https://skillunit.dev/docs/units.md): fact, rule, and decision units with test and Markdown examples
- [Proof](https://skillunit.dev/docs/proof.md): \`target\` blocks, \`setup()\` (including nested \`index\`), \`unit()\`, \`key()\`, \`exportNames()\`, runners, and the JSON contract
- [Questions for the decision model](https://skillunit.dev/docs/questions.md): closed questions for Markdown files, JSON \`state\`, and MCP servers via \`skillunit/inspect-mcp\`
- [Configuration](https://skillunit.dev/docs/configuration.md): \`skillunit.yaml\`, \`skill: false\`, API keys, thresholds, and decision models
- [Command line (CLI)](https://skillunit.dev/docs/cli.md): commands, options, reporters, exit codes, and dry runs
- [CI & GitHub Actions](https://skillunit.dev/docs/ci.md): pull request workflow, fork PRs, and cost control

## Test Runners

- [Vitest](https://skillunit.dev/docs/runners/vitest.md): \`skillunit/vitest\`
- [Jest](https://skillunit.dev/docs/runners/jest.md): \`skillunit/jest\`
- [node:test](https://skillunit.dev/docs/runners/node-test.md): \`skillunit/node-test\`
- [Bun Test](https://skillunit.dev/docs/runners/bun.md): \`skillunit/bun\`
- [Mocha](https://skillunit.dev/docs/runners/mocha.md): \`skillunit/mocha\`
- [Jasmine](https://skillunit.dev/docs/runners/jasmine.md): \`skillunit/jasmine\`
- [Playwright Test](https://skillunit.dev/docs/runners/playwright.md): \`skillunit/playwright\`
- [Cypress](https://skillunit.dev/docs/runners/cypress.md): \`skillunit/cypress\`

## Full Context & Repositories

- [Full documentation (single file)](https://skillunit.dev/llms-full.txt)
- [SkillUnit's own SKILL.md](https://raw.githubusercontent.com/Elecash/skillunit/main/skills/skillunit/SKILL.md)
- [Audit MCP guide](https://github.com/Elecash/skillunit/tree/main/packages/mcp#readme)
- [Audit skill](https://raw.githubusercontent.com/Elecash/skillunit/main/skills/audit/SKILL.md)
- [GitHub repository](https://github.com/Elecash/skillunit)
- [npm package](https://www.npmjs.com/package/skillunit)
`;

fs.writeFileSync(path.join(publicDir, 'llms.txt'), llmsTxt, 'utf8');
fs.writeFileSync(
  path.join(publicDir, 'llms-full.txt'),
  `${llmsTxt}\n---\n\n${fullDocsSections.join('\n\n---\n\n')}\n`,
  'utf8',
);

console.log(
  `Synced ${Object.keys(DOCS_META).length} docs, emitted ${Object.keys(DOCS_META).length + extraPages.length} .md mirrors, and generated llms.txt + llms-full.txt.`,
);
