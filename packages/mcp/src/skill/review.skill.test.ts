// The file `review.md` of the audit skill: its `setup()`, then its units in the order the file shows them.
import { code, key, and, setup, unit } from 'skillunit/vitest';
import { afterEach, describe, expect } from 'vitest';
import { BUILT_LINE, passageSummary } from '../passages.js';
import { PROTECT_THE_REST_OFFER } from '../render.js';
import {
  CHOICES,
  FIX_UNCHECKED,
  INSPECT_EXISTING_TESTS,
  OWN_CHECKS,
  PROTECT_ALL_METHOD,
  PROTECT_ALL_REPORT,
  PROTECT_ALL_THEN,
  PROTECT_BUTTONS,
  PROTECT_CHECKS,
  PROOF_COMMAND,
  PROOF_IN_CI,
  QUICK_START_COMMANDS,
  TESTS_WHERE_CHECKED,
  TOOL_NAMES,
  UNTIED_NOTE,
  buildHandoffMessage,
  buildProtectAllMessage,
  type AuditReview,
  type FileChange,
  type FilePassages,
} from '../review.js';
import { call, cleanUp, connect, fixture, reconnect, retries, timeout } from '../testing/fixture.js';

afterEach(cleanUp);

const { check, review } = TOOL_NAMES;
const part = key<AuditReview>;
const file = key<FileChange>;
const counted = key<FilePassages>;
/** The skill files of the fixture: its `SKILL.md` and its reference. */
const FILES = ['skills/widget/SKILL.md', 'skills/widget/references/api.md'];

setup('review', {
  file: 'review.md',
  title: 'SkillUnit Audit — the review',
  when: `Show the findings with \`${review}\`, then act on what the user chose`,
  description: `What \`${review}\` returns, and what the agent does after the user decides.`,
});

/** The review of the fixture for two contradictions and a claim that needs runtime. */
async function built() {
  return call<{ review: AuditReview }>(await connect(fixture()), review, {
    findings: [retries(), timeout(), reconnect()],
    [part('notChecked')]: ['The CLI flags: the skill names none.'],
  });
}

