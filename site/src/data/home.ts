export type DiffKind = '' | 'h' | 'b' | 'add' | 'del' | 'ok' | 'bad';

export interface DiffLine {
  a: string;
  h: string;
  z: string;
  raw: string;
  c: DiffKind;
  k: string;
  sr: string;
}

export type HybridScenario = 'retries' | 'exports';
export type DemoView = 'before' | 'preview' | 'after';
export type HybridZoneId = 'intro' | 'when' | 'retries' | 'api' | 'examples' | 'why' | 'file';

export interface AuditAgent {
  name: string;
  ids: readonly string[];
  logo: string;
  command: string;
  shown: string;
}

export interface MergedProject {
  repo: string;
  pr: string;
  findings: string;
  href: string;
  label: string;
  extra: boolean;
}

export interface AuditFinding {
  id: 'grading' | 'benchmark' | 'feedback';
  title: string;
  skillLoc: string;
  skillLine: string;
  codeLoc: string;
  codeLine: string;
}

export interface PathStep {
  title: string;
  copy: string;
  entry?: boolean;
  ctaLabel?: string;
  ctaHref?: string;
  ctaTarget?: 'audit' | 'units';
}

export interface RunnerLink {
  name: string;
  href: string;
  logo: string;
}

export interface FaqItem {
  q: string;
  /** Plain text answer used in FAQPage JSON-LD structured data. */
  a: string;
  /** Answer with inline `<code>` tags for HTML display. */
  aHtml: string;
}

export interface HybridZone {
  id: HybridZoneId;
  tag: 'Handwritten' | 'Verify' | 'Sync' | 'Generate' | 'Generated file';
  name: string;
  lines: DiffLine[];
}

export interface HybridUnitInfo {
  note: string;
  code?: string;
}

export interface BatchCommand {
  id: 'init' | 'dry' | 'write' | 'check';
  cmd: string;
  copyName: string;
  descHtml: string;
}

export interface FirstUnitState {
  step: 1 | 2 | 3;
  label: string;
  src: DiffLine[];
  doc: DiffLine[];
  cmd: string;
  isError: boolean;
  msg: string;
}

export const siteMeta = {
  title: 'SkillUnit: Keep AI Instructions in Sync With Your Code',
  description:
    'Audit AGENTS.md, SKILL.md and CLAUDE.md with a local MCP server. Use tests to sync facts and generate API references from your code.',
  imageAlt: 'SkillUnit: keep AI instructions in sync with your code.',
} as const;

export const auditPrompt =
  'Audit this repository’s skills and agent instructions against the code with SkillUnit.';

export const auditGenericCommand = 'npx add-mcp @skillunit/mcp --name skillunit-audit';
export const auditGenericShown = 'npx add-mcp @skillunit/mcp \\\n  --name skillunit-audit';

export const auditPr = 'https://github.com/GoogleChromeLabs/webmcp-tools/pull/721';

export const auditAgents: readonly AuditAgent[] = [
  { name: 'Claude Code', ids: ['claude-code'], logo: '/logos/claude-code.svg' },
  { name: 'Codex', ids: ['codex'], logo: '/logos/openai.svg' },
  { name: 'Grok Build', ids: ['cursor', 'grok-build'], logo: '/logos/grok.svg' },
  { name: 'VS Code', ids: ['vscode'], logo: '/logos/vscode.svg' },
  { name: 'Gemini CLI', ids: ['gemini-cli'], logo: '/logos/gemini.svg' },
  { name: 'Antigravity', ids: ['antigravity'], logo: '/logos/antigravity.svg' },
  { name: 'Claude Desktop', ids: ['claude-desktop'], logo: '/logos/claude.svg' },
  { name: 'Windsurf', ids: ['windsurf'], logo: '/logos/windsurf.svg' },
  { name: 'Other', ids: [], logo: '' },
].map((agent) => {
  const lines = ['npx add-mcp @skillunit/mcp', '--name skillunit-audit'];
  if (agent.ids.length > 0) {
    lines.push(`${agent.ids.map((id) => `-a ${id}`).join(' ')} -y`);
  }
  return {
    ...agent,
    command: lines.join(' '),
    shown: lines.join(' \\\n  '),
  };
});

