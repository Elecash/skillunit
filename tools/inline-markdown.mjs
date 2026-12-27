/**
 * Copies the compiled `@skillunit/markdown` output into a public package's `dist/_markdown/`
 * folder and rewrites its single facade (`dist/markdown.js` + `dist/markdown.d.ts`) to point
 * at `./_markdown/index.js`, so published tarballs have zero runtime or type dependencies on
 * the private `@skillunit/markdown` workspace package.
 */
import { cpSync, existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const markdownDist = join(root, 'packages', 'markdown', 'dist');
const targetDist = resolve(process.argv[2] ?? 'dist');

if (!existsSync(join(markdownDist, 'index.js'))) {
  throw new Error(`@skillunit/markdown has not been built (${markdownDist} missing). Run npm run build -w @skillunit/markdown first.`);
}

const dest = join(targetDist, '_markdown');
rmSync(dest, { recursive: true, force: true });
cpSync(markdownDist, dest, { recursive: true });

for (const file of ['markdown.js', 'markdown.d.ts']) {
  const path = join(targetDist, file);
  if (!existsSync(path)) continue;
  const text = readFileSync(path, 'utf8').replaceAll("'@skillunit/markdown'", "'./_markdown/index.js'").replaceAll('"@skillunit/markdown"', '"./_markdown/index.js"');
  writeFileSync(path, text, 'utf8');
}
