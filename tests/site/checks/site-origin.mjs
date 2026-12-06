import assert from 'node:assert/strict';
import { isUtf8 } from 'node:buffer';
import { execFileSync } from 'node:child_process';
import { lstatSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { collect, root } from './helpers.mjs';

const originSource = 'src/lib/site-origin.mjs';

export const check = collect('site-origin', async () => {
  const trackedFiles = execFileSync('git', ['ls-files', '-z', '--', 'src/', 'scripts/'], { cwd: root, encoding: 'utf8' });
  const violations = [];
  for (const file of trackedFiles.split('\0').filter(Boolean)) {
    if (file === originSource) continue;
    const path = join(root, file);
    if (!lstatSync(path, { throwIfNoEntry: false })?.isFile()) continue;
    const source = readFileSync(path);
    if (isUtf8(source) && source.includes('https://kalebcole.com')) {
      violations.push(`${file}: import PRODUCTION_ORIGIN from ${originSource} instead of hardcoding https://kalebcole.com.`);
    }
  }
  assert.ok(violations.length === 0, violations.join('\n'));
});
