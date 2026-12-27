// The passages the server counts, in both tools, and the messages that protect the rest.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { METHOD } from './method.js';
import { BUILT_LINE } from './passages.js';
import { PROTECT_THE_REST_OFFER } from './render.js';
import {
  DECLARED_TARGETS_HEADING,
  INSPECT_EXISTING_TESTS,
  OWN_CHECKS,
  PROOF_COMMAND,
  PROOF_IN_CI,
  PROTECTION_UNKNOWN_HEADING,
  PROTECT_ALL_METHOD,
  PROTECT_ALL_REPORT,
  PROTECT_ALL_THEN,
  QUICK_START_COMMANDS,
  TOOL_NAMES,
  buildHandoffMessage,
  buildProtectAllMessage,
  eligibleUntiedFiles,
  type AuditReview,
} from './review.js';
import type { StartResult } from './start.js';
import { call, cleanUp, connect, fixture, retries, timeout } from './testing/fixture.js';

afterEach(cleanUp);

const SKILL = 'skills/widget/SKILL.md';
const API = 'skills/widget/references/api.md';
const FILES = [SKILL, API];
const steps = (message: string) => message.split('\n').filter((line) => /^\d+\. /.test(line));
/** The line of the message that lists `path`. */
const listed = (message: string, path: string) => message.split('\n').find((l) => l.startsWith(`   - \`${path}\``));

async function reviewOf(root: string, findings: unknown[]) {
  return call<{ review: AuditReview }>(await connect(root), TOOL_NAMES.review, { findings });
}

describe('the passages each tool returns', () => {
  it(`${TOOL_NAMES.start}: every listed skill file, with its passages tied to a test and the rest`, async () => {
    const { data } = await call<StartResult>(await connect(fixture()), TOOL_NAMES.start, { hints: false });
    expect(data.passages.map((f) => f.path)).toEqual(data.skills.flatMap((s) => [s.path, ...s.references]));
    expect(data.passages.map((f) => [f.path, f.tied, f.total, f.untied.map((p) => `${p.start}-${p.end} ${p.kind}`)])).toEqual([
      [SKILL, 0, 3, ['8-10 code', '12-15 prose', '17-17 prose']],
      [API, 0, 1, ['3-4 prose']],
    ]);
  });

  it(`${TOOL_NAMES.review}: the same summary, a built file tied whole, and a block that counts`, async () => {
    const root = fixture({ [API]: `${BUILT_LINE}\n\n# API\n\nIt returns the widget.\n` });
    const { data, text } = await reviewOf(root, [retries()]);
    expect(data.review.passages).toEqual([
      { path: SKILL, total: 3, tied: 0, untied: expect.any(Array) },
      { path: API, total: 1, tied: 1, untied: [], built: true },
    ]);
    expect(text).toContain(`- \`${SKILL}\`: 3 of 3 protection unknown`);
    expect(text).not.toContain(`- \`${API}\``);
  });

  it('gives another review ID when a block ties a passage, and the same one otherwise', async () => {
    const root = fixture();
    const first = await reviewOf(root, []);
    expect((await reviewOf(root, [])).data.review.reviewId).toBe(first.data.review.reviewId);
    const path = join(root, API);
    writeFileSync(path, readFileSync(path, 'utf8').replace('`createWidget', '<!-- skillunit:start api -->\n`createWidget').replace('widget.\n', 'widget.\n<!-- skillunit:end api -->\n'));
    const tied = await reviewOf(root, []);
    expect(tied.data.review.passages![1]).toMatchObject({ path: API, tied: 1, untied: [] });
    expect(tied.data.review.reviewId).not.toBe(first.data.review.reviewId);
  });

  it('asks for the review also when there is no finding: the method and the tool say so', async () => {
    expect(METHOD.at(-2)).toBe(
      `Call \`${TOOL_NAMES.review}\` once, at the end, also when there are no findings, passing the audited paths in \`auditedFiles\` (with \`exactScope: true\` when \`${TOOL_NAMES.start}\` returned a \`selection\`).`,
    );
    const { tools } = await (await connect(fixture())).listTools();
    expect(tools.find((t) => t.name === TOOL_NAMES.review)!.description).toContain('also when there are no findings');
  });
});

