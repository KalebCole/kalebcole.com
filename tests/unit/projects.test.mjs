import assert from 'node:assert/strict';
import test from 'node:test';

import { getDisplayedProjects, repoOverrides } from '../../src/lib/projects.mjs';

const FEATURED_URL = 'https://github.com/microsoft/student-learning-series';

function makeSnapshot(repos) {
  return {
    repos,
    status: 'ok',
    verifiedAt: '2026-12-18T00:00:00.000Z',
  };
}

test('featured series repo is excluded with and without trailing slash', () => {
  const snapshot = makeSnapshot([
    { name: 'series-a', url: FEATURED_URL },
    { name: 'series-b', url: `${FEATURED_URL}/` },
    { name: 'kept', url: 'https://github.com/example/kept-repo' },
  ]);

  const { projects } = getDisplayedProjects({ snapshot });

  assert.equal(projects.length, 1);
  assert.equal(projects[0].url, 'https://github.com/example/kept-repo');
});

test('limit reserves one slot for the separately rendered series row', () => {
  const snapshot = makeSnapshot([
    { name: 'one', url: 'https://github.com/example/one' },
    { name: 'two', url: 'https://github.com/example/two' },
    { name: 'three', url: 'https://github.com/example/three' },
  ]);

  const { projects: limitThree } = getDisplayedProjects({ limit: 3, snapshot });
  assert.deepEqual(limitThree.map((project) => project.name), ['one', 'two']);

  const { projects: limitOne } = getDisplayedProjects({ limit: 1, snapshot });
  assert.equal(limitOne.length, 0);

  const { projects: limitZero } = getDisplayedProjects({ limit: 0, snapshot });
  assert.equal(limitZero.length, 0);
});

test('no limit returns all unfeatured repos', () => {
  const snapshot = makeSnapshot([
    { name: 'series', url: FEATURED_URL },
    { name: 'one', url: 'https://github.com/example/one' },
    { name: 'two', url: 'https://github.com/example/two' },
  ]);

  const { projects } = getDisplayedProjects({ snapshot });

  assert.deepEqual(projects.map((project) => project.name), ['one', 'two']);
});

test('override is applied for overridden repo and defaults apply for non-overridden repo', () => {
  const snapshot = makeSnapshot([
    { name: 'partiful-cli', url: 'https://github.com/KalebCole/partiful-cli' },
    { name: 'plain', url: 'https://github.com/example/plain-repo' },
  ]);

  const { projects } = getDisplayedProjects({ snapshot });
  const [overridden, plain] = projects;

  const expectedOverride = repoOverrides['KalebCole/partiful-cli'];
  assert.equal(overridden.url, expectedOverride.url);
  assert.equal(overridden.description, expectedOverride.description);
  assert.equal(overridden.image, expectedOverride.image);
  assert.equal(overridden.imageWidth, expectedOverride.imageWidth);
  assert.equal(overridden.imageHeight, expectedOverride.imageHeight);
  assert.equal(overridden.imageAlt, expectedOverride.imageAlt);

  assert.equal(plain.url, 'https://github.com/example/plain-repo');
  assert.equal(plain.image, 'https://opengraph.githubassets.com/1/example/plain-repo');
  assert.equal(plain.imageWidth, 1200);
  assert.equal(plain.imageHeight, 600);
  assert.equal(plain.imageAlt, 'GitHub preview for example/plain-repo');
});

test('repo URL trailing slash still matches override identity', () => {
  const snapshot = makeSnapshot([
    { name: 'partiful-cli', url: 'https://github.com/KalebCole/partiful-cli/' },
  ]);

  const { projects } = getDisplayedProjects({ snapshot });
  const [project] = projects;

  assert.equal(project.url, repoOverrides['KalebCole/partiful-cli'].url);
  assert.equal(project.image, repoOverrides['KalebCole/partiful-cli'].image);
});

test('status and verifiedAt are passed through unchanged', () => {
  const snapshot = {
    repos: [{ name: 'one', url: 'https://github.com/example/one' }],
    status: 'warning',
    verifiedAt: '2026-01-02T03:04:05.000Z',
  };

  const result = getDisplayedProjects({ snapshot });

  assert.equal(result.status, 'warning');
  assert.equal(result.verifiedAt, '2026-01-02T03:04:05.000Z');
});
