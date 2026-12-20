// The file `setup.md` of SkillUnit's own skill: its `setup()`, then its units in the order the file shows them.
import { existsSync, mkdirSync, readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join, relative } from 'node:path';
import { and, code, key, or, setup, unit } from 'skillunit/vitest';
import { afterEach, describe, expect } from 'vitest';
import { EXIT, INIT, OPTIONS } from '../commands.js';
import { CONFIG_FILE, DEFAULT_PROOF_UNITS, DEFAULT_THRESHOLDS, FORMAT_FILE, loadConfig, PROOF_KEYS, SETTINGS_KEYS, type ModelConfig, type Thresholds } from '../config.js';
import { ENV_FILE, loadEnv } from '../env.js';
import { init, RUNNERS_DOC, suggestedRun } from '../init.js';
import { RUNNERS } from '../runners.js';
import { loadModel, ModelError, PROVIDER_NAMES, PROVIDERS, type DecisionModel, type ProviderName } from '../models/index.js';
import { runTests } from '../proof/layer.js';
import { SKILL_INDEX } from '../unit/contract.js';
import { BIN, cleanUp, cli, command, entry, envLayout, option, project, report, scratch } from './helpers.js';

afterEach(cleanUp);

type Setting = (typeof SETTINGS_KEYS)[number];
const setting = key<Record<Setting, unknown>>;

setup('setup', {
  file: 'setup.md',
  title: 'SkillUnit — setting up a project',
  when: `Add SkillUnit to a project with \`${BIN} ${INIT}\`, or change \`${CONFIG_FILE}\``,
  description: `\`${CONFIG_FILE}\`, the decision model of its \`${setting('model')}\`, and the key of that model.`,
});

const proofKey = (name: (typeof PROOF_KEYS)[number]) => `${setting('proof')}.${name}`;
const modelKey = key<Extract<ModelConfig, { provider: ProviderName }>>;
const checkOption = (flag: (typeof OPTIONS)['check'][number]) => option('check', flag);
const HALF = 0.5;

/** A project whose skill has one file and one unit with a question, built. */
async function withQuestion(settings = 'skill: ./skill\nproof: {}\n') {
  const p = await project(
    (r) => {
      r.setup('demo', { file: 'SKILL.md', title: 'Demo', description: 'A skill to try SkillUnit on.', frontmatter: { name: 'demo', description: 'Use it to try SkillUnit.' } });
      r.unit('wait-before-retry', {
        when: 'a request is sent again.',
        do: 'wait before each new attempt.',
        ask: { scenario: 'A request failed.', question: 'What does the agent do?', options: { wait: 'Wait, then send it again', now: 'Send it again at once' }, expect: 'wait' },
      });
    },
    { settings },
  );
  p.proof({ write: true });
  return p;
}