describe('Protect the rest', () => {
  it('lists the untied passages of the chosen files, the Quick start, the method, the proof and the report, and no finding', async () => {
    const { data } = await reviewOf(fixture(), [timeout()]);
    const message = buildProtectAllMessage(data.review, FILES);
    expect(message.split('\n')[0]).toBe(`Protect the rest of the skill files of the SkillUnit Audit review ${data.review.reviewId} of ${data.review.project} at commit ${data.review.commit!.slice(0, 12)}, in \`${data.review.root}\`.`);
    expect(listed(message, SKILL)).toBe(`   - \`${SKILL}\` (0 of 3 passages tied): 8-10, 12-15, 17`);
    expect(listed(message, API)).toBe(`   - \`${API}\` (0 of 1 passages tied): 3-4`);
    for (const command of QUICK_START_COMMANDS) expect(message).toContain(command);
    PROTECT_ALL_METHOD.forEach((step, i) => expect(message).toContain(`   ${'abcdef'[i]}. ${step}`));
    for (const sentence of [...PROTECT_ALL_THEN, `\`${PROOF_COMMAND}\` has to pass. ${PROOF_IN_CI}`]) expect(message).toContain(sentence);
    expect(steps(message).at(-1)).toBe(`4. ${OWN_CHECKS} ${PROTECT_ALL_REPORT}`);
    expect(message).not.toContain(TOOL_NAMES.check);
    expect(message).not.toContain('```json');
    expect(message).not.toContain(timeout().id);
  });

  it('keeps to the chosen files, and says so when nothing is left', async () => {
    const { data } = await reviewOf(fixture(), []);
    const one = buildProtectAllMessage(data.review, [API]);
    expect(listed(one, API)).toBeDefined();
    expect(listed(one, SKILL)).toBeUndefined();
    expect(buildProtectAllMessage(data.review, [])).toContain('Every passage of the chosen files is tied to a test already: change nothing.');
    expect(buildProtectAllMessage({ ...data.review, passages: undefined }, FILES)).toContain('change nothing');
  });

  it('after the fixes, gives the lines they leave: a passage a fix changed stays listed unless the fixes are protected', async () => {
    const { data } = await reviewOf(fixture(), [timeout()]);
    // The fix makes lines 13-14 one line: the passage it is in ends a line sooner, and those after it move up.
    expect(listed(buildProtectAllMessage(data.review, FILES, { fixedIds: [timeout().id] }), SKILL)).toBe(`   - \`${SKILL}\` (0 of 3 passages tied): 8-10, 12-14, 16`);
    expect(listed(buildProtectAllMessage(data.review, FILES, { fixedIds: [timeout().id], fixesProtected: true }), SKILL)).toBe(`   - \`${SKILL}\` (0 of 3 passages tied): 8-10, 16`);
    expect(listed(buildProtectAllMessage(data.review, FILES, { fixedIds: [timeout().id] }), API)).toBe(`   - \`${API}\` (0 of 1 passages tied): 3-4`);
  });
});

describe('Fix & protect all', () => {
  it('fixes, protects the fixes, then protects the rest of the chosen files, with one report', async () => {
    const { data } = await reviewOf(fixture(), [timeout()]);
    const all = buildHandoffMessage(data.review, { acceptedIds: [timeout().id], skippedIds: [], protect: 'all', files: FILES });
    const fixed = buildHandoffMessage(data.review, { acceptedIds: [timeout().id], skippedIds: [], protect: 'fixed' });
    expect(all.split('\n')[0]).toContain(', protect them, and protect the rest of the skill.');
    // The steps of Fix & protect, then those of Protect the rest but the Quick start, given once.
    expect(steps(all).slice(0, 3)).toEqual(steps(fixed).slice(0, 3));
    expect(steps(all)).toHaveLength(7);
    for (const command of QUICK_START_COMMANDS) expect(all.split(command)).toHaveLength(2);
    expect(listed(all, SKILL)).toBe(`   - \`${SKILL}\` (0 of 3 passages tied): 8-10, 16`);
    expect(steps(all).at(-1)).toBe(`7. ${OWN_CHECKS} Report what you changed. ${PROTECT_ALL_REPORT}`);
    expect(JSON.parse(/```json\n([\s\S]*)\n```/.exec(all)![1]!).findings).toEqual([data.review.findings[0]!.input]);
  });

  it('is Fix & protect when no chosen file has an untied passage', async () => {
    const { data } = await reviewOf(fixture(), [timeout()]);
    const all = buildHandoffMessage(data.review, { acceptedIds: [timeout().id], skippedIds: [], protect: 'all', files: [] });
    const fixed = buildHandoffMessage(data.review, { acceptedIds: [timeout().id], skippedIds: [], protect: 'fixed' });
    expect(steps(all)).toEqual(steps(fixed));
  });
});

