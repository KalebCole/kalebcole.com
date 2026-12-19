import assert from 'node:assert/strict';
import test from 'node:test';
import { PRODUCTION_ORIGIN, resolveSocialImageOrigin } from '../../src/lib/site-origin.mjs';

test('production origin is canonical', () => {
  assert.equal(PRODUCTION_ORIGIN, 'https://kalebcole.com');
});

test('defaults to production without preview environment', () => {
  assert.equal(resolveSocialImageOrigin(), PRODUCTION_ORIGIN);
  assert.equal(resolveSocialImageOrigin({}), PRODUCTION_ORIGIN);
});

test('production and development environments always use production origin', () => {
  for (const VERCEL_ENV of ['production', 'development']) {
    assert.equal(resolveSocialImageOrigin({ VERCEL_ENV, VERCEL_URL: 'kalebcole-git-branch-team.vercel.app' }), PRODUCTION_ORIGIN);
  }
});

test('preview environment uses a valid bare deployment hostname', () => {
  assert.equal(resolveSocialImageOrigin({ VERCEL_ENV: 'preview', VERCEL_URL: 'kalebcole-git-branch-team.vercel.app' }), 'https://kalebcole-git-branch-team.vercel.app');
});

test('preview hostname is trimmed', () => {
  assert.equal(resolveSocialImageOrigin({ VERCEL_ENV: 'preview', VERCEL_URL: '  kalebcole-git-branch-team.vercel.app  ' }), 'https://kalebcole-git-branch-team.vercel.app');
});

test('preview requires a nonempty deployment hostname', () => {
  for (const VERCEL_URL of [undefined, '', '   ']) {
    assert.throws(() => resolveSocialImageOrigin({ VERCEL_ENV: 'preview', VERCEL_URL }), /bare deployment hostname/);
  }
});

test('preview rejects hostnames with URL components or invalid characters', () => {
  for (const VERCEL_URL of [
    'https://kalebcole.vercel.app',
    'kalebcole.vercel.app:443',
    'kalebcole.vercel.app/path',
    'user@kalebcole.vercel.app',
    'kalebcole vercel.app',
    'kalebcole.vercel.app.',
  ]) {
    assert.throws(() => resolveSocialImageOrigin({ VERCEL_ENV: 'preview', VERCEL_URL }), /bare deployment hostname/);
  }
});
