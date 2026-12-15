// @ts-check
import { defineConfig } from 'astro/config';
import sitemap from '@astrojs/sitemap';
import tailwindcss from '@tailwindcss/vite';
import { resolveFeedMode } from './src/data/feed-mode.ts';

/**
 * Says once, as the dev server or a build starts, whether the home page's feed
 * data is live or the snapshot, and stops there if the FEEDS setting is not
 * allowed (see src/data/feed-mode.ts).
 *
 * @type {import('astro').AstroIntegration}
 */
const feedMode = {
  name: 'feed-mode',
  hooks: {
    'astro:config:setup': ({ command, logger }) => {
      if (command === 'preview') return;
      const { mode, reason } = resolveFeedMode(process.env);
      logger.info(
        mode === 'live'
          ? `Reading the live feeds (${reason}).`
          : `Reading the feed snapshot in src/data/snapshots/ (${reason}). Not for deploying; FEEDS=live reads the live feeds.`,
      );
    },
  },
};

export default defineConfig({
  site: 'https://www.christcentraleastbay.com',
  // Cloudflare already serves pages at their trailing-slash URL and 307s the
  // bare path; emitting trailing slashes keeps internal links redirect-free
  // and matches the canonical URLs.
  trailingSlash: 'always',
  compressHTML: true,
  integrations: [
    feedMode,
    sitemap({
      filter: (page) => !page.endsWith('/404/'),
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
});