describe('the review as Markdown', () => {
  it('lists the files with unknown protection after the findings, and gives the message to follow after the fixes', async () => {
    const { text } = await reviewOf(fixture(), [retries()]);
    const section = text.slice(text.indexOf(`## ${PROTECTION_UNKNOWN_HEADING}`), text.indexOf('## Next step'));
    expect(section).toBe(`## ${PROTECTION_UNKNOWN_HEADING}\n\n- \`${SKILL}\`: 3 of 3 protection unknown\n- \`${API}\`: 1 of 1 protection unknown\n\n${PROTECT_THE_REST_OFFER}\n\n`);
    expect(text.indexOf(`## ${PROTECTION_UNKNOWN_HEADING}`)).toBeGreaterThan(text.indexOf('## 1. '));
    expect(text).toContain('If they also ask to protect the rest, follow this message after that one');
    expect(text).toContain('once the fixes are applied');
  });

  it('with no finding: nothing to fix, and the message that protects the audited documents', async () => {
    const { data, text } = await reviewOf(fixture(), []);
    expect(text).toContain('Nothing to fix.');
    expect(text).toContain('Tell them they can ask to protect the rest of the audited documents.');
    expect(text).toContain(buildProtectAllMessage(data.review, FILES));
  });

  it('says nothing of it when every passage is tied', async () => {
    const root = fixture({ [SKILL]: `---\nname: widget\ndescription: Widgets.\n---\n\n${BUILT_LINE}\n\n# Widget\n\nOne.\n`, [API]: `${BUILT_LINE}\n\n# API\n\nTwo.\n` });
    const { text } = await reviewOf(root, []);
    expect(text).not.toContain(`## ${PROTECTION_UNKNOWN_HEADING}`);
    expect(text).not.toContain('protect');
  });

  it('recognizes declared heading targets on a repeat audit without suggesting duplicate tests', async () => {
    const root = fixture({
      [SKILL]: ['---', 'name: widget', 'description: Widgets.', '---', '', '## Default', '', 'Default retries: 3.', ''].join('\n'),
      [API]: `${BUILT_LINE}\n\n# API\n\nTwo.\n`,
      'tests/widget.test.ts': [
        "import { unit } from 'skillunit/vitest';",
        "import { DEFAULT_RETRIES } from '../src/index.js';",
        "unit('default-retries', { target: './skills/widget/SKILL.md#default' }, (u) => {",
        '  u.syncMatch(/Default retries: \\d+\\./, `Default retries: ${DEFAULT_RETRIES}.`);',
        '});',
        '',
      ].join('\n'),
    });
    const started = await call<StartResult>(await connect(root), TOOL_NAMES.start, { hints: false });
    expect(started.data.passages[0]).toMatchObject({ path: SKILL, total: 1, tied: 0, targeted: 1, untied: [] });
    expect(started.text).toContain('Declared heading targets found statically (not run');

    const { data, text } = await reviewOf(root, []);
    expect(data.review.passages![0]).toMatchObject({ path: SKILL, total: 1, tied: 0, targeted: 1, untied: [] });
    expect(text).toContain(`## ${DECLARED_TARGETS_HEADING}`);
    expect(text).toContain('default-retries');
    expect(text).not.toContain(`## ${PROTECTION_UNKNOWN_HEADING}`);
    expect(text).not.toContain('Protect the rest of the skill files');
  });

  it('keeps unrelated passages available when a section has only partial sync and tells the agent to inspect existing tests', async () => {
    const root = fixture({
      [SKILL]: ['---', 'name: widget', 'description: Widgets.', '---', '', '## Default', '', 'Default retries: 3.', '', 'Timeout is 30 seconds.', ''].join('\n'),
      [API]: `${BUILT_LINE}\n\n# API\n\nTwo.\n`,
      'tests/widget.test.ts': [
        "import { unit } from 'skillunit/vitest';",
        "unit('default-retries', { target: './skills/widget/SKILL.md#default' }, (u) => {",
        "  u.syncMatch(/Default retries: \\d+\\./, 'Default retries: 3.');",
        '});',
        '',
      ].join('\n'),
    });
    const { data, text } = await reviewOf(root, []);
    expect(data.review.passages![0]).toMatchObject({ path: SKILL, total: 2, tied: 0, targeted: 1 });
    expect(data.review.passages![0]!.untied.map((p) => p.start)).toEqual([10]);
    expect(text).toContain(`## ${DECLARED_TARGETS_HEADING}`);
    expect(text).toContain(`## ${PROTECTION_UNKNOWN_HEADING}`);
    const protect = buildProtectAllMessage(data.review, [SKILL]);
    expect(protect).toContain(INSPECT_EXISTING_TESTS);
    expect(protect).toContain('tests/widget.test.ts:2');
    expect(listed(protect, SKILL)).toBe(`   - \`${SKILL}\` (0 of 2 passages tied, 1 declared target (not run)): 10`);
  });
});

