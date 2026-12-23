import { symlinkSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { passageSummary } from '../passages.js';
import { MAX_FILE_READ_BYTES } from '../security.js';
import { cleanUp, fixture, outsideFolder } from '../testing/fixture.js';
import { countSyncMatches, parseSyncMatchRegex } from './sync-match.js';

afterEach(cleanUp);

describe('static detection of declared heading targets', () => {
  it('uses the same Markdown boundaries for named tables, indexed lists and fenced examples', () => {
    const root = fixture({
      'AGENTS.md': [
        '---',
        'title: Widget',
        '---',
        '# Widget',
        '## Options',
        '',
        '````md',
        '## Options',
        '```ts',
        'example()',
        '```',
        '````',
        '',
        '| Name | Value |',
        '| --- | --- |',
        '| Mode | Fast |',
        '',
        '- First list',
        '',
        'Keep this note.',
        '',
        '- Second list',
        '',
        '~~~ts',
        'run()',
        '~~~',
        '',
        '## Other',
        '',
        '- Unrelated',
      ].join('\n'),
      'options.test.ts': [
        "import { unit as check } from 'skillunit/vitest';",
        "check('options', { target: './AGENTS.md#options' }, (ctx) => {",
        "  expect(ctx.section.table('Name')).toEqual(['Mode']);",
        "  ctx.syncList(['Second list'], 1);",
        "  ctx.syncRegion({ lang: 'ts' });",
        '});',
      ].join('\n'),
    });
    const [summary] = passageSummary(root, ['AGENTS.md']);
    expect(summary!.targeted).toBe(3);
    expect(summary!.untied.map((p) => p.preview)).toEqual(['````md', '- First list', 'Keep this note.', '- Unrelated']);
  });

  it('resolves a test against its package before the root, even if only the root is audited', () => {
    const root = fixture({
      'AGENTS.md': '# Options\n\nRead me.\n',
      'pkg/package.json': '{}',
      'pkg/AGENTS.md': '# Options\n\nRead me.\n',
      'pkg/tests/options.test.ts': [
        "import * as skill from 'skillunit/vitest';",
        "skill.unit('options', { target: './AGENTS.md#options' }, (u) => u.syncMatch('Read me.', text));",
      ].join('\n'),
    });
    const [top, nested] = passageSummary(root, ['AGENTS.md', 'pkg/AGENTS.md']);
    expect(top!.targeted).toBeUndefined();
    expect(nested!.targeted).toBe(1);
    expect(passageSummary(root, ['AGENTS.md'])).toEqual([top]);
  });

  it('recognizes unambiguous literal heading targets with u.syncMatch without claiming test execution', () => {
    const root = fixture({
      'SKILL.md': ['# Widget', '', '## Default', '', 'Default retries: 3.', ''].join('\n'),
      'tests/skill.test.ts': [
        "import { unit } from 'skillunit/vitest';",
        "import { DEFAULT_RETRIES } from '../src/index.js';",
        '',
        "unit('default-retries', { target: './SKILL.md#default' }, (u) => {",
        '  u.syncMatch(/Default retries: \\d+\\./, `Default retries: ${DEFAULT_RETRIES}.`);',
        '});',
        '',
      ].join('\n'),
    });
    const [summary] = passageSummary(root, ['SKILL.md']);
    expect(summary).toMatchObject({
      path: 'SKILL.md',
      total: 1,
      tied: 0,
      targeted: 1,
      untied: [],
      declaredTargets: [
        {
          unitId: 'default-retries',
          testFile: 'tests/skill.test.ts',
          line: 4,
          target: 'SKILL.md#default',
          sectionPath: 'widget/default',
          ops: ['sync-match'],
        },
      ],
    });
  });

  it('handles partial sync within a section by keeping uncovered passages untied', () => {
    const root = fixture({
      'SKILL.md': ['# Widget', '', '## Default', '', 'Default retries: 3.', '', 'Requests time out after 30 seconds.', ''].join('\n'),
      'tests/skill.test.ts': [
        "import { unit } from 'skillunit/vitest';",
        "unit('default-retries', { target: './SKILL.md#default' }, (u) => {",
        "  u.syncMatch(/Default retries: \\d+\\./, 'Default retries: 3.');",
        '});',
        '',
      ].join('\n'),
    });
    const [summary] = passageSummary(root, ['SKILL.md']);
    expect(summary).toMatchObject({ path: 'SKILL.md', total: 2, tied: 0, targeted: 1 });
    expect(summary!.untied.map((p) => [p.start, p.end, p.preview])).toEqual([[7, 7, 'Requests time out after 30 seconds.']]);
  });

  it('matches file and heading strictly: same heading in a different file does not match', () => {
    const root = fixture({
      'SKILL.md': ['# Widget', '', '## Default', '', 'Default retries: 3.', ''].join('\n'),
      'docs/other.md': ['# Other', '', '## Default', '', 'Default retries: 3.', ''].join('\n'),
      'tests/other.test.ts': [
        "import { unit } from 'skillunit/vitest';",
        "unit('other-default', { target: './docs/other.md#default' }, (u) => {",
        "  u.syncMatch(/Default retries: \\d+\\./, 'Default retries: 3.');",
        '});',
        '',
      ].join('\n'),
    });
    const [skillSummary, otherSummary] = passageSummary(root, ['SKILL.md', 'docs/other.md']);
    expect(skillSummary).toMatchObject({ path: 'SKILL.md', total: 1, tied: 0 });
    expect(skillSummary!.targeted).toBeUndefined();
    expect(skillSummary!.untied).toHaveLength(1);
    expect(otherSummary).toMatchObject({ path: 'docs/other.md', total: 1, tied: 0, targeted: 1, untied: [] });
  });

  it('rejects ambiguous duplicate headings and matches disambiguated #parent/child paths', () => {
    const root = fixture({
      'SKILL.md': [
        '# Widget',
        '',
        '## Sync',
        '',
        '### Examples',
        '',
        '```ts',
        'syncRun();',
        '```',
        '',
        '## Async',
        '',
        '### Examples',
        '',
        '```ts',
        'asyncRun();',
        '```',
        '',
      ].join('\n'),
      'tests/examples.test.ts': [
        "import { unit } from 'skillunit/vitest';",
        // Ambiguous `#examples` must be ignored.
        "unit('ambiguous', { target: './SKILL.md#examples' }, (u) => {",
        "  u.syncCodeBlock('ts', 'syncRun();');",
        '});',
        // Disambiguated `#sync/examples` matches only the Sync code block.
        "unit('sync-example', { target: './SKILL.md#sync/examples' }, (u) => {",
        "  u.syncCodeBlock('ts', 'syncRun();');",
        '});',
        '',
      ].join('\n'),
    });
    const [summary] = passageSummary(root, ['SKILL.md']);
    expect(summary).toMatchObject({ path: 'SKILL.md', total: 2, tied: 0, targeted: 1 });
    expect(summary!.declaredTargets?.map((t) => t.unitId)).toEqual(['sync-example']);
    expect(summary!.untied.map((p) => [p.start, p.end])).toEqual([[15, 17]]);
  });

  it('resolves relative target paths through skillunit.yaml when present', () => {
    const root = fixture({
      'skillunit.yaml': 'skill: ./skills/widget\nproof:\n  run: npx vitest run\n',
      'skills/widget/SKILL.md': [
        '---',
        'name: widget',
        'description: Widgets.',
        '---',
        '',
        '## Default',
        '',
        'Default retries: 3.',
        '',
      ].join('\n'),
      'tests/widget.skill.test.ts': [
        "import { unit } from 'skillunit/vitest';",
        "unit('default-retries', { target: 'SKILL.md#default' }, (u) => {",
        "  u.syncMatch(/Default retries: \\d+\\./, 'Default retries: 3.');",
        '});',
        '',
      ].join('\n'),
    });
    const [summary] = passageSummary(root, ['skills/widget/SKILL.md']);
    expect(summary).toMatchObject({ path: 'skills/widget/SKILL.md', total: 1, tied: 0, targeted: 1, untied: [] });
  });

  it('ignores comments, unrelated unit() functions, dynamic targets, unit.skip, and does not treat u.section.text as proof of every fact', () => {
    const root = fixture({
      'SKILL.md': ['# Widget', '', '## Default', '', 'Default retries: 3.', '', 'Timeout is 30 seconds.', ''].join('\n'),
      'tests/fake.test.ts': [
        '// No skillunit import here: unrelated helper function',
        'function unit(_id: string, _spec: unknown, _fn: unknown) {}',
        "unit('fake', { target: './SKILL.md#default' }, (u: any) => u.syncMatch(/Default/, 'Default'));",
        '',
      ].join('\n'),
      'tests/ignored.test.ts': [
        "import { unit } from 'skillunit/vitest';",
        "// unit('commented', { target: './SKILL.md#default' }, (u) => u.syncMatch(/Default retries: \\d+\\./, 'Default retries: 3.'));",
        "const slug = 'default';",
        "unit('dynamic', { target: `./SKILL.md#${slug}` }, (u) => u.syncMatch(/Default retries: \\d+\\./, 'Default retries: 3.'));",
        "unit.skip('skipped', { target: './SKILL.md#default' }, (u) => u.syncMatch(/Default retries: \\d+\\./, 'Default retries: 3.'));",
        // Section-wide read: surfaced in declaredTargets for reuse, but does NOT mark every passage covered.
        "unit('broad-read', { target: './SKILL.md#default' }, (u) => {",
        '  void u.section.text;',
        '});',
        '',
      ].join('\n'),
    });
    const [summary] = passageSummary(root, ['SKILL.md']);
    expect(summary).toMatchObject({ path: 'SKILL.md', total: 2, tied: 0 });
    expect(summary!.targeted).toBeUndefined();
    expect(summary!.untied).toHaveLength(2);
    expect(summary!.declaredTargets?.map((t) => t.unitId)).toEqual(['broad-read']);
  });

  it('matches conservative syncMatch literals and digit classes linearly while leaving arbitrary regexes unknown', () => {
    expect(parseSyncMatchRegex('/Default retries: \\d+\\./')).toEqual({
      kind: 'prefix-digits-suffix',
      prefix: 'Default retries: ',
      suffix: '.',
      ignoreCase: false,
    });
    expect(parseSyncMatchRegex('/Default retries: [0-9]+\\./i')).toEqual({
      kind: 'prefix-digits-suffix',
      prefix: 'Default retries: ',
      suffix: '.',
      ignoreCase: true,
    });
    expect(parseSyncMatchRegex('/Default\\./')).toEqual({ kind: 'literal', text: 'Default.', ignoreCase: false });
    expect(countSyncMatches('default retries: 42.', parseSyncMatchRegex('/Default retries: [0-9]+\\./i')!)).toBe(1);
    expect(countSyncMatches('11111111111111111111', parseSyncMatchRegex('/11\\d+x/')!)).toBe(0);

    for (const unsupported of [
      '/(a+)+b/',
      '/Default.*3/',
      '/Default retries: \\d+\\.\\d+/',
      '/Default|Other/',
      '/^Default retries: \\d+\\.$/',
      '/Default retries: \\d+?\\./',
      '/\\d+0/',
    ]) {
      expect(parseSyncMatchRegex(unsupported)).toBeNull();
    }

    const root = fixture({
      'SKILL.md': ['# Widget', '', '## Default', '', 'Default retries: 3.', '', 'Timeout: 30s.', '', 'Backoff: 1.5s.', ''].join('\n'),
      'tests/skill.test.ts': [
        "import { unit } from 'skillunit/vitest';",
        "unit('retries-class', { target: './SKILL.md#default' }, (u) => {",
        "  u.syncMatch(/Default retries: [0-9]+\\./, 'Default retries: 3.');",
        '});',
        "unit('timeout-literal', { target: './SKILL.md#default' }, (u) => {",
        "  u.syncMatch('Timeout: 30s.', 'Timeout: 30s.');",
        '});',
        "unit('backoff-arbitrary-regex', { target: './SKILL.md#default' }, (u) => {",
        "  u.syncMatch(/Backoff: (\\d+\\.)+\\d+s\\./, 'Backoff: 1.5s.');",
        '});',
        '',
      ].join('\n'),
    });
    const [summary] = passageSummary(root, ['SKILL.md']);
    expect(summary).toMatchObject({ path: 'SKILL.md', total: 3, tied: 0, targeted: 2 });
    expect(summary!.untied.map((p) => p.preview)).toEqual(['Backoff: 1.5s.']);
    expect(summary!.declaredTargets?.find((t) => t.unitId === 'backoff-arbitrary-regex')?.ops).toEqual(['section-read']);
  });

  it('does not follow external symlinks, gitignored files, or oversized skillunit.yaml configs', () => {
    const skillContent = ['---', 'name: widget', 'description: Widgets.', '---', '', '## Default', '', 'Default retries: 3.', ''].join(
      '\n',
    );
    const testContent = [
      "import { unit } from 'skillunit/vitest';",
      "unit('default-retries', { target: 'SKILL.md#default' }, (u) => {",
      "  u.syncMatch(/Default retries: \\d+\\./, 'Default retries: 3.');",
      '});',
      '',
    ].join('\n');

    // 1. External symlink skillunit.yaml must not be followed.
    const external = outsideFolder();
    writeFileSync(join(external, 'skillunit.yaml'), 'skill: ./skills/widget\n');
    const symlinkRoot = fixture({
      'skills/widget/SKILL.md': skillContent,
      'tests/widget.skill.test.ts': testContent,
    });
    symlinkSync(join(external, 'skillunit.yaml'), join(symlinkRoot, 'skillunit.yaml'));
    const [symlinkSummary] = passageSummary(symlinkRoot, ['skills/widget/SKILL.md']);
    expect(symlinkSummary!.targeted).toBeUndefined();
    expect(symlinkSummary!.untied).toHaveLength(1);

    // 2. Gitignored skillunit.yaml must be ignored.
    const ignoredRoot = fixture(
      {
        '.gitignore': 'skillunit.yaml\n',
        'skillunit.yaml': 'skill: ./skills/widget\n',
        'skills/widget/SKILL.md': skillContent,
        'tests/widget.skill.test.ts': testContent,
      },
      { untracked: ['skillunit.yaml'] },
    );
    const [ignoredSummary] = passageSummary(ignoredRoot, ['skills/widget/SKILL.md']);
    expect(ignoredSummary!.targeted).toBeUndefined();
    expect(ignoredSummary!.untied).toHaveLength(1);

    // 3. Oversized skillunit.yaml exceeding MAX_FILE_READ_BYTES must be skipped.
    const bigRoot = fixture({
      'skillunit.yaml': `skill: ./skills/widget\n# ${'x'.repeat(MAX_FILE_READ_BYTES + 1024)}\n`,
      'skills/widget/SKILL.md': skillContent,
      'tests/widget.skill.test.ts': testContent,
    });
    const [bigSummary] = passageSummary(bigRoot, ['skills/widget/SKILL.md']);
    expect(bigSummary!.targeted).toBeUndefined();
    expect(bigSummary!.untied).toHaveLength(1);
  });
});
