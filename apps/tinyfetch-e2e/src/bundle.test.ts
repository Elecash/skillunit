/**
 * `skillunit/unit` in a bundle for a browser. The writer of the records is for Node, and the
 * helper loads it only when it writes one, so a bundler must leave that import alone. webpack is
 * the bundler of Cypress, and Vite the one of its component tests: each reads a comment of its own.
 */
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterAll, describe, expect, it } from 'vitest';
import { build } from 'vite';
import webpack from 'webpack';
import { CLI } from './app.js';

const ENTRY = resolve(CLI, '..', 'unit', 'index.js');

const roots: string[] = [];
afterAll(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })));
const folder = () => {
  const root = mkdtempSync(join(tmpdir(), 'skillunit-bundle-'));
  roots.push(root);
  return root;
};

/** The JavaScript of a folder, at any depth. */
const scripts = (dir: string) =>
  readdirSync(dir, { recursive: true, encoding: 'utf8' })
    .filter((f) => /\.m?js$/.test(f))
    .map((f) => readFileSync(join(dir, f), 'utf8'));

/** What the bundle of `skillunit/unit` must be: one file, with the helper, and none of Node's modules or the writer. */
function check(files: string[]) {
  expect(files).toHaveLength(1);
  expect(files[0]).toContain('the test did not finish');
  expect(files[0]).not.toMatch(/node:(?:fs|path|child_process|os|url)/);
  expect(files[0]).not.toContain('mkdirSync');
}

describe('skillunit/unit in a bundle for a browser', () => {
  it('webpack leaves the Node writer out, and has no error', async () => {
    const path = folder();
    const stats = await new Promise<webpack.Stats>((done, fail) => {
      webpack({ mode: 'production', devtool: false, target: 'web', entry: ENTRY, output: { path, library: { name: 'skillunit', type: 'var' } } }, (error, result) => (error ? fail(error) : done(result!)));
    });
    expect(stats.compilation.errors.map((e) => e.message)).toEqual([]);
    check(scripts(path));
  });

  it('Vite leaves the Node writer out, and has no error', async () => {
    const outDir = folder();
    await build({ configFile: false, logLevel: 'silent', root: folder(), build: { outDir, minify: false, lib: { entry: ENTRY, formats: ['es'], fileName: 'unit' } } });
    check(scripts(outDir));
  });
});
