// The App in a browser, inside a simulated host. The host answers `ui/initialize`, sends one
// tool result, records each `ui/message`, and fails every `tools/call`: the App must render the
// review from that result alone. The review is built by the real server on a synthetic checkout.
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import { chromium, type Browser, type FrameLocator, type Page } from 'playwright';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import {
  DECLARED_TARGETS_HEADING,
  FIX_UNCHECKED_SHORT,
  OWN_CHECKS,
  PROOF_IN_CI,
  PROTECTION_UNKNOWN_HEADING,
  PROTECT_ALL_METHOD,
  PROTECT_ALL_REPORT,
  QUICK_START_COMMANDS,
  TESTS_WHERE_CHECKED,
  TOOL_NAMES,
  createAuditMcpServer,
  type AuditReview,
} from '../../../packages/mcp/dist/index.js';

const WORKSPACE_ROOT = resolve(process.cwd(), '../..');
const APP_HTML = readFileSync(resolve(WORKSPACE_ROOT, 'apps/audit-ui/dist/audit-app.html'), 'utf8');
/** Set to a folder to save screenshots of each screen there. */
const SCREENSHOTS = process.env.SKILLUNIT_AUDIT_SCREENSHOTS;
const WIDTHS = { phone: 390, desktop: 1280 } as const;

const tempDirs: string[] = [];
let browser: Browser;

beforeAll(async () => {
  browser = await chromium.launch();
});
afterAll(async () => {
  await browser?.close();
});
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

/** Eleven settings the skill gets wrong, across two files; the code is right. */
const SETTINGS = ['retries', 'timeout', 'port', 'workers', 'batch', 'cache', 'depth', 'window', 'backlog', 'buffer', 'ttl'] as const;

function checkout(extra: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'skillunit-app-e2e-'));
  tempDirs.push(dir);
  const files: Record<string, string> = {
    'src/settings.ts': `${SETTINGS.map((s, i) => `export const ${s.toUpperCase()} = ${i + 2};`).join('\n')}\n`,
    'skills/settings/SKILL.md': [
      '---',
      'name: settings',
      'description: The settings of the service.',
      '---',
      '',
      '# Settings',
      '',
      ...SETTINGS.slice(0, 6).map((s, i) => `The ${s} setting is ${i + 20}.`),
      'The service reconnects after a short pause.',
      '',
      'More in [the limits](references/limits.md).',
      '',
    ].join('\n'),
    'skills/settings/references/limits.md': [
      '# Limits',
      '',
      ...SETTINGS.slice(6).map((s, i) => `The ${s} setting is ${i + 26}.`),
      '',
      'Limits are checked per request.',
      '',
    ].join('\n'),
    ...extra,
  };
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, file), text);
  }
  const env = { ...process.env, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null' };
  for (const args of [['init', '-q'], ['add', '.'], ['-c', 'user.email=e2e@example.com', '-c', 'user.name=E2E', 'commit', '-q', '-m', 'fixture']]) {
    execFileSync('git', args, { cwd: dir, env, stdio: 'ignore' });
  }
  return dir;
}

function findings() {
  return SETTINGS.map((s, i) => {
    const inSkill = i < 6;
    const line = inSkill ? 8 + i : 3 + (i - 6);
    const said = inSkill ? i + 20 : i - 6 + 26;
    return {
      id: `${s}-setting`,
      kind: 'contradiction',
      title: `The ${s} setting`,
      explanation: `The skill says ${said}; \`${s.toUpperCase()}\` is ${i + 2}.`,
      doc: `${inSkill ? 'skills/settings/SKILL.md' : 'skills/settings/references/limits.md'}:${line}`,
      docQuote: `The ${s} setting is ${said}.`,
      source: `src/settings.ts:${i + 1}`,
      sourceQuote: `${s.toUpperCase()} = ${i + 2}`,
      // The last one has no replacement: the agent writes it.
      ...(i < SETTINGS.length - 1 ? { fix: { replacement: `The ${s} setting is ${i + 2}.` } } : {}),
    };
  }).concat([
    {
      id: 'reconnect-pause',
      kind: 'needs_runtime',
      title: 'Reconnect pause',
      explanation: 'How long the pause is depends on the live connection. <img src=x onerror="window.__xss=1">',
      doc: 'skills/settings/SKILL.md:14',
      docQuote: 'reconnects after a short pause',
    } as never,
  ]);
}

/** The structured result of `audit_review`, from the built server, in-process. */
async function review(
  args: { findings: unknown[]; notChecked?: string[]; auditedFiles?: string[]; exactScope?: boolean },
  extra: Record<string, string> = {},
): Promise<{ structuredContent: { review: AuditReview }; content: unknown }> {
  const root = checkout(extra);
  const { server } = createAuditMcpServer({ allowedRoots: [root] });
  const [a, b] = InMemoryTransport.createLinkedPair();
  await server.connect(a);
  const client = new Client({ name: 'app-e2e', version: '1.0.0' });
  await client.connect(b);
  const result = await client.callTool({ name: TOOL_NAMES.review, arguments: args });
  await client.close();
  expect(result.isError).toBeFalsy();
  return result as never;
}

type MessageMode = 'ok' | 'refuse' | 'fail' | 'none';

