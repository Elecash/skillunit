// The file `findings.md` of the audit skill: its `setup()`, then its units in the order the file shows them.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { code, key, or, setup, unit } from 'skillunit/vitest';
import { afterEach, describe, expect } from 'vitest';
import { findingSchema, type Rejection } from '../findings.js';
import { FINDING_KINDS, FINDING_SEVERITIES, LIMITS, TOOL_NAMES, type AuditReview, type FindingInput } from '../review.js';
import { call, cleanUp, connect, fixture, reconnect, retries, timeout } from '../testing/fixture.js';

afterEach(cleanUp);

const { check, review } = TOOL_NAMES;
const field = key<FindingInput>;
const rejected = key<Rejection>;
const [contradiction, needsRuntime] = FINDING_KINDS;
/** The input of the review for what the agent could not check. */
const NOT_CHECKED = key<AuditReview>('notChecked');

setup('findings', {
  file: 'findings.md',
  title: 'SkillUnit Audit — findings',
  when: `Write the findings for \`${check}\` and \`${review}\`, or correct one that \`${check}\` rejected`,
  description: `The fields of a finding, what \`${check}\` checks in each, and what a rejection returns.`,
});

type Checked = { ok: boolean; accepted: number; rejected: number; results: Array<{ ok: true; id: string } | Rejection> };

/** What `audit_check` answers for one finding, in a new fixture unless a `client` is given. */
async function verdict(item: Record<string, unknown>, client?: Awaited<ReturnType<typeof connect>>) {
  const { data } = await call<Checked>(client ?? (await connect(fixture())), check, { findings: [item] });
  return data.results[0]!;
}

