import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { compareCaptions } from '../../scripts/check-profile-captions.mjs';
import { root } from '../support/root.mjs';

function project(name, repo, description) {
  return {
    name,
    readme: {
      repo,
      description,
    },
  };
}

test('matching captions are equal after trimming both sides', async () => {
  const projects = [
    project('alpha', 'owner/alpha', '  Same value  '),
    project('beta', 'owner/beta', '\tAnother\n'),
  ];

  const descriptions = new Map([
    ['owner/alpha', 'Same value'],
    ['owner/beta', ' Another '],
  ]);

  const mismatches = await compareCaptions(projects, async (repo) => descriptions.get(repo));
  assert.deepEqual(mismatches, []);
});

test('a differing caption is reported with name, caption, and description', async () => {
  const projects = [project('alpha', 'owner/alpha', 'README caption')];

  const mismatches = await compareCaptions(projects, async () => 'Repo description');
  assert.deepEqual(mismatches, [
    {
      name: 'alpha',
      caption: 'README caption',
      description: 'Repo description',
    },
  ]);
});

test('a throwing fetchDescription is skipped', async () => {
  const projects = [
    project('skip-me', 'owner/skip-me', 'Unreachable'),
    project('mismatch', 'owner/mismatch', 'README caption'),
  ];

  const mismatches = await compareCaptions(projects, async (repo) => {
    if (repo === 'owner/skip-me') throw new Error('boom');
    return 'Repo description';
  });

  assert.deepEqual(mismatches, [
    {
      name: 'mismatch',
      caption: 'README caption',
      description: 'Repo description',
    },
  ]);
});

test('null and undefined descriptions are treated as empty strings', async () => {
  const projects = [
    project('null-case', 'owner/null-case', ''),
    project('undefined-case', 'owner/undefined-case', ''),
  ];

  const descriptions = new Map([
    ['owner/null-case', null],
    ['owner/undefined-case', undefined],
  ]);

  const mismatches = await compareCaptions(projects, async (repo) => descriptions.get(repo));
  assert.deepEqual(mismatches, []);
});

test('order of input projects is preserved in mismatches', async () => {
  const projects = [
    project('first', 'owner/first', 'A'),
    project('second', 'owner/second', 'B'),
    project('third', 'owner/third', 'C'),
  ];

  const descriptions = new Map([
    ['owner/first', 'X'],
    ['owner/second', 'B'],
    ['owner/third', 'Y'],
  ]);

  const mismatches = await compareCaptions(projects, async (repo) => descriptions.get(repo));
  assert.deepEqual(mismatches.map((mismatch) => mismatch.name), ['first', 'third']);
  assert.deepEqual(mismatches, [
    {
      name: 'first',
      caption: 'A',
      description: 'X',
    },
    {
      name: 'third',
      caption: 'C',
      description: 'Y',
    },
  ]);
});

test('importing the module does not run the CLI path', () => {
  const moduleUrl = pathToFileURL(`${root}/scripts/check-profile-captions.mjs`).href;
  const script = [
    'globalThis.__calls = 0;',
    'globalThis.fetch = async () => { globalThis.__calls += 1; throw new Error("network should not run"); };',
    `await import(${JSON.stringify(moduleUrl)});`,
    'if (globalThis.__calls !== 0) throw new Error(`expected no fetch calls, got ${globalThis.__calls}`);',
  ].join('\n');

  execFileSync(process.execPath, ['--input-type=module', '--eval', script], {
    cwd: root,
    stdio: 'pipe',
  });
});
