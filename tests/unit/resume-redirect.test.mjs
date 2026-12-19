import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { root } from '../support/root.mjs';

test('vercel redirect maps /resume to /resume.pdf exactly once', () => {
  const vercelConfig = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'));
  const redirects = Array.isArray(vercelConfig.redirects) ? vercelConfig.redirects : [];
  const matches = redirects.filter((redirect) => redirect?.source === '/resume');

  assert.equal(matches.length, 1);
  assert.equal(matches[0].destination, '/resume.pdf');
  assert.equal(matches[0].permanent, true);
});

test('vercel headers keep ownership proof path', () => {
  const vercelConfig = JSON.parse(readFileSync(join(root, 'vercel.json'), 'utf8'));
  const headers = Array.isArray(vercelConfig.headers) ? vercelConfig.headers : [];

  assert.ok(headers.some((entry) => entry?.source === '/b149467ffdf96a32d383a2fe6d4ef012.txt'));
});

test('public resume PDF exists and starts with PDF signature', () => {
  const resumePath = join(root, 'public', 'resume.pdf');

  assert.equal(existsSync(resumePath), true);
  assert.equal(readFileSync(resumePath).subarray(0, 5).toString('utf8'), '%PDF-');
});
