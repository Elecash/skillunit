import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { checkFindings, discoverSkillFiles } from '../findings.js';
import { discoverSkillsAndReferences, isInstructionPath, isStandardSkillPath } from './discover.js';
import { createFsRepoReader } from './repo-reader.js';

const tempDirs: string[] = [];

function makeTempRepo(files: Record<string, string>): string {
  const dir = mkdtempSync(join(tmpdir(), 'skillunit-discover-'));
  tempDirs.push(dir);
  for (const [rel, content] of Object.entries(files)) {
    const abs = join(dir, rel);
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
  }
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    rmSync(tempDirs.pop()!, { recursive: true, force: true });
  }
});

describe('isStandardSkillPath', () => {
  it('accepts SKILL.md in root, plural/singular skill dirs, integrations, and packages', () => {
    for (const valid of [
      'SKILL.md',
      'skills/widget/SKILL.md',
      '.claude/skills/widget/SKILL.md',
      '.agents/skills/widget/SKILL.md',
      '.cursor/skills/widget/SKILL.md',
      'integrations/openwiki/SKILL.md',
      'crates/bsk-cli/skill/SKILL.md',
      'plugins/astryx/skills/astryx/SKILL.md',
      'packages/cli/SKILL.md',
    ]) {
      expect(isStandardSkillPath(valid), valid).toBe(true);
    }
  });

  it('excludes test, fixture, snapshot, build, and vendored SKILL.md files', () => {
    for (const excluded of [
      'node_modules/pkg/SKILL.md',
      'dist/skills/widget/SKILL.md',
      'build/SKILL.md',
      'vendor/foo/SKILL.md',
      'test/fixtures/demo/SKILL.md',
      'tests/demo/SKILL.md',
      '__tests__/demo/SKILL.md',
      'fixtures/demo/SKILL.md',
      '__fixtures__/demo/SKILL.md',
      '__snapshots__/demo/SKILL.md',
      'testdata/demo/SKILL.md',
      'evals/fixtures/demo/SKILL.md',
      'skills/widget/skill.md',
      'README.md',
    ]) {
      expect(isStandardSkillPath(excluded), excluded).toBe(false);
    }
  });
});

describe('isInstructionPath', () => {
  it('accepts CLAUDE.md and AGENTS.md in root and nested folders', () => {
    for (const valid of [
      'CLAUDE.md',
      'AGENTS.md',
      '.claude/CLAUDE.md',
      'packages/cli/CLAUDE.md',
      'packages/cli/AGENTS.md',
    ]) {
      expect(isInstructionPath(valid), valid).toBe(true);
    }
  });

  it('excludes test, fixture, build, vendored, and wrong-case instruction files', () => {
    for (const excluded of [
      'node_modules/pkg/CLAUDE.md',
      'dist/AGENTS.md',
      'build/CLAUDE.md',
      'vendor/AGENTS.md',
      'test/fixtures/CLAUDE.md',
      'tests/AGENTS.md',
      '__tests__/CLAUDE.md',
      'fixtures/AGENTS.md',
      '__fixtures__/CLAUDE.md',
      '__snapshots__/AGENTS.md',
      'testdata/CLAUDE.md',
      'evals/fixtures/AGENTS.md',
      'claude.md',
      'agents.md',
      'SKILL.md',
      'README.md',
    ]) {
      expect(isInstructionPath(excluded), excluded).toBe(false);
    }
  });
});