export const mergedUpstream: readonly MergedProject[] = (
  [
    ['angular/angular', '72624', 22],
    ['vercel-labs/ui', '2176', 7],
    ['GoogleChromeLabs/webmcp-tools', '721', 17],
    ['langchain-ai/openwiki', '1263', 4],
    ['LTplus-AG/ifc-lite', '13204', 6],
    ['glincker/thesvg', '1789', 3],
  ] as const
).map(([repo, pr, count], index) => ({
  repo,
  pr: `#${pr}`,
  findings: `${count} fixes merged`,
  href: `https://github.com/${repo}/pull/${pr}`,
  label: `${repo} pull request ${pr}, ${count} fixes merged`,
  extra: index > 2,
}));

export const pathSteps: readonly PathStep[] = [
  {
    title: 'Audit',
    copy: 'Your agent compares instructions with code.',
    entry: true,
    ctaLabel: 'Start with MCP',
    ctaHref: '#audit',
    ctaTarget: 'audit',
  },
  {
    title: 'Review',
    copy: 'You accept or skip each finding.',
  },
  {
    title: 'Fix',
    copy: 'Your agent applies the edits you approved.',
  },
  {
    title: 'Protect',
    copy: 'A unit ties the text to the code.',
    entry: true,
    ctaLabel: 'Start with a test',
    ctaHref: '#target',
    ctaTarget: 'units',
  },
  {
    title: 'CI',
    copy: 'The next mismatch fails the check.',
  },
];

export const auditFindings: readonly AuditFinding[] = [
  {
    id: 'grading',
    title: 'grading.json uses assertion_results[], not expectations[]',
    skillLoc: 'skill-creator/references/schemas.md:173',
    skillLine: '`expectations[]`: The viewer strictly requires these exact keys.',
    codeLoc: 'src/eval-viewer/app.ts:11',
    codeLine: 'assertion_results: Array<{ text: string; passed: boolean; evidence: string }>;',
  },
  {
    id: 'benchmark',
    title: 'benchmark.json writes eval_results[], not runs[]',
    skillLoc: 'skill-creator/references/schemas.md:240-291',
    skillLine: '"runs": [',
    codeLoc: 'src/evals/aggregate-benchmark.ts:226',
    codeLine: 'eval_results: evalResults,',
  },
  {
    id: 'feedback',
    title: 'feedback.json stores a flat map, not a reviews[] wrapper',
    skillLoc: 'skill-creator/SKILL.md:274-288',
    skillLine: '"reviews": [',
    codeLoc: 'src/eval-viewer/server.ts:244',
    codeLine: 'current[eval_id] = feedback;',
  },
];

export const firstUnit = {
  installCmd: 'npm install --save-dev skillunit',
  agentSkillCmd: 'npx skills add https://github.com/Elecash/skillunit --skill skillunit',
  checkCmd: 'npx vitest run',
  updateCmd: 'npx vitest run -u',
  configJs: 'export const MAX_RETRIES = 3;',
  agentsMd: '## Retries\n\nRetry up to 3 times.\nNever retry a payment automatically.',
  testFile: 'retries.skill.test.ts',
  testCode: [
    "import { unit } from 'skillunit/vitest';",
    "import { MAX_RETRIES } from './src/config.js';",
    '',
    "unit('retries', { target: './AGENTS.md#retries' }, (u) => {",
    '  u.syncMatch(/up to \\d+ times/, `up to ${MAX_RETRIES} times`);',
    '});',
  ].join('\n'),
  ciWorkflow: `name: CI
on: [pull_request]
jobs:
  test:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 22
          cache: npm
      - run: npm ci
      - run: npx vitest run`,
} as const;

export const hybridSdkJs = [
  'export const DEFAULT_RETRIES = 3;',
  '',
  'export function createClient({ retries = DEFAULT_RETRIES } = {}) {',
  '  return { retries, async ping() { return true; } };',
  '}',
  '',
  'export const PUBLIC_EXPORTS = [',
  "  ['createClient', 'function'],",
  "  ['DEFAULT_RETRIES', 'constant'],",
  '];',
].join('\n');