/** A host page: `none` advertises no message capability; `refuse` answers isError; `fail` answers a JSON-RPC error. */
function hostPage(toolResult: unknown, mode: MessageMode): string {
  const dir = mkdtempSync(join(tmpdir(), 'skillunit-app-host-'));
  tempDirs.push(dir);
  const json = (v: unknown) => JSON.stringify(v).replace(/</g, '\\u003c');
  const html = `<!doctype html>
<html><body style="margin:0;background:#ffffff;">
<iframe id="app-frame" style="width:100%;height:1400px;border:0;"></iframe>
<script>
  window.__messages = [];
  window.__toolCalls = [];
  window.__requests = [];
  const mode = ${json(mode)};
  const toolResult = ${json(toolResult)};
  const frame = document.getElementById('app-frame');
  const reply = (msg) => frame.contentWindow.postMessage({ jsonrpc: '2.0', ...msg }, '*');
  window.addEventListener('message', (ev) => {
    const msg = ev.data;
    if (!msg || typeof msg !== 'object' || ev.source !== frame.contentWindow) return;
    if (msg.method) window.__requests.push(msg.method);
    if (msg.method === 'ui/initialize') {
      reply({ id: msg.id, result: {
        protocolVersion: msg.params.protocolVersion,
        hostInfo: { name: 'test-host', version: '1.0.0' },
        hostCapabilities: mode === 'none' ? {} : { message: { text: {} } },
        hostContext: { theme: 'light' },
      } });
    } else if (msg.method === 'ui/notifications/initialized') {
      reply({ method: 'ui/notifications/tool-result', params: toolResult });
    } else if (msg.method === 'tools/call') {
      window.__toolCalls.push(msg.params);
      reply({ id: msg.id, error: { code: -32601, message: 'This host takes no tool calls from the App.' } });
    } else if (msg.method === 'ui/message') {
      setTimeout(() => {
        if (mode === 'fail') return reply({ id: msg.id, error: { code: -32000, message: 'connection dropped' } });
        if (mode !== 'refuse') window.__messages.push(msg.params);
        reply({ id: msg.id, result: { isError: mode === 'refuse' } });
      }, 60);
    } else if (msg.id !== undefined) {
      reply({ id: msg.id, result: {} });
    }
  });
  frame.srcdoc = ${json(APP_HTML)};
</script>
</body></html>`;
  const path = join(dir, 'host.html');
  writeFileSync(path, html);
  return path;
}

async function open(toolResult: unknown, mode: MessageMode, width: number = WIDTHS.phone) {
  const page = await browser.newPage({ viewport: { width, height: 1000 }, colorScheme: 'light' });
  page.setDefaultTimeout(4000);
  await page.goto(`file://${hostPage(toolResult, mode)}`);
  const app = page.frameLocator('#app-frame');
  await app.locator('h1.screen-title').waitFor();
  return { page, app };
}

const messages = (page: Page) => page.evaluate(() => (window as unknown as { __messages: Array<{ content: Array<{ text: string }> }> }).__messages);
const toolCalls = (page: Page) => page.evaluate(() => (window as unknown as { __toolCalls: unknown[] }).__toolCalls.length);
const text = (app: FrameLocator) => app.locator('#app').innerText();

/** No horizontal scroll inside the App. */
async function noOverflow(page: Page): Promise<void> {
  const frame = page.frames().find((f) => f !== page.mainFrame())!;
  const { scroll, client } = await frame.evaluate(() => ({ scroll: document.documentElement.scrollWidth, client: document.documentElement.clientWidth }));
  expect(scroll).toBeLessThanOrEqual(client);
}

async function shot(page: Page, name: string): Promise<void> {
  if (!SCREENSHOTS) return;
  mkdirSync(SCREENSHOTS, { recursive: true });
  const frame = page.frames().find((f) => f !== page.mainFrame())!;
  const height = await frame.evaluate(() => document.documentElement.scrollHeight);
  await page.setViewportSize({ width: page.viewportSize()!.width, height: Math.min(Math.max(height, 600), 1400) });
  await page.locator('#app-frame').screenshot({ path: join(SCREENSHOTS, `${name}.png`) });
}

/** Accept every finding but those in `skip`, in the order the rows show them. */
async function decideAll(app: FrameLocator, skip: string[]): Promise<void> {
  for (const s of SETTINGS) {
    const id = `${s}-setting`;
    const row = app.locator(`article.review-item[data-finding-id="${id}"]`);
    if ((await row.getAttribute('class'))?.includes('open') !== true) await row.locator('button.row-btn').click();
    await row.locator(`[data-mark="${skip.includes(id) ? 'skipped' : 'accepted'}"]`).click();
  }
}

