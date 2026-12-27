import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { DEFAULT_PROOF_UNITS, loadConfig } from './config.js';

const dir = mkdtempSync(join(tmpdir(), 'skillunit-config-'));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

const load = (yaml: string) => {
  const path = join(dir, 'skillunit.yaml');
  writeFileSync(path, yaml);
  return loadConfig(path);
};

describe('skillunit.yaml (1.0 flat settings)', () => {
  it('reads skill, run, units and format with defaults', () => {
    expect(load('skill: .\n')).toMatchObject({
      skill: dir,
      proof: { units: join(dir, DEFAULT_PROOF_UNITS), cwd: dir },
    });
    expect(load('skill: ./skills/demo\nrun: "npx vitest run"\nunits: ./out/units\nformat: "npx prettier --write {file}"\n')).toMatchObject({
      skill: join(dir, 'skills', 'demo'),
      proof: {
        run: 'npx vitest run',
        units: join(dir, 'out', 'units'),
        format: 'npx prettier --write {file}',
        cwd: dir,
      },
    });
  });

  it('gives explicit 1.0 migration errors for removed 0.7 keys', () => {
    expect(() => load('skill: ./skill\nproof:\n  run: "npx vitest run"\n')).toThrow(/`proof` was flattened in SkillUnit 1\.0/);
    expect(() => load('skill: .\nmodel: { provider: typesafe }\n')).toThrow(/`model` was removed in SkillUnit 1\.0/);
    expect(() => load('skill: .\ncontext: "An HTTP client."\n')).toThrow(/`context` was removed in SkillUnit 1\.0/);
    expect(() => load('skill: .\nthresholds: { yes: 0.8 }\n')).toThrow(/`thresholds` was removed in SkillUnit 1\.0/);
    expect(() => load('skill: false\n')).toThrow(/`skill: false` was removed in SkillUnit 1\.0/);
  });

  it('rejects unknown keys and invalid values', () => {
    expect(() => load('skills: ./skill\n')).toThrow(/unknown key `skills` \(allowed: skill, run, units, format\)/);
    expect(() => load('examples:\n  ts: { tsconfig: ./tsconfig.json }\n')).toThrow(/unknown key `examples`/);
    expect(() => load('run: ""\n')).toThrow(/`run` must be a command/);
    expect(() => load('units: ""\n')).toThrow(/`units` must be a folder/);
    expect(() => load('format: "prettier --write"\n')).toThrow(/`format` must be a command containing `\{file\}`/);
  });
});