export const hybridApiTableCode = [
  'const apiTable = {',
  "  headers: ['Export', 'Kind'],",
  '  rows: PUBLIC_EXPORTS.map(([name, kind]) => [`\\`${name}\\``, kind]),',
  '};',
].join('\n');

export const hybridDiffs: Record<HybridScenario, { a: string; b: string }> = {
  retries: {
    a: '--- a/AGENTS.md\n+++ b/AGENTS.md\n@@ -8,7 +8,7 @@\n \n ## Retries\n \n-Retry up to 3 times.\n+Retry up to 5 times.\n Never retry a payment automatically.\n \n ## Public API\n',
    b: '--- a/references/api.md\n+++ b/references/api.md\n@@ -12,7 +12,7 @@\n \n | Option | Default |\n | --- | --- |\n-| retries | 3 |\n+| retries | 5 |\n \n ### fact: exports\n \n',
  },
  exports: {
    a: '--- a/AGENTS.md\n+++ b/AGENTS.md\n@@ -15,6 +15,7 @@\n \n | Export | Kind |\n | --- | --- |\n+| `resetPool` | function |\n | `createClient` | function |\n | `DEFAULT_RETRIES` | constant |\n \n',
    b: '--- a/references/api.md\n+++ b/references/api.md\n@@ -20,5 +20,6 @@\n \n | Export | Kind |\n | --- | --- |\n+| `resetPool` | function |\n | `createClient` | function |\n | `DEFAULT_RETRIES` | constant |\n',
  },
};

export const hybridUnits: Record<HybridZoneId, HybridUnitInfo> = {
  intro: {
    note: 'No unit points at this section, so SkillUnit never edits it.',
  },
  when: {
    note: 'Checks that createClient() still appears in the section. It never rewrites your words.',
    code: [
      "unit('when-to-use', { target: './AGENTS.md#when-to-use-the-sdk' }, (u) => {",
      "  expect(u.section.codes()).toContain('createClient()');",
      '});',
    ].join('\n'),
  },
  retries: {
    note: 'Changes only the number. The payment rule below it stays exactly as you wrote it.',
    code: [
      "unit('retries', { target: './AGENTS.md#retries' }, (u) => {",
      '  expect(createClient().retries).toBe(DEFAULT_RETRIES);',
      '  u.syncMatch(/up to \\d+ times/, `up to ${DEFAULT_RETRIES} times`);',
      '});',
    ].join('\n'),
  },
  api: {
    note: 'Writes everything under the heading from your public exports. You keep the heading and its place in the document.',
    code: `${hybridApiTableCode}\n\nunit('public-api', { target: './AGENTS.md#public-api' }, (u) => {\n  u.table(apiTable);\n});`,
  },
  examples: {
    note: 'Runs this code in the test, then copies it into the code block. Your sentence above it stays.',
    code: [
      "unit('quick-example', { target: './AGENTS.md#examples' }, async (u) => {",
      '  // #region skill:quick-example',
      '  const client = createClient();',
      '  await client.ping();',
      '  // #endregion',
      '  expect(client.retries).toBe(DEFAULT_RETRIES);',
      "  u.syncRegion({ lang: 'ts' });",
      '});',
    ].join('\n'),
  },
  why: {
    note: 'No unit points at this section. Code cannot prove a design decision, so the text stays yours.',
  },
  file: {
    note: 'setup() owns the whole file. To change it, edit the tests.',
    code: [
      "setup('api-ref', {",
      "  file: 'references/api.md',",
      "  title: 'SDK API Reference',",
      "  description: 'Generated from SDK defaults and public exports.',",
      '});',
      '',
      "unit('defaults', { when: 'checking default options.' }, (u) => {",
      "  u.table({ headers: ['Option', 'Default'], rows: [['retries', String(DEFAULT_RETRIES)]] });",
      '});',
      '',
      "unit('exports', { when: 'importing SDK symbols.' }, (u) => {",
      '  u.table(apiTable);',
      '});',
    ].join('\n'),
  },
};

