import { globSync, readFileSync } from 'node:fs';
import { join, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseFrontmatter } from '@astrojs/markdown-remark';

const privacyApproved = '2026-11-06';
const utcDay = (date) => new Date(date).toISOString().slice(0, 10);

function collectionDates(directory) {
  return globSync('**/*.md', { cwd: directory }).map((file) => {
    const { frontmatter } = parseFrontmatter(readFileSync(join(directory, file), 'utf8'));
    const slug = frontmatter.slug ?? file.split(sep).join('/').replace(/\.md$/, '');
    return [slug, utcDay(frontmatter.updated ?? frontmatter.date)];
  });
}

export function readSitemapLastmods(source = fileURLToPath(new URL('../', import.meta.url))) {
  const posts = collectionDates(join(source, 'content/blog'));
  const recommends = collectionDates(join(source, 'content/recommends'));
  const snapshot = JSON.parse(readFileSync(join(source, 'data/github.json'), 'utf8'));
  const projectsDay = utcDay(snapshot.verifiedAt);
  const latest = (entries) => entries.map(([, day]) => day).sort().at(-1);
  const blogDay = latest(posts);
  const recommendsDay = latest(recommends);
  if (!blogDay || !recommendsDay) throw new Error('Sitemap index dates require published Writing and Recommends');

  return new Map([
    ['/', [blogDay, recommendsDay, projectsDay].sort().at(-1)],
    ['/blog/', blogDay],
    ...posts.map(([slug, day]) => [`/blog/${slug}/`, day]),
    ['/recommends/', recommendsDay],
    ['/projects/', projectsDay],
    ['/privacy/', privacyApproved],
  ]);
}
