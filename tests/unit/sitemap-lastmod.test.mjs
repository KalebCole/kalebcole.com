import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { readSitemapLastmods } from '../../src/lib/sitemap-lastmod.mjs';

test('sitemap dates follow published frontmatter, the UTC snapshot day and privacy approval', (context) => {
  const source = mkdtempSync(join(tmpdir(), 'sitemap-lastmod-'));
  context.after(() => rmSync(source, { recursive: true, force: true }));
  for (const directory of ['content/blog', 'content/recommends/nested', 'data']) {
    mkdirSync(join(source, directory), { recursive: true });
  }
  const writeEntry = (path, fields) => writeFileSync(join(source, 'content', path), `---\n${fields}\n---\nupdated: 2099-12-31\n`);
  const writeSnapshot = (verifiedAt) => writeFileSync(join(source, 'data/github.json'), JSON.stringify({ verifiedAt }));
  writeEntry('blog/first.md', 'date: 2020-01-01\nupdated: 2020-05-01');
  writeEntry('blog/second.md', 'date: 2020-02-01');
  writeEntry('recommends/nested/link.md', 'date: 2020-03-01\nupdated: 2020-04-01');
  writeSnapshot('2020-01-31T23:30:00-08:00');
  assert.deepEqual(readSitemapLastmods(source), new Map([
    ['/', '2020-05-01'], ['/blog/', '2020-05-01'],
    ['/blog/first/', '2020-05-01'], ['/blog/second/', '2020-02-01'],
    ['/recommends/', '2020-04-01'], ['/projects/', '2020-02-01'], ['/privacy/', '2026-11-06'],
  ]));
  writeEntry('recommends/another.md', 'date: 2020-06-01');
  assert.equal(readSitemapLastmods(source).get('/'), '2020-06-01');
  writeSnapshot('2020-07-01T22:12:34.567Z');
  assert.equal(readSitemapLastmods(source).get('/'), '2020-07-01');
});