describe('discoverSkillsAndReferences', () => {
  it('discovers non-standard SKILL.md roots and follows backtick-referenced docs', () => {
    const root = makeTempRepo({
      'README.md': '# Repo readme\n',
      'CLAUDE.md': '# Repo instructions\n',
      'integrations/openwiki/SKILL.md': '# OpenWiki\nRead `README.md` or `CLAUDE.md`.\n',
      'crates/bsk-cli/skill/SKILL.md': '# BSK\nSee [Interact](references/interact.md).\n',
      'crates/bsk-cli/skill/references/interact.md': '# Interact\nDetails.\n',
      'skills/cli/SKILL.md': [
        '# CLI',
        'Cloud guide: `references/cloud.md#limits`.',
        'Format guide: `../core/references/format.md`.',
        'Write a short `REVERSE.md` summary when done.',
        '```bash',
        'cat `references/in-fence.md`',
        '```',
      ].join('\n'),
      'skills/cli/references/cloud.md': 'Direct upload limit is 200 MB. Also see `lambda.md`.\n',
      'skills/cli/references/lambda.md': 'Lambda concurrency default is 8.\n',
      'skills/cli/references/in-fence.md': 'Should not be discovered from inside a fenced block.\n',
      'skills/core/references/format.md': 'Bundled fonts list.\n',
      'src/cloud.ts': 'export const DIRECT_UPLOAD_LIMIT_BYTES = 2 ** 31;\n',
    });

    const discovery = discoverSkillsAndReferences(createFsRepoReader(root));
    expect(discovery.skillsDiscovered).toEqual([
      'crates/bsk-cli/skill/SKILL.md',
      'integrations/openwiki/SKILL.md',
      'skills/cli/SKILL.md',
    ]);

    const paths = discovery.files.map((f) => f.path);
    expect(paths).toContain('crates/bsk-cli/skill/references/interact.md');
    expect(paths).toContain('skills/cli/references/cloud.md');
    expect(paths).toContain('skills/cli/references/lambda.md');
    expect(paths).toContain('skills/core/references/format.md');
    expect(paths).not.toContain('README.md');
    expect(paths).not.toContain('CLAUDE.md');
    expect(paths).not.toContain('skills/cli/references/in-fence.md');

    const skillFiles = discoverSkillFiles(root);
    const cliSkill = skillFiles.skills.find((s) => s.path === 'skills/cli/SKILL.md');
    expect(cliSkill?.references).toEqual([
      'skills/cli/references/cloud.md',
      'skills/core/references/format.md',
      'skills/cli/references/lambda.md',
    ]);
    expect(skillFiles.instructions).toEqual([{ path: 'CLAUDE.md', references: [] }]);
    expect(skillFiles.files.has('CLAUDE.md')).toBe(true);

    const outcome = checkFindings(root, [
      {
        id: 'cloud-limit',
        kind: 'contradiction',
        title: 'Direct upload limit is 2 GiB, not 200 MB',
        explanation: 'cloud.md says 200 MB but src/cloud.ts sets 2 GiB.',
        doc: 'skills/cli/references/cloud.md:1',
        docQuote: 'Direct upload limit is 200 MB.',
        source: 'src/cloud.ts:1',
        sourceQuote: 'DIRECT_UPLOAD_LIMIT_BYTES = 2 ** 31',
        fix: { replacement: 'Direct upload limit is 2 GiB. Also see `lambda.md`.' },
      },
    ]);
    expect(outcome.ok).toBe(true);
    expect(outcome.accepted).toBe(1);
  });

  it('discovers CLAUDE.md and AGENTS.md with their referenced docs when no SKILL.md exists', () => {
    const root = makeTempRepo({
      'README.md': '# Repo readme\n',
      'CLAUDE.md': '# Guide\nSee [testing](docs/testing.md) and `README.md`.\nDefault retries: 5.\n',
      'AGENTS.md': '# Agents\nUse `packages/cli/AGENTS.md`.\n',
      'packages/cli/AGENTS.md': '# CLI agents\nRuns on port 3000.\n',
      'docs/testing.md': '# Testing\nRun `npm test`.\n',
      'src/config.ts': 'export const DEFAULT_RETRIES = 3;\n',
    });

    const skillFiles = discoverSkillFiles(root);
    expect(skillFiles.skills).toEqual([]);
    expect(skillFiles.instructions).toEqual([
      { path: 'AGENTS.md', references: [] },
      { path: 'CLAUDE.md', references: ['docs/testing.md'] },
      { path: 'packages/cli/AGENTS.md', references: [] },
    ]);
    expect(skillFiles.files.has('README.md')).toBe(false);
    expect(skillFiles.files.has('docs/testing.md')).toBe(true);

    const outcome = checkFindings(root, [
      {
        id: 'claude-retries',
        kind: 'contradiction',
        title: 'Default retries is 3, not 5',
        explanation: 'CLAUDE.md says 5 but src/config.ts sets 3.',
        doc: 'CLAUDE.md:3',
        docQuote: 'Default retries: 5.',
        source: 'src/config.ts:1',
        sourceQuote: 'DEFAULT_RETRIES = 3',
        fix: { replacement: 'Default retries: 3.' },
      },
    ]);
    expect(outcome.ok).toBe(true);
    expect(outcome.accepted).toBe(1);
  });
});