describe('the App renders the review alone', () => {
  it('shows eleven rows at first render; accept, skip and reopen; Complete review once all are decided; the outcomes; one message for Fix only', async () => {
    const result = await review({ findings: findings(), notChecked: ['The CLI flags: the skill names none.'] });
    const { page, app } = await open(result, 'ok');
    try {
      expect(await app.locator('html').getAttribute('data-theme')).toBe('dark');
      expect(await app.locator('article.review-item').count()).toBe(SETTINGS.length);
      expect(await text(app)).toContain(`0 of ${SETTINGS.length} reviewed`);
      expect(await app.locator('#complete-review').isDisabled()).toBe(true);
      await noOverflow(page);
      await shot(page, 'review-390');

      // The claim that needs runtime is under details, with no Accept.
      const runtime = app.locator('#needs-runtime');
      await runtime.locator('summary').click();
      expect(await runtime.innerText()).toContain('Reconnect pause');
      expect(await runtime.locator('[data-mark]').count()).toBe(0);
      expect(await app.locator('#not-checked').innerText()).toContain('Not checked (1)');

      // Accept the first, skip the second, then reopen the first and skip it.
      const first = app.locator('article.review-item').nth(0);
      await first.locator('[data-mark="accepted"]').click();
      expect(await first.locator('.row-status').innerText()).toBe('Accepted');
      await app.locator('article.review-item').nth(1).locator('[data-mark="skipped"]').click();
      await first.locator('button.row-btn').click();
      await first.locator('[data-mark="skipped"]').click();
      expect(await first.locator('.row-status').innerText()).toBe('Skipped');
      expect(await text(app)).toContain(`2 of ${SETTINGS.length} reviewed`);
      expect(await app.locator('#complete-review').isDisabled()).toBe(true);

      await decideAll(app, ['retries-setting', 'timeout-setting']);
      expect(await text(app)).toContain(`${SETTINGS.length} of ${SETTINGS.length} reviewed`);
      expect(await app.locator('#complete-review').isEnabled()).toBe(true);
      await app.locator('#complete-review').click();

      // Next step: one row per file, documentation fixes only, and the three outcomes.
      expect(await app.locator('h1').innerText()).toBe('Next step');
      expect(await app.locator('.file-row').count()).toBe(2);
      expect(await app.locator('.file-row').nth(0).getAttribute('data-file-path')).toBe('skills/settings/SKILL.md');
      expect(await app.locator('.file-row').nth(0).locator('.file-counts').innerText()).toMatch(/\+4\s*−4/);
      expect(await app.locator('.file-row').nth(1).locator('.file-counts').innerText()).toMatch(/\+4\s*−4/);
      expect(await app.locator('.choice-card').evaluateAll((cards) => cards.map((c) => c.getAttribute('data-choice')))).toEqual(['fix_and_protect', 'fix_and_protect_all', 'fix_only', 'leave_unchanged']);
      expect(await app.locator('.choice-card.selected').getAttribute('data-choice')).toBe('fix_and_protect');
      expect(await app.locator('.choice-card.selected .choice-desc').innerText()).toContain('add SkillUnit tests');
      expect(await app.locator('[data-choice="fix_only"] .choice-desc').innerText()).toBe(FIX_UNCHECKED_SHORT);
      await app.locator('.file-row').nth(0).locator('summary').click();
      await noOverflow(page);
      await shot(page, 'next-step-390');

      // Leave unchanged sends nothing.
      await app.locator('[data-choice="leave_unchanged"]').click();
      expect(await app.locator('.choice-card.selected .choice-desc').innerText()).toContain('Nothing is sent');
      await app.locator('#proceed').click();
      expect(await app.locator('h1').innerText()).toBe('Review complete');
      expect(await messages(page)).toHaveLength(0);
      await app.locator('#back-to-review').click();
      await app.locator('#complete-review').click();

      // The choice made is kept after going back. Fix only sends one message, also on a double click.
      expect(await app.locator('.choice-card.selected').getAttribute('data-choice')).toBe('leave_unchanged');
      await app.locator('[data-choice="fix_only"]').click();
      expect(await app.locator('.choice-card.selected').getAttribute('data-choice')).toBe('fix_only');
      expect(await messages(page)).toHaveLength(0);
      await app.locator('#proceed').dblclick();
      await app.locator('h1', { hasText: 'Sent to your agent' }).waitFor();
      await page.waitForTimeout(300);
      const sent = await messages(page);
      expect(sent).toHaveLength(1);
      const message = sent[0]!.content[0]!.text;
      expect(message).toContain(`Call \`${TOOL_NAMES.check}\``);
      expect(message).toContain('Skipped: `retries-setting`, `timeout-setting`.');
      expect(message).not.toContain(QUICK_START_COMMANDS[0]);
      expect(message).toContain(OWN_CHECKS);
      expect(message).not.toContain(TESTS_WHERE_CHECKED);
      expect(message).not.toContain(PROOF_IN_CI);
      const args = JSON.parse(/```json\n([\s\S]*)\n```/.exec(message)![1]!);
      expect(args.findings.map((f: { id: string }) => f.id)).toEqual(SETTINGS.slice(2).map((s) => `${s}-setting`));
      expect(await app.locator('#proceed').count()).toBe(0);
      await app.locator('#view-review-summary').click();
      expect(await app.locator('.summary-item-row .tag.accent').count()).toBe(SETTINGS.length - 2);
      expect(await toolCalls(page)).toBe(0);
      expect(await page.evaluate(() => (window as unknown as { __xss?: number }).__xss)).toBeUndefined();
    } finally {
      await page.close();
    }
  });

  it('sends one message for Fix & protect, with the install commands, also on a double click', async () => {
    const result = await review({ findings: findings() });
    const { page, app } = await open(result, 'ok', WIDTHS.desktop);
    try {
      await noOverflow(page);
      await shot(page, 'review-desktop');
      await decideAll(app, []);
      await app.locator('#complete-review').click();
      await app.locator('[data-choice="fix_and_protect"]').click();
      expect(await app.locator('.choice-card.selected').getAttribute('data-choice')).toBe('fix_and_protect');
      await noOverflow(page);
      await shot(page, 'next-step-desktop');
      await app.locator('#proceed').dblclick();
      await app.locator('h1', { hasText: 'Sent to your agent' }).waitFor();
      await page.waitForTimeout(300);
      const sent = await messages(page);
      expect(sent).toHaveLength(1);
      for (const command of QUICK_START_COMMANDS) expect(sent[0]!.content[0]!.text).toContain(command);
      for (const sentence of [TESTS_WHERE_CHECKED, PROOF_IN_CI, OWN_CHECKS]) expect(sent[0]!.content[0]!.text).toContain(sentence);
      expect(sent[0]!.content[0]!.text).toContain('Nothing was skipped.');
      await noOverflow(page);
      await shot(page, 'sent-desktop');
      expect(await toolCalls(page)).toBe(0);
    } finally {
      await page.close();
    }
  });

  const fallbacks: Array<[MessageMode, string]> = [
    ['none', 'cannot take a message'],
    ['refuse', 'refused the message'],
    ['fail', 'did not confirm the message'],
  ];
  for (const [mode, note] of fallbacks) {
    it(`shows the message to copy when the host ${mode === 'none' ? 'cannot take one' : mode === 'refuse' ? 'refuses it' : 'drops it'}`, async () => {
      const result = await review({ findings: findings() });
      const { page, app } = await open(result, mode);
      try {
        await decideAll(app, []);
        await app.locator('#complete-review').click();
        await app.locator('[data-choice="fix_only"]').click();
        await app.locator('#proceed').click();
        await app.locator('h1', { hasText: 'Copy the message' }).waitFor();
        expect(await text(app)).toContain(note);
        const shown = await app.locator('#handoff-message').innerText();
        expect(shown).toContain(TOOL_NAMES.check);
        expect(shown).toContain(OWN_CHECKS);
        expect(await messages(page)).toHaveLength(0);
        expect(await app.locator('#proceed').count()).toBe(0);
        await noOverflow(page);
        if (mode === 'none') await shot(page, 'copy-390');
        expect(await toolCalls(page)).toBe(0);
      } finally {
        await page.close();
      }
    });
  }

  it('shows an empty review with nothing to decide', async () => {
    const result = await review({ findings: [] });
    const { page, app } = await open(result, 'ok');
    try {
      expect(await app.locator('h1').innerText()).toBe('Nothing to fix');
      expect(await app.locator('article.review-item').count()).toBe(0);
      expect(await app.locator('#proceed, #complete-review').count()).toBe(0);
      await noOverflow(page);
      expect(await toolCalls(page)).toBe(0);
    } finally {
      await page.close();
    }
  });

  it('shows the text of a result that carries no review', async () => {
    const { page, app } = await open({ isError: true, content: [{ type: 'text', text: 'No review: fix these and call again.' }] }, 'ok');
    try {
      expect(await app.locator('h1').innerText()).toBe('No review');
      expect(await text(app)).toContain('fix these and call again');
      expect(await toolCalls(page)).toBe(0);
    } finally {
      await page.close();
    }
  });
});