export const demoViews: Record<DemoView, { cmd: string; sum: string; exit: string }> = {
  before: { cmd: 'npx skillunit check', sum: '✓ 6 units pass', exit: 'Exit code 0' },
  preview: { cmd: 'npx skillunit check --dry-run', sum: '2 files to update · 0 files written', exit: 'Exit code 1' },
  after: { cmd: 'npx skillunit check --write', sum: '✓ 2 files updated', exit: 'The next check passes' },
};

export const batchCommands: readonly BatchCommand[] = [
  {
    id: 'init',
    cmd: 'npx skillunit init',
    copyName: 'Init command',
    descHtml: 'Run it once, only if <code>skillunit.yaml</code> is missing.',
  },
  {
    id: 'dry',
    cmd: 'npx skillunit check --dry-run',
    copyName: 'Preview command',
    descHtml: 'Shows the diff and writes 0 files. Exits with code 1 when there are differences.',
  },
  {
    id: 'write',
    cmd: 'npx skillunit check --write',
    copyName: 'Write command',
    descHtml: 'Updates every file in the batch. One validation error blocks all writes.',
  },
  {
    id: 'check',
    cmd: 'npx skillunit check',
    copyName: 'Check command',
    descHtml: 'Confirms that docs and code agree. Use this one in CI.',
  },
];

export const runners: readonly RunnerLink[] = [
  { name: 'Vitest', href: '/docs/runners/vitest/', logo: '/logos/vitest.svg' },
  { name: 'node:test', href: '/docs/runners/node-test/', logo: '/logos/node.svg' },
  { name: 'Jest', href: '/docs/runners/jest/', logo: '/logos/jest.svg' },
  { name: 'Mocha', href: '/docs/runners/mocha/', logo: '/logos/mocha.svg' },
  { name: 'Jasmine', href: '/docs/runners/jasmine/', logo: '/logos/jasmine.svg' },
  { name: 'Bun', href: '/docs/runners/bun/', logo: '/logos/bun.svg' },
  { name: 'Playwright Test', href: '/docs/runners/playwright/', logo: '/logos/playwright.svg' },
  { name: 'Cypress', href: '/docs/runners/cypress/', logo: '/logos/cypress.svg' },
];

export const faqs: readonly FaqItem[] = [
  {
    q: 'Do I need the MCP server?',
    a: 'No. The audit server and the test library are separate packages. You can write units without the MCP server, or audit a repository without installing skillunit.',
    aHtml:
      'No. The audit server and the test library are separate packages. You can write units without the MCP server, or audit a repository without installing <code>skillunit</code>.',
  },
  {
    q: 'Who writes the changes?',
    a: 'In an audit, your agent applies the edits you approve. The MCP server is read-only. With units, your tests write only when you pass -u or --write.',
    aHtml:
      'In an audit, your agent applies the edits you approve. The MCP server is read-only. With units, your tests write only when you pass <code>-u</code> or <code>--write</code>.',
  },
  {
    q: 'What does SkillUnit leave alone?',
    a: 'Every section without a unit. Verify never rewrites text. Sync changes only the value or block you matched. Generate owns only the section or file you give it.',
    aHtml:
      'Every section without a unit. Verify never rewrites text. Sync changes only the value or block you matched. Generate owns only the section or file you give it.',
  },
  {
    q: 'Does CI need a model API key?',
    a: 'No. Units are deterministic and run offline, so npx vitest run and npx skillunit check need no model credentials.',
    aHtml:
      'No. Units are deterministic and run offline, so <code>npx vitest run</code> and <code>npx skillunit check</code> need no model credentials.',
  },
  {
    q: 'Which languages are supported?',
    a: 'Audits work on repositories in any language. Units run in eight JavaScript and TypeScript test runners. Tests in other languages can emit records with the JSON contract.',
    aHtml:
      'Audits work on repositories in any language. Units run in eight JavaScript and TypeScript test runners. Tests in other languages can emit records with the JSON contract.',
  },
  {
    q: 'Can it tell me whether a prompt is good?',
    a: 'No. SkillUnit checks facts that your code can prove. Use an evaluation tool for subjective quality and keep SkillUnit for the facts.',
    aHtml:
      'No. SkillUnit checks facts that your code can prove. Use an evaluation tool for subjective quality and keep SkillUnit for the facts.',
  },
];

