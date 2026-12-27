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
      'Write a test that keeps one sentence of AGENTS.md in sync with your code. Verify, Sync, and Generate with your test runner, or audit with @skillunit/mcp.',
  },
  'targets.md': {
    title: 'Verify & Sync Existing Markdown (target)',
    description:
      'Attach tests to headings in AGENTS.md, SKILL.md, or CLAUDE.md: verify prose with u.section, sync values and #region examples with u.sync*, or generate whole sections.',
  },
  'generate.md': {
    title: 'Generate Files & Hybrid Reference Docs (setup)',
    description:
      'Generate standalone reference files alongside hand-written docs or build full skills with setup(), key(), exportNames(), inspectMcp(), and the JSON unit contract.',
  },
  'units.md': {
    title: 'Units & Authoring Guide',
    description:
      'Authoring SkillUnit facts, rules, and decisions: proved vs. declared units, the number rule, and writing maintainable code-backed documentation tests.',
  },
  'configuration.md': {
    title: 'Configuration (skillunit.yaml)',
    description:
      'Reference for the flat SkillUnit 1.0 skillunit.yaml schema (skill, run, units, format) for hybrid and full-generated projects.',
  },
  'cli.md': {
    title: 'CLI & Test Runners',
    description:
      'Reference for skillunit init and skillunit check (--write, --dry-run, --no-run), exit codes, reporters, and all 8 supported test runners.',
  },
  'ci.md': {
    title: 'CI & GitHub Actions',
    description:
      'Prevent instruction drift in pull requests offline with zero API keys using your test runner or skillunit check --reporter github.',
  },
  'migration.md': {
    title: 'Migrating from 0.7 to 1.0',
    description:
      'Upgrade guide from SkillUnit 0.7 to 1.0: skillunit check, flat skillunit.yaml, hybrid target + setup() docs, and removal of decision models.',
  },
};

const DOC_SLUGS = new Map([
  ['index.md', '/docs/'],
  ['targets.md', '/docs/targets/'],
  ['generate.md', '/docs/generate/'],
  ['units.md', '/docs/units/'],
  ['configuration.md', '/docs/configuration/'],
  ['cli.md', '/docs/cli/'],
  ['ci.md', '/docs/ci/'],
  ['migration.md', '/docs/migration/'],
]);

const RETIRED_SYNCED_DOCS = ['proof.md', 'questions.md', 'style-guide.md'];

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

  out = out.replace(
    /\]\(https:\/\/skillunit\.dev\/(#[^)]+)\)/g,
    '](/$1)',
  );

  return out;
}