/** The skill files of the checkout and the passages of each: the settings, the link, the limits. */
const SKILL_FILE = 'skills/settings/SKILL.md';
const LIMITS_FILE = 'skills/settings/references/limits.md';
const lastMessage = async (page: Page) => (await messages(page)).at(-1)!.content[0]!.text;
/** The files the list shows, with their count and whether each is checked. */
const listed = (app: FrameLocator) =>
  app.locator('#untied-files li').evaluateAll((rows) => rows.map((r) => `${r.getAttribute('data-file-path')} ${(r.querySelector('.untied-count') as HTMLElement).innerText} ${(r.querySelector('input') as HTMLInputElement).checked}`));

describe('protect the passages with unknown protection', () => {
  it('Fix & protect all: lists the files with eligible passages, all checked, and sends one message for the checked ones', async () => {
    const result = await review({ findings: findings() });
    const { page, app } = await open(result, 'ok');
    try {
      await decideAll(app, []);
      await app.locator('#complete-review').click();
      expect(await app.locator('#untied-files').count()).toBe(0);
      await app.locator('[data-choice="fix_and_protect_all"]').click();
      expect(await app.locator('.choice-card.selected .choice-desc').innerText()).toBe('Apply the fixes, then tie every passage the code backs to a test. Takes longer.');
      expect(await listed(app)).toEqual([
        `${SKILL_FILE} 1 of 2 protection unknown true`,
        `${LIMITS_FILE} 1 of 2 protection unknown true`,
      ]);
      expect(await text(app)).toContain('Advice and links stay untied.');
      // Each checkbox reads its file and its eligible count.
      const box = app.locator(`#untied-files input[data-file-path="${LIMITS_FILE}"]`);
      expect(await box.getAttribute('aria-label')).toBe(`${LIMITS_FILE}: 1 of 2 passages with protection unknown`);
      await box.uncheck();
      expect(await listed(app)).toEqual([
        `${SKILL_FILE} 1 of 2 protection unknown true`,
        `${LIMITS_FILE} 1 of 2 protection unknown false`,
      ]);
      await noOverflow(page);
      await shot(page, 'protect-all-next-step');
      await app.locator('#proceed').dblclick();
      await app.locator('h1', { hasText: 'Sent to your agent' }).waitFor();
      await page.waitForTimeout(300);
      expect(await messages(page)).toHaveLength(1);
      const message = await lastMessage(page);
      expect(message).toContain('protect them, and protect the rest of the skill.');
      expect(message).toContain(`   - \`${SKILL_FILE}\``);
      expect(message).not.toContain(`   - \`${LIMITS_FILE}\``);
      for (const step of PROTECT_ALL_METHOD) expect(message).toContain(step);
      expect(message).toContain(PROTECT_ALL_REPORT);
      expect(await text(app)).toContain('Fix & protect all · one message sent');
      // The rest is protected already: no second button.
      expect(await app.locator('#protect-rest').count()).toBe(0);
      expect(await toolCalls(page)).toBe(0);
    } finally {
      await page.close();
    }
  });

  it('after Fix only: Protect the rest sends one more message, for the lines the fixes leave, and says so', async () => {
    const result = await review({ findings: findings() });
    const { page, app } = await open(result, 'ok');
    try {
      await decideAll(app, []);
      await app.locator('#complete-review').click();
      await app.locator('[data-choice="fix_only"]').click();
      await app.locator('#proceed').click();
      await app.locator('h1', { hasText: 'Sent to your agent' }).waitFor();
      expect(await app.locator('#protect-heading').innerText()).toBe(PROTECTION_UNKNOWN_HEADING);
      expect(await listed(app)).toEqual([
        `${SKILL_FILE} 2 of 2 protection unknown true`,
        `${LIMITS_FILE} 2 of 2 protection unknown true`,
      ]);
      expect(await text(app)).toContain('Advice and links stay untied.');
      expect(await app.locator('#protect-rest').innerText()).toBe('Protect the rest →');
      await noOverflow(page);
      await shot(page, 'protect-rest-last-screen');
      // With no file checked, there is nothing to send.
      for (const path of [SKILL_FILE, LIMITS_FILE]) await app.locator(`#untied-files input[data-file-path="${path}"]`).uncheck();
      expect(await app.locator('#protect-rest').isDisabled()).toBe(true);
      await app.locator(`#untied-files input[data-file-path="${SKILL_FILE}"]`).check();
      await app.locator('#protect-rest').dblclick();
      await app.locator('#protect-result').waitFor();
      await page.waitForTimeout(300);
      expect(await messages(page)).toHaveLength(2);
      const message = await lastMessage(page);
      expect(message).toMatch(/^Protect the rest of the skill files of the SkillUnit Audit review rev-/);
      expect(message).toContain('once the fixes are applied');
      expect(message).toContain(`   - \`${SKILL_FILE}\``);
      expect(message).not.toContain(LIMITS_FILE);
      expect(message).not.toContain(TOOL_NAMES.check);
      expect(await app.locator('#protect-result').innerText()).toContain('Protect the rest · one message sent');
      await expectAnnounced(app, 'Protect the rest: one message sent for 1 file.');
      expect(await app.locator('#protect-rest').count()).toBe(0);
      expect(await toolCalls(page)).toBe(0);
    } finally {
      await page.close();
    }
  });

  it('after Leave unchanged: Protect the rest, with the lines as they are', async () => {
    const result = await review({ findings: findings() });
    const { page, app } = await open(result, 'ok');
    try {
      await decideAll(app, []);
      await app.locator('#complete-review').click();
      await app.locator('[data-choice="leave_unchanged"]').click();
      await app.locator('#proceed').click();
      expect(await app.locator('h1').innerText()).toBe('Review complete');
      expect(await messages(page)).toHaveLength(0);
      await app.locator('#protect-rest').click();
      await app.locator('#protect-result').waitFor();
      const message = await lastMessage(page);
      expect(message).toContain(`   - \`${SKILL_FILE}\` (0 of 2 passages tied): 8-14, 16`);
      expect(message).toContain(`   - \`${LIMITS_FILE}\` (0 of 2 passages tied): 3-7, 9`);
      expect(message).not.toContain('once the fixes are applied');
      expect(await text(app)).toContain('No fix was sent to your agent.');
      expect(await text(app)).not.toContain('Nothing was sent');
    } finally {
      await page.close();
    }
  });

  it('with no finding: Nothing to fix, the list, and Protect all; the message to copy where the host takes none', async () => {
    const result = await review({ findings: [] });
    const sentPage = await open(result, 'ok');
    try {
      const { page, app } = sentPage;
      expect(await app.locator('h1').innerText()).toBe('Nothing to fix');
      expect(await listed(app)).toEqual([
        `${SKILL_FILE} 2 of 2 protection unknown true`,
        `${LIMITS_FILE} 2 of 2 protection unknown true`,
      ]);
      expect(await app.locator('#protect-rest').innerText()).toBe('Protect all →');
      await noOverflow(page);
      await shot(page, 'protect-all-no-findings');
      await app.locator('#protect-rest').click();
      await app.locator('#protect-result').waitFor();
      expect(await messages(page)).toHaveLength(1);
      expect(await lastMessage(page)).toContain(`   - \`${LIMITS_FILE}\``);
      expect(await app.locator('#protect-result').innerText()).toContain('Protect all · one message sent');
    } finally {
      await sentPage.page.close();
    }
    const { page, app } = await open(result, 'none');
    try {
      await app.locator('#protect-rest').click();
      await app.locator('#protect-message').waitFor();
      expect(await text(app)).toContain('Protect all · not sent');
      expect(await text(app)).toContain('cannot take a message');
      expect(await app.locator('#protect-message').innerText()).toContain(PROTECT_ALL_REPORT);
      expect(await messages(page)).toHaveLength(0);
      await expectAnnounced(app, 'Protect all: not sent.');
    } finally {
      await page.close();
    }
  });

  it('respects Skip across counts, selectors, Fix & protect all, Protect the rest, and hides empty follow-ups when all passages are skipped', async () => {
    const twoInSameFile = [
      '---',
      'name: settings',
      'description: Settings.',
      '---',
      '',
      '# Settings',
      '',
      'The retries setting is 20.',
      '',
      'The timeout setting is 21.',
      '',
      'Unrelated caching advice.',
      '',
    ].join('\n');
    const twoFindings = [
      {
        id: 'retries-setting',
        kind: 'contradiction',
        title: 'Retries',
        explanation: 'Says 20; code is 2.',
        doc: `${SKILL_FILE}:8`,
        docQuote: 'The retries setting is 20.',
        source: 'src/settings.ts:1',
        sourceQuote: 'RETRIES = 2',
        fix: { replacement: 'The retries setting is 2.' },
      },
      {
        id: 'timeout-setting',
        kind: 'contradiction',
        title: 'Timeout',
        explanation: 'Says 21; code is 3.',
        doc: `${SKILL_FILE}:10`,
        docQuote: 'The timeout setting is 21.',
        source: 'src/settings.ts:2',
        sourceQuote: 'TIMEOUT = 3',
        fix: { replacement: 'The timeout setting is 3.' },
      },
    ];
    const result = await review(
      { findings: twoFindings, auditedFiles: [SKILL_FILE] },
      { [SKILL_FILE]: twoInSameFile },
    );

    // Accept retries, skip timeout -> Fix & protect all only lists unrelated line 12 (1 of 3 protection unknown).
    const { page, app } = await open(result, 'ok');
    try {
      await app.locator('article[data-finding-id="retries-setting"] [data-mark="accepted"]').click();
      await app.locator('article[data-finding-id="timeout-setting"] [data-mark="skipped"]').click();
      await app.locator('#complete-review').click();
      await app.locator('[data-choice="fix_and_protect_all"]').click();
      expect(await listed(app)).toEqual([`${SKILL_FILE} 1 of 3 protection unknown true`]);
      await app.locator('#proceed').click();
      await app.locator('h1', { hasText: 'Sent to your agent' }).waitFor();
      const sent = await lastMessage(page);
      expect(sent).toContain(`   - \`${SKILL_FILE}\` (0 of 3 passages tied): 12`);
      expect(sent).not.toContain(': 10');
      expect(sent).toContain('Skipped: `timeout-setting`.');
      expect(sent).toContain('Excluded skipped findings');
    } finally {
      await page.close();
    }

    // Copy fallback on Protect the rest after Fix only: excludes skipped timeout (10), lists retries (8) and unrelated (12).
    const copyRun = await open(result, 'none');
    try {
      const { page: p, app: a } = copyRun;
      await a.locator('article[data-finding-id="retries-setting"] [data-mark="accepted"]').click();
      await a.locator('article[data-finding-id="timeout-setting"] [data-mark="skipped"]').click();
      await a.locator('#complete-review').click();
      await a.locator('[data-choice="fix_only"]').click();
      await a.locator('#proceed').click();
      await a.locator('h1', { hasText: 'Copy the message' }).waitFor();
      expect(await listed(a)).toEqual([`${SKILL_FILE} 2 of 3 protection unknown true`]);
      await a.locator('#protect-rest').click();
      await a.locator('#protect-message').waitFor();
      const protectMsg = await a.locator('#protect-message').innerText();
      expect(protectMsg).toContain(`   - \`${SKILL_FILE}\` (0 of 3 passages tied): 8, 12`);
      expect(protectMsg).toContain('`timeout-setting`');
      await p.close();
    } catch (e) {
      await copyRun.page.close();
      throw e;
    }

    // All skipped with no unrelated passages -> NO Protect the rest follow-up!
    const singlePassageOnly = ['---', 'name: settings', 'description: Settings.', '---', '', 'The retries setting is 20.', ''].join('\n');
    const allSkippedReview = await review(
      {
        findings: [{ ...twoFindings[0]!, doc: `${SKILL_FILE}:6` }],
        auditedFiles: [SKILL_FILE],
      },
      { [SKILL_FILE]: singlePassageOnly },
    );
    const allSkippedRun = await open(allSkippedReview, 'ok');
    try {
      const { page: p, app: a } = allSkippedRun;
      await a.locator('article[data-finding-id="retries-setting"] [data-mark="skipped"]').click();
      await a.locator('#complete-review').click();
      expect(await a.locator('[data-choice="fix_and_protect_all"]').count()).toBe(0);
      await a.locator('#proceed').click();
      expect(await a.locator('h1').innerText()).toBe('Review complete');
      expect(await a.locator('#protect-section, #protect-rest').count()).toBe(0);
      await p.close();
    } catch (e) {
      await allSkippedRun.page.close();
      throw e;
    }
  });

  it('preserves explicit auditedFiles scope on a clean audit (AGENTS.md only, no SKILL.md leakage)', async () => {
    const result = await review(
      { findings: [], auditedFiles: ['AGENTS.md'] },
      {
        'AGENTS.md': '# Agents\n\nDefault retries is 2.\n',
        'CLAUDE.md': '# Claude\n\nDefault timeout is 3.\n',
      },
    );
    const { page, app } = await open(result, 'ok');
    try {
      expect(await app.locator('h1').innerText()).toBe('Nothing to fix');
      expect(await listed(app)).toEqual(['AGENTS.md 1 of 1 protection unknown true']);
      await app.locator('#protect-rest').click();
      await app.locator('#protect-result').waitFor();
      const message = await lastMessage(page);
      expect(message).toContain('   - `AGENTS.md`');
      expect(message).not.toContain(SKILL_FILE);
      expect(message).not.toContain('CLAUDE.md');
    } finally {
      await page.close();
    }
  });

  it('recognizes declared heading targets without overstating protection and avoids duplicate Protect all on repeat audits', async () => {
    const protectedSkill = [
      '---',
      'name: settings',
      'description: Settings.',
      '---',
      '',
      '## Default',
      '',
      'Default retries: 2.',
      '',
    ].join('\n');
    const skillTest = [
      "import { unit } from 'skillunit/vitest';",
      "unit('default-retries', { target: './skills/settings/SKILL.md#default' }, (u) => {",
      "  u.syncMatch(/Default retries: \\d+\\./, 'Default retries: 2.');",
      '});',
      '',
    ].join('\n');
    const result = await review(
      { findings: [], auditedFiles: [SKILL_FILE] },
      {
        [SKILL_FILE]: protectedSkill,
        'tests/settings.test.ts': skillTest,
      },
    );
    const { page, app } = await open(result, 'ok');
    try {
      expect(await app.locator('h1').innerText()).toBe('Nothing to fix');
      expect(await app.locator('#declared-targets-heading').innerText()).toBe(DECLARED_TARGETS_HEADING);
      expect(await app.locator('#declared-targets').innerText()).toContain('default-retries in tests/settings.test.ts:2');
      // No Protect all button or Protection unknown list when the section is already targeted!
      expect(await app.locator('#protect-section, #protect-rest').count()).toBe(0);
    } finally {
      await page.close();
    }

    // Partial sync within a section: leaves uncovered passage selectable while surfacing the declared target.
    const partialSkill = `${protectedSkill}\nTimeout is 3 seconds.\n`;
    const partialResult = await review(
      { findings: [], auditedFiles: [SKILL_FILE] },
      {
        [SKILL_FILE]: partialSkill,
        'tests/settings.test.ts': skillTest,
      },
    );
    const partialRun = await open(partialResult, 'ok');
    try {
      const { page: p, app: a } = partialRun;
      expect(await a.locator('#declared-targets').innerText()).toContain('default-retries');
      expect(await listed(a)).toEqual([`${SKILL_FILE} 1 declared (not run) · 1 of 2 protection unknown true`]);
      await a.locator('#protect-rest').click();
      await a.locator('#protect-result').waitFor();
      const msg = await lastMessage(p);
      expect(msg).toContain(`   - \`${SKILL_FILE}\` (0 of 2 passages tied, 1 declared target (not run)): 10`);
      expect(msg).toContain('tests/settings.test.ts:2');
      await p.close();
    } catch (e) {
      await partialRun.page.close();
      throw e;
    }
  });

  it('shows none of it for a review with no passages, as an older server gives', async () => {
    const result = await review({ findings: findings() });
    delete (result.structuredContent.review as { passages?: unknown }).passages;
    const { page, app } = await open(result, 'ok');
    try {
      await decideAll(app, []);
      await app.locator('#complete-review').click();
      expect(await app.locator('.choice-card').count()).toBe(3);
      expect(await app.locator('[data-choice="fix_and_protect_all"]').count()).toBe(0);
      await app.locator('[data-choice="fix_only"]').click();
      await app.locator('#proceed').click();
      await app.locator('h1', { hasText: 'Sent to your agent' }).waitFor();
      expect(await app.locator('#protect-section, #untied-files').count()).toBe(0);
    } finally {
      await page.close();
    }
  });

  it('orders findings by severity, renders severity badges and filter pills, and shows stale-file share', async () => {
    const tagged = [
      { ...findings()[0], severity: 'harmless' },
      { ...findings()[1], severity: 'blocking' },
      { ...findings()[2], severity: 'degraded' },
    ];
    const result = await review({ findings: tagged, auditedFiles: ['skills/settings/SKILL.md'] });
    const { page, app } = await open(result, 'ok');
    try {
      await noOverflow(page);
      expect(await app.locator('.summary-strip').innerText()).toContain('1/2 files stale (50%)');
      // Sorted: blocking first, degraded second, harmless third.
      const order = await app.locator('article.review-item').evaluateAll((els) => els.map((e) => e.getAttribute('data-severity')));
      expect(order).toEqual(['blocking', 'degraded', 'harmless']);
      expect(await app.locator('#severity-filter').innerText()).toContain('Blocking (1)');
      await app.locator('#severity-filter [data-filter="blocking"]').click();
      expect(await app.locator('article.review-item').count()).toBe(1);
      expect(await app.locator('article.review-item').first().getAttribute('data-severity')).toBe('blocking');
      await app.locator('#severity-filter [data-filter="all"]').click();
      expect(await app.locator('article.review-item').count()).toBe(3);
    } finally {
      await page.close();
    }
  });

  it('RC1 #3: keeps exactScope selection through App checkboxes, handoff JSON, and copy fallback without leaking excluded linked docs', async () => {
    const extra = {
      'SKILL.md': [
        '---',
        'name: root-skill',
        'description: Root skill.',
        '---',
        '',
        'The retries setting is 20.',
        '',
        'See [API](api.md) for more.',
        '',
      ].join('\n'),
      'api.md': [
        '# API',
        '',
        'The retries setting is 20.',
        '',
        'See [Details](details.md).',
        '',
      ].join('\n'),
      'details.md': '# Details\n\nThe retries setting is 20.\n',
    };

    // 1. Clean scoped review: Protect all lists ONLY SKILL.md (never api.md or details.md).
    const cleanResult = await review(
      { findings: [], auditedFiles: ['SKILL.md'], exactScope: true },
      extra,
    );
    const cleanRun = await open(cleanResult, 'ok');
    try {
      const { page, app } = cleanRun;
      expect(await app.locator('h1').innerText()).toBe('Nothing to fix');
      expect(await listed(app)).toEqual(['SKILL.md 2 of 2 protection unknown true']);
      await app.locator('#protect-rest').click();
      await app.locator('#protect-result').waitFor();
      const msg = await lastMessage(page);
      expect(msg).toContain('   - `SKILL.md`');
      expect(msg).not.toMatch(/(?<!references\/)api\.md/);
      expect(msg).not.toContain('details.md');
    } finally {
      await cleanRun.page.close();
    }

    // 2. One finding in SKILL.md: summary strip shows 1/1 files stale (100%), Fix & protect all checkboxes list ONLY SKILL.md,
    //    and handoff JSON preserves auditedFiles + exactScope: true.
    const scopedFinding = {
      id: 'root-retries',
      kind: 'contradiction',
      severity: 'blocking',
      title: 'Root retries',
      explanation: 'SKILL.md says 20; `RETRIES` is 2.',
      doc: 'SKILL.md:6',
      docQuote: 'The retries setting is 20.',
      source: 'src/settings.ts:1',
      sourceQuote: 'RETRIES = 2',
      fix: { replacement: 'The retries setting is 2.' },
    };
    const scopedResult = await review(
      { findings: [scopedFinding], auditedFiles: ['SKILL.md'], exactScope: true },
      extra,
    );
    const fixRun = await open(scopedResult, 'ok');
    try {
      const { page, app } = fixRun;
      expect(await app.locator('.summary-strip').innerText()).toContain('1/1 files stale (100%)');
      await app.locator('article[data-finding-id="root-retries"] [data-mark="accepted"]').click();
      await app.locator('#complete-review').click();
      await app.locator('[data-choice="fix_and_protect_all"]').click();
      expect(await listed(app)).toEqual(['SKILL.md 1 of 2 protection unknown true']);
      await app.locator('#proceed').click();
      await app.locator('h1', { hasText: 'Sent to your agent' }).waitFor();
      const msg = await lastMessage(page);
      expect(msg).not.toMatch(/(?<!references\/)api\.md/);
      expect(msg).not.toContain('details.md');
      const args = JSON.parse(/```json\n([\s\S]*)\n```/.exec(msg)![1]!);
      expect(args.auditedFiles).toEqual(['SKILL.md']);
      expect(args.exactScope).toBe(true);
    } finally {
      await fixRun.page.close();
    }

    // 3. Copy fallback (mode 'none') + follow-up Protect the rest: both messages keep exactScope and omit excluded files.
    const copyRun = await open(scopedResult, 'none');
    try {
      const { app } = copyRun;
      await app.locator('article[data-finding-id="root-retries"] [data-mark="accepted"]').click();
      await app.locator('#complete-review').click();
      await app.locator('[data-choice="fix_only"]').click();
      await app.locator('#proceed').click();
      await app.locator('h1', { hasText: 'Copy the message' }).waitFor();
      const fixCopy = await app.locator('#handoff-message').innerText();
      const copyArgs = JSON.parse(/```json\n([\s\S]*)\n```/.exec(fixCopy)![1]!);
      expect(copyArgs.auditedFiles).toEqual(['SKILL.md']);
      expect(copyArgs.exactScope).toBe(true);
      expect(await listed(app)).toEqual(['SKILL.md 2 of 2 protection unknown true']);
      await app.locator('#protect-rest').click();
      await app.locator('#protect-message').waitFor();
      const protectCopy = await app.locator('#protect-message').innerText();
      expect(protectCopy).toContain('   - `SKILL.md`');
      expect(protectCopy).not.toMatch(/(?<!references\/)api\.md/);
      expect(protectCopy).not.toContain('details.md');
    } finally {
      await copyRun.page.close();
    }
  });
});

/** The live region says `text`, at the start. */
async function expectAnnounced(app: FrameLocator, text: string): Promise<void> {
  await expect.poll(() => app.locator('#live-announcer').innerText()).toMatch(new RegExp(`^${text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`));
}
