import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { test } from 'node:test';
import { HOMEPAGE_SOCIAL_IMAGE } from '../../src/lib/social-image.mjs';
import { PORTRAIT_ALT, PORTRAIT_MASTER, PORTRAIT_SOCIAL_IMAGE, PORTRAIT_SUBJECT } from '../../src/lib/portrait.mjs';
import { PORTRAIT_MASTER as PORTRAIT_SOURCE_MASTER } from '../../src/lib/portrait-source.mjs';
import { root } from '../support/root.mjs';

test('portrait module re-exports the master path and defines shared alternative text', () => {
  assert.equal(PORTRAIT_MASTER, 'assets/portrait.jpg');
  assert.equal(PORTRAIT_MASTER, PORTRAIT_SOURCE_MASTER);
  assert.equal(existsSync(`${root}/${PORTRAIT_MASTER}`), true);
  assert.equal(PORTRAIT_ALT, PORTRAIT_SUBJECT);
  assert.equal(typeof PORTRAIT_SUBJECT, 'string');
  assert.ok(PORTRAIT_SUBJECT.trim().length > 0);
});

test('social image metadata references the generated public portrait asset', () => {
  assert.equal(typeof PORTRAIT_SOCIAL_IMAGE, 'string');
  assert.ok(PORTRAIT_SOCIAL_IMAGE.length > 0);
  if (PORTRAIT_SOCIAL_IMAGE.startsWith('/')) {
    assert.equal(existsSync(`${root}/public${PORTRAIT_SOCIAL_IMAGE}`), true);
  }
  assert.equal(HOMEPAGE_SOCIAL_IMAGE.image, PORTRAIT_SOCIAL_IMAGE);
  assert.equal(HOMEPAGE_SOCIAL_IMAGE.imageWidth, 1200);
  assert.equal(HOMEPAGE_SOCIAL_IMAGE.imageHeight, 630);
  assert.equal(HOMEPAGE_SOCIAL_IMAGE.imageType, 'image/png');
  assert.ok(HOMEPAGE_SOCIAL_IMAGE.imageAlt.startsWith(PORTRAIT_SUBJECT));
  assert.ok(HOMEPAGE_SOCIAL_IMAGE.imageAlt.trim().length > 0);
  assert.equal(Object.isFrozen(HOMEPAGE_SOCIAL_IMAGE), true);
});