describe('respecting Skip throughout the review', () => {
  const twoPassageSkill = [
    '---',
    'name: widget',
    'description: Build widgets.',
    '---',
    '',
    '# Widget',
    '',
    'Default retries: 5.',
    'Extra retry line to shrink.',
    '',
    'Requests time out after',
    '60 seconds.',
    '',
    'Unrelated paragraph about caching.',
    '',
  ].join('\n');

  const retryMulti = () =>
    retries({
      doc: `${SKILL}:8-9`,
      docQuote: 'Default retries: 5. Extra retry line to shrink.',
      fix: { replacement: 'Default retries: 3.' },
    });

  const timeoutSeparate = (more: Record<string, unknown> = {}) =>
    timeout({
      doc: `${SKILL}:11-12`,
      docQuote: 'time out after 60 seconds',
      ...more,
    });

  it('excludes skipped passages in original coordinates BEFORE remapping lines after a multiline accepted edit', async () => {
    const root = fixture({ [SKILL]: twoPassageSkill, [API]: `${BUILT_LINE}\n\n# API\n\nBuilt.\n` });
    const { data } = await reviewOf(root, [retryMulti(), timeoutSeparate()]);

    // Accepted retry shrinks lines 8-9 -> 8 (delta -1).
    // Timeout is at original lines 11-12 (must be excluded BEFORE remapping).
    // Unrelated paragraph at original line 14 shifts to line 13!
    const eligible = eligibleUntiedFiles(data.review, {
      fixedIds: ['default-retries'],
      fixesProtected: true,
      skippedIds: ['request-timeout'],
    });
    expect(eligible.map((e) => [e.file.path, e.ranges, e.excludedSkipped, e.excludedProtected])).toEqual([[SKILL, ['13'], 1, 1]]);

    const allMsg = buildHandoffMessage(data.review, {
      acceptedIds: ['default-retries'],
      skippedIds: ['request-timeout'],
      protect: 'all',
      files: [SKILL],
    });
    const allEligibleLine = listed(allMsg, SKILL);
    expect(allEligibleLine).toBe(`   - \`${SKILL}\` (0 of 3 passages tied): 13`);
    expect(allEligibleLine).not.toContain('11-12');
    expect(allMsg).toContain('Skipped: `request-timeout`.');
    const allLeaveLine = allMsg.split('\n').find((l) => l.includes('Leave skipped findings and any passage containing them untouched'));
    expect(allLeaveLine).toContain('`request-timeout` (`skills/widget/SKILL.md:11-12`)');
    const allExcludedLine = allMsg.split('\n').find((l) => l.includes('Excluded skipped findings'));
    expect(allExcludedLine).toContain('`request-timeout` (`skills/widget/SKILL.md:11-12`)');

    // Protect the rest after Fix only keeps the remapped retry passage (8) and unrelated (13), still excluding timeout!
    const restAfterFixOnly = buildProtectAllMessage(data.review, [SKILL], {
      fixedIds: ['default-retries'],
      fixesProtected: false,
      skippedIds: ['request-timeout'],
    });
    const restEligibleLine = listed(restAfterFixOnly, SKILL);
    expect(restEligibleLine).toBe(`   - \`${SKILL}\` (0 of 3 passages tied): 8, 13`);
    expect(restEligibleLine).not.toContain('11-12');
    const restExcludedLine = restAfterFixOnly.split('\n').find((l) => l.includes('Excluded skipped findings'));
    expect(restExcludedLine).toContain('`request-timeout` (`skills/widget/SKILL.md:11-12`)');
  });

  it('excludes a skipped finding that has no replacement', async () => {
    const root = fixture({ [SKILL]: twoPassageSkill, [API]: `${BUILT_LINE}\n\n# API\n\nBuilt.\n` });
    const noFixTimeout = timeoutSeparate({ fix: undefined });
    const { data } = await reviewOf(root, [retryMulti(), noFixTimeout]);

    const eligible = eligibleUntiedFiles(data.review, {
      fixedIds: ['default-retries'],
      fixesProtected: true,
      skippedIds: ['request-timeout'],
    });
    expect(eligible.map((e) => [e.file.path, e.ranges])).toEqual([[SKILL, ['13']]]);
  });

  it('handles a shared passage (accepted and skipped findings in the same paragraph) without letting a broader sync rewrite skipped lines', async () => {
    // Default fixture has lines 12-15 as ONE paragraph: retries (line 12) and timeout (lines 13-14).
    const { data } = await reviewOf(fixture(), [retries(), timeout()]);

    // Passage 12-15 overlaps skipped timeout -> excluded from remaining ranges even under Fix only!
    const afterFixOnly = eligibleUntiedFiles(data.review, {
      fixedIds: ['default-retries'],
      fixesProtected: false,
      skippedIds: ['request-timeout'],
    });
    expect(afterFixOnly.find((e) => e.file.path === SKILL)?.ranges).toEqual(['8-10', '17']);

    const handoff = buildHandoffMessage(data.review, {
      acceptedIds: ['default-retries'],
      skippedIds: ['request-timeout'],
      protect: 'all',
      files: FILES,
    });
    expect(listed(handoff, SKILL)).toBe(`   - \`${SKILL}\` (0 of 3 passages tied): 8-10, 17`);
    expect(handoff).toContain('Shared passage `skills/widget/SKILL.md:12-15`');
    expect(handoff).toContain('apply only the approved edit for `default-retries`; leave skipped `request-timeout` untouched');
  });

  it('produces no eligible passages when every passage overlaps a skipped finding (all skipped)', async () => {
    const onlyOnePassage = ['---', 'name: widget', 'description: Widgets.', '---', '', 'Default retries: 5.', ''].join('\n');
    const root = fixture({ [SKILL]: onlyOnePassage, [API]: `${BUILT_LINE}\n\n# API\n\nBuilt.\n` });
    const { data } = await reviewOf(root, [retries({ doc: `${SKILL}:6` })]);

    expect(eligibleUntiedFiles(data.review, { fixedIds: [], fixesProtected: false, skippedIds: ['default-retries'] })).toEqual([]);
    const msg = buildProtectAllMessage(data.review, [SKILL], { fixedIds: [], fixesProtected: false, skippedIds: ['default-retries'] });
    expect(msg).toContain('overlap skipped findings: change nothing');
  });

  it('keeps all untied passages eligible on a clean review with no findings', async () => {
    const { data } = await reviewOf(fixture(), []);
    expect(eligibleUntiedFiles(data.review, { fixedIds: [], fixesProtected: false, skippedIds: [] }).map((e) => [e.file.path, e.ranges])).toEqual([
      [SKILL, ['8-10', '12-15', '17']],
      [API, ['3-4']],
    ]);
  });
});
