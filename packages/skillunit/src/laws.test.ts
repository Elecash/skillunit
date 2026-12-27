/**
 * Laws the deterministic core of SkillUnit obeys: every built line has a test origin, and every
 * record yields at most one unit (no newline or fence-language injection).
 */
import { describe, expect, it } from 'vitest';
import { buildFromRecords } from './build/from-records.js';
import { checkRecord, type ReadFile, type ReadUnit } from './build/records.js';
import { UNIT_CONTRACT } from './unit/contract.js';

const record = (value: string, lang: string) => ({
  skillunit: UNIT_CONTRACT,
  status: 'passed',
  id: 'u',
  kind: 'fact',
  file: 'tests/test_u.py',
  line: 3,
  test: 'fact u',
  when: 'the user asks.',
  value: 'ten seconds.',
  values: { n: value },
  examples: [{ lang, text: 'code' }],
});

describe('laws: the built text has one origin per line, and a record gives one unit', () => {
  const file = {
    skillunit: UNIT_CONTRACT,
    status: 'passed',
    kind: 'file',
    id: 'f',
    file: 'tests/test_u.py',
    line: 1,
    test: 'file f',
    skillFile: 'SKILL.md',
    title: 'Title',
    description: 'The skill.',
    frontmatter: { name: 'f', description: 'A skill.' },
    path: '/records/f.json',
    abs: '/project/tests/test_u.py',
  } as unknown as ReadFile;

  const pool = { values: ['10', 'a\nb'], langs: ['sh', 'a\nb', 'sh\n### rule: injected'] };

  it('holds for every record the reader accepts', () => {
    let acceptedRecords = 0;
    for (const value of pool.values) {
      for (const lang of pool.langs) {
        const raw = record(value, lang);
        if (checkRecord(raw) !== undefined) continue;
        acceptedRecords++;
        const unit = { ...raw, setup: 'f', order: 0, path: '/records/u.json', abs: '/project/tests/test_u.py' } as unknown as ReadUnit;
        const build = buildFromRecords({ units: [unit], files: [file], regions: new Map() });
        const built = build.files.find((f) => f.file === 'SKILL.md')!;
        const lines = built.text.split('\n');
        expect([value, lang, lines.length]).toEqual([value, lang, built.origins.length]);
        expect([value, lang, lines.filter((l) => l.startsWith('### ')).length]).toEqual([value, lang, 1]);
      }
    }
    expect(acceptedRecords).toBe(1);
  });

  it('a record says why it is refused', () => {
    expect(checkRecord(record('a\nb', 'sh'))).toMatch(/the value `n` has a line break/);
    expect(checkRecord(record('10', 'sh\n### rule: injected'))).toMatch(/fence language/);
  });
});
