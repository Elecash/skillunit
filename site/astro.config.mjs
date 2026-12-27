import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import sitemap from '@astrojs/sitemap';
import starlightBlog from 'starlight-blog';

const BLOG_ARCHIVE = /^\/blog\/(?:(tags|authors)\/[^/]+|(\d+))\/?$/;

const umamiId = process.env.PUBLIC_UMAMI_WEBSITE_ID || 'f9544494-20ba-4929-93c3-6555b8e5b047';
const umamiSrc = process.env.PUBLIC_UMAMI_SCRIPT_URL || 'https://cloud.umami.is/script.js';

const analyticsHead = umamiId
  ? [
      {
        tag: 'script',
        attrs: {
          defer: true,
          src: umamiSrc,
          'data-website-id': umamiId,
        },
      },
    ]
  : [];

export default defineConfig({
  site: 'https://skillunit.dev',
  trailingSlash: 'always',
  redirects: {
    '/docs/proof/': '/docs/targets/',
    '/docs/questions/': '/docs/migration/',
    '/docs/style-guide/': '/docs/units/',
  },
  integrations: [
    starlight({
      title: 'SkillUnit',
      disable404Route: true,
      plugins: [
        starlightBlog({
          title: 'Blog',
          navigation: 'none',
          metrics: { readingTime: true },
          authors: {
            elecash: {
              name: 'Raúl Jiménez',
              title: 'Creator of SkillUnit',
              url: 'https://github.com/Elecash',
            },
          },
        }),
      ],
      description:
        'Audit AGENTS.md, SKILL.md and CLAUDE.md with a local MCP server. Use tests to sync facts and generate API references from your code.',
      favicon: '/favicon.svg',
      logo: {
        src: './public/favicon.svg',
        alt: 'SkillUnit',
      },
      editLink: {
        baseUrl: 'https://github.com/Elecash/skillunit/edit/main/',
      },
      social: [
        {
          icon: 'github',
          label: 'GitHub',
          href: 'https://github.com/Elecash/skillunit',
        },
      ],
      customCss: [
        '@fontsource/inter/400.css',
        '@fontsource/inter/500.css',
        '@fontsource/inter/600.css',
        '@fontsource/jetbrains-mono/400.css',
        '@fontsource/jetbrains-mono/500.css',
        '@fontsource/jetbrains-mono/700.css',
        './src/styles/starlight-theme.css',
      ],
      components: {
        SiteTitle: './src/components/SiteTitle.astro',
        PageSidebar: './src/components/PageSidebar.astro',
        ThemeProvider: './src/components/ThemeProvider.astro',
        ThemeSelect: './src/components/EmptyThemeSelect.astro',
      },
      head: [
        {
          tag: 'meta',
          attrs: { name: 'theme-color', content: '#0A0D0B' },
        },
        {
          tag: 'meta',
          attrs: { name: 'msvalidate.01', content: '6A2E61D8129B17D13295FA0E16340E41' },
        },
        {
          tag: 'link',
          attrs: { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
        },
        {
          tag: 'link',
          attrs: {
            rel: 'alternate',
            type: 'text/plain',
            href: '/llms.txt',
            title: 'LLM summary for SkillUnit',
          },
        },
        {
          tag: 'meta',
          attrs: { property: 'og:image', content: 'https://skillunit.dev/og-card.png' },
        },
        {
          tag: 'meta',
          attrs: { property: 'og:image:secure_url', content: 'https://skillunit.dev/og-card.png' },
        },
        {
          tag: 'meta',
          attrs: { property: 'og:image:type', content: 'image/png' },
        },
        {
          tag: 'meta',
          attrs: { property: 'og:image:width', content: '1200' },
        },
        {
          tag: 'meta',
          attrs: { property: 'og:image:height', content: '630' },
        },
        {
          tag: 'meta',
          attrs: {
            property: 'og:image:alt',
            content: 'SkillUnit: keep AI instructions in sync with your code.',
          },
        },
        {
          tag: 'meta',
          attrs: { name: 'twitter:card', content: 'summary_large_image' },
        },
        {
          tag: 'meta',
          attrs: { name: 'twitter:site', content: '@elecash' },
        },
        {
          tag: 'meta',
          attrs: { name: 'twitter:creator', content: '@elecash' },
        },
        {
          tag: 'meta',
          attrs: { name: 'twitter:image', content: 'https://skillunit.dev/og-card.png' },
        },
        {
          tag: 'meta',
          attrs: {
            name: 'twitter:image:alt',
            content: 'SkillUnit: keep AI instructions in sync with your code.',
          },
        },
        ...analyticsHead,
      ],
      expressiveCode: {
        themes: ['github-dark-default'],
        styleOverrides: {
          borderRadius: '10px',
          borderColor: '#26312A',
          codeBackground: '#101713',
          codeFontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace",
          frames: {
            editorBackground: '#101713',
            terminalBackground: '#101713',
            editorTabBarBackground: '#0D120F',
            terminalTitlebarBackground: '#0D120F',
            editorActiveTabBackground: '#101713',
            editorActiveTabIndicatorTopColor: '#4ADE80',
            frameBoxShadowCssValue: 'none',
          },
        },
      },
      sidebar: [
        {
          label: 'Getting Started',
          items: [
            { label: 'Quick Start', slug: 'docs' },
            { label: 'Verify & Sync (target)', slug: 'docs/targets' },
            { label: 'Generate & Hybrid (setup)', slug: 'docs/generate' },
            { label: 'Units & Authoring', slug: 'docs/units' },
            { label: 'Example: tinyfetch', slug: 'docs/example' },
            { label: 'Migrating from 0.7', slug: 'docs/migration' },
          ],
        },
        {
          label: 'Test Runners',
          items: [
            { label: 'Vitest', slug: 'docs/runners/vitest' },
            { label: 'Jest', slug: 'docs/runners/jest' },
            { label: 'node:test', slug: 'docs/runners/node-test' },
            { label: 'Bun Test', slug: 'docs/runners/bun' },
            { label: 'Mocha', slug: 'docs/runners/mocha' },
            { label: 'Jasmine', slug: 'docs/runners/jasmine' },
            { label: 'Playwright Test', slug: 'docs/runners/playwright' },
            { label: 'Cypress', slug: 'docs/runners/cypress' },
          ],
        },
        {
          label: 'Reference',
          items: [
            { label: 'Benchmarks', slug: 'benchmarks' },
            { label: 'Configuration', slug: 'docs/configuration' },
            { label: 'CLI & Test Runners', slug: 'docs/cli' },
            { label: 'CI & GitHub Actions', slug: 'docs/ci' },
          ],
        },
      ],
    }),
    sitemap({
      filter: (page) => !BLOG_ARCHIVE.test(new URL(page).pathname),
    }),
  ],
});
