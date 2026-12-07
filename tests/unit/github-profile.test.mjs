import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import sharp from 'sharp';
import { compareCaptions } from '../../scripts/check-profile-captions.mjs';
import { syncProfile } from '../../scripts/github-profile.mjs';
import {
  buildReadme,
  formatProfileDate,
  loadProfileData,
  parseBlogPost,
  selectReadmeProjects,
} from '../../src/lib/github-profile.mjs';
import { root } from '../support/root.mjs';

test('committed GitHub profile README and assets are up to date', () => {
  execFileSync(process.execPath, ['scripts/github-profile.mjs'], { cwd: root });
});

test('only the banner, headings, and project shots set a width, with no fixed image heights', async () => {
  const readme = buildReadme(await loadProfileData());
  const images = [...readme.matchAll(/<img\b[^>]*>/g)].map(([image]) => image);
  assert.deepEqual(images.filter((image) => /\swidth=/.test(image)).map((image) => {
    assert.match(image, /\swidth="846"/);
    return image.match(/\ssrc="assets\/([^"]+)"/)?.[1];
  }), [
    'banner-light.svg',
    'h-projects-light.svg',
    'proj-partiful-light.svg',
    'proj-uprint-light.svg',
    'proj-series-light.svg',
    'h-writing-light.svg',
  ]);
  assert.doesNotMatch(readme, /<img\b[^>]*\sheight\s*=/i);
});

test('recent projects show the three README captions and link to their websites in order', async () => {
  const readme = buildReadme(await loadProfileData());
  const entries = [...readme.matchAll(/<a href="([^"]+)"><picture>[^\n]+<\/picture><\/a>\n<br><b><a href="\1">([^<]+) ↗<\/a><\/b><br>\n([^\n]+)\n<\/p>/g)];
  assert.deepEqual(entries.map(([, url, name, caption]) => [name, url, caption]), [
    ['partiful-cli', 'https://kalebcole.github.io/partiful-cli/', 'Agentic CLI for creating Partiful events and checking RSVPs'],
    ['uprint-cli', 'https://kalebcole.github.io/uprint-cli/', 'Agentic CLI for Microsoft employees to print hassle-free at the Redmond campus'],
    ['student-learning-series', 'https://aka.ms/student-learning-series-website', 'The set of artifacts used for the Microsoft Student Demo series.'],
  ]);
  assert.match(entries[2][0], /srcset="assets\/proj-series-dark\.svg"><img alt="The student-learning-series website\." src="assets\/proj-series-light\.svg"/);
});

test('project frames fit the Partiful crop and keep full height for the series and uprint', async () => {
  for (const [asset, title, imageHeight, svgHeight, borderHeight, jpegHeight] of [
    ['proj-partiful', 'partiful-cli website', 399, 415, 401, 798],
    ['proj-uprint', 'uprint-cli website', 437, 453, 439, 874],
    ['proj-series', 'student-learning-series website', 437, 453, 439, 874],
  ]) {
    for (const theme of ['light', 'dark']) {
      const file = `${asset}-${theme}.svg`;
      const svg = await readFile(join(root, 'github-profile', 'assets', file), 'utf8');
      assert.ok(svg.includes(`width="846" height="${svgHeight}" viewBox="0 0 846 ${svgHeight}"`), file);
      assert.ok(svg.includes(`<title id="t">${title}</title>\n<desc id="d">${title}</desc>`), file);
      assert.ok(svg.includes(`<rect x="12" y="14" width="832" height="${imageHeight}"`), file);
      assert.ok(svg.includes(`<image x="2" y="2" width="832" height="${imageHeight}"`), file);
      assert.ok(svg.includes(`<rect x="1" y="1" width="834" height="${borderHeight}"`), file);
      assert.ok(svg.includes('preserveAspectRatio="xMidYMid slice"'), file);
      const jpeg = svg.match(/href="data:image\/jpeg;base64,([^"]+)"/)[1];
      const { format, width, height } = await sharp(Buffer.from(jpeg, 'base64')).metadata();
      assert.deepEqual({ format, width, height }, { format: 'jpeg', width: 1664, height: jpegHeight }, file);
    }
  }
});

