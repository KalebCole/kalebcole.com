import assert from 'node:assert/strict';
import { join } from 'node:path';
import { readSitemapLastmods } from '../../../src/lib/sitemap-lastmod.mjs';
import { collect, dist, site, text } from './helpers.mjs';

// Sitemap and robots.txt.
export const check = collect('crawlers', async ({ expectedRoutes }) => {
  const sitemapIndex = text(join(dist, 'sitemap-index.xml'));
  const sitemap = text(join(dist, 'sitemap-0.xml'));
  assert.match(sitemapIndex, /<sitemapindex\b[\s\S]*?<loc>https:\/\/kalebcole\.com\/sitemap-0\.xml<\/loc>/, 'sitemap index must reference the canonical sitemap');
  assert.match(sitemap, /<urlset\b/, 'sitemap must contain a URL set');
  assert.ok(!sitemap.includes(`<loc>${site}/404`), 'sitemap must not include the 404 page');
  const robots = text(join(dist, 'robots.txt'));
  assert.match(robots, /^User-agent: \*$/m, 'robots.txt must address all crawlers');
  assert.doesNotMatch(robots, /^Disallow: \S/m, 'robots.txt must not block any path');
  assert.match(robots, new RegExp(`^Sitemap: ${site}/sitemap-index\\.xml$`, 'm'), 'robots.txt must point to the sitemap index');
  const lastmods = readSitemapLastmods();
  const urls = [...sitemap.matchAll(/<url>([\s\S]*?)<\/url>/g)];
  for (const [, entry] of urls) {
    const loc = entry.match(/<loc>([^<]+)<\/loc>/)?.[1];
    const route = new URL(loc).pathname;
    assert.ok(lastmods.has(route), `unexpected sitemap route: ${loc}`);
    const dates = [...entry.matchAll(/<lastmod>([^<]*)<\/lastmod>/g)].map((match) => match[1]);
    assert.deepEqual(dates, [`${lastmods.get(route)}T00:00:00.000Z`], `${route} must have one matching lastmod`);
  }
  assert.equal(urls.length, lastmods.size, 'sitemap must include every dated route exactly once');
  for (const route of new Set([...lastmods.keys(), ...expectedRoutes.filter((route) => route !== '/404')])) {
    assert.ok(sitemap.includes(`<loc>${site}${route}</loc>`), `sitemap must include ${route}`);
  }
});