export const footerLinks = [
  { label: 'Docs', href: '/docs/' },
  { label: 'Migrating from 0.7', href: '/docs/migration/' },
  { label: 'Benchmarks', href: '/benchmarks/' },
  { label: 'Blog', href: '/blog/' },
  { label: 'GitHub', href: 'https://github.com/Elecash/skillunit' },
  { label: 'npm', href: 'https://www.npmjs.com/package/skillunit' },
  { label: 'MIT License', href: 'https://github.com/Elecash/skillunit/blob/main/LICENSE' },
] as const;

export function line(t: string, c: DiffKind = '', h = '', z = ''): DiffLine {
  const k = c === 'add' ? '+' : c === 'del' ? '−' : c === 'ok' ? '✓' : c === 'bad' ? '✕' : '';
  const sr = c === 'add' ? 'Added: ' : c === 'del' ? 'Removed: ' : c === 'ok' ? 'Updated: ' : '';
  return { a: t, h, z, raw: t + h + z, c, k, sr };
}

export function md(text: string): DiffLine[] {
  return text.split('\n').map((t) => line(t, t === '' ? 'b' : t[0] === '#' ? 'h' : ''));
}

export function swap(
  active: boolean,
  view: DemoView,
  before: string,
  from: string,
  to: string,
  after: string,
): DiffLine[] {
  if (!active || view === 'before') {
    return [line(before + from + after)];
  }
  if (view === 'preview') {
    return [line(before, 'del', from, after), line(before, 'add', to, after)];
  }
  return [line(before, 'ok', to, after)];
}

export function plus(active: boolean, view: DemoView, text: string): DiffLine[] {
  if (!active || view === 'before') return [];
  return [line(text, view === 'preview' ? 'add' : 'ok')];
}

export function heroState(view: DemoView) {
  return {
    ...demoViews[view],
    changed: view !== 'before',
    a: swap(true, view, 'Retry up to ', '3', '5', ' times.'),
    b: swap(true, view, '| retries | ', '3', '5', ' |'),
  };
}

export function firstUnitState(step: 1 | 2 | 3): FirstUnitState {
  if (step === 1) {
    return {
      step: 1,
      label: 'In sync',
      src: [line('export const MAX_RETRIES = 3;')],
      doc: [line('Retry up to 3 times.')],
      cmd: 'npx vitest run',
      isError: false,
      msg: '✓ The test passes. Code and sentence both say 3.',
    };
  }
  if (step === 2) {
    return {
      step: 2,
      label: 'Docs go stale',
      src: [
        line('export const MAX_RETRIES = ', 'del', '3', ';'),
        line('export const MAX_RETRIES = ', 'add', '5', ';'),
      ],
      doc: [{ ...line('Retry up to ', 'del', '3', ' times.'), k: '✕', sr: 'Outdated: ' }],
      cmd: 'npx vitest run',
      isError: true,
      msg: '✕ The test fails. AGENTS.md still says 3.',
    };
  }
  return {
    step: 3,
    label: 'Updated',
    src: [
      line('export const MAX_RETRIES = ', 'del', '3', ';'),
      line('export const MAX_RETRIES = ', 'add', '5', ';'),
    ],
    doc: [
      line('Retry up to ', 'del', '3', ' times.'),
      line('Retry up to ', 'add', '5', ' times.'),
    ],
    cmd: 'npx vitest run -u',
    isError: false,
    msg: '✓ One number updated. The payment rule is unchanged.',
  };
}

