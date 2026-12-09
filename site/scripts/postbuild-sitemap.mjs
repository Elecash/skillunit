import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const distDir = path.resolve(__dirname, '..', 'dist');
const generated = path.join(distDir, 'sitemap-0.xml');
const target = path.join(distDir, 'sitemap.xml');

if (!fs.existsSync(generated)) {
  throw new Error(`Expected @astrojs/sitemap output at ${generated}`);
}

fs.copyFileSync(generated, target);
console.log('Copied dist/sitemap-0.xml -> dist/sitemap.xml');
