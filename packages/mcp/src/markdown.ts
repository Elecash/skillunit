// Single facade for the internal workspace package `@skillunit/markdown`.
// During `npm run build`, `tools/inline-markdown.mjs` copies `packages/markdown/dist` into `dist/_markdown/`
// and rewrites `dist/markdown.{js,d.ts}` to import from `./_markdown/index.js` so published tarballs stay self-contained.
export * from '@skillunit/markdown';
