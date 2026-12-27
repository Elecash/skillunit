// Run the actual README and targets guide snippets in one Vitest project without a config or model key.
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';
import { afterEach, describe, expect, it } from 'vitest';
import { RUNNERS } from './runners.js';
import { findRegions } from './proof/regions.js';
import { createSectionView, findSection, parseSections } from './units/sections.js';

const require = createRequire(import.meta.url);
const PKG_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const REPO_ROOT = resolve(PKG_ROOT, '../..');
const CLI_BIN = resolve(PKG_ROOT, 'dist/cli.js');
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

function readmeTestFilename(code: string) {
  const match = code.match(/^\/\/\s*([^\s]+\.skill\.test\.ts)\b/);
  if (!match) throw new Error('README test snippet must start with a *.skill.test.ts filename comment');
  return match[1]!;
}

function runVitest(cwd: string, args: string[]) {
  const env: NodeJS.ProcessEnv = { ...process.env, NO_COLOR: '1', FORCE_COLOR: '0' };
  delete env.SKILLUNIT_PROOF;
  delete env.SKILLUNIT_WRITE;
  return spawnSync(process.execPath, [VITEST_BIN, ...args], { cwd, env, encoding: 'utf8' });
}

function extractHybridExample(filePath: string) {
  const view = sectionOf(filePath, 'hybrid-documents-verify-sync-generate');
  const md = view.codeBlocks('md')[0]?.code;
  const js = view.codeBlocks('js')[0]?.code;
  const ts = view.codeBlocks('ts')[0]?.code;
  if (!ts) {
    throw new Error(`expected ts code block under #hybrid-documents-verify-sync-generate in ${filePath}`);
  }
  return { md, js, ts };
}

function runCli(cwd: string, args: string[]) {
  const env: NodeJS.ProcessEnv = {
    ...process.env,
    NO_COLOR: '1',
    FORCE_COLOR: '0',
    PATH: `${join(cwd, 'node_modules/.bin')}:${process.env.PATH ?? ''}`,
  };
  delete env.SKILLUNIT_PROOF;
  delete env.SKILLUNIT_WRITE;
  delete env.SKILLUNIT_CONFIG;
  delete env.SKILLUNIT_ROOT;
  delete env.SKILLUNIT_SKILL;
  delete env.SKILLUNIT_UNITS;
  return spawnSync(process.execPath, [CLI_BIN, ...args], { cwd, env, encoding: 'utf8' });
}