test('caption comparison trims both strings and continues past a failed fetch', async () => {
  const projects = [
    ['match', 'Same'],
    ['failed', 'Unavailable'],
    ['mismatch', 'README caption'],
    ['spaces', 'Trim me  '],
  ].map(([name, description]) => ({ name, readme: { repo: `owner/${name}`, description } }));
  const descriptions = new Map([
    ['owner/match', 'Same'],
    ['owner/mismatch', 'Repo description'],
    ['owner/spaces', ' Trim me '],
  ]);
  const mismatches = await compareCaptions(projects, async (repo) => {
    if (!descriptions.has(repo)) throw new Error(`No description for ${repo}`);
    return descriptions.get(repo);
  });
  assert.deepEqual(mismatches, [{ name: 'mismatch', caption: 'README caption', description: 'Repo description' }]);
});

test('topic separators are never standalone images', async () => {
  const readme = buildReadme(await loadProfileData());
  assert.doesNotMatch(readme, /topic-dot/);
});

test('no posts leaves only the writing section markers', async () => {
  const data = await loadProfileData();
  const readme = buildReadme({ ...data, posts: [] });
  assert.match(readme, /<!-- WRITING_SECTION:START -->\n<!-- WRITING_SECTION:END -->\n$/);
  assert.doesNotMatch(readme, /h-writing|<!-- WRITING:START -->|All writing/);
});

test('recent writing shows the newest three posts by frontmatter date', async () => {
  const data = await loadProfileData();
  const posts = [2, 1, 4, 3].map((day) => parseBlogPost(`post-${day}.md`, [
    '---', `title: "Post ${day}"`, `date: 2026-10-0${day}`, '---', '', 'date: 2026-11-05',
  ].join('\n')));
  const readme = buildReadme({ ...data, posts });
  assert.deepEqual([...readme.matchAll(/\[Post (\d)\]\(https:\/\/kalebcole\.com\/blog\/post-\1\/\)/g)]
    .map(([, day]) => day), ['4', '3', '2']);
  assert.doesNotMatch(readme, /Post 1/);
});

test('a post with the removed draft field still appears in the README', async () => {
  const data = await loadProfileData();
  const post = parseBlogPost('example.md', '---\ntitle: Example\ndate: 2026-10-16\ndraft: true\n---\n');
  const readme = buildReadme({ ...data, posts: [post] });
  assert.ok(readme.includes('[Example](https://kalebcole.com/blog/example/)'));
});

test('publication dates use the abbreviated month and UTC day', () => {
  assert.equal(formatProfileDate(new Date('2026-10-15T18:30:00-07:00')), 'Oct 16, 2026');
  assert.equal(formatProfileDate(new Date('2026-10-01T00:00:00Z')), 'Oct 1, 2026');
});

test('a project without approved README copy fails loudly', () => {
  assert.throws(() => selectReadmeProjects([{ name: 'new-project' }]), /Missing README copy for new-project/);
});

async function copyOutput(t) {
  const directory = await mkdtemp(join(tmpdir(), 'github-profile-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const output = join(directory, 'github-profile');
  await cp(join(root, 'github-profile'), output, { recursive: true });
  return output;
}

test('a stale outlined banner identifies the asset and asks for a re-render', async (t) => {
  const output = await copyOutput(t);
  const banner = join(output, 'assets', 'banner-dark.svg');
  const svg = await readFile(banner, 'utf8');
  await writeFile(banner, svg.replace(/<desc id="d">[^<]*<\/desc>/, '<desc id="d">Old intro</desc>'));
  await assert.rejects(syncProfile({ output }), /banner-dark\.svg is stale.*must be re-rendered/);
});

test('a stale project source hash fails even if the JPEG has not changed', async (t) => {
  const output = await copyOutput(t);
  const project = join(output, 'assets', 'proj-partiful-light.svg');
  const svg = await readFile(project, 'utf8');
  await writeFile(project, svg.replace(/data-source-sha256="[0-9a-f]+"/, `data-source-sha256="${'0'.repeat(64)}"`));
  await assert.rejects(syncProfile({ output }), /proj-partiful-light\.svg is missing or stale \(source image hash or SVG markup\)/);
});

test('a stale crop fails even when the source hash and rounded frame height match', async (t) => {
  const output = await copyOutput(t);
  const project = join(output, 'assets', 'proj-partiful-light.svg');
  const svg = await readFile(project, 'utf8');
  assert.match(svg, /data-crop-height="576"/);
  await writeFile(project, svg.replace('data-crop-height="576"', 'data-crop-height="575"'));
  await assert.rejects(syncProfile({ output }), /proj-partiful-light\.svg is missing or stale \(source image hash or SVG markup\)/);
});