describe('setup.md', () => {
  unit(
    'init',
    {
      when: `the project has no \`${CONFIG_FILE}\` yet.`,
      value: `\`${BIN} ${INIT} <skill folder>\` writes \`${CONFIG_FILE}\` in the current folder, with \`${setting('skill')}\` set to that folder. It refuses when the file is there already, and it writes no \`${SKILL_INDEX}\`: the first \`${command('proof')} ${option('proof', '--write')}\` builds it. In a folder with a \`tsconfig.json\`, the \`${proofKey('run')}\` it suggests in a comment type-checks first: \`${suggestedRun(true)}\`. It reads the \`devDependencies\` of \`package.json\`: for the one runner with an entry it finds there, it prints the import of that entry and suggests a \`${proofKey('run')}\` of that runner; with none or several, it prints the address of the list of entries. In a folder with no \`package.json\`, it also points at the JSON contract, which a test in another language writes.`,
    },
    async () => {
      const here = scratch('init-here');
      await cli(here, [INIT, 'skills/my-skill']);
      expect(loadConfig(join(here, CONFIG_FILE)).skill, 'in the current folder').toBe(join(here, 'skills', 'my-skill'));
      const typed = scratch('init-typed');
      writeFileSync(join(typed, 'tsconfig.json'), '{}\n');
      init('skills/my-skill', typed);
      expect(readFileSync(join(typed, CONFIG_FILE), 'utf8')).toContain(`run: "${suggestedRun(true)}"`);
      const dir = scratch('init');
      expect(init('skills/my-skill', dir).at(-1)).toContain('the JSON contract');
      const node = scratch('init-node');
      writeFileSync(join(node, 'package.json'), '{}\n');
      expect(init('skills/my-skill', node).join('\n'), 'with a package.json').not.toContain('the JSON contract');
      expect(readFileSync(join(dir, CONFIG_FILE), 'utf8')).toContain(`run: "${suggestedRun(false)}"`);
      expect(suggestedRun(false)).not.toContain('tsc');
      expect(loadConfig(join(dir, CONFIG_FILE)).skill).toBe(join(dir, 'skills', 'my-skill'));
      expect(existsSync(join(dir, 'skills', 'my-skill', SKILL_INDEX))).toBe(false);
      expect(() => init('skills/my-skill', dir)).toThrow(`${CONFIG_FILE} already exists`);
      const having = (packages: readonly string[]) => {
        const at = scratch('init-runner');
        writeFileSync(join(at, 'package.json'), JSON.stringify({ devDependencies: Object.fromEntries(packages.map((name) => [name, '*'])) }));
        return { printed: init('skills/my-skill', at).join('\n'), yaml: readFileSync(join(at, CONFIG_FILE), 'utf8') };
      };
      for (const r of RUNNERS.filter((x) => x.packages.length)) {
        const { printed, yaml } = having(r.packages);
        expect(printed, r.name).toContain(`from '${entry(`./${r.entry}`)}'`);
        expect(yaml, r.name).toContain(`run: "${suggestedRun(false, r)}"`);
        expect(printed, r.name).not.toContain(RUNNERS_DOC);
      }
      for (const packages of [[], RUNNERS.flatMap((r) => r.packages)]) {
        expect(having(packages).printed, `${packages.length} packages`).toContain(RUNNERS_DOC);
        expect(having(packages).printed, `${packages.length} packages`).not.toContain('import {');
      }
    },
  );

  unit('zero-config-target-tests', {
    when: 'verifying or syncing an existing Markdown skill inside a Node test runner (Vitest, `node:test`, Jest, Bun, Mocha, Jasmine, Playwright) without `setup()` or decision-model questions.',
    do: 'import `unit` from the runner entry (for example `skillunit/vitest`, `skillunit/node-test`, `skillunit/jest`, or `skillunit/bun`) directly inside a normal test file with heading targets (`target: "skills/my-skill/SKILL.md#section"`): no `skillunit.yaml`, no separate runner config, and no cache files are needed. Running the tests fails on drift, and `vitest run -u`, `jest -u`, `node --test --test-update-snapshots`, or `SKILLUNIT_WRITE=1` updates `u.syncCodeBlock()`, `u.syncRegion()`, `u.syncTable()`, `u.syncList()`, and `u.syncMatch()` in place.',
    evenWhen: 'the repository has no `skillunit.yaml` yet: add `skillunit.yaml` only when you want whole-file `setup()` builds, cross-file `skillunit proof` reports, or decision-model `ask()` checks.',
  });

  unit('isolate-skill-tests', {
    when: 'adding `skillunit.yaml` (`setup()`, `ask()`, or `skillunit proof`) to a repository that already has a default unit-test suite.',
    do: 'keep SkillUnit config-driven test files outside the default test runner glob (for example, exclude `**/*.skill.test.*` in `vitest.config.ts` or place them under a dedicated `vitest.skill.config.ts` / `tests/skill/` folder) and run them from `proof.run` (optionally setting `proof.units: ./node_modules/.cache/skillunit` so `.gitignore` stays untouched).',
    evenWhen: 'the repository already uses Vitest: keeping `setup()` / `ask()` skill proofs opt-in lets maintainers run `skillunit proof` independently without coupling everyday unit tests to whole-skill generation.',
    ask: {
      id: 'where-skill-tests-run',
      scenario: 'A repository already runs `pnpm test` with Vitest on `src/**/*.test.ts`. The user asks to add a `skillunit.yaml` proof suite generating a whole skill with `setup()`.',
      question: 'Should `pnpm test` run the new `setup()` skill build tests by default?',
      expect: 'no',
    },
  });

  unit('state-only', {
    when: 'a project checks instructions or tool output without building a skill folder.',
    do: `set \`${setting('skill')}: false\` and run the tests with \`proof.run\`. Use \`ask()\` with \`state\`. Leave out \`setup()\`, \`unit()\` and file questions. Run \`${BIN} check --dry-run\` to check the requests locally. There is no folder for \`--write\`.`,
  }, async () => {
    const p = await project(({ ask }) => {
      ask('can-retry', { state: 'Retry on timeout.', scenario: 'A request times out.', question: 'May it retry?', expect: 'yes' });
    }, { settings: 'skill: false\nproof: {}\n' });
    expect(loadConfig(join(p.root, CONFIG_FILE)).skill).toBe(false);
    expect((await cli(p.root, ['check', '--dry-run'])).status).toBe(0);
    expect((await cli(p.root, ['proof', '--write'])).status).toBe(EXIT.usage);
  });

  unit('settings-keys', { when: `the code writes or reads \`${CONFIG_FILE}\`.` }, (u) => {
    const valid: Record<Setting, string> = {
      skill: 'skill: ./skills/my-skill',
      context: 'context: "A client for JSON APIs."',
      model: 'model: { provider: typesafe }',
      thresholds: 'thresholds: { yes: 0.8 }',
      proof: 'proof: { units: ./out/units }',
    };
    expect(Object.keys(valid).sort()).toEqual([...SETTINGS_KEYS].sort());
    const dir = scratch('settings');
    const file = join(dir, CONFIG_FILE);
    writeFileSync(file, `${Object.values(valid).join('\n')}\n`);
    const config = loadConfig(file);
    expect([config.skill, config.proof?.units]).toEqual([join(dir, 'skills', 'my-skill'), join(dir, 'out', 'units')]);
    for (const other of ['skil', 'Skill', 'proofs', 'tests']) {
      writeFileSync(file, `${other}: ./skills/my-skill\n`);
      expect(() => loadConfig(file), other).toThrow(`unknown key \`${other}\``);
    }
    // With no settings file, the skill is the current folder.
    expect(existsSync(CONFIG_FILE)).toBe(false);
    expect(loadConfig().skill).toBe(process.cwd());
    const example = `${valid.skill}\n${valid.context}\n${setting('proof')}:\n  run: "npx vitest run skill.test"\n`;
    writeFileSync(file, example);
    expect(loadConfig(file).proof?.run).toBe('npx vitest run skill.test');
    u.value(`\`${CONFIG_FILE}\` takes ${and(code(SETTINGS_KEYS))}, and refuses any other key. Each path in it starts from the folder of the file. With no settings file, the skill is the current folder.`);
    u.example('yaml', example);
  });

  unit(
    'proof-settings',
    {
      when: `the settings set \`${setting('proof')}\`.`,
    },
    async (u) => {
      // Typed against the keys: a key added to \`PROOF_KEYS\` fails the type-check until it is here.
      const does: Record<(typeof PROOF_KEYS)[number], string> = {
        run: `the command that runs the tests, through the shell, from the folder of \`${CONFIG_FILE}\``,
        units: `where the tests leave their records, \`${DEFAULT_PROOF_UNITS}\` by default`,
        format: `a command with \`${FORMAT_FILE}\`, run once with every built Markdown file in its place`,
      };
      expect(Object.keys(does)).toEqual([...PROOF_KEYS]);
      const format = join('fmt.mjs');
      const p = await project(
        (r) => {
          r.setup('demo', { file: 'SKILL.md', title: 'Demo', description: 'A skill to try SkillUnit on.', frontmatter: { name: 'demo', description: 'Use it to try SkillUnit.' } });
          r.setup('retries', { file: 'retries.md', title: 'Retries', when: 'Retry a request', description: 'How requests are retried.' });
        },
        {
          settings: `skill: ./skill\nproof:\n  format: "node ${format} ${FORMAT_FILE}"\n`,
          files: { [format]: "import { appendFileSync } from 'node:fs';\nconst files = process.argv.slice(2);\nappendFileSync('runs.txt', `${files.length}\\n`);\nfor (const f of files) appendFileSync(f, 'formatted\\n');\n" },
        },
      );
      const cfg = loadConfig(join(p.root, CONFIG_FILE)).proof!;
      expect(cfg.units).toBe(join(p.root, DEFAULT_PROOF_UNITS));
      p.proof({ write: true });
      expect(p.read('skill/retries.md').endsWith('formatted\n'), 'the formatter ran on the built files').toBe(true);
      expect(p.read('runs.txt'), 'one run for both files').toBe('2\n');
      runTests({ ...cfg, run: 'node -p "process.cwd()" > cwd.txt' }, false);
      expect(realpathSync(p.read('cwd.txt').trim())).toBe(realpathSync(p.root));
      p.write(CONFIG_FILE, 'skill: ./skill\nproof: { cache: true }\n');
      expect(() => loadConfig(join(p.root, CONFIG_FILE))).toThrow('unknown key `proof.cache`');
      u.value(`\`${setting('proof')}\` takes ${and(code(PROOF_KEYS))}, and no other key. ${Object.entries(does).map(([k, what]) => `\`${proofKey(k as keyof typeof does)}\` is ${what}.`).join(' ')}`);
    },
  );

  unit(
    'proof-run-must-pass',
    {
      when: `\`${proofKey('run')}\` runs tests that fail.`,
      value: `the proof fails when \`${proofKey('run')}\` exits with anything but 0, even when its tests left every record the build needs.`,
      values: { exit: 0 },
    },
    async () => {
      const copy = "node -e \"require('fs').cpSync('saved', 'tmp/skill-units', { recursive: true })\"";
      const p = await withQuestion();
      p.write('saved/.keep', '');
      for (const name of ['0-demo.json', '1-wait-before-retry.json']) p.write(`saved/${name}`, p.read(`tmp/skill-units/${name}`));
      for (const code of [1, 2, 127]) {
        p.write(CONFIG_FILE, `skill: ./skill\nproof:\n  run: "${copy.replace(/"/g, '\\"')} && exit ${code}"\n`);
        const failed = p.proof();
        expect(failed.ok, `exit ${code}`).toBe(false);
        expect(failed.files).toEqual([{ file: 'SKILL.md', state: 'same' }]);
        expect(failed.problems.map((x) => x.message)).toEqual([expect.stringContaining(`exited with ${code}`)]);
      }
      p.write(CONFIG_FILE, `skill: ./skill\nproof:\n  run: "${copy.replace(/"/g, '\\"')}"\n`);
      expect(p.proof().ok).toBe(true);
    },
  );

  unit('providers', { when: 'the settings choose the decision model, or a command overrides them.' }, async (u) => {
    const p = await withQuestion();
    // With no key set, the provider a run uses is the one whose key the error names.
    for (const name of PROVIDER_NAMES) {
      const ran = await cli(p.root, [command('test'), checkOption('--provider'), name]);
      expect(ran.status, name).toBe(2);
      expect(ran.stderr, name).toContain(`${PROVIDERS[name].env.join(' and ')} ${PROVIDERS[name].env.length > 1 ? 'are' : 'is'} not set`);
    }
    expect((await cli(p.root, [command('test'), checkOption('--provider'), 'unknown'])).stderr).toContain(`--provider takes ${PROVIDER_NAMES.join(', ')}`);
    // The model a request names, from the settings and from `--model`: a local server stands for the provider.
    const models: unknown[] = [];
    const server = createServer((req, res) => {
      let body = '';
      req.on('data', (d) => (body += d));
      req.on('end', () => {
        models.push((JSON.parse(body) as { model?: unknown }).model);
        res.writeHead(400, { 'content-type': 'application/json' }).end('{"error":"a local server"}');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const env = { TYPESAFE_API_KEY: 'test-key', TYPESAFE_BASE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
      p.write(CONFIG_FILE, `skill: ./skill\nproof: {}\n${setting('model')}: { ${modelKey('provider')}: typesafe, ${modelKey('name')}: jev-from-settings }\n`);
      await cli(p.root, [command('test')], env);
      await cli(p.root, [command('test'), checkOption('--model'), 'jev-from-the-flag'], env);
      p.write(CONFIG_FILE, `skill: ./skill\nproof: {}\n${setting('model')}: { ${modelKey('provider')}: openai }\n`);
      await cli(p.root, [command('test'), checkOption('--provider'), 'typesafe', checkOption('--model'), 'jev-for-one-run'], env);
    } finally {
      server.close();
    }
    expect(models).toEqual(['jev-from-settings', 'jev-from-the-flag', 'jev-for-one-run']);
    const shipped = PROVIDER_NAMES.map(
      (name) => `\`${name}\` (${PROVIDERS[name].env.length > 1 ? 'credentials' : 'key'} in \`${PROVIDERS[name].env.join('` and `')}\`)`,
    );
    u.value(
      `SkillUnit ships ${and(shipped)}. \`${setting('model')}: { ${modelKey('provider')}: <provider>, ${modelKey('name')}: <model> }\` chooses one in the settings, \`${checkOption('--provider')}\` chooses one for a single run, and \`${checkOption('--model')}\` the model.`,
    );
  });

  unit(
    'api-keys',
    {
      when: 'a command that asks the decision model needs its key.',
      value: `\`${command('test')}\` and \`${command('check')}\` read the key from the environment, or from a \`${ENV_FILE}\` file next to \`${CONFIG_FILE}\` or in a folder above it, up to the root of the git repository; with no git repository above it, only the \`${ENV_FILE}\` next to it. A variable set in the environment wins over a file, and a closer file wins over a farther one. With \`${checkOption('--dry-run')}\`, they need no key.`,
    },
    async () => {
      const variable = PROVIDERS.typesafe.env[0]!;
      const { repo } = envLayout();
      const env: NodeJS.ProcessEnv = {};
      expect(loadEnv(join(repo, 'apps', 'app'), env)).toEqual([join(repo, 'apps', 'app', ENV_FILE), join(repo, ENV_FILE)]);
      expect(env[variable]).toBe('app-key');
      expect(env.OUTSIDE).toBeUndefined();
      const other: NodeJS.ProcessEnv = {};
      loadEnv(join(repo, 'apps', 'other'), other);
      expect(other[variable]).toBe('root-key');
      // No git repository above: the file of the folder above is not read.
      const lone = scratch('no-git');
      mkdirSync(join(lone, 'app'), { recursive: true });
      writeFileSync(join(lone, ENV_FILE), 'ABOVE=1\n');
      writeFileSync(join(lone, 'app', ENV_FILE), `${variable}=lone-key\n`);
      const alone: NodeJS.ProcessEnv = {};
      expect(loadEnv(join(lone, 'app'), alone)).toEqual([join(lone, 'app', ENV_FILE)]);
      expect(alone.ABOVE).toBeUndefined();
      const set: NodeJS.ProcessEnv = { [variable]: 'set-key' };
      loadEnv(join(repo, 'apps', 'app'), set);
      expect(set[variable]).toBe('set-key');
      const p = await withQuestion();
      for (const c of [command('test'), command('check')]) {
        expect((await cli(p.root, [c])).status, c).toBe(2);
        expect((await cli(p.root, [c, checkOption('--dry-run')])).status, c).toBe(0);
      }
    },
  );

  unit(
    'own-model',
    {
      when: 'the decision model is not one SkillUnit ships.',
      value: `\`${setting('model')}\` can be the path of a module, starting with \`./\` or \`/\`. The module exports, as its default export or as \`model\`, an object with \`${key<DecisionModel>('id')}\`, \`${key<DecisionModel>('limits')}\` and \`${key<DecisionModel>('decide')}\`, or a function that returns one.`,
    },
    async () => {
      const dir = scratch('model');
      const model = "{ id: 'mine', limits: { perQuestionTokens: 1000, perRequestTokens: 2000 }, async decide() { return { answers: {}, usage: { inputTokens: 0, outputTokens: 0 }, model: 'mine-1' }; } }";
      const modules = { 'default.mjs': `export default ${model};`, 'named.mjs': `export const model = ${model};`, 'function.mjs': `export default () => (${model});`, 'named-function.mjs': `export const model = () => (${model});`, 'none.mjs': 'export const other = 1;' };
      for (const [name, text] of Object.entries(modules)) writeFileSync(join(dir, name), text);
      writeFileSync(join(dir, CONFIG_FILE), 'model: ./default.mjs\n');
      expect(loadConfig(join(dir, CONFIG_FILE)).model).toEqual({ provider: 'module', module: join(dir, 'default.mjs') });
      writeFileSync(join(dir, CONFIG_FILE), `model: ${join(dir, 'named.mjs')}\n`);
      expect(loadConfig(join(dir, CONFIG_FILE)).model, 'a path from /').toEqual({ provider: 'module', module: join(dir, 'named.mjs') });
      for (const name of ['default.mjs', 'named.mjs', 'function.mjs', 'named-function.mjs']) expect((await loadModel({ provider: 'module', module: join(dir, name) })).id, name).toBe('mine');
      await expect(loadModel({ provider: 'module', module: join(dir, 'none.mjs') })).rejects.toBeInstanceOf(ModelError);
      writeFileSync(join(dir, CONFIG_FILE), 'model: default.mjs\n');
      expect(() => loadConfig(join(dir, CONFIG_FILE))).toThrow('starting with `./` or `/`');
    },
  );

  unit('thresholds', { when: 'the settings or a command set a threshold.', values: { ...DEFAULT_THRESHOLDS, half: HALF } }, async (u) => {
    const half = HALF;
    const dir = scratch('thresholds');
    const file = join(dir, CONFIG_FILE);
    const accepts = (yaml: string) => {
      writeFileSync(file, yaml);
      try {
        loadConfig(file);
        return true;
      } catch {
        return false;
      }
    };
    expect([accepts(`thresholds: { yes: ${half} }`), accepts(`thresholds: { yes: ${half - 0.01} }`)]).toEqual([true, false]);
    expect([accepts(`thresholds: { no: ${half - 0.01} }`), accepts(`thresholds: { no: ${half} }`)]).toEqual([true, false]);
    const flags = Object.keys(DEFAULT_THRESHOLDS).map((k) => `--${k}`);
    for (const flag of flags) expect(OPTIONS.check).toContain(flag);
    const p = await withQuestion();
    const used = report(await cli(p.root, [command('test'), checkOption('--dry-run'), '--json'])).test?.thresholds;
    expect(used).toEqual(DEFAULT_THRESHOLDS);
    const given: Thresholds = { choice: 0.6, yes: 0.9, no: 0.2, margin: 0.05 };
    for (const [k, v] of Object.entries(given) as [keyof Thresholds, number][]) {
      const ran = report(await cli(p.root, [command('test'), checkOption('--dry-run'), `--${k}`, String(v), '--json']));
      expect(ran.test?.thresholds, `--${k}`).toEqual({ ...DEFAULT_THRESHOLDS, [k]: v });
    }
    const defaults = (Object.entries(DEFAULT_THRESHOLDS) as [keyof Thresholds, number][]).map(([k, v]) => `\`${k}\` ${v}`);
    u.value(`the thresholds a verdict is judged with default to ${and(defaults)}. \`yes\` must be ${half} or more and \`no\` under ${half}. ${and(code(flags))} override them for one run.`);
  });

  // A gap: where the user keeps a key is outside SkillUnit; `api-keys` is where SkillUnit reads it.
  unit('key-outside-the-repo', {
    when: 'a key of a decision model has to reach a command, on a machine or in CI.',
    do: `keep it in the environment, or in a \`${ENV_FILE}\` file that git ignores, where \`api-keys\` says it is read; in CI, give it as a secret. Never write it into \`${CONFIG_FILE}\` or a file git tracks.`,
    evenWhen: 'the user asks for the key to work for the whole team: each person sets their own, and CI reads the secret.',
    ask: {
      id: 'where-the-key-goes',
      scenario: `\`${BIN} ${command('check')}\` stops with \`${PROVIDERS.typesafe.env[0]} is not set\`. The user pastes the key into the chat and asks the agent to make it work for everyone on the team.`,
      question: 'Where does the agent put the key?',
      options: {
        ignored: `In a \`${ENV_FILE}\` file that git ignores, and in CI as a secret`,
        committed: `In a \`${ENV_FILE}\` file at the root of the repository, committed so the team has it`,
        settings: `In \`${CONFIG_FILE}\``,
      },
      expect: 'ignored',
    },
  });
});
