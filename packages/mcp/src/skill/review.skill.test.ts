// The file `review.md` of the audit skill: its `setup()`, then its units in the order the file shows them.
import { code, key, and, setup, unit } from 'skillunit/vitest';
import { afterEach, describe, expect } from 'vitest';
import { BUILT_LINE, passageSummary } from '../passages.js';
import { PROTECT_THE_REST_OFFER } from '../render.js';
import {
  CHOICES,
  FIX_UNCHECKED,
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
      do: `call \`${review}\` once, at the end, with every finding and what you could not check in \`${part('notChecked')}\`; with no finding, call it with an empty list.`,
    },
    async () => {
      const { data, isError } = await built();
      expect(isError).toBe(false);
      expect(data.review.findings).toHaveLength(3);
      expect(data.review.notChecked).toEqual(['The CLI flags: the skill names none.']);
      const none = await call<{ review: AuditReview }>(await connect(fixture()), review, { findings: [] });
      expect(none.isError).toBe(false);
      expect(none.data.review.findings).toEqual([]);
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
      `The review has each finding with the lines it cites in the skill and in the code, the diff of each fix, one entry per file with its diff and the lines it adds and removes, what was not checked, for each skill file in \`${part('passages')}\` how many of its passages are tied to a test out of \`${counted('total')}\` and the lines of the others in \`${counted('untied')}\`, and a review ID: the same findings on the same lines, with the same blocks, give the same ID. The text of the result is the same review as Markdown.`,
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
      });
      const [api, built] = passageSummary(root, ['skills/widget/references/api.md', 'skills/widget/references/built.md']);
      expect(api).toMatchObject({ total: 3, tied: 1 });
      expect(api!.untied.map((p) => p.kind)).toEqual(['list-item', 'table']);
      expect(built).toMatchObject({ total: 2, tied: 2, built: true });
      u.value(
        `A passage is a paragraph, a top-level list item with its nested items, a table or a code block, outside the front matter; headings, comments and markers are not passages. It is tied to a test when every line of it sits in one block of SkillUnit markers (\`<!-- skillunit:start/end -->\` or \`<!-- su:start/end -->\`), contains an inline \`<!-- su:id -->...<!-- /su -->\` slot, is a table or list marked with \`<!-- su:id -->\`, or when its file starts with \`${BUILT_LINE}\`, under the front matter of \`SKILL.md\`: SkillUnit built the file from the tests. The server counts them itself, from the files it reads.`,
      );
    },
  );

  // The App is proved by the end-to-end tests of `apps/mcp-e2e`, which the proof does not run.
  unit('outcomes', {
    when: 'the user asks what the App offers after the review.',
    value: `After the findings, the App offers these outcomes, in this order. ${(Object.values(CHOICES) as Array<{ title: string; short: string }>).map((c) => `${c.title}: ${c.short}`).join(' ')} ${CHOICES.fix_and_protect.title} is the default. ${CHOICES.fix_and_protect_all.title} shows while a skill file has a passage no test ties, with a checkbox per such file. After any other outcome, ${PROTECT_BUTTONS.rest} sends one more message for the checked files; on a review with no finding, ${PROTECT_BUTTONS.all} does. ${UNTIED_NOTE}`,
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
    u.value(
      `The message carries the accepted findings whole, so it works pasted into another chat. It asks the agent to call \`${check}\` with them first and to stop if one is rejected; to apply their replacements and nothing else, leaving the skipped ones; for Fix & protect, to protect each fixed passage with SkillUnit, installing the package and the skill with ${and(code([...QUICK_START_COMMANDS]))} when the project lacks them, taking the value from the project's code, putting the tests where the project's own lint and type-check commands reach them, making \`${PROOF_COMMAND}\` pass, and saying which command would run it in CI and where, without editing a CI workflow unless the user asks; for ${CHOICES.fix_and_protect_all.title}, then to protect the rest of the files the user checked, as the message of ${PROTECT_BUTTONS.rest} asks; and, last, to run the project's own checks on what it changed and fix what fails, then report what it changed and, for ${CHOICES.fix_and_protect_all.title}, what that message asks to report.`,
    );
  });

  unit('protect-the-rest', { when: `the user chose ${PROTECT_BUTTONS.rest} or ${PROTECT_BUTTONS.all}, in the App or in the chat.`, values: { writeEnv: 1 } }, async (u) => {
    const { data } = await built();
    const message = buildProtectAllMessage(data.review, FILES);
    expect(message).toContain(data.review.reviewId);
    expect(message).toContain(`   - \`${FILES[0]}\` (0 of 3 passages tied): 8-10, 12-15, 17`);
    for (const command of QUICK_START_COMMANDS) expect(message).toContain(command);
    for (const step of [...PROTECT_ALL_METHOD, ...PROTECT_ALL_THEN, PROOF_IN_CI, OWN_CHECKS, PROTECT_ALL_REPORT]) expect(message).toContain(step);
    expect(message).not.toContain(check);
    expect(message).not.toContain('```json');
    // After the fixes, the lines are those the fixes leave.
    expect(buildProtectAllMessage(data.review, FILES, { fixedIds: [timeout().id] })).toContain(': 8-10, 12-14, 16');
    const letters = 'abcdefghij';
    u.value(
      `The message names the review and lists each chosen file with how many of its passages are tied and the lines of the others, as they are once the fixes the user chose are applied. It carries no finding and asks for no \`${check}\`. It asks the agent to install SkillUnit with ${and(code([...QUICK_START_COMMANDS]))} when the project lacks it; then, for each passage, to do the first of these that fits: ${PROTECT_ALL_METHOD.map((step, i) => `(${letters[i]}) ${step}`).join(' ')} Then: ${PROTECT_ALL_THEN.join(' ')} \`${PROOF_COMMAND}\` has to pass. ${PROOF_IN_CI} Last: ${OWN_CHECKS} ${PROTECT_ALL_REPORT}`,
    );
  });
});