describe('review.md', () => {
  unit(
    'review-once',
    {
      when: `every finding passed \`${check}\`, or the audit found none.`,
      do: `call \`${review}\` once, at the end, with every finding, the audited entry paths in \`${part('auditedFiles')}\` (plus \`${part('exactScope')}: true\` when \`audit_start\` returned a \`selection\`), and what you could not check in \`${part('notChecked')}\`; with no finding, call it with an empty list and the audited paths.`,
    },
    async () => {
      const { data, isError } = await built();
      expect(isError).toBe(false);
      expect(data.review.findings).toHaveLength(3);
      expect(data.review.notChecked).toEqual(['The CLI flags: the skill names none.']);
      const none = await call<{ review: AuditReview }>(await connect(fixture()), review, {
        findings: [],
        [part('auditedFiles')]: ['skills/widget/SKILL.md'],
      });
      expect(none.isError).toBe(false);
      expect(none.data.review.findings).toEqual([]);
      expect(none.data.review.auditedFiles).toEqual(['skills/widget/SKILL.md']);
      expect(none.data.review.passages!.length).toBeGreaterThan(0);
    },
  );

  unit('review-contents', { when: `\`${review}\` returns.` }, async (u) => {
    const { data, text } = await built();
    const r = data.review;
    expect(r.reviewId).toMatch(/^rev-/);
    expect(r.findings[0]!.doc.lines).toEqual(['Default retries: 5.']);
    expect(r.findings[0]!.source!.lines).toEqual(['export const DEFAULT_RETRIES = 3;']);
    expect(r.findings[0]!.fix!.diff).toContain('+Default retries: 3.');
    expect(r.files).toHaveLength(1);
    expect(r.files[0]).toMatchObject({ [file('path')]: 'skills/widget/SKILL.md', [file('added')]: 2, [file('removed')]: 3 });
    expect(text).toContain(r.reviewId);
    for (const f of r.findings) expect(text).toContain(f.input.title);
    const again = await built();
    expect(again.data.review.reviewId).toBe(r.reviewId);
    expect(r.passages!.map((f) => f.path)).toEqual(FILES);
    expect(r.passages![0]).toMatchObject({ [counted('tied')]: 0, [counted('total')]: 3 });
    expect(r.passages![0]!.untied.map((p) => p.start)).toEqual([8, 12, 17]);
    u.value(
      `The review has each finding with the lines it cites in the skill and in the code, the diff of each fix, one entry per file with its diff and the lines it adds and removes, what was not checked, for each audited file in \`${part('passages')}\` how many of its passages are tied by markers or build out of \`${counted('total')}\`, how many are statically matched by declared \`#heading\` targets (not run) in \`${counted('targeted')}\` and \`${counted('declaredTargets')}\`, and the lines whose protection is unknown in \`${counted('untied')}\`, and a review ID: the same findings on the same lines, with the same blocks and scope, give the same ID. The text of the result is the same review as Markdown.`,
    );
  });

  unit(
    'ask-in-chat',
    {
      when: `\`${review}\` returned and the host shows no App, or the user answers in the chat.`,
      do: 'show the review, ask the user which findings to fix and whether to protect them with SkillUnit, say that only protecting checks the new text against the code, say that they can ask to protect the rest when the review lists files not tied to a test, and change no file before they answer.',
    },
    async () => {
      const { text } = await built();
      expect(text).toContain(PROTECT_THE_REST_OFFER);
      expect(text).toContain('Ask the user in the chat which findings to fix');
      expect(text).toContain('whether to protect them with SkillUnit');
      expect(text).toContain(FIX_UNCHECKED);
      expect(text).toContain(PROTECT_CHECKS);
      expect(text).toContain('Change no file before they answer.');
    },
  );

  unit(
    'passages',
    { when: 'the user asks which passages of a skill are tied to a test, or why a file counts as tied.' },
    async (u) => {
      const root = fixture({
        'skills/widget/references/api.md': ['# API', '', '<!-- skillunit:start api -->', 'Tied.', '<!-- skillunit:end api -->', '', '- one', '  - nested', '', '| a |', '| --- |', '| b |', ''].join('\n'),
        'skills/widget/references/built.md': `${BUILT_LINE}\n\n# Built\n\nOne.\n\nTwo.\n`,
        'skills/widget/references/targeted.md': ['# Targeted', '', '## Default', '', 'Default retries: 3.', ''].join('\n'),
        'tests/targeted.test.ts': [
          "import { unit } from 'skillunit/vitest';",
          "unit('default-retries', { target: './skills/widget/references/targeted.md#default' }, (u) => {",
          "  u.syncMatch(/Default retries: \\d+\\./, 'Default retries: 3.');",
          '});',
          '',
        ].join('\n'),
      });
      const [api, built, targeted] = passageSummary(root, [
        'skills/widget/references/api.md',
        'skills/widget/references/built.md',
        'skills/widget/references/targeted.md',
      ]);
      expect(api).toMatchObject({ total: 3, tied: 1 });
      expect(api!.untied.map((p) => p.kind)).toEqual(['list-item', 'table']);
      expect(built).toMatchObject({ total: 2, tied: 2, built: true });
      expect(targeted).toMatchObject({ total: 1, tied: 0, targeted: 1, untied: [] });
      u.value(
        `A passage is a paragraph, a top-level list item with its nested items, a table or a code block, outside the front matter; headings, comments and markers are not passages. It is tied to a test when every line of it sits in one block of SkillUnit markers (\`<!-- skillunit:start/end -->\` or \`<!-- su:start/end -->\`), contains an inline \`<!-- su:id -->...<!-- /su -->\` slot, or when its file starts with \`${BUILT_LINE}\`, under the front matter of \`SKILL.md\`: SkillUnit built the file from the tests. For \`#heading\` targets without markers, a bounded read-only static scan of local SkillUnit tests recognizes unambiguous literal targets with specific sync, write, or element checks as declared targets (not run) without overstating verification; comments, unrelated functions, dynamic targets, ambiguous duplicate headings and section-wide reads do not prove every passage, and remaining passages are reported as protection unknown.`,
      );
    },
  );

  // The App is proved by the end-to-end tests of `apps/mcp-e2e`, which the proof does not run.
  unit('outcomes', {
    when: 'the user asks what the App offers after the review.',
    value: `After the findings, the App offers these outcomes, in this order. ${(Object.values(CHOICES) as Array<{ title: string; short: string }>).map((c) => `${c.title}: ${c.short}`).join(' ')} ${CHOICES.fix_and_protect.title} is the default. ${CHOICES.fix_and_protect_all.title} shows while an audited file has an eligible passage whose protection is unknown (excluding skipped passages and declared heading targets), with a checkbox per such file. After any other outcome, ${PROTECT_BUTTONS.rest} sends one more message for the checked files; on a review with no finding, ${PROTECT_BUTTONS.all} does. ${UNTIED_NOTE}`,
  });

  unit('handoff', { when: `the user chose ${CHOICES.fix_only.title}, ${CHOICES.fix_and_protect.title} or ${CHOICES.fix_and_protect_all.title}, in the App or in the chat.` }, async (u) => {
    const { data } = await built();
    const fixOnly = buildHandoffMessage(data.review, { acceptedIds: [retries().id], skippedIds: [timeout().id], protect: 'none' });
    const protect = buildHandoffMessage(data.review, { acceptedIds: [retries().id], skippedIds: [], protect: 'fixed' });
    const all = buildHandoffMessage(data.review, { acceptedIds: [retries().id], skippedIds: [], protect: 'all', files: FILES });
    for (const step of [...PROTECT_ALL_METHOD, PROTECT_ALL_REPORT]) {
      expect(all).toContain(step);
      expect(protect).not.toContain(step);
    }
    for (const message of [fixOnly, protect, all]) {
      expect(message).toContain(`Call \`${check}\` with these findings first`);
      expect(message).toContain('stop, say so, and audit again');
      expect(message).toContain('Apply these replacements and nothing else');
      expect(message).toContain('Report what you changed.');
      expect(JSON.parse(/```json\n([\s\S]*)\n```/.exec(message)![1]!).findings).toEqual([data.review.findings[0]!.input]);
    }
    expect(fixOnly).toContain(`Skipped: \`${timeout().id}\`.`);
    for (const command of QUICK_START_COMMANDS) {
      expect(protect).toContain(command);
      expect(fixOnly).not.toContain(command);
    }
    expect(protect).toContain(PROOF_COMMAND);
    expect(protect).toContain('not from the Markdown');
    for (const sentence of [TESTS_WHERE_CHECKED, PROOF_IN_CI]) {
      expect(protect).toContain(sentence);
      expect(fixOnly).not.toContain(sentence);
    }
    // The last step, in both: the project's own checks, then the report.
    for (const message of [fixOnly, protect]) {
      const last = message.split('\n').filter((line) => /^\d+\. /.test(line)).at(-1)!;
      expect(last.endsWith(`. ${OWN_CHECKS} Report what you changed.`)).toBe(true);
    }
    expect(all.split('\n').filter((line) => /^\d+\. /.test(line)).at(-1)!.endsWith(`. ${OWN_CHECKS} Report what you changed. ${PROTECT_ALL_REPORT}`)).toBe(true);
    expect(protect).toContain(INSPECT_EXISTING_TESTS);
    expect(all).toContain(INSPECT_EXISTING_TESTS);
    u.value(
      [
        `The message includes the accepted findings so it can be pasted into another chat. Call \`${check}\` with them first. Stop if it rejects any finding.`,
        'Apply only the accepted replacements. Where a replacement is missing, correct only the cited doc lines to match the cited code. Leave skipped passages untouched. If an accepted edit shares a passage with a skipped issue, apply only the approved edit and avoid any broader sync that would rewrite the skipped content.',
        `For Fix & protect, inspect and reuse existing tests before adding any. Install the package and skill with ${and(code([...QUICK_START_COMMANDS]))} if missing. Protect each fixed passage with a test that reads the value from the code. Put tests where the project checks types and runs lint. Make \`${PROOF_COMMAND}\` pass and say where and how CI could run it. Edit CI only on request.`,
        `For ${CHOICES.fix_and_protect_all.title}, also follow the ${PROTECT_BUTTONS.rest} instructions for the remaining eligible passages in the files the user checked, excluding skipped passages.`,
        `Run the project's own checks on the changes, fix failures and report what changed. For ${CHOICES.fix_and_protect_all.title}, include the requested protection report.`,
      ].join(' '),
    );
  });

  unit('protect-the-rest', { when: `the user chose ${PROTECT_BUTTONS.rest} or ${PROTECT_BUTTONS.all}, in the App or in the chat.`, values: { writeEnv: 1 } }, async (u) => {
    const { data } = await built();
    const message = buildProtectAllMessage(data.review, FILES);
    expect(message).toContain(data.review.reviewId);
    expect(message).toContain(`   - \`${FILES[0]}\` (0 of 3 passages tied): 8-10, 12-15, 17`);
    for (const command of QUICK_START_COMMANDS) expect(message).toContain(command);
    for (const step of [INSPECT_EXISTING_TESTS, ...PROTECT_ALL_METHOD, ...PROTECT_ALL_THEN, PROOF_IN_CI, OWN_CHECKS, PROTECT_ALL_REPORT]) expect(message).toContain(step);
    expect(message).not.toContain(check);
    expect(message).not.toContain('```json');
    // After the fixes, the lines are those the fixes leave, and skipped passages are excluded.
    expect(buildProtectAllMessage(data.review, FILES, { fixedIds: [timeout().id] })).toContain(': 8-10, 12-14, 16');
    expect(buildProtectAllMessage(data.review, FILES, { skippedIds: [timeout().id] })).toContain(': 8-10, 17');
    const letters = 'abcdefghij';
    u.value(
      `The message names the review and lists each chosen file with how many of its passages are tied and the lines of the eligible passages whose protection is unknown, as they are once the fixes the user chose are applied and with any passages overlapping skipped findings excluded. It carries no finding and asks for no \`${check}\`. It asks the agent to inspect and reuse existing tests before adding any, and to install SkillUnit with ${and(code([...QUICK_START_COMMANDS]))} when the project lacks it; then, for each passage, to do the first of these that fits: ${PROTECT_ALL_METHOD.map((step, i) => `(${letters[i]}) ${step}`).join(' ')} Then: ${PROTECT_ALL_THEN.join(' ')} \`${PROOF_COMMAND}\` has to pass. ${PROOF_IN_CI} Last: ${OWN_CHECKS} ${PROTECT_ALL_REPORT}`,
    );
  });
});