describe('findings.md', () => {
  unit(
    'finding-fields',
    {
      when: 'the agent writes a finding.',
      values: { ...LIMITS },
    },
    async (u) => {
      const does: Record<keyof FindingInput, string> = {
        id: `a readable slug, such as \`${retries().id}\`, unique in the call, up to ${LIMITS.idLength} characters`,
        kind: `${or(code(FINDING_KINDS))}`,
        severity: `optional impact level for triage, ${or(code(FINDING_SEVERITIES))}`,
        title: `short text, up to ${LIMITS.titleLength} characters`,
        explanation: `short text, up to ${LIMITS.explanationLength} characters: what the skill says and what the code does`,
        doc: `the skill lines, \`path:start-end\` or \`path:line\` from the root, in a skill or instruction file that \`${TOOL_NAMES.start}\` lists, up to ${LIMITS.citedLines} lines`,
        docQuote: `words that occur in the \`${field('doc')}\` lines, up to ${LIMITS.quoteLength} characters`,
        source: `the code lines, written as \`${field('doc')}\` is; required for a \`${contradiction}\``,
        sourceQuote: `words that occur in the \`${field('source')}\` lines; it goes with \`${field('source')}\``,
        fix: `optional, for a \`${contradiction}\`: \`{ replacement }\`, the exact text that replaces the \`${field('doc')}\` lines, up to ${LIMITS.replacementLength} characters`,
      };
      expect(Object.keys(findingSchema.shape).sort()).toEqual(Object.keys(does).sort());

      const client = await connect(fixture());
      expect(await verdict(retries(), client)).toMatchObject({ ok: true });
      expect(await verdict(retries({ severity: 'blocking' }), client)).toMatchObject({ ok: true });
      expect(await verdict(retries({ doc: 'skills/widget/SKILL.md:12-12' }), client)).toMatchObject({ ok: true });
      // Each case the sentence names, and the field a rejection names.
      const cases: Array<[string, Record<string, unknown>, keyof FindingInput | 'fix.replacement']> = [
        ['an id that is not a slug', retries({ id: 'Default Retries' }), 'id'],
        ['an id over the limit', retries({ id: 'a'.repeat(LIMITS.idLength + 1) }), 'id'],
        ['a kind outside the list', retries({ kind: 'mismatch' }), 'kind'],
        ['a severity outside the list', retries({ severity: 'critical' }), 'severity'],
        ['an empty title', retries({ title: '' }), 'title'],
        ['a title over the limit', retries({ title: 'x'.repeat(LIMITS.titleLength + 1) }), 'title'],
        ['an explanation over the limit', retries({ explanation: 'x'.repeat(LIMITS.explanationLength + 1) }), 'explanation'],
        ['a doc with no lines', retries({ doc: 'skills/widget/SKILL.md' }), 'doc'],
        ['a doc outside the skill files', retries({ doc: 'src/index.ts:5', docQuote: 'DEFAULT_RETRIES' }), 'doc'],
        ['a doc over the line limit', retries({ doc: `skills/widget/SKILL.md:1-${LIMITS.citedLines + 1}` }), 'doc'],
        ['a doc quote over the limit', retries({ docQuote: 'x'.repeat(LIMITS.quoteLength + 1) }), 'docQuote'],
        ['a contradiction with no source', retries({ source: undefined, sourceQuote: undefined }), 'source'],
        ['a source with no quote', reconnect({ source: 'src/index.ts:5' }), 'sourceQuote'],
        ['a replacement over the limit', retries({ fix: { replacement: 'x'.repeat(LIMITS.replacementLength + 1) } }), 'fix.replacement'],
        ['a fix on a claim that needs runtime', reconnect({ fix: { replacement: 'Widgets reconnect.' } }), 'fix'],
      ];
      for (const [name, item, expected] of cases) expect(await verdict(item, client), name).toMatchObject({ ok: false, field: expected });
      const { data } = await call<Checked>(client, check, { findings: [retries(), timeout({ id: retries().id })] });
      expect(data.results[1], 'a repeated id').toMatchObject({ ok: false, field: 'id' });

      u.value(`A finding has these fields. ${(Object.keys(does) as Array<keyof FindingInput>).map((name) => `\`${name}\`: ${does[name]}.`).join(' ')}`);
      u.example('json', JSON.stringify(retries(), null, 2));
    },
  );

  unit('quotes', { when: `the agent quotes the lines it cites in \`${field('docQuote')}\` or \`${field('sourceQuote')}\`.` }, async (u) => {
    // The quote of `timeout` runs across the line break between the two lines it cites.
    const across = timeout();
    expect(across.doc).toMatch(/:\d+-\d+$/);
    expect(await verdict(across)).toMatchObject({ ok: true });
    expect(await verdict(timeout({ docQuote: 'time   out\n after 60 seconds' }))).toMatchObject({ ok: true });
    expect(await verdict(timeout({ docQuote: 'time out after 90 seconds' }))).toMatchObject({ ok: false, field: 'docQuote' });
    u.value('A quote matches when it occurs in the cited lines after whitespace is collapsed, so it may run across a line break; a quote that is not there is rejected.');
  });

  unit('kinds', { when: 'a claim of the skill can be settled only by running the code.' }, async (u) => {
    expect(await verdict(reconnect())).toMatchObject({ ok: true });
    expect(await verdict(reconnect({ fix: { replacement: 'Widgets reconnect.' } }))).toMatchObject({ ok: false, field: 'fix' });
    expect(await verdict(retries({ source: undefined, sourceQuote: undefined }))).toMatchObject({ ok: false, field: 'source' });
    const { data } = await call<{ review: AuditReview }>(await connect(fixture()), review, { findings: [reconnect()] });
    expect(data.review.findings[0]!.fix).toBeNull();
    expect(data.review.files).toEqual([]);
    u.value(
      `Send it as \`${field('kind')}: "${needsRuntime}"\`, with \`${field('doc')}\` and \`${field('docQuote')}\`: it takes no \`${field('fix')}\`, and the review lists it apart, where it cannot be accepted. A \`${contradiction}\` needs \`${field('source')}\` and \`${field('sourceQuote')}\`.`,
    );
  });

  unit('rejections', { when: `\`${check}\` rejects a finding.` }, async (u) => {
    const root = fixture();
    const client = await connect(root);
    const { data } = await call<Checked>(client, check, { findings: [retries(), timeout({ docQuote: 'after 90 seconds' }), reconnect()] });
    expect(data.results.map((r) => r.ok)).toEqual([true, false, true]);
    expect(data.results[1]).toMatchObject({ field: 'docQuote', current: { path: 'skills/widget/SKILL.md', text: 'Requests time out after\n60 seconds.' } });
    // The same answer for a finding whose lines changed since it was written.
    const skill = join(root, 'skills/widget/SKILL.md');
    writeFileSync(skill, readFileSync(skill, 'utf8').replace('Default retries: 5.', 'Default retries: 4.'));
    const again = await call<Checked>(client, check, { findings: [retries()] });
    expect(again.data.results[0]).toMatchObject({ ok: false, field: 'docQuote', current: { text: 'Default retries: 4.' } });
    u.value(
      `Each finding gets its own result, and the others pass or fail on their own. A rejected one names its \`${rejected('field')}\`; for a citation or its quote it returns \`${rejected('current')}\`, the text at the cited lines now, to correct the finding from. A finding whose lines changed since the agent read them is rejected the same way.`,
    );
  });

  unit('how-many', { when: 'the agent sends findings.', values: { min: LIMITS.minFindings, max: LIMITS.maxFindings, notChecked: LIMITS.notChecked, length: LIMITS.notCheckedLength } }, async (u) => {
    const client = await connect(fixture());
    const many = (n: number) => Array.from({ length: n }, (_, i) => retries({ id: `finding-${i}` }));
    const reviewTool = (await client.listTools()).tools.find((t) => t.name === review)!;
    expect(Object.keys(reviewTool.inputSchema.properties ?? {})).toContain(NOT_CHECKED);
    expect((await client.callTool({ name: check, arguments: { findings: many(LIMITS.minFindings - 1) } })).isError).toBe(true);
    expect((await client.callTool({ name: check, arguments: { findings: many(LIMITS.maxFindings + 1) } })).isError).toBe(true);
    expect((await client.callTool({ name: review, arguments: { findings: many(LIMITS.maxFindings + 1) } })).isError).toBe(true);
    expect((await client.callTool({ name: review, arguments: { findings: [], [NOT_CHECKED]: Array(LIMITS.notChecked + 1).fill('x') } })).isError).toBe(true);
    expect((await client.callTool({ name: review, arguments: { findings: [], [NOT_CHECKED]: ['x'.repeat(LIMITS.notCheckedLength + 1)] } })).isError).toBe(true);
    expect((await client.callTool({ name: review, arguments: { findings: [], [NOT_CHECKED]: ['x'.repeat(LIMITS.notCheckedLength)] } })).isError).toBeFalsy();
    u.value(
      `\`${check}\` takes ${LIMITS.minFindings} to ${LIMITS.maxFindings} findings. \`${review}\` takes up to ${LIMITS.maxFindings}, and \`${NOT_CHECKED}\` up to ${LIMITS.notChecked} entries of up to ${LIMITS.notCheckedLength} characters.`,
    );
  });

  unit('overlapping-fixes', { when: 'two findings fix lines of the same file.' }, async (u) => {
    const overlapping = timeout({ id: 'retries-and-timeout', doc: 'skills/widget/SKILL.md:12-13', docQuote: 'Default retries: 5.' });
    const { isError, data } = await call<{ overlaps: unknown[] }>(await connect(fixture()), review, { findings: [retries(), overlapping] });
    expect(isError).toBe(true);
    expect(data.overlaps).toHaveLength(1);
    expect(data).not.toHaveProperty('review');
    const apart = await call<{ review: AuditReview }>(await connect(fixture()), review, { findings: [retries(), timeout()] });
    expect(apart.data.review.files).toHaveLength(1);
    u.value(`\`${review}\` renders nothing when the cited lines of two fixes overlap in a file: merge them into one finding. Fixes of lines apart in one file are one entry of the review.`);
  });
});
