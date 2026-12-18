// The file `review.md` of the audit skill: its `setup()`, then its units in the order the file shows them.
import { code, key, and, setup, unit } from 'skillunit/vitest';
import { afterEach, describe, expect } from 'vitest';
import {
  FIX_UNCHECKED,
  OWN_CHECKS,
  PROTECT_CHECKS,
  PROOF_COMMAND,
  PROOF_IN_CI,
  QUICK_START_COMMANDS,
  TESTS_WHERE_CHECKED,
  TOOL_NAMES,
  buildHandoffMessage,
  type AuditReview,
  type FileChange,
} from '../review.js';
import { call, cleanUp, connect, fixture, reconnect, retries, timeout } from '../testing/fixture.js';

afterEach(cleanUp);

const { check, review } = TOOL_NAMES;
const part = key<AuditReview>;
const file = key<FileChange>;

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
    u.value(
      `The review has each finding with the lines it cites in the skill and in the code, the diff of each fix, one entry per file with its diff and the lines it adds and removes, what was not checked, and a review ID: the same findings on the same lines give the same ID. The text of the result is the same review as Markdown.`,
    );
  });

  unit(
    'ask-in-chat',
    {
      when: `\`${review}\` returned and the host shows no App, or the user answers in the chat.`,
      do: 'show the review, ask the user which findings to fix and whether to protect them with SkillUnit, say that only protecting checks the new text against the code, and change no file before they answer.',
    },
    async () => {
      const { text } = await built();
      expect(text).toContain('Ask the user in the chat which findings to fix');
      expect(text).toContain('whether to protect them with SkillUnit');
      expect(text).toContain(FIX_UNCHECKED);
      expect(text).toContain(PROTECT_CHECKS);
      expect(text).toContain('Change no file before they answer.');
    },
  );

  unit('handoff', { when: 'the user chose Fix only or Fix & protect, in the App or in the chat.' }, async (u) => {
    const { data } = await built();
    const fixOnly = buildHandoffMessage(data.review, { acceptedIds: [retries().id], skippedIds: [timeout().id], protect: 'none' });
    const protect = buildHandoffMessage(data.review, { acceptedIds: [retries().id], skippedIds: [], protect: 'fixed' });
    for (const message of [fixOnly, protect]) {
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
    u.value(
      `The message carries the accepted findings whole, so it works pasted into another chat. It asks the agent to call \`${check}\` with them first and to stop if one is rejected; to apply their replacements and nothing else, leaving the skipped ones; for Fix & protect, to protect each fixed passage with SkillUnit, installing the package and the skill with ${and(code([...QUICK_START_COMMANDS]))} when the project lacks them, taking the value from the project's code, putting the tests where the project's own lint and type-check commands reach them, making \`${PROOF_COMMAND}\` pass, and saying which command would run it in CI and where, without editing a CI workflow unless the user asks; and, last, to run the project's own checks on what it changed and fix what fails, then report what it changed.`,
    );
  });
});