export function docZones(scenario: HybridScenario, view: DemoView): HybridZone[] {
  const isRetries = scenario === 'retries';
  const isExports = scenario === 'exports';
  return [
    {
      id: 'intro',
      tag: 'Handwritten',
      name: 'Introduction',
      lines: md('# Acme SDK\n\nUse this SDK for authenticated API requests.'),
    },
    {
      id: 'when',
      tag: 'Verify',
      name: 'When to use the SDK',
      lines: md('## When to use the SDK\n\nUse `createClient()` for authenticated calls.'),
    },
    {
      id: 'retries',
      tag: 'Sync',
      name: 'Retries',
      lines: [
        ...md('## Retries\n'),
        ...swap(isRetries, view, 'Retry up to ', '3', '5', ' times.'),
        line('Never retry a payment automatically.'),
      ],
    },
    {
      id: 'api',
      tag: 'Generate',
      name: 'Public API',
      lines: [
        ...md('## Public API\n\n| Export | Kind |\n| --- | --- |'),
        ...plus(isExports, view, '| `resetPool` | function |'),
        ...md('| `createClient` | function |\n| `DEFAULT_RETRIES` | constant |'),
      ],
    },
    {
      id: 'examples',
      tag: 'Sync',
      name: 'Examples',
      lines: md(
        '## Examples\n\nCheck that the client can reach the API.\n\n```ts\nconst client = createClient();\nawait client.ping();\n```',
      ),
    },
    {
      id: 'why',
      tag: 'Handwritten',
      name: 'Design rationale',
      lines: md(
        '## Design rationale\n\nKeep payment retries under human control to avoid duplicate charges.\n\nSee [API reference](references/api.md).',
      ),
    },
  ];
}

export function apiLines(scenario: HybridScenario, view: DemoView): DiffLine[] {
  return [
    ...md(
      "<!-- Built by SkillUnit from the project's tests. Edit the tests, not this file. -->\n\n# SDK API Reference\n\nGenerated from SDK defaults and public exports.\n\n## Rules\n\n### fact: defaults\n\nWhen: checking default options.\n\n| Option | Default |\n| --- | --- |",
    ),
    ...swap(scenario === 'retries', view, '| retries | ', '3', '5', ' |'),
    ...md('\n### fact: exports\n\nWhen: importing SDK symbols.\n\n| Export | Kind |\n| --- | --- |'),
    ...plus(scenario === 'exports', view, '| `resetPool` | function |'),
    ...md('| `createClient` | function |\n| `DEFAULT_RETRIES` | constant |'),
  ];
}

export function hybridSrcLines(scenario: HybridScenario, view: DemoView): DiffLine[] {
  const changed = view !== 'before';
  if (scenario === 'retries') {
    return changed
      ? [
          line('export const DEFAULT_RETRIES = ', 'del', '3', ';'),
          line('export const DEFAULT_RETRIES = ', 'add', '5', ';'),
        ]
      : [line('export const DEFAULT_RETRIES = 3;')];
  }
  return [
    ...(changed ? [line('export function resetPool() {}', 'add')] : []),
    line('export const PUBLIC_EXPORTS = ['),
    changed
      ? line("  ['resetPool', 'function'],", 'add')
      : line("  ['createClient', 'function'],"),
  ];
}

export function linesToText(lines: readonly DiffLine[]): string {
  return `${lines
    .filter((item) => item.c !== 'del')
    .map((item) => item.raw)
    .join('\n')}\n`;
}

export function fileA(scenario: HybridScenario, view: DemoView): string {
  return docZones(scenario, view)
    .map((zone) => linesToText(zone.lines))
    .join('\n');
}

export function fileB(scenario: HybridScenario, view: DemoView): string {
  return linesToText(apiLines(scenario, view));
}

export function hybridCopyPayload(
  scenario: HybridScenario,
  view: DemoView,
  target: 'a' | 'b',
): { value: string; name: string } {
  const filename = target === 'a' ? 'AGENTS.md' : 'references/api.md';
  if (view === 'preview') {
    return {
      value: hybridDiffs[scenario][target],
      name: `diff for ${filename}`,
    };
  }
  return {
    value: target === 'a' ? fileA(scenario, view) : fileB(scenario, view),
    name: filename,
  };
}
