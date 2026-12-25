import assert from 'node:assert/strict';
import test from 'node:test';
import { urlMatches, urlMatchesAny } from '../../evals/seo-aeo/lib/urls.mjs';

test('urlMatches returns false for invalid URLs', () => {
  assert.equal(urlMatches('not-a-url', 'github.com/KalebCole'), false);
  assert.equal(urlMatches('/relative/path', 'github.com/KalebCole'), false);
});

test('urlMatches requires an exact host match', () => {
  assert.equal(urlMatches('https://sub.github.com/KalebCole', 'github.com/KalebCole'), false);
  assert.equal(urlMatches('https://notgithub.com/KalebCole', 'github.com/KalebCole'), false);
});

test('urlMatches ignores a www prefix on the URL host and host matching is case-insensitive', () => {
  assert.equal(urlMatches('https://WWW.GitHub.com/KalebCole', 'github.com/KalebCole'), true);
  assert.equal(urlMatches('https://GITHUB.COM/KalebCole', 'github.com/kalebcole'), true);
});

test('urlMatches with a host-only entry matches any path on that host', () => {
  assert.equal(urlMatches('https://kalebcole.com/', 'kalebcole.com'), true);
  assert.equal(urlMatches('https://kalebcole.com/projects/hello', 'kalebcole.com'), true);
});

test('urlMatches path matching is case-insensitive for exact paths and whole-segment prefixes', () => {
  assert.equal(urlMatches('https://github.com/KalebCole', 'github.com/kalebcole'), true);
  assert.equal(urlMatches('https://github.com/KalebCole/repos', 'github.com/kalebcole'), true);
  assert.equal(urlMatches('https://github.com/kalebcole/REPOS/tools', 'github.com/KALEBCOLE/repos'), true);
});

test('urlMatches does not allow partial-segment path matches', () => {
  assert.equal(urlMatches('https://github.com/KalebColeExtra', 'github.com/KalebCole'), false);
  assert.equal(urlMatches('https://github.com/KalebCole-extra', 'github.com/KalebCole'), false);
});

test('urlMatches handles trailing slashes in entry paths', () => {
  assert.equal(urlMatches('https://github.com/KalebCole', 'github.com/KalebCole/'), true);
  assert.equal(urlMatches('https://github.com/KalebCole/repos', 'github.com/KalebCole/'), true);
  assert.equal(urlMatches('https://github.com/KalebColeExtra', 'github.com/KalebCole/'), false);
});

test('urlMatchesAny returns true when any entry matches, and false otherwise', () => {
  assert.equal(urlMatchesAny('https://example.com/notes', ['github.com/KalebCole', 'example.com']), true);
  assert.equal(urlMatchesAny('https://example.com/notes', ['github.com/KalebCole', 'kalebcole.com/projects']), false);
});