function createFixture(devDependencies: Record<string, string> = {}): string {
  const dir = mkdtempSync(join(tmpdir(), 'skillunit-quickstart-'));
  tempDirs.push(dir);
  writeFileSync(
    join(dir, 'package.json'),
    `${JSON.stringify({ name: 'quickstart-fixture', private: true, type: 'module', devDependencies }, null, 2)}\n`,
  );
  mkdirSync(join(dir, 'src'), { recursive: true });
  mkdirSync(join(dir, 'node_modules/.bin'), { recursive: true });
  symlinkSync(VITEST_DIR, join(dir, 'node_modules/vitest'), 'dir');
  symlinkSync(VITEST_BIN, join(dir, 'node_modules/.bin/vitest'), 'file');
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
    write(readmeTestFilename(readme.ts), readme.ts);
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

  it('RC1 #5: runs the actual README hybrid example via skillunit init + check, generates real reference exports, and stays idempotent', () => {
    const hybrid = extractHybridExample(join(REPO_ROOT, 'README.md'));
    const npmReadme = join(PKG_ROOT, 'README.md');
    if (existsSync(npmReadme)) {
      expect(extractHybridExample(npmReadme)).toEqual(hybrid);
    }

    // Must provide copyable prerequisites (src/sdk.js + AGENTS.md) and state the expected *.skill.test.ts filename.
    expect(hybrid.js, 'README hybrid section must include a copyable src/sdk.js snippet').toBeTruthy();
    expect(hybrid.md, 'README hybrid section must include a copyable AGENTS.md snippet').toBeTruthy();
    const testFile = readmeTestFilename(hybrid.ts);

    const dir = createFixture({ vitest: '^5.1.1' });
    const write = (file: string, value: string) => writeFileSync(join(dir, file), `${value}\n`);
    const read = (file: string) => readFileSync(join(dir, file), 'utf8');
    write('src/sdk.js', hybrid.js!);
    write('AGENTS.md', hybrid.md!);
    write(testFile, hybrid.ts);

    // 1. Run `skillunit init` to scaffold skillunit.yaml without editing it.
    const initRes = runCli(dir, ['init']);
    expect(initRes.status, initRes.stdout + initRes.stderr).toBe(0);
    expect(existsSync(join(dir, 'skillunit.yaml'))).toBe(true);

    // 2. Generate references/api.md and verify AGENTS.md using the exact copied snippet.
    const firstWrite = runCli(dir, ['check', '--write', '--json']);
    expect(firstWrite.status, firstWrite.stdout + firstWrite.stderr).toBe(0);
    expect(existsSync(join(dir, 'references/api.md'))).toBe(true);

    const refInitial = read('references/api.md');
    expect(refInitial).toContain('createClient');
    expect(refInitial).toContain('DEFAULT_RETRIES');
    expect(refInitial).toContain('function');
    expect(refInitial).toContain('constant');

    const rationaleLine = hybrid.md!.split('\n').find((l) => l.includes('human') || l.includes('Design rationale'));
    expect(rationaleLine).toBeTruthy();
    const agentsInitial = read('AGENTS.md');
    expect(agentsInitial).toContain('## Design rationale');

    // 3. Mutate SDK default and add a new export.
    const updatedSdk = hybrid.js!
      .replace('DEFAULT_RETRIES = 3', 'DEFAULT_RETRIES = 5')
      .replace(
        "['DEFAULT_RETRIES', 'constant'],",
        "['DEFAULT_RETRIES', 'constant'],\n  ['resetPool', 'function'],",
      );
    expect(updatedSdk).not.toBe(hybrid.js);
    write('src/sdk.js', updatedSdk);

    // 4. Preview detects drift in both AGENTS.md and references/api.md without modifying files.
    const preview = runCli(dir, ['check', '--dry-run', '--json']);
    expect(preview.status, preview.stdout + preview.stderr).toBe(1);
    const previewJson = JSON.parse(preview.stdout) as { proof?: { diffs?: Array<{ file: string; diff: string }> } };
    const diffFiles = (previewJson.proof?.diffs ?? []).map((d) => d.file).sort();
    expect(diffFiles).toEqual(['AGENTS.md', 'references/api.md']);
    expect(read('AGENTS.md')).toBe(agentsInitial);
    expect(read('references/api.md')).toBe(refInitial);

    // 5. Apply update once: retry value + new export appear in AGENTS.md and references/api.md; Design rationale preserved.
    const apply = runCli(dir, ['check', '--write', '--json']);
    expect(apply.status, apply.stdout + apply.stderr).toBe(0);
    const agentsAfter = read('AGENTS.md');
    const refAfter = read('references/api.md');
    expect(agentsAfter).toContain('up to 5 times');
    expect(agentsAfter).toContain('Never retry a payment automatically.');
    expect(agentsAfter).toContain('`resetPool`');
    expect(agentsAfter).toContain(agentsInitial.slice(agentsInitial.indexOf('## Design rationale')));
    expect(refAfter).toContain('`resetPool`');
    expect(refAfter).toContain('| retries | 5 |');
    expect(refAfter).toContain('function');

    // 6. Clean check passes and a second write makes zero changes.
    const recheck = runCli(dir, ['check', '--json']);
    expect(recheck.status, recheck.stdout + recheck.stderr).toBe(0);

    const secondWrite = runCli(dir, ['check', '--write', '--json']);
    expect(secondWrite.status, secondWrite.stdout + secondWrite.stderr).toBe(0);
    const secondJson = JSON.parse(secondWrite.stdout) as { proof?: { summary?: { written?: number } } };
    expect(secondJson.proof?.summary?.written).toBe(0);
    expect(read('AGENTS.md')).toBe(agentsAfter);
    expect(read('references/api.md')).toBe(refAfter);

    // 7. Parser still rejects genuinely nested #region directives.
    const open = `#${'region'} skill:nested-test`;
    const close = `#${'endregion'}`;
    const nestedSrc = `// ${open}\nconst a = 1;\n// ${open}\nconst b = 2;\n// ${close}\n`;
    const nestedFound = findRegions(nestedSrc, 'nested.test.ts');
    expect(nestedFound.problems.map((p) => p.message).join('\n')).toMatch(/regions do not nest/i);
  });

  it('runs the docs/index.md Quick Start first unit and hybrid snippets end to end', () => {
    const quickStartPath = join(REPO_ROOT, 'docs/index.md');
    const syncedQuickStartPath = join(REPO_ROOT, 'site/src/content/docs/docs/index.md');

    const first = extractQuickStart(quickStartPath, 'write-your-first-unit');
    if (existsSync(syncedQuickStartPath)) {
      expect(extractQuickStart(syncedQuickStartPath, 'write-your-first-unit')).toEqual(first);
    }

    const dir = createFixture({ vitest: '^5.1.1' });
    const write = (file: string, value: string) => writeFileSync(join(dir, file), `${value}\n`);
    const read = (file: string) => readFileSync(join(dir, file), 'utf8');

    write('src/config.js', first.js);
    write('AGENTS.md', first.md);
    write('retries.skill.test.ts', first.ts);

    // 1. Zero-config Vitest pass, drift detection, and -u update preserving payment rule.
    const pass = runVitest(dir, ['run']);
    expect(pass.status, pass.stdout + pass.stderr).toBe(0);

    write('src/config.js', first.js.replace('MAX_RETRIES = 3', 'MAX_RETRIES = 5'));
    const fail = runVitest(dir, ['run']);
    expect(fail.status).not.toBe(0);
    expect(fail.stdout + fail.stderr).toContain('AGENTS.md');
    expect(read('AGENTS.md')).toBe(`${first.md}\n`);

    const update = runVitest(dir, ['run', '-u']);
    expect(update.status, update.stdout + update.stderr).toBe(0);
    expect(read('AGENTS.md')).toBe(`${first.md.replace('Retry up to 3 times.', 'Retry up to 5 times.')}\n`);
    expect(read('AGENTS.md')).toContain('Never retry a payment automatically.');

    // 2. skillunit init discovers retries.skill.test.ts via the skill.test filter.
    const initRes = runCli(dir, ['init']);
    expect(initRes.status, initRes.stdout + initRes.stderr).toBe(0);
    const checkRes = runCli(dir, ['check']);
    expect(checkRes.status, checkRes.stdout + checkRes.stderr).toBe(0);

    // 3. Verify and Generate snippets under #verify-sync-generate work against src/sdk.js.
    const modesView = sectionOf(quickStartPath, 'verify-sync-generate');
    const sdkJs = modesView.codeBlocks('js')[0]?.code;
    const modeTests = modesView.codeBlocks('ts').map((b) => b.code);
    expect(sdkJs).toBeTruthy();
    expect(modeTests).toHaveLength(2);

    const hybridDir = createFixture({ vitest: '^5.1.1' });
    const writeH = (file: string, value: string) => writeFileSync(join(hybridDir, file), `${value}\n`);
    const readH = (file: string) => readFileSync(join(hybridDir, file), 'utf8');
    const agentsDoc = [
      '# Acme SDK',
      '',
      '## When to use the SDK',
      '',
      'Use `createClient()` for authenticated calls.',
      '',
      '## Public API',
      '',
      '| Export | Kind |',
      '| --- | --- |',
      '| `createClient` | function |',
      '| `DEFAULT_RETRIES` | constant |',
    ].join('\n');

    writeH('src/sdk.js', sdkJs!);
    writeH('AGENTS.md', agentsDoc);
    writeH('verify.skill.test.ts', modeTests[0]!);
    writeH('generate.skill.test.ts', modeTests[1]!);

    const modesPass = runVitest(hybridDir, ['run']);
    expect(modesPass.status, modesPass.stdout + modesPass.stderr).toBe(0);

    // Add a new export tuple and confirm Generate updates the table cleanly.
    writeH(
      'src/sdk.js',
      sdkJs!.replace(
        "  ['createClient', 'function'],",
        "  ['resetPool', 'function'],\n  ['createClient', 'function'],",
      ),
    );
    expect(runVitest(hybridDir, ['run']).status).not.toBe(0);
    const modesUpdate = runVitest(hybridDir, ['run', '-u']);
    expect(modesUpdate.status, modesUpdate.stdout + modesUpdate.stderr).toBe(0);
    expect(readH('AGENTS.md')).toContain('| `resetPool` | function |');
    expect(runVitest(hybridDir, ['run']).status).toBe(0);
  });

  it('runs the site/src/data/home.ts first unit and both hybrid demo scenarios with exact diff parity', async () => {
    const homeDataPath = join(REPO_ROOT, 'site/src/data/home.ts');
    const homeTmpDir = mkdtempSync(join(tmpdir(), 'skillunit-home-data-'));
    tempDirs.push(homeTmpDir);
    const { outputText } = ts.transpileModule(readFileSync(homeDataPath, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 },
    });
    const homeModuleFile = join(homeTmpDir, 'home.mjs');
    writeFileSync(homeModuleFile, outputText);
    const home = (await import(/* @vite-ignore */ pathToFileURL(homeModuleFile).href)) as {
      siteMeta: { title: string; description: string; imageAlt: string };
      faqs: ReadonlyArray<{ q: string; a: string; aHtml: string }>;
      runners: ReadonlyArray<{ name: string; href: string; logo: string }>;
      firstUnit: { configJs: string; agentsMd: string; testFile: string; testCode: string };
      hybridSdkJs: string;
      hybridDiffs: Record<'retries' | 'exports', { a: string; b: string }>;
      hybridUnits: Record<'when' | 'retries' | 'api' | 'examples' | 'file', { note: string; code?: string }>;
      fileA: (sc: 'retries' | 'exports', view: 'before' | 'preview' | 'after') => string;
      fileB: (sc: 'retries' | 'exports', view: 'before' | 'preview' | 'after') => string;
    };

    // 1. First unit snippet from site/src/data/home.ts
    const unitDir = createFixture();
    writeFileSync(join(unitDir, 'src/config.js'), `${home.firstUnit.configJs}\n`);
    writeFileSync(join(unitDir, 'AGENTS.md'), `${home.firstUnit.agentsMd}\n`);
    writeFileSync(join(unitDir, home.firstUnit.testFile), `${home.firstUnit.testCode}\n`);

    expect(runVitest(unitDir, ['run']).status).toBe(0);
    writeFileSync(
      join(unitDir, 'src/config.js'),
      `${home.firstUnit.configJs.replace('MAX_RETRIES = 3', 'MAX_RETRIES = 5')}\n`,
    );
    expect(runVitest(unitDir, ['run']).status).not.toBe(0);
    expect(runVitest(unitDir, ['run', '-u']).status).toBe(0);
    expect(readFileSync(join(unitDir, 'AGENTS.md'), 'utf8')).toBe(
      `${home.firstUnit.agentsMd.replace('Retry up to 3 times.', 'Retry up to 5 times.')}\n`,
    );

    // 2. Assemble the full Hybrid demo test suite from home.ts zone units
    const hybridSuite = [
      "import { setup, unit } from 'skillunit/vitest';",
      "import { expect } from 'vitest';",
      "import { createClient, DEFAULT_RETRIES, PUBLIC_EXPORTS } from './src/sdk.js';",
      '',
      home.hybridUnits.when.code!,
      '',
      home.hybridUnits.retries.code!,
      '',
      home.hybridUnits.api.code!,
      '',
      home.hybridUnits.examples.code!,
      '',
      home.hybridUnits.file.code!,
      '',
    ].join('\n');

    const runScenario = (scenario: 'retries' | 'exports', mutateSdk: (sdk: string) => string) => {
      const dir = createFixture({ vitest: '^5.1.1' });
      mkdirSync(join(dir, 'references'), { recursive: true });
      writeFileSync(join(dir, 'src/sdk.js'), `${home.hybridSdkJs}\n`);
      writeFileSync(join(dir, 'AGENTS.md'), home.fileA(scenario, 'before'));
      writeFileSync(join(dir, 'references/api.md'), home.fileB(scenario, 'before'));
      writeFileSync(join(dir, 'sdk.skill.test.ts'), hybridSuite);

      const initRes = runCli(dir, ['init']);
      expect(initRes.status, initRes.stdout + initRes.stderr).toBe(0);

      // Before state passes cleanly with 0 changes.
      const beforeCheck = runCli(dir, ['check', '--json']);
      expect(beforeCheck.status, beforeCheck.stdout + beforeCheck.stderr).toBe(0);

      // Mutate src/sdk.js for the scenario.
      writeFileSync(join(dir, 'src/sdk.js'), `${mutateSdk(home.hybridSdkJs)}\n`);

      // Preview (--dry-run) exits 1, writes 0 files, and emits the exact diffs shown in the UI.
      const dryRun = runCli(dir, ['check', '--dry-run', '--json']);
      expect(dryRun.status, dryRun.stdout + dryRun.stderr).toBe(1);
      const dryJson = JSON.parse(dryRun.stdout) as {
        proof?: { diffs?: Array<{ file: string; diff: string }>; summary?: { written?: number } };
      };
      expect(dryJson.proof?.summary?.written ?? 0).toBe(0);
      const diffByFile = new Map((dryJson.proof?.diffs ?? []).map((d) => [d.file, d.diff]));
      expect(`${diffByFile.get('AGENTS.md')}\n`).toBe(home.hybridDiffs[scenario].a);
      expect(`${diffByFile.get('references/api.md')}\n`).toBe(home.hybridDiffs[scenario].b);
      expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(home.fileA(scenario, 'before'));
      expect(readFileSync(join(dir, 'references/api.md'), 'utf8')).toBe(home.fileB(scenario, 'before'));

      // After (--write) updates both files byte-for-byte to the expected After output, then passes check.
      const writeRun = runCli(dir, ['check', '--write', '--json']);
      expect(writeRun.status, writeRun.stdout + writeRun.stderr).toBe(0);
      expect(readFileSync(join(dir, 'AGENTS.md'), 'utf8')).toBe(home.fileA(scenario, 'after'));
      expect(readFileSync(join(dir, 'references/api.md'), 'utf8')).toBe(home.fileB(scenario, 'after'));

      const afterCheck = runCli(dir, ['check', '--json']);
      expect(afterCheck.status, afterCheck.stdout + afterCheck.stderr).toBe(0);
    };

    runScenario('retries', (sdk) => sdk.replace('DEFAULT_RETRIES = 3', 'DEFAULT_RETRIES = 5'));
    runScenario('exports', (sdk) =>
      `export function resetPool() {}\n${sdk.replace(
        "  ['createClient', 'function'],",
        "  ['resetPool', 'function'],\n  ['createClient', 'function'],",
      )}`,
    );

    // 3. Runners, SEO, FAQ structured data, anchors, and Umami events
    expect(home.runners).toHaveLength(RUNNERS.length);
    expect(home.faqs).toHaveLength(6);
    expect(home.siteMeta.title).toBe('SkillUnit: Keep AI Instructions in Sync With Your Code');

    const builtHomePath = join(REPO_ROOT, 'site/dist/index.html');
    if (existsSync(builtHomePath)) {
      const html = readFileSync(builtHomePath, 'utf8');
      expect(html).toContain(`<title>${home.siteMeta.title}</title>`);
      expect(html).toContain(`content="${home.siteMeta.description}"`);
      expect(html).toContain(`content="${home.siteMeta.imageAlt}"`);
      expect(html).toContain('rel="canonical" href="https://skillunit.dev/"');
      expect(html).toContain('href="/llms.txt"');
      for (const anchor of ['id="audit"', 'id="audit-demo"', 'id="target"', 'id="hybrid"', 'id="faq"']) {
        expect(html).toContain(anchor);
      }
      for (const evt of ['audit-mcp-install', 'audit-prompt-copy', 'footer-mcp-copy']) {
        expect(html).toContain(`data-umami-event="${evt}"`);
      }
      expect(html).not.toContain('/_blob/');
      expect(html).not.toContain('support.js');

      const ldMatch = html.match(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/);
      expect(ldMatch).toBeTruthy();
      const graph = (JSON.parse(ldMatch![1]!) as { '@graph': Array<Record<string, unknown>> })['@graph'];
      const faqNode = graph.find((node) => node['@type'] === 'FAQPage') as
        | { mainEntity: Array<{ name: string; acceptedAnswer: { text: string } }> }
        | undefined;
      expect(faqNode?.mainEntity).toEqual(
        home.faqs.map((item) => ({
          '@type': 'Question',
          name: item.q,
          acceptedAnswer: { '@type': 'Answer', text: item.a },
        })),
      );
    }
  });
});