function enhanceQuickStartForHtml(markdown) {
  let out = markdown;

  // Render the mobile MCP callout card (hidden on desktop where PageSidebar shows it)
  out = out.replace(
    /^> \*\*Already have instructions\?\*\* Find what is outdated in them first\. \[Audit with MCP\]\(#audit-with-mcp\)$/m,
    '<div class="su-mcp-card su-mcp-mobile"><span class="su-mcp-title">Already have instructions?</span> Find what is outdated in them first. <a href="#audit-with-mcp">Audit with MCP</a></div>',
  );

  // Convert Verify, Sync, Generate table labels into bordered tags (stays bold on GitHub)
  out = out.replace(
    /^\| \*\*(Verify|Sync|Generate)\*\* \|/gm,
    '| <span class="su-tag">$1</span> |',
  );

  // Present single-command shell snippets cleanly without terminal window chrome
  out = out.replace(/^```sh$/gm, '```sh frame="none"');
  out = out.replace(/^```text$/gm, '```text frame="none" wrap');

  // Wrap Next steps list into a 2-column grid matching QuickStart spec
  out = out.replace(
    /(## Next steps\n\n)((?:- \[[^\n]+\n?)+)/,
    '$1<div class="su-next-grid">\n\n$2\n</div>\n',
  );

  return out;
}

function rewriteLinksForMarkdown(markdown) {
  let out = markdown;

  out = out.replace(
    /\]\(([a-z0-9-]+\.md)(#[a-z0-9-]+)?\)/gi,
    (match, file, hash = '') => {
      if (!DOC_SLUGS.has(file)) return match;
      return `](${SITE_URL}/docs/${file}${hash})`;
    },
  );

  out = out.replace(
    /\]\(https:\/\/github\.com\/Elecash\/skillunit\/blob\/main\/docs\/([a-z0-9-]+\.md)(#[a-z0-9-]+)?\)/gi,
    (match, file, hash = '') => {
      if (!DOC_SLUGS.has(file)) return match;
      return `](${SITE_URL}/docs/${file}${hash})`;
    },
  );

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
for (const stale of RETIRED_SYNCED_DOCS) {
  fs.rmSync(path.join(targetDocsDir, stale), { force: true });
}
fs.rmSync(publicDocsDir, { recursive: true, force: true });
fs.mkdirSync(publicRunnersDir, { recursive: true });

const fullDocsSections = [];

// 1. Sync root /docs/*.md -> Starlight content + public/docs/*.md (raw Markdown for agents)
for (const [filename, meta] of Object.entries(DOCS_META)) {
  const srcPath = path.join(sourceDocsDir, filename);
  const raw = fs.readFileSync(srcPath, 'utf8');
  const withoutH1 = stripLeadingH1(raw);
  const rewrittenHtml = rewriteLinksForHtml(withoutH1);
  const htmlBody = filename === 'index.md' ? enhanceQuickStartForHtml(rewrittenHtml) : rewrittenHtml;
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

> Keep AI instructions in sync with your code. Write the parts that need human judgment, generate the parts your code already knows, and test them together.

Two public packages ship together, offline and without model credentials:

- **Audit (\`@skillunit/mcp\`)**: a read-only local MCP server and review UI that lets your coding agent find contradictions between \`SKILL.md\`, \`AGENTS.md\`, or \`CLAUDE.md\` and the source code, check every line citation, and let you accept or skip fixes before your agent edits anything.
- **Verify, Sync & Generate (\`skillunit\`)**: deterministic tests for your existing test runner. Target headings in hand-written Markdown (\`unit(id, { target: "./AGENTS.md#retries" }, body)\`) to verify prose (\`u.section\`), sync values, tables, lists, and executed \`#region\` examples (\`u.syncMatch\`, \`u.syncTable\`, \`u.syncList\`, \`u.syncCodeBlock\`, \`u.syncRegion\`), or generate entire sections (\`u.table\`, \`u.list\`, \`u.markdown\`) and standalone companion reference files (\`setup()\`) in the same suite.

Supported test runners: Vitest, node:test, Jest, Mocha, Jasmine, Bun, Playwright Test, Cypress, any JS runner via \`createUnit()\`, and any other language via the JSON unit contract (v3).
Compatible with AI coding agents that read Agent Skills (SKILL.md / agentskills.io / skills.sh) and AGENTS.md / CLAUDE.md: Claude Code, Cursor, Codex, GitHub Copilot, Windsurf, Cline, Antigravity.

Install: \`npm install --save-dev skillunit\`
Agent skill install: \`npx skills add https://github.com/Elecash/skillunit --skill skillunit\`
Audit MCP install: \`npx add-mcp @skillunit/mcp --name skillunit-audit\`
License: MIT

## Documentation

- [Quick Start](https://skillunit.dev/docs/index.md): audit with \`@skillunit/mcp\`, write your first unit, and hybrid Verify · Sync · Generate overview
- [Verify & Sync Existing Markdown (target)](https://skillunit.dev/docs/targets.md): zero-config \`#heading\` targets, \`u.section\`, \`u.sync*\`, generated sections, inline slots, and batch safety
- [Generate Files & Hybrid Reference Docs (setup)](https://skillunit.dev/docs/generate.md): standalone \`setup()\` files alongside manual docs, full skills, \`key()\`, \`exportNames()\`, \`inspectMcp()\`, and JSON contract v3
- [Units & Authoring Guide](https://skillunit.dev/docs/units.md): fact, rule, and decision units, the number rule, and authoring guidelines
- [Example: tinyfetch](https://skillunit.dev/docs/example.md): complete test-to-SKILL.md walkthrough
- [Benchmarks](https://skillunit.dev/benchmarks/): ten-project author-independent blind study on Claude Opus 5.5 and Sonnet 5.5 (1,920 runs) comparing existing skills, \`target\` blocks, and full SkillUnit builds
- [Configuration](https://skillunit.dev/docs/configuration.md): flat \`skillunit.yaml\` (\`skill\`, \`run\`, \`units\`, \`format\`)
- [CLI & Test Runners](https://skillunit.dev/docs/cli.md): \`skillunit init\`, \`skillunit check\` (\`--write\`, \`--dry-run\`, \`--no-run\`), reporters, exit codes, and all 8 runners
- [CI & GitHub Actions](https://skillunit.dev/docs/ci.md): zero-credential PR checks
- [Migrating from 0.7 to 1.0](https://skillunit.dev/docs/migration.md): upgrading from \`skillunit proof\`, nested YAML, \`u.items()\`, and decision models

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
