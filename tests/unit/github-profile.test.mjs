import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { cp, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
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
    'h-writing-light.svg',
  ]);
  assert.doesNotMatch(readme, /<img\b[^>]*\sheight\s*=/i);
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

test('draft frontmatter excludes a post from the README', () => {
  const post = parseBlogPost('draft.md', '---\ntitle: Draft\ndate: 2026-10-16\ndraft: true # unpublished\n---\n');
  assert.equal(post, null);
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
