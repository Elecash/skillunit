import { chmodSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import type { Rejection } from './findings.js';
import { HINT_RULES, METHOD } from './method.js';
import {
  IGNORED_REASON,
  LIMITS,
  OWN_CHECKS,
  PROOF_COMMAND,
  PROOF_IN_CI,
  QUICK_START_COMMANDS,
  TESTS_WHERE_CHECKED,
  TOOL_NAMES,
  buildHandoffMessage,
  fileChanges,
  unifiedDiff,
  type AuditReview,
} from './review.js';
import type { StartResult } from './start.js';
import {
  IGNORED_SKILL,
  call,
  cleanUp,
  connect,
  fixture,
  fixtureWithIgnoredSkill,
  onDraft,
  onIgnored,
  outsideFolder,
  reconnect,
  retries,
  timeout,
  treeHash,
} from './testing/fixture.js';

afterEach(cleanUp);

type Checked = { ok: boolean; accepted: number; rejected: number; results: Array<{ ok: true; id: string } | Rejection> };

async function checkOne(item: Record<string, unknown>, root = fixture()) {
  const client = await connect(root);
  const { data } = await call<Checked>(client, TOOL_NAMES.check, { findings: [item] });
  return data.results[0]!;
}

describe('tools/list', () => {
  it('lists three tools, and only the review carries the App', async () => {
    const client = await connect(fixture());
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(Object.values(TOOL_NAMES).sort());
    const withUi = tools.filter((t) => t._meta && Object.keys(t._meta).some((k) => k.startsWith('ui') || k.includes('/ui')));
    expect(withUi.map((t) => t.name)).toEqual([TOOL_NAMES.review]);
    const review = tools.find((t) => t.name === TOOL_NAMES.review)!;
    expect(review._meta).toMatchObject({ ui: { resourceUri: expect.any(String) }, 'com.google.antigravity/ui': { entrypoints: [expect.objectContaining({ type: 'aux_pane' })] } });
    for (const t of tools) expect(JSON.stringify(t.inputSchema)).not.toContain('sessionId');
  });
});

describe(TOOL_NAMES.start, () => {
  it('returns the commit, the dirty flag, the skills with their references, the method and the hints of four rules', async () => {
    const root = fixture();
    const client = await connect(root);
    const { data, isError } = await call<StartResult>(client, TOOL_NAMES.start, {});
    expect(isError).toBe(false);
    expect(data.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(data.dirty).toBe(false);
    expect(data.skills).toEqual([{ path: 'skills/widget/SKILL.md', references: ['skills/widget/references/api.md'] }]);
    expect(data.method).toEqual(METHOD);
    expect(data.hints!.items.length).toBeGreaterThan(0);
    for (const h of data.hints!.items) expect(HINT_RULES).toContain(h.rule);
    expect(data.hints!.items.map((h) => h.rule)).toContain('import/missing-export');
    expect(data.hints!.note).toMatch(/unverified/i);

    writeFileSync(join(root, 'skills/widget/SKILL.md'), `${readFileSync(join(root, 'skills/widget/SKILL.md'), 'utf8')}More.\n`);
    const dirty = await call<StartResult>(client, TOOL_NAMES.start, { hints: false });
    expect(dirty.data.dirty).toBe(true);
    expect(dirty.data.hints).toBeNull();
  });

  it('refuses a root outside the allowed roots', async () => {
    const client = await connect(fixture());
    const { isError, text } = await call(client, TOOL_NAMES.start, { root: outsideFolder() });
    expect(isError).toBe(true);
    expect(text).toContain('outside the allowed workspace roots');
  });
});

describe('instruction files (CLAUDE.md and AGENTS.md)', () => {
  const claudeDoc = [
    '# Project guide',
    '',
    '```ts',
    "import { createWidget, removedHelper } from 'acme-widget';",
    '```',
    '',
    'Default retries: 5.',
    '',
    'See [architecture](docs/arch.md).',
    '',
  ].join('\n');

  const claudeFinding = () =>
    retries({
      id: 'claude-retries',
      doc: 'CLAUDE.md:7',
      docQuote: 'Default retries: 5.',
    });

  it('audits CLAUDE.md and AGENTS.md automatically when the checkout has no SKILL.md', async () => {
    const root = fixture({
      'CLAUDE.md': claudeDoc,
      'AGENTS.md': '# Agents\n\nDefault retries: 5.\n',
      'docs/arch.md': '# Architecture\n\nUses widgets.\n',
    });
    rmSync(join(root, 'skills'), { recursive: true, force: true });
    const client = await connect(root);

    const started = await call<StartResult>(client, TOOL_NAMES.start, {});
    expect(started.isError).toBe(false);
    expect(started.data.skills).toEqual([]);
    expect(started.data.instructions).toEqual([
      { path: 'AGENTS.md', references: [] },
      { path: 'CLAUDE.md', references: ['docs/arch.md'] },
    ]);
    expect(started.data.passages.map((p) => p.path)).toEqual(['AGENTS.md', 'CLAUDE.md', 'docs/arch.md']);
    expect(started.data.hints!.items.map((h) => h.rule)).toContain('import/missing-export');
    expect(started.data.hints!.problems).not.toContain('No SKILL.md files discovered');
    expect(started.text).toContain('Instruction files (2):');
    expect(started.text).toContain('- CLAUDE.md (references: docs/arch.md)');

    const checked = await call<Checked>(client, TOOL_NAMES.check, { findings: [claudeFinding()] });
    expect(checked.data).toMatchObject({ ok: true, accepted: 1, rejected: 0 });

    const reviewed = await call<{ review: AuditReview }>(client, TOOL_NAMES.review, { findings: [claudeFinding()] });
    expect(reviewed.isError).toBe(false);
    expect(reviewed.data.review.files[0]).toMatchObject({ path: 'CLAUDE.md', findingIds: ['claude-retries'] });
    expect(reviewed.data.review.passages!.map((p) => p.path)).toEqual(['AGENTS.md', 'CLAUDE.md', 'docs/arch.md']);
  });

  it('keeps SKILL.md as the default when both exist, while accepting findings on CLAUDE.md if audited', async () => {
    const root = fixture({ 'CLAUDE.md': claudeDoc, 'docs/arch.md': '# Arch\n\nUses widgets.\n' });
    const client = await connect(root);

    const started = await call<StartResult>(client, TOOL_NAMES.start, {});
    expect(started.data.skills.map((s) => s.path)).toEqual(['skills/widget/SKILL.md']);
    expect(started.data.instructions).toEqual([{ path: 'CLAUDE.md', references: ['docs/arch.md'] }]);
    expect(started.data.passages.map((p) => p.path)).toEqual(['skills/widget/SKILL.md', 'skills/widget/references/api.md']);
    expect(started.data.hints!.items.every((h) => h.doc.startsWith('skills/widget/'))).toBe(true);
    expect(started.text).toContain('Instruction files (1, audited if asked):');

    // Pure SKILL.md review omits CLAUDE.md from passages.
    const skillReview = await call<{ review: AuditReview }>(client, TOOL_NAMES.review, { findings: [retries()] });
    expect(skillReview.data.review.passages!.map((p) => p.path)).toEqual(['skills/widget/SKILL.md', 'skills/widget/references/api.md']);

    // Explicit CLAUDE.md review accepts findings on CLAUDE.md and scopes passages to it.
    const claudeReview = await call<{ review: AuditReview }>(client, TOOL_NAMES.review, { findings: [claudeFinding()] });
    expect(claudeReview.isError).toBe(false);
    expect(claudeReview.data.review.passages!.map((p) => p.path)).toEqual(['CLAUDE.md', 'docs/arch.md']);
  });

  it('leaves out gitignored CLAUDE.md files and rejects findings on them', async () => {
    const root = fixture({ '.gitignore': 'CLAUDE.md\n', 'CLAUDE.md': claudeDoc }, { untracked: ['CLAUDE.md'] });
    const client = await connect(root);

    const started = await call<StartResult>(client, TOOL_NAMES.start, {});
    expect(started.data.instructions).toEqual([]);
    expect(started.data.ignored).toEqual(['CLAUDE.md']);

    const checked = await call<Checked>(client, TOOL_NAMES.check, { findings: [claudeFinding()] });
    expect(checked.data.results[0]).toMatchObject({ ok: false, field: 'doc' });
    expect((checked.data.results[0] as Rejection).error).toContain(IGNORED_REASON);
  });

  it('preserves explicit auditedFiles scope with zero findings, mixed selection, deduplication, empty selection, and rejects invalid or inconsistent inputs', async () => {
    const root = fixture({
      'AGENTS.md': '# Agents\n\nDefault retries: 3.\n\nSee [agent guide](docs/agents-ref.md).\n',
      'docs/agents-ref.md': '# Agent reference\n\nUses widgets.\n',
      'CLAUDE.md': claudeDoc,
      'docs/arch.md': '# Architecture\n\nUses widgets.\n',
    });
    const client = await connect(root);

    // 1. Instructions-only clean audit (`AGENTS.md`) with zero findings: must NOT offer SKILL.md or CLAUDE.md!
    const agentsClean = await call<{ review: AuditReview }>(client, TOOL_NAMES.review, {
      findings: [],
      auditedFiles: ['./AGENTS.md', 'AGENTS.md'], // deduplicated
    });
    expect(agentsClean.isError).toBe(false);
    expect(agentsClean.data.review.auditedFiles).toEqual(['AGENTS.md']);
    expect(agentsClean.data.review.passages!.map((p) => p.path)).toEqual(['AGENTS.md', 'docs/agents-ref.md']);
    expect(agentsClean.text).toContain('AGENTS.md');
    expect(agentsClean.text).toContain('docs/agents-ref.md');
    expect(agentsClean.text).not.toContain('skills/widget/SKILL.md');
    expect(agentsClean.text).not.toContain('CLAUDE.md');

    // 2. Skills-only clean audit: excludes AGENTS.md and CLAUDE.md.
    const skillsClean = await call<{ review: AuditReview }>(client, TOOL_NAMES.review, {
      findings: [],
      auditedFiles: ['skills/widget/SKILL.md'],
    });
    expect(skillsClean.isError).toBe(false);
    expect(skillsClean.data.review.passages!.map((p) => p.path)).toEqual(['skills/widget/SKILL.md', 'skills/widget/references/api.md']);
    expect(skillsClean.text).not.toContain('AGENTS.md');
    expect(skillsClean.text).not.toContain('CLAUDE.md');

    // 3. Mixed selection with a finding in SKILL.md and a clean AGENTS.md: BOTH stay in passages, CLAUDE.md stays out.
    const mixed = await call<{ review: AuditReview }>(client, TOOL_NAMES.review, {
      findings: [retries()],
      auditedFiles: ['AGENTS.md', 'skills/widget/SKILL.md'],
    });
    expect(mixed.isError).toBe(false);
    expect(mixed.data.review.passages!.map((p) => p.path)).toEqual([
      'AGENTS.md',
      'docs/agents-ref.md',
      'skills/widget/SKILL.md',
      'skills/widget/references/api.md',
    ]);
    expect(mixed.text).not.toContain('CLAUDE.md');

    // 4. Empty selection (`auditedFiles: []`): succeeds with no passages when findings is empty; rejects findings.
    const emptyClean = await call<{ review: AuditReview }>(client, TOOL_NAMES.review, {
      findings: [],
      auditedFiles: [],
    });
    expect(emptyClean.isError).toBe(false);
    expect(emptyClean.data.review.auditedFiles).toEqual([]);
    expect(emptyClean.data.review.passages).toEqual([]);
    expect(emptyClean.text).not.toContain('Protect the rest of the skill files');

    const emptyWithFinding = await call<Checked>(client, TOOL_NAMES.review, {
      findings: [retries()],
      auditedFiles: [],
    });
    expect(emptyWithFinding.isError).toBe(true);
    expect(emptyWithFinding.data.results[0]).toMatchObject({ ok: false, field: 'doc' });
    expect((emptyWithFinding.data.results[0] as Rejection).error).toContain('empty `auditedFiles` selection');

    // 5. Inconsistent finding outside selected auditedFiles is rejected clearly.
    const inconsistent = await call<Checked>(client, TOOL_NAMES.review, {
      findings: [claudeFinding()],
      auditedFiles: ['AGENTS.md'],
    });
    expect(inconsistent.isError).toBe(true);
    expect(inconsistent.data.results[0]).toMatchObject({ ok: false, field: 'doc' });
    expect((inconsistent.data.results[0] as Rejection).error).toContain('outside the selected `auditedFiles` scope');

    // 6. Invalid paths (traversal, sensitive, non-Markdown source file, unknown file) are rejected clearly.
    for (const bad of ['../outside/SKILL.md', '.env', 'src/index.ts', 'NONEXISTENT.md']) {
      const res = await call(client, TOOL_NAMES.review, { findings: [], auditedFiles: [bad] });
      expect(res.isError, bad).toBe(true);
      expect(res.text, bad).toContain('No review');
    }

    // 7. Single-file reference scope (`docs/agents-ref.md`) works without pulling in sibling or parent entries.
    const refOnly = await call<{ review: AuditReview }>(client, TOOL_NAMES.review, {
      findings: [],
      auditedFiles: ['docs/agents-ref.md'],
    });
    expect(refOnly.isError).toBe(false);
    expect(refOnly.data.review.auditedFiles).toEqual(['docs/agents-ref.md']);
    expect(refOnly.data.review.passages!.map((p) => p.path)).toEqual(['docs/agents-ref.md']);
  });

  it('reports non-JS/TS static scan notice in hints.problems for PHP/Python repos', async () => {
    const root = fixture({
      'app/Billing.php': '<?php\nclass Billing { public const RETRIES = 3; }\n',
      'CLAUDE.md': '# PHP App\n\nDefault retries: 5.\n',
    });
    rmSync(join(root, 'src'), { recursive: true, force: true });
    rmSync(join(root, 'package.json'), { force: true });
    rmSync(join(root, 'skills'), { recursive: true, force: true });
    const client = await connect(root);

    const started = await call<StartResult>(client, TOOL_NAMES.start, {});
    expect(started.isError).toBe(false);
    expect(started.data.hints!.items).toEqual([]);
    expect(started.data.hints!.problems.some((p) => p.includes('No JS/TS source files found'))).toBe(true);
    expect(started.text).toContain('No JS/TS source files found');
  });

  it('supports paths, globs, folders, exclude, and deterministic sampling across large doc sets', async () => {
    const root = fixture(
      {
        'docs/notes/auth.md': '# Auth\n\nDefault retries: 5.\n',
        'docs/notes/billing.md': '# Billing\n\nDefault retries: 3.\n',
        'docs/notes/sub/cache.md': '# Cache\n\nTTL is 60s.\n',
        'docs/archive/old.md': '# Old\n\nArchived.\n',
        '.gitignore': 'docs/notes/ignored.md\n',
        'docs/notes/ignored.md': '# Ignored\n\nSecret.\n',
      },
      { untracked: ['docs/notes/ignored.md'] },
    );
    const client = await connect(root);

    // Glob + folder exclude (and gitignore automatically excluded)
    const globbed = await call<StartResult>(client, TOOL_NAMES.start, {
      paths: ['docs/**/*.md'],
      exclude: ['docs/archive', 'docs/notes/sub/*.md'],
      hints: false,
    });
    expect(globbed.isError).toBe(false);
    expect(globbed.data.selection).toMatchObject({
      pool: 2,
      files: ['docs/notes/auth.md', 'docs/notes/billing.md'],
      sampled: false,
    });
    expect(globbed.data.passages.map((p) => p.path)).toEqual(['docs/notes/auth.md', 'docs/notes/billing.md']);

    // Deterministic sampling with seed
    const sampleA = await call<StartResult>(client, TOOL_NAMES.start, {
      paths: ['docs/notes'],
      sample: 2,
      seed: 'weekly-2026-w52',
      hints: false,
    });
    const sampleB = await call<StartResult>(client, TOOL_NAMES.start, {
      paths: ['docs/notes'],
      sample: 2,
      seed: 'weekly-2026-w52',
      hints: false,
    });
    expect(sampleA.isError).toBe(false);
    expect(sampleA.data.selection).toMatchObject({ pool: 3, sampled: true, sample: 2, seed: 'weekly-2026-w52' });
    expect(sampleA.data.selection!.files).toHaveLength(2);
    expect(sampleB.data.selection!.files).toEqual(sampleA.data.selection!.files);

    // Passing custom scoped Markdown files through audit_check and audit_review reports stale share
    const authFinding = retries({
      id: 'auth-retries',
      severity: 'blocking',
      doc: 'docs/notes/auth.md:3',
      docQuote: 'Default retries: 5.',
    });
    const checked = await call<Checked>(client, TOOL_NAMES.check, {
      findings: [authFinding],
      auditedFiles: ['docs/notes/auth.md', 'docs/notes/billing.md'],
    });
    expect(checked.isError).toBe(false);
    expect(checked.data).toMatchObject({ ok: true, accepted: 1, rejected: 0 });

    const reviewed = await call<{ review: AuditReview }>(client, TOOL_NAMES.review, {
      findings: [authFinding],
      auditedFiles: ['docs/notes/auth.md', 'docs/notes/billing.md'],
    });
    expect(reviewed.isError).toBe(false);
    expect(reviewed.data.review.stats).toEqual({
      auditedFiles: 2,
      staleFiles: 1,
      staleSharePct: 50,
      bySeverity: { blocking: 1, degraded: 0, harmless: 0 },
    });
    expect(reviewed.text).toContain('1 of 2 audited files had contradictions (50%).');
    expect(reviewed.text).toContain('[blocking]');

    // Root escape in paths/exclude is rejected
    const escapeRes = await call(client, TOOL_NAMES.start, { paths: ['../outside/*.md'], hints: false });
    expect(escapeRes.isError).toBe(true);
    expect(escapeRes.text).toContain('escapes the repository root');
  });

  it('orders findings by severity (blocking -> degraded -> harmless) and keeps input order when omitted', async () => {
    const client = await connect(fixture());
    const harmless = retries({ id: 'a-harmless', severity: 'harmless' });
    const blocking = timeout({ id: 'b-blocking', severity: 'blocking' });
    const degraded = reconnect({ id: 'c-degraded', severity: 'degraded' });

    const reviewed = await call<{ review: AuditReview }>(client, TOOL_NAMES.review, {
      findings: [harmless, blocking, degraded],
    });
    expect(reviewed.isError).toBe(false);
    expect(reviewed.data.review.findings.map((f) => [f.input.id, f.input.severity])).toEqual([
      ['b-blocking', 'blocking'],
      ['c-degraded', 'degraded'],
      ['a-harmless', 'harmless'],
    ]);
    expect(reviewed.data.review.stats!.bySeverity).toEqual({ blocking: 1, degraded: 1, harmless: 1 });
    expect(reviewed.text).toContain('(1 blocking, 1 degraded, 1 harmless)');
  });
});

describe('skill files git ignores', () => {
  const IGNORED = IGNORED_SKILL;
  const DRAFT = IGNORED_SKILL.draft;
  const checkout = () => fixtureWithIgnoredSkill();

  it('leaves them out of the skills and the hints, lists them, and says why; an untracked skill stays', async () => {
    const client = await connect(checkout());
    const { data, text } = await call<StartResult>(client, TOOL_NAMES.start, {});
    expect(data.skills.map((s) => s.path)).toEqual([DRAFT, 'skills/widget/SKILL.md']);
    expect(data.ignored).toEqual([IGNORED.skill, IGNORED.reference].sort());
    expect(text).toContain(`Left out (2), because git ignores them: ${IGNORED_REASON}.`);
    for (const path of data.ignored) expect(text).toContain(`- ${path}`);
    const hinted = new Set(data.hints!.items.map((h) => h.doc.split(':')[0]));
    expect(hinted).toContain(DRAFT);
    expect(hinted).not.toContain(IGNORED.skill);
  });

  it('rejects a finding on one of them, on `doc`, and the others in the call pass', async () => {
    const root = checkout();
    const client = await connect(root);
    const findings = [retries(), onIgnored(), onDraft()];
    for (const tool of [TOOL_NAMES.check, TOOL_NAMES.review]) {
      const { data } = await call<Checked>(client, tool, { findings });
      expect(data.results.map((r) => r.ok), tool).toEqual([true, false, true]);
      expect(data.results[1], tool).toMatchObject({ id: 'ignored-retries', field: 'doc' });
      expect((data.results[1] as Rejection).error, tool).toBe(`"${IGNORED.skill}" is left out because git ignores it: ${IGNORED_REASON}.`);
    }
  });

  it('leaves nothing out in a folder with no Git repository', async () => {
    const root = fixtureWithIgnoredSkill({ git: false });
    expect(existsSync(join(root, '.git'))).toBe(false);
    const client = await connect(root);
    // A folder named with `--root` that is no repository is read when the agent names it.
    const { data, text } = await call<StartResult>(client, TOOL_NAMES.start, { root, hints: false });
    expect(data.commit).toBeNull();
    expect(data.ignored).toEqual([]);
    expect(data.skills.map((s) => s.path)).toEqual([IGNORED.skill, DRAFT, 'skills/widget/SKILL.md']);
    expect(text).not.toContain('Left out');
    expect((await call<Checked>(client, TOOL_NAMES.check, { root, findings: [onIgnored()] })).data.ok).toBe(true);
  });

  it("runs nothing the checkout's Git configuration names, and writes nothing in it", async () => {
    const root = checkout();
    const marker = join(outsideFolder(), 'fsmonitor-ran');
    const hook = join(root, '.git', 'fsmonitor-hook.sh');
    writeFileSync(hook, `#!/bin/sh\ntouch "${marker}"\n`);
    chmodSync(hook, 0o755);
    const configFile = join(root, '.git', 'config');
    writeFileSync(configFile, `${readFileSync(configFile, 'utf8')}[core]\n\tfsmonitor = ${hook}\n`);
    const index = readFileSync(join(root, '.git', 'index'));
    const client = await connect(root);
    const { data } = await call<StartResult>(client, TOOL_NAMES.start, { hints: false });
    expect(data.ignored).toHaveLength(2);
    await call(client, TOOL_NAMES.check, { findings: [onIgnored()] });
    expect(existsSync(marker)).toBe(false);
    expect(readFileSync(join(root, '.git', 'index')).equals(index)).toBe(true);
  });
});

describe(`${TOOL_NAMES.check}: one result per item`, () => {
  it('accepts a finding whose citations and quotes match, a quote across a line break, and a claim that needs runtime', async () => {
    const client = await connect(fixture());
    const { data, text } = await call<Checked>(client, TOOL_NAMES.check, { findings: [retries(), timeout(), reconnect()] });
    expect(data).toMatchObject({ ok: true, accepted: 3, rejected: 0 });
    expect(text).toContain('3 accepted, 0 rejected');
  });

  it('rejects one item and still answers for the others', async () => {
    const client = await connect(fixture());
    const { data } = await call<Checked>(client, TOOL_NAMES.check, { findings: [retries(), timeout({ docQuote: 'after 90 seconds' }), reconnect()] });
    expect(data).toMatchObject({ ok: false, accepted: 2, rejected: 1 });
    expect(data.results.map((r) => r.ok)).toEqual([true, false, true]);
    expect(data.results[1]).toMatchObject({ id: 'request-timeout', field: 'docQuote', current: { path: 'skills/widget/SKILL.md', start: 13, end: 14, text: 'Requests time out after\n60 seconds.' } });
  });

  const rules: Array<[string, Record<string, unknown>, string]> = [
    ['an id that is not a slug', retries({ id: 'Default Retries' }), 'id'],
    ['an id longer than the limit', retries({ id: 'a'.repeat(LIMITS.idLength + 1) }), 'id'],
    ['a kind outside the list', retries({ kind: 'typo' }), 'kind'],
    ['an empty title', retries({ title: ' ' }), 'title'],
    ['a title longer than the limit', retries({ title: 'x'.repeat(LIMITS.titleLength + 1) }), 'title'],
    ['an explanation longer than the limit', retries({ explanation: 'x'.repeat(LIMITS.explanationLength + 1) }), 'explanation'],
    ['a doc that is not path:start-end', retries({ doc: 'skills/widget/SKILL.md' }), 'doc'],
    ['a doc range that ends before it starts', retries({ doc: 'skills/widget/SKILL.md:12-11' }), 'doc'],
    ['a doc range longer than the limit', retries({ doc: `skills/widget/SKILL.md:1-${LIMITS.citedLines + 1}` }), 'doc'],
    ['a doc outside the skill files', retries({ doc: 'src/index.ts:5', docQuote: 'DEFAULT_RETRIES' }), 'doc'],
    ['a doc quote that is not in the lines', retries({ docQuote: 'Default retries: 3.' }), 'docQuote'],
    ['a contradiction with no source', retries({ source: undefined, sourceQuote: undefined }), 'source'],
    ['a source with no quote', reconnect({ source: 'src/index.ts:5' }), 'sourceQuote'],
    ['a source quote that is not in the lines', retries({ sourceQuote: 'DEFAULT_RETRIES = 5' }), 'sourceQuote'],
    ['a fix on a claim that needs runtime', reconnect({ fix: { replacement: 'x' } }), 'fix'],
    ['a replacement equal to the cited lines', retries({ fix: { replacement: 'Default retries: 5.' } }), 'fix.replacement'],
    ['a replacement longer than the limit', retries({ fix: { replacement: 'x'.repeat(LIMITS.replacementLength + 1) } }), 'fix.replacement'],
    ['a field no finding has', retries({ severity: 'high' }), 'severity'],
  ];
  for (const [name, item, field] of rules) {
    it(`rejects ${name}, naming \`${field}\``, async () => {
      const result = await checkOne(item);
      expect(result).toMatchObject({ ok: false, field });
      expect((result as Rejection).error.length).toBeGreaterThan(0);
    });
  }

  it('rejects a second item with the same id', async () => {
    const client = await connect(fixture());
    const { data } = await call<Checked>(client, TOOL_NAMES.check, { findings: [retries(), timeout({ id: 'default-retries' })] });
    expect(data.results[1]).toMatchObject({ ok: false, field: 'id' });
  });

  it('returns the lines that are there when a citation runs past the end of the file', async () => {
    const result = await checkOne(retries({ doc: 'skills/widget/SKILL.md:17-19', docQuote: 'See' }));
    expect(result).toMatchObject({ ok: false, field: 'doc', current: { start: 17, end: 17, text: 'See [the API](references/api.md).', totalLines: 17 } });
  });

  it('refuses paths outside the root and credential files', async () => {
    expect(await checkOne(retries({ doc: '../outside/SKILL.md:1', docQuote: 'Outside' }))).toMatchObject({ ok: false, field: 'doc' });
    expect(await checkOne(retries({ source: '/etc/hosts:1', sourceQuote: 'localhost' }))).toMatchObject({ ok: false, field: 'source' });
    const secret = await checkOne(retries({ source: '.env:1', sourceQuote: 'API_SECRET' }));
    expect(secret).toMatchObject({ ok: false, field: 'source' });
    expect(JSON.stringify(secret)).not.toContain('do-not-read');
  });

  it('rejects a finding whose cited lines changed since, with the new text', async () => {
    const root = fixture();
    const client = await connect(root);
    expect((await call<Checked>(client, TOOL_NAMES.check, { findings: [retries()] })).data.ok).toBe(true);
    const skill = join(root, 'skills/widget/SKILL.md');
    writeFileSync(skill, readFileSync(skill, 'utf8').replace('Default retries: 5.', 'Default retries: 4.'));
    const { data } = await call<Checked>(client, TOOL_NAMES.check, { findings: [retries()] });
    expect(data.results[0]).toMatchObject({ ok: false, field: 'docQuote', current: { text: 'Default retries: 4.' } });
  });

  it('takes 1 to the limit of findings in one call', async () => {
    const client = await connect(fixture());
    expect((await client.callTool({ name: TOOL_NAMES.check, arguments: { findings: [] } })).isError).toBe(true);
    const many = Array.from({ length: LIMITS.maxFindings + 1 }, (_, i) => retries({ id: `f-${i}` }));
    expect((await client.callTool({ name: TOOL_NAMES.check, arguments: { findings: many } })).isError).toBe(true);
  });
});

describe(TOOL_NAMES.review, () => {
  it('returns the review: excerpts, the diff of each fix, one entry per file, what was not checked and an ID', async () => {
    const root = fixture();
    const before = treeHash(root);
    const client = await connect(root);
    const { data, text, isError } = await call<{ review: AuditReview }>(client, TOOL_NAMES.review, {
      findings: [retries(), timeout(), reconnect()],
      notChecked: ['The CLI flags: the skill names none.'],
    });
    expect(isError).toBe(false);
    const { review } = data;
    expect(review.reviewId).toMatch(/^rev-[0-9a-f]{16}$/);
    expect(review.notChecked).toEqual(['The CLI flags: the skill names none.']);
    expect(review.findings.map((f) => f.input.id)).toEqual(['default-retries', 'request-timeout', 'reconnect-delay']);
    expect(review.findings[0]!.doc).toEqual({ path: 'skills/widget/SKILL.md', start: 12, end: 12, lines: ['Default retries: 5.'] });
    expect(review.findings[0]!.source).toEqual({ path: 'src/index.ts', start: 5, end: 5, lines: ['export const DEFAULT_RETRIES = 3;'] });
    expect(review.findings[0]!.fix!.diff).toContain('-Default retries: 5.\n+Default retries: 3.');
    expect(review.findings[2]!.fix).toBeNull();
    expect(review.files).toEqual([
      expect.objectContaining({ path: 'skills/widget/SKILL.md', findingIds: ['default-retries', 'request-timeout'], added: 2, removed: 3 }),
    ]);
    expect(review.files[0]!.diff.match(/^@@/gm)).toHaveLength(1);
    expect(text).toContain(`# SkillUnit Audit review ${review.reviewId}`);
    expect(text).toContain('Ask the user in the chat which findings to fix');
    expect(text).toContain(TOOL_NAMES.check);
    expect(treeHash(root)).toBe(before);
  });

  it('renders nothing when an item fails', async () => {
    const client = await connect(fixture());
    const { isError, data, text } = await call<Checked>(client, TOOL_NAMES.review, { findings: [retries(), timeout({ sourceQuote: 'nope' })] });
    expect(isError).toBe(true);
    expect(data).not.toHaveProperty('review');
    expect(data.results[1]).toMatchObject({ ok: false, field: 'sourceQuote' });
    expect(text).toContain('No review');
  });

  it('renders nothing when two fixes overlap in a file', async () => {
    const client = await connect(fixture());
    const overlapping = timeout({ id: 'retries-and-timeout', doc: 'skills/widget/SKILL.md:12-13', docQuote: 'Default retries: 5. Requests time out after' });
    const { isError, data, text } = await call<{ overlaps: unknown[] }>(client, TOOL_NAMES.review, { findings: [retries(), overlapping] });
    expect(isError).toBe(true);
    expect(data.overlaps).toEqual([{ path: 'skills/widget/SKILL.md', ids: ['default-retries', 'retries-and-timeout'] }]);
    expect(text).toContain('overlap');
    expect(data).not.toHaveProperty('review');
  });

  it('gives the same review ID in two servers, and another one when a cited line changes', async () => {
    const root = fixture();
    const findings = [retries(), reconnect()];
    const a = await call<{ review: AuditReview }>(await connect(root), TOOL_NAMES.review, { findings });
    const b = await call<{ review: AuditReview }>(await connect(root), TOOL_NAMES.review, { findings });
    expect(a.data.review.reviewId).toBe(b.data.review.reviewId);
    const code = join(root, 'src/index.ts');
    writeFileSync(code, readFileSync(code, 'utf8').replace('DEFAULT_RETRIES = 3;', 'DEFAULT_RETRIES = 3; // three'));
    const c = await call<{ review: AuditReview }>(await connect(root), TOOL_NAMES.review, { findings });
    expect(c.data.review.reviewId).not.toBe(a.data.review.reviewId);
  });

  it('shows an empty review', async () => {
    const { data } = await call<{ review: AuditReview }>(await connect(fixture()), TOOL_NAMES.review, { findings: [] });
    expect(data.review).toMatchObject({ findings: [], files: [], notChecked: [] });
  });

  it('refuses a root outside the allowed roots', async () => {
    const { isError } = await call(await connect(fixture()), TOOL_NAMES.review, { root: outsideFolder(), findings: [] });
    expect(isError).toBe(true);
  });

  it('RC1 #3: preserves exact MCP selection (excluding linked docs) through check, review, stats, passages, and handoff while keeping legacy entry expansion', async () => {
    const root = fixture({
      'SKILL.md': [
        '# Main Skill',
        '',
        'Default retries: 5.',
        '',
        'See [API](api.md).',
        '',
      ].join('\n'),
      'api.md': [
        '# API',
        '',
        'Default retries: 5.',
        '',
        'See [Details](details.md).',
        '',
      ].join('\n'),
      'details.md': '# Details\n\nDefault retries: 5.\n',
      'src/config.ts': 'export const DEFAULT_RETRIES = 3;\n',
    });
    // Remove default fixture skills so SKILL.md -> api.md -> details.md is the exact hierarchy.
    rmSync(join(root, 'skills'), { recursive: true, force: true });
    const before = treeHash(root);
    const client = await connect(root);

    // 1. Scoped audit excluding api.md and details.md
    const started = await call<StartResult & { selection?: { files: string[]; exactScope?: boolean } }>(client, TOOL_NAMES.start, {
      paths: ['SKILL.md'],
      exclude: ['api.md', 'details.md'],
      hints: false,
    });
    expect(started.isError).toBe(false);
    expect(started.data.selection?.files).toEqual(['SKILL.md']);
    expect(started.data.selection?.exactScope).toBe(true);
    expect(started.data.passages.map((p) => p.path)).toEqual(['SKILL.md']);
    expect(started.text).toContain('exactScope: true');

    const scopeArgs = {
      auditedFiles: started.data.selection!.files,
      exactScope: started.data.selection!.exactScope,
    };

    // 2. Reject a finding on excluded api.md (and transitive details.md)
    const excludedCheck = await call<Checked>(client, TOOL_NAMES.check, {
      ...scopeArgs,
      findings: [
        {
          id: 'api-retries',
          kind: 'contradiction',
          title: 'API retries wrong',
          explanation: 'api.md says 5, code says 3.',
          doc: 'api.md:3',
          docQuote: 'Default retries: 5.',
          source: 'src/config.ts:1',
          sourceQuote: 'DEFAULT_RETRIES = 3',
        },
      ],
    });
    expect(excludedCheck.data.ok).toBe(false);
    expect(excludedCheck.data.results[0]).toMatchObject({ ok: false, field: 'doc' });

    // 3. Clean review: stats 0 of 1, passages only SKILL.md, no excluded files in Markdown or Protect message
    const cleanReview = await call<{ review: AuditReview }>(client, TOOL_NAMES.review, {
      ...scopeArgs,
      findings: [],
    });
    expect(cleanReview.isError).toBe(false);
    expect(cleanReview.data.review.stats).toMatchObject({ auditedFiles: 1, staleFiles: 0, staleSharePct: 0 });
    expect(cleanReview.data.review.passages!.map((p) => p.path)).toEqual(['SKILL.md']);
    expect(cleanReview.text).toContain('0 of 1 audited file had contradictions');
    expect(cleanReview.text).not.toMatch(/(?<!references\/)api\.md/);
    expect(cleanReview.text).not.toContain('`api.md`');
    expect(cleanReview.text).not.toContain('details.md');

    // 4. Contradiction in SKILL.md citing code outside the Markdown selection: stats 1 of 1, handoff preserves exactScope
    const skillFinding = {
      id: 'skill-retries',
      kind: 'contradiction',
      severity: 'blocking',
      title: 'Retries wrong',
      explanation: 'SKILL.md says 5, src/config.ts says 3.',
      doc: 'SKILL.md:3',
      docQuote: 'Default retries: 5.',
      source: 'src/config.ts:1',
      sourceQuote: 'DEFAULT_RETRIES = 3',
      fix: { replacement: 'Default retries: 3.' },
    };
    const oneFindingReview = await call<{ review: AuditReview }>(client, TOOL_NAMES.review, {
      ...scopeArgs,
      findings: [skillFinding],
    });
    expect(oneFindingReview.isError).toBe(false);
    expect(oneFindingReview.data.review.stats).toMatchObject({ auditedFiles: 1, staleFiles: 1, staleSharePct: 100 });
    expect(oneFindingReview.data.review.passages!.map((p) => p.path)).toEqual(['SKILL.md']);
    expect(oneFindingReview.text).not.toContain('`api.md`');
    expect(oneFindingReview.text).not.toContain('details.md');
    expect(oneFindingReview.text.slice(oneFindingReview.text.indexOf('## Protection unknown'))).not.toMatch(/(?<!references\/)api\.md/);

    const handoff = buildHandoffMessage(oneFindingReview.data.review, {
      acceptedIds: ['skill-retries'],
      skippedIds: [],
      protect: 'all',
      files: oneFindingReview.data.review.passages!.map((p) => p.path),
    });
    expect(handoff).not.toMatch(/(?<!references\/)api\.md/);
    expect(handoff).not.toContain('`api.md`');
    expect(handoff).not.toContain('details.md');
    const handoffArgs = JSON.parse(/```json\n([\s\S]*)\n```/.exec(handoff)![1]!);
    expect(handoffArgs.auditedFiles).toEqual(['SKILL.md']);
    expect(handoffArgs.exactScope).toBe(true);

    // Recheck in a fresh stateless server process preserves exactScope and produces same reviewId
    const freshClient = await connect(root);
    const recheck = await call<Checked>(freshClient, TOOL_NAMES.check, handoffArgs);
    expect(recheck.data.ok).toBe(true);
    const freshReview = await call<{ review: AuditReview }>(freshClient, TOOL_NAMES.review, {
      ...scopeArgs,
      findings: [skillFinding],
    });
    expect(freshReview.data.review.reviewId).toBe(oneFindingReview.data.review.reviewId);

    // 5. Seeded entry-only sample picking SKILL.md keeps exactScope without expanding api.md
    const sampled = await call<StartResult & { selection?: { files: string[]; exactScope?: boolean } }>(client, TOOL_NAMES.start, {
      paths: ['SKILL.md'],
      sample: 1,
      seed: 'entry-only',
      hints: false,
    });
    expect(sampled.data.selection?.files).toEqual(['SKILL.md']);
    expect(sampled.data.selection?.exactScope).toBe(true);
    const sampledReview = await call<{ review: AuditReview }>(client, TOOL_NAMES.review, {
      auditedFiles: sampled.data.selection!.files,
      exactScope: sampled.data.selection!.exactScope,
      findings: [],
    });
    expect(sampledReview.data.review.passages!.map((p) => p.path)).toEqual(['SKILL.md']);

    // 6. Empty selection stays empty and rejects findings
    const emptyStart = await call<StartResult & { selection?: { files: string[]; exactScope?: boolean } }>(client, TOOL_NAMES.start, {
      paths: ['SKILL.md'],
      exclude: ['SKILL.md', 'api.md', 'details.md'],
      hints: false,
    });
    expect(emptyStart.data.selection?.files).toEqual([]);
    const emptyReview = await call<{ review: AuditReview }>(client, TOOL_NAMES.review, {
      auditedFiles: emptyStart.data.selection!.files,
      exactScope: emptyStart.data.selection!.exactScope,
      findings: [],
    });
    expect(emptyReview.isError).toBe(false);
    expect(emptyReview.data.review.passages).toEqual([]);
    expect(emptyReview.data.review.stats).toMatchObject({ auditedFiles: 0, staleFiles: 0 });

    // 7. Legacy caller passing auditedFiles: ['SKILL.md'] WITHOUT exactScope retains entry reference expansion
    const legacyReview = await call<{ review: AuditReview }>(client, TOOL_NAMES.review, {
      auditedFiles: ['SKILL.md'],
      findings: [],
    });
    expect(legacyReview.isError).toBe(false);
    expect(legacyReview.data.review.passages!.map((p) => p.path).sort()).toEqual(['SKILL.md', 'api.md', 'details.md']);

    // Read-only guarantee: no repository files changed
    expect(treeHash(root)).toBe(before);
  });
});

describe('the handoff message', () => {
  it('carries the accepted findings whole, the skipped ids, and the protect step only for Fix & protect', async () => {
    const { data } = await call<{ review: AuditReview }>(await connect(fixture()), TOOL_NAMES.review, { findings: [retries(), timeout(), reconnect()] });
    const fixOnly = buildHandoffMessage(data.review, { acceptedIds: ['default-retries'], skippedIds: ['request-timeout'], protect: 'none' });
    expect(fixOnly).toContain(`Call \`${TOOL_NAMES.check}\``);
    expect(fixOnly).toContain('Skipped: `request-timeout`.');
    expect(fixOnly).not.toContain(QUICK_START_COMMANDS[0]);
    const json = JSON.parse(/```json\n([\s\S]*)\n```/.exec(fixOnly)![1]!);
    expect(json.findings).toEqual([data.review.findings[0]!.input]);
    expect(json.root).toBe(data.review.root);
    const protect = buildHandoffMessage(data.review, { acceptedIds: ['default-retries', 'request-timeout'], skippedIds: [], protect: 'fixed' });
    for (const command of QUICK_START_COMMANDS) expect(protect).toContain(command);
    expect(protect).toContain('skillunit check');
    expect(protect).toContain('not from the Markdown');
  });

  it("asks for the project's own checks in the last step of both choices, and for Fix & protect where the tests go and the proof in CI", async () => {
    const { data } = await call<{ review: AuditReview }>(await connect(fixture()), TOOL_NAMES.review, { findings: [retries(), timeout()] });
    const steps = (message: string) => message.split('\n').filter((line) => /^\d+\. /.test(line));
    const fixOnly = buildHandoffMessage(data.review, { acceptedIds: ['default-retries'], skippedIds: [], protect: 'none' });
    const protect = buildHandoffMessage(data.review, { acceptedIds: ['default-retries'], skippedIds: [], protect: 'fixed' });
    for (const message of [fixOnly, protect]) {
      const last = steps(message).at(-1)!;
      expect(last).toContain(OWN_CHECKS);
      expect(last.indexOf(OWN_CHECKS)).toBeLessThan(last.indexOf('Report what you changed.'));
      expect(message.split(OWN_CHECKS)).toHaveLength(2);
    }
    expect(steps(fixOnly)).toHaveLength(3);
    expect(steps(protect)).toHaveLength(4);
    for (const sentence of [TESTS_WHERE_CHECKED, PROOF_IN_CI]) {
      expect(protect).toContain(sentence);
      expect(fixOnly).not.toContain(sentence);
    }
    expect(protect).toContain(`\`${PROOF_COMMAND}\` has to pass. ${PROOF_IN_CI}`);
  });

  it('uses the two commands of the Quick start of the README', () => {
    const readme = readFileSync(new URL('../../../README.md', import.meta.url), 'utf8');
    const quickStart = readme.split('\n## Quick start\n')[1]!.split('\n## ')[0]!;
    const commands = Array.from(quickStart.matchAll(/^```sh\n([\s\S]*?)\n```$/gm), (match) => match[1]);
    expect(commands).toEqual([...QUICK_START_COMMANDS]);
  });
});

describe('diffs', () => {
  const hunk = (start: number, removed: string[], added: string[], before: string[], after: string[]) => ({ path: 'a.md', start, removed, added, before, after });

  it('joins fixes whose context lines meet into one hunk, and keeps far ones apart', () => {
    const near = unifiedDiff('a.md', [hunk(5, ['e'], ['E'], ['b', 'c', 'd'], ['f', 'g', 'h']), hunk(10, ['j'], ['J', 'J2'], ['g', 'h', 'i'], ['k'])]);
    expect(near).toBe(['--- a/a.md', '+++ b/a.md', '@@ -2,10 +2,11 @@', ' b', ' c', ' d', '-e', '+E', ' f', ' g', ' h', ' i', '-j', '+J', '+J2', ' k'].join('\n'));
    const far = unifiedDiff('a.md', [hunk(5, ['e'], ['E'], ['b', 'c', 'd'], ['f', 'g', 'h']), hunk(20, ['t'], [], ['q', 'r', 's'], [])]);
    expect(far.match(/^@@.*$/gm)).toEqual(['@@ -2,7 +2,7 @@', '@@ -17,4 +17,3 @@']);
  });

  it('counts the lines each file adds and removes', () => {
    const findings = [
      { input: { id: 'a' }, fix: { hunk: hunk(5, ['e'], ['E', 'F'], [], []) } },
      { input: { id: 'b' }, fix: { hunk: { ...hunk(1, ['x', 'y'], [], [], []), path: 'b.md' } } },
    ] as unknown as Parameters<typeof fileChanges>[0];
    expect(fileChanges(findings).map(({ path, added, removed, findingIds }) => ({ path, added, removed, findingIds }))).toEqual([
      { path: 'a.md', added: 2, removed: 1, findingIds: ['a'] },
      { path: 'b.md', added: 0, removed: 2, findingIds: ['b'] },
    ]);
  });
});
