// Run the actual README and targets guide snippets in one Vitest project without a config or model key.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { RUNNERS } from './runners.js';
import { createSectionView, findSection, parseSections } from './units/sections.js';

const require = createRequire(import.meta.url);
const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = resolve(PKG_ROOT, '../..');
const VITEST_DIR = dirname(require.resolve('vitest/package.json'));
const VITEST_BIN = join(VITEST_DIR, 'vitest.mjs');

const tempDirs: string[] = [];
afterEach(() => {
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

function sectionOf(filePath: string, headingSlug: string) {
  const raw = readFileSync(filePath, 'utf8');
  const lines = raw.split(/(?<=\n)/);
  const section = findSection(parseSections(lines), headingSlug, filePath);
  return createSectionView(section, lines);
}

function extractQuickStart(filePath: string, headingSlug: string) {
  const view = sectionOf(filePath, headingSlug);
  const md = view.codeBlocks('md')[0]?.code;
  const js = view.codeBlocks('js')[0]?.code;
  const ts = view.codeBlocks('ts')[0]?.code;
  if (!md || !js || !ts) {
    throw new Error(`expected md, js, and ts code blocks under #${headingSlug} in ${filePath}`);
  }
  return { md, js, ts };
}

function runVitest(cwd: string, args: string[]) {
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' };
  delete env.SKILLUNIT_PROOF;
  delete env.SKILLUNIT_WRITE;
  return spawnSync(process.execPath, [VITEST_BIN, ...args], { cwd, env, encoding: 'utf8' });
}

function createFixture(): string {
  const dir = mkdtempSync(join(tmpdir(), 'skillunit-quickstart-'));
  tempDirs.push(dir);
  writeFileSync(join(dir, 'package.json'), `${JSON.stringify({ name: 'quickstart-fixture', private: true, type: 'module' }, null, 2)}\n`);
  mkdirSync(join(dir, 'src'), { recursive: true });
  mkdirSync(join(dir, 'node_modules'), { recursive: true });
  symlinkSync(VITEST_DIR, join(dir, 'node_modules/vitest'), 'dir');
  symlinkSync(PKG_ROOT, join(dir, 'node_modules/skillunit'), 'dir');
  return dir;
}

describe('published zero-config examples', () => {
  const readme = extractQuickStart(join(REPO_ROOT, 'README.md'), 'quick-start');
  const guide = extractQuickStart(join(REPO_ROOT, 'docs/targets.md'), 'update-one-block');

  it('keeps generated npm and website examples aligned with their sources', () => {
    const npm = join(PKG_ROOT, 'README.md');
    const site = join(REPO_ROOT, 'site/src/content/docs/docs/targets.md');
    if (existsSync(npm)) expect(extractQuickStart(npm, 'quick-start')).toEqual(readme);
    if (existsSync(site)) expect(extractQuickStart(site, 'update-one-block')).toEqual(guide);
    expect(guide.md).toContain('### CLI example\n\n```sh\nmycli export --format json\n```');
  });

  it('runs both examples, catches drift and updates only the documented values', () => {
    const dir = createFixture();
    const write = (file: string, value: string) => writeFileSync(join(dir, file), `${value}\n`);
    const read = (file: string) => readFileSync(join(dir, file), 'utf8');
    write('AGENTS.md', readme.md);
    write('src/config.js', readme.js);
    write('retries.test.ts', readme.ts);
    write('SKILL.md', guide.md);
    write('src/export.js', guide.js);
    write('export.test.ts', guide.ts);

    const initial = runVitest(dir, ['run']);
    expect(initial.status, initial.stdout + initial.stderr).toBe(0);
    expect(read('AGENTS.md')).toBe(`${readme.md}\n`);
    expect(read('SKILL.md')).toBe(`${guide.md}\n`);

    write('src/config.js', readme.js.replace('MAX_RETRIES = 3', 'MAX_RETRIES = 5'));
    write('src/export.js', guide.js.replace("DEFAULT_FORMAT = 'json'", "DEFAULT_FORMAT = 'csv'").replace("csv: '.csv'", "csv: '.tsv'"));
    const drifted = runVitest(dir, ['run']);
    expect(drifted.status).not.toBe(0);
    for (const file of ['AGENTS.md', 'SKILL.md']) expect(drifted.stdout + drifted.stderr).toContain(file);
    expect(read('AGENTS.md')).toBe(`${readme.md}\n`);
    expect(read('SKILL.md')).toBe(`${guide.md}\n`);

    const updated = runVitest(dir, ['run', '-u']);
    expect(updated.status, updated.stdout + updated.stderr).toBe(0);
    expect(read('AGENTS.md')).toBe(`${readme.md.replace('3 times', '5 times')}\n`);
    const expected = guide.md
      .replace('defaults to `json`', 'defaults to `csv`')
      .replace('`.csv`', '`.tsv`')
      .replace('--format json', '--format csv');
    expect(read('SKILL.md')).toBe(`${expected}\n`);

    const greenAgain = runVitest(dir, ['run']);
    expect(greenAgain.status, greenAgain.stdout + greenAgain.stderr).toBe(0);

    // Reproduce the original documentation regression.
    const broken = guide.ts.replace("table('Format')", "table().column('Format').codes()");
    write('export.test.ts', broken);
    const invalid = runVitest(dir, ['run']);
    expect(invalid.status).not.toBe(0);
    expect(invalid.stdout + invalid.stderr).toContain('column is not a function');
  });

  it('keeps README runner list aligned with RUNNERS and free of removed 0.7 commands', () => {
    const raw = readFileSync(join(REPO_ROOT, 'README.md'), 'utf8');
    const names = RUNNERS.map((r) => r.name);
    expect(raw).toContain(`${names.slice(0, -1).join(', ')} and ${names.at(-1)}`);
    expect(raw).not.toMatch(/\bskillunit\s+(?:proof|test)\b/);
    expect(raw).not.toContain('u.items(');
  });
});
