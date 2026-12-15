import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const __dirname = dirname(fileURLToPath(import.meta.url));
const appRoot = resolve(__dirname, '..');
const distDir = resolve(appRoot, 'dist');
const fontsDir = resolve(appRoot, 'fonts');
const mcpManifestPath = resolve(appRoot, '../../packages/mcp/package.json');
const mcpManifest = JSON.parse(readFileSync(mcpManifestPath, 'utf8'));
const uiAppVersion = mcpManifest.version;
const outPath = resolve(distDir, 'audit-app.html');
mkdirSync(distDir, { recursive: true });

function buildEmbeddedFontsCss() {
  const specs = [
    { family: 'Inter', weight: 400, file: 'inter-latin-400-normal.woff2' },
    { family: 'Inter', weight: 500, file: 'inter-latin-500-normal.woff2' },
    { family: 'Inter', weight: 600, file: 'inter-latin-600-normal.woff2' },
    { family: 'JetBrains Mono', weight: 400, file: 'jetbrains-mono-latin-400-normal.woff2' },
    { family: 'JetBrains Mono', weight: 500, file: 'jetbrains-mono-latin-500-normal.woff2' },
    { family: 'JetBrains Mono', weight: 700, file: 'jetbrains-mono-latin-700-normal.woff2' },
  ];

  const blocks = [];
  for (const spec of specs) {
    const abs = resolve(fontsDir, spec.file);
    if (!existsSync(abs)) {
      throw new Error(`Missing bundled font file: ${abs}`);
    }
    const b64 = readFileSync(abs).toString('base64');
    blocks.push(
      `@font-face{font-family:'${spec.family}';font-style:normal;font-weight:${spec.weight};font-display:swap;src:url('data:font/woff2;base64,${b64}') format('woff2');}`,
    );
  }
  return blocks.join('\n');
}

const jsResult = await esbuild.build({
  entryPoints: [resolve(appRoot, 'src/main.ts')],
  bundle: true,
  format: 'iife',
  target: ['es2022'],
  minify: true,
  write: false,
  platform: 'browser',
  define: {
    __SKILLUNIT_UI_VERSION__: JSON.stringify(uiAppVersion),
  },
});

const bundledJs = jsResult.outputFiles[0]?.text;
if (!bundledJs) {
  throw new Error('esbuild produced no JavaScript output for apps/audit-ui.');
}

const fontsCss = buildEmbeddedFontsCss();
const cssText = readFileSync(resolve(appRoot, 'src/styles.css'), 'utf8');

// Escape closing script/style tags just in case
const safeJs = bundledJs.replace(/<\/script/gi, '<\\/script');
const safeCss = `${fontsCss}\n${cssText}`.replace(/<\/style/gi, '<\\/style');

const html = `<!doctype html>
<html lang="en" data-theme="dark">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1" />
  <meta name="color-scheme" content="dark" />
  <title>SkillUnit Audit</title>
  <style>${safeCss}</style>
</head>
<body>
  <div id="app"></div>
  <script>${safeJs}</script>
</body>
</html>
`;

writeFileSync(outPath, html, 'utf8');
console.log(
  `Built self-contained MCP App HTML v${uiAppVersion} (${(Buffer.byteLength(html, 'utf8') / 1024).toFixed(1)} KB, offline fonts embedded) -> ${outPath}`,
);
