import { copyFileSync, existsSync, mkdirSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));
const srcHtml = resolve(__dirname, '../../../apps/audit-ui/dist/audit-app.html');
const destDir = resolve(__dirname, '../dist/assets');
const destHtml = resolve(destDir, 'audit-app.html');

if (!existsSync(srcHtml)) {
  throw new Error(
    `Missing bundled MCP App HTML at ${srcHtml}. Run "npm --prefix apps/audit-ui run build" first.`,
  );
}

mkdirSync(destDir, { recursive: true });
copyFileSync(srcHtml, destHtml);
console.error(`Copied bundled MCP App HTML -> ${destHtml}`);
