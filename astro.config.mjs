import { defineConfig } from 'astro/config';
import tailwindcss from '@tailwindcss/vite';
import vercel from '@astrojs/vercel';
import sitemap from '@astrojs/sitemap';
import { PRODUCTION_ORIGIN } from './src/lib/site-origin.mjs';
import remarkXPost from './src/lib/remark-x-post.mjs';
import { readSitemapLastmods } from './src/lib/sitemap-lastmod.mjs';

const lastmods = readSitemapLastmods();

export default defineConfig({
  site: PRODUCTION_ORIGIN,
  output: 'static',
  build: { client: './', server: '../.astro/server/' },
  adapter: vercel(),
  integrations: [sitemap({
    filter: (page) => !new URL(page).pathname.startsWith('/f/'),
    serialize(item) {
      const lastmod = lastmods.get(new URL(item.url).pathname);
      if (!lastmod) throw new Error(`Missing sitemap lastmod for ${item.url}`);
      return { ...item, lastmod };
    },
  })],
  markdown: {
    remarkPlugins: [remarkXPost],
  },
  vite: {
    plugins: [tailwindcss()],
  },
});
