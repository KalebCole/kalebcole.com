import { readdir, readFile } from 'node:fs/promises';
import { basename } from 'node:path';
import { ELSEWHERE_LINKS } from './elsewhere.mjs';
import { getPinnedRepos } from './github.mjs';
import { HOME_COPY } from './home-copy.mjs';
import { getDisplayedProjects, readmeSeriesProject, repoOverrides } from './projects.mjs';
import { PRODUCTION_ORIGIN } from './site-origin.mjs';

export const PROFILE_SUBTITLE = 'I’m a software engineer at Microsoft, building what interests me.';
const BLOG_URL = `${PRODUCTION_ORIGIN}/blog`;
const PROJECTS_URL = `${PRODUCTION_ORIGIN}/projects`;
const BLOG_DIRECTORY = new URL('../content/blog/', import.meta.url);
const SNAPSHOT = new URL('../data/github.json', import.meta.url);

const TOPICS = [
  { label: 'Agents', href: repoOverrides['KalebCole/partiful-cli'].url },
  { label: 'Developer tools', href: repoOverrides['KalebCole/uprint-cli'].url },
  { label: 'Writing', href: BLOG_URL },
];

const dateFormat = new Intl.DateTimeFormat('en-US', {
  month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC',
});

export function formatProfileDate(date) {
  return dateFormat.format(date);
}

// Read the single-line scalars used by the site's writing frontmatter.
function scalar(frontmatter, key) {
  const line = frontmatter.match(new RegExp(`^${key}:[ \\t]*(.*)$`, 'm'))?.[1].trim();
  if (!line) return undefined;
  const doubleQuoted = line.match(/^("(?:[^"\\]|\\.)*")(?:[ \t]+#.*)?$/);
  if (doubleQuoted) return JSON.parse(doubleQuoted[1]);
  const singleQuoted = line.match(/^'((?:[^']|'')*)'(?:[ \t]+#.*)?$/);
  if (singleQuoted) return singleQuoted[1].replaceAll("''", "'");
  if (/^["'|>]/.test(line)) throw new Error(`Unsupported ${key} scalar`);
  return line.replace(/[ \t]+#.*$/, '').trimEnd();
}

export function parseBlogPost(file, source) {
  try {
    const frontmatter = source.match(/^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/)?.[1];
    if (frontmatter && /^true$/i.test(scalar(frontmatter, 'draft'))) return null;
    const title = frontmatter && scalar(frontmatter, 'title');
    const dateText = frontmatter && scalar(frontmatter, 'date');
    const date = new Date(dateText);
    if (!title || !/^\d{4}-\d{2}-\d{2}(?:T.*(?:Z|[+-]\d{2}:\d{2}))?$/i.test(dateText) || !Number.isFinite(date.valueOf())) {
      throw new Error('Expected a title and an ISO publication date');
    }
    const slug = basename(file, '.md');
    return { title, date, href: `${BLOG_URL}/${encodeURIComponent(slug)}/` };
  } catch (error) {
    throw new Error(`${file}: ${error.message}`, { cause: error });
  }
}

export function selectReadmeProjects(projects) {
  const selected = [...projects.slice(0, 2), readmeSeriesProject];
  for (const project of selected) {
    const { description, imageAlt, asset, repo } = project.readme ?? {};
    if (!description?.trim() || !imageAlt || !asset || !repo) {
      throw new Error(`Missing README copy for ${project.name}. Add a readme entry in src/lib/projects.mjs.`);
    }
  }
  return selected;
}

export function loadReadmeProjects() {
  const { projects, status } = getDisplayedProjects({ snapshot: getPinnedRepos(SNAPSHOT) });
  if (status === 'missing' || status === 'invalid') {
    throw new Error(`The GitHub snapshot is ${status}. Check src/data/github.json before generating the profile.`);
  }
  return selectReadmeProjects(projects);
}

export async function loadProfileData() {
  const projects = loadReadmeProjects();
  const files = (await readdir(BLOG_DIRECTORY)).filter((file) => file.endsWith('.md')).sort();
  const posts = await Promise.all(files.map(async (file) =>
    parseBlogPost(file, await readFile(new URL(encodeURIComponent(file), BLOG_DIRECTORY), 'utf8'))));

  return {
    copy: HOME_COPY,
    subtitle: PROFILE_SUBTITLE,
    links: ['linkedin', 'github', 'x', 'email'].map((id) => {
      const { label, href, accessibleName } = ELSEWHERE_LINKS.find((link) => link.id === id);
      return { asset: `ic-${id}`, label, href, alt: accessibleName.split(', ', 1)[0] };
    }),
    topics: TOPICS.map(({ label, href }) => ({
      asset: `topic-${label.toLowerCase().replaceAll(' ', '-')}`, label, href,
    })),
    projects,
    posts: posts.filter(Boolean),
  };
}

export function escapeHtml(value) {
  return value.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('"', '&quot;');
}

function picture(asset, alt, width) {
  const widthAttribute = width ? ` width="${width}"` : '';
  return `<picture><source media="(prefers-color-scheme: dark)" srcset="assets/${asset}-dark.svg"><img alt="${escapeHtml(alt)}" src="assets/${asset}-light.svg"${widthAttribute}></picture>`;
}

function link(href, html) {
  return `<a href="${escapeHtml(href)}">${html}</a>`;
}

function writingSection(posts, heading) {
  const recent = posts.slice().sort((a, b) => b.date - a.date).slice(0, 3);
  return [
    '<!-- WRITING_SECTION:START -->',
    ...(recent.length ? [
      `### ${picture('h-writing', heading, 846)}`,
      '',
      '<!-- WRITING:START -->',
      ...recent.map(({ title, date, href }) => {
        const label = title.replaceAll('&', '&amp;').replace(/[\\[\]<>*_~\x60]/g, '\\$&');
        return `- \`${formatProfileDate(date)}\` [${label}](${href})`;
      }),
      '<!-- WRITING:END -->',
      '',
      `[All writing →](${BLOG_URL})`,
    ] : []),
    '<!-- WRITING_SECTION:END -->',
  ];
}

export function buildReadme({ copy, subtitle, links, topics, projects, posts }) {
  return [
    link(PRODUCTION_ORIGIN, picture('banner', `${copy.greeting} ${copy.statement}`, 846)),
    '',
    subtitle,
    '',
    [
      link(PROJECTS_URL, picture('btn-projects', copy.projectsButton)),
      link(BLOG_URL, picture('btn-writing', copy.writingButton)),
      ...links.map(({ asset, href, alt }) => link(href, picture(asset, alt))),
    ].join(' '),
    '',
    '<p>',
    topics.map(({ asset, href, label }) => link(href, picture(asset, label))).join(' '),
    '</p>',
    '',
    `### ${picture('h-projects', copy.projectsHeading, 846)}`,
    '',
    ...projects.flatMap(({ name, url, readme }) => [
      '<p>',
      link(url, picture(readme.asset, readme.imageAlt, 846)),
      `<br><b>${link(url, `${escapeHtml(name)} ↗`)}</b><br>`,
      readme.description,
      '</p>',
      '',
    ]),
    `[All projects →](${PROJECTS_URL})`,
    '',
    ...writingSection(posts, copy.writingHeading),
    '',
  ].join('\n');
}
