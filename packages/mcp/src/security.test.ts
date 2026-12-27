import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createFsRepoReader } from './scan/repo-reader.js';
import { isSensitivePath, resolveScopedRepoPath } from './security.js';
import { startAudit } from './start.js';
import { cleanUp, fixture } from './testing/fixture.js';

const tempDirs: string[] = [];

afterEach(() => {
  cleanUp();
  while (tempDirs.length) rmSync(tempDirs.pop()!, { recursive: true, force: true });
});

describe('isSensitivePath', () => {
  it('allows legitimate source code and documentation files containing token, secret, or credentials keywords', () => {
    for (const allowed of [
      'src/token.ts',
      'src/tokens.ts',
      'src/lexer/tokens.js',
      'packages/design-tokens/index.ts',
      'packages/design-tokens/tokens.css',
      'src/secret-manager.ts',
      'src/auth/credentials.ts',
      'docs/api-tokens.md',
      'skills/auth/references/secrets.md',
      'crates/parser/token.rs',
      'pkg/auth/tokens.go',
      'auth/api_key.py',
    ]) {
      expect(isSensitivePath(allowed), allowed).toBe(false);
    }
  });

  it('continues blocking credential files, private keys, dotfiles, .git, and non-code secret/token files', () => {
    for (const blocked of [
      '.env',
      '.env.local',
      'config/.env.production',
      '.git/config',
      'certs/server.pem',
      'certs/private.key',
      'certs/store.p12',
      'certs/store.pfx',
      'certs/keystore.jks',
      '.ssh/id_rsa',
      '.ssh/id_ed25519.pub',
      '.npmrc',
      '.netrc',
      '.pypirc',
      'credentials',
      'credentials.json',
      'config/secrets.json',
      'config/tokens.yaml',
      'config/api_key.txt',
      'deploy/my-secret',
      'deploy/private_key.dat',
    ]) {
      expect(isSensitivePath(blocked), blocked).toBe(true);
    }
  });

  it('allows resolveScopedRepoPath on legitimate code/doc files with token/secret names', () => {
    const root = mkdtempSync(join(tmpdir(), 'skillunit-sec-'));
    tempDirs.push(root);
    for (const rel of ['packages/design-tokens/index.ts', 'docs/api-tokens.md', 'src/secret-manager.ts']) {
      const abs = join(root, rel);
      mkdirSync(dirname(abs), { recursive: true });
      writeFileSync(abs, '// ok\n', 'utf8');
      expect(resolveScopedRepoPath(root, rel).normalizedRel).toBe(rel);
    }
    writeFileSync(join(root, 'secrets.json'), '{"k":"v"}\n', 'utf8');
    expect(() => resolveScopedRepoPath(root, 'secrets.json')).toThrow(/sensitive credential/);
  });
});

describe('scoped hints isolation', () => {
  it('never leaks hints from excluded or unsampled linked Markdown files', () => {
    const root = fixture({
      'skills/widget/SKILL.md': [
        '# Widget',
        '',
        'See [API](references/api.md) and [Extra](references/extra.md).',
        '',
        '```ts',
        "import { createWidget, missingInSkill } from 'acme-widget';",
        '```',
        '',
      ].join('\n'),
      'skills/widget/references/api.md': [
        '# API',
        '',
        'See [Deep](deep.md).',
        '',
        '```ts',
        "import { missingInApi } from 'acme-widget';",
        '```',
        '',
      ].join('\n'),
      'skills/widget/references/deep.md': [
        '# Deep',
        '',
        '```ts',
        "import { missingInDeep } from 'acme-widget';",
        '```',
        '',
      ].join('\n'),
      'skills/widget/references/extra.md': [
        '# Extra',
        '',
        '```ts',
        "import { missingInExtra } from 'acme-widget';",
        '```',
        '',
      ].join('\n'),
    });

    // Exclude api.md explicitly: hints must never cite api.md or its transitive link deep.md.
    const excluded = startAudit(root, true, 'user', {
      exclude: ['skills/widget/references/api.md', 'skills/widget/references/deep.md'],
    });
    expect(excluded.selection?.files).not.toContain('skills/widget/references/api.md');
    expect(excluded.hints?.items.some((h) => h.doc.startsWith('skills/widget/references/api.md:'))).toBe(false);
    expect(excluded.hints?.items.some((h) => h.doc.startsWith('skills/widget/references/deep.md:'))).toBe(false);
    expect(excluded.hints?.items.some((h) => h.doc.startsWith('skills/widget/SKILL.md:'))).toBe(true);

    // Seeded sample of 1 file: hints must ONLY come from that single sampled file.
    const sampled = startAudit(root, true, 'user', { sample: 1, seed: 'fixed-seed' });
    expect(sampled.selection?.files).toHaveLength(1);
    const chosen = sampled.selection!.files[0]!;
    for (const h of sampled.hints!.items) {
      expect(h.doc.startsWith(`${chosen}:`)).toBe(true);
    }

    // Empty selection (everything excluded): 0 hints.
    const empty = startAudit(root, true, 'user', { exclude: ['skills/**'] });
    expect(empty.selection?.files).toEqual([]);
    expect(empty.hints?.items).toEqual([]);
  });
});

describe('repo-reader sibling prefix containment', () => {
  it('never reads files from a sibling directory sharing the root path prefix', () => {
    const parent = mkdtempSync(join(tmpdir(), 'skillunit-prefix-'));
    tempDirs.push(parent);
    const root = join(parent, 'repo');
    const sibling = join(parent, 'repo-secret');
    mkdirSync(root, { recursive: true });
    mkdirSync(sibling, { recursive: true });
    writeFileSync(join(root, 'index.ts'), 'export const a = 1;\n', 'utf8');
    writeFileSync(join(sibling, 'leak.ts'), 'export const secret = 2;\n', 'utf8');

    const reader = createFsRepoReader(root);
    expect(reader.fileExists('../repo-secret/leak.ts')).toBe(false);
    expect('skippedReason' in reader.readFile('../repo-secret/leak.ts', 1024)).toBe(true);
  });
});
