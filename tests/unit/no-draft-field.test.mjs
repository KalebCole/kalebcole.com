import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { root } from '../support/root.mjs';

// Match literal key forms, skipping comments and quoted strings with other values.
const codeToken = /(?<comment>\/\/[^\r\n]*|\/\*[\s\S]*?\*\/)|(?<string>"(?:[^"\\\r\n]|\\[\s\S])*"|'(?:[^'\\\r\n]|\\[\s\S])*')|`draft`|(?<!\.)\.\s*(?<property>draft)(?![\w$])|(?:^|[,{])\s*(?<key>draft)\s*:/gmd;
const delimiter = /^---[ \t]*$/;
const draftKey = /^[ \t]*(?:draft|"draft"|'draft')[ \t]*:/i;

export function draftCodeLines(source) {
  const lines = new Set();
  for (const { groups, indices, index } of source.matchAll(codeToken)) {
    if (groups.comment || (groups.string && groups.string.slice(1, -1) !== 'draft')) continue;
    const offset = indices.groups.property?.[0] ?? indices.groups.key?.[0] ?? index;
    lines.add(source.slice(0, offset).split(/\r?\n/).length);
  }
  return [...lines];
}

export function draftFrontmatterLines(source) {
  const lines = source.replace(/^\uFEFF/, '').split(/\r?\n/);
  if (!delimiter.test(lines[0])) return [];
  const end = lines.findIndex((line, index) => index > 0 && delimiter.test(line));
  if (end < 0) return [];
  return lines.slice(1, end).flatMap((line, index) => draftKey.test(line) ? [index + 2] : []);
}

test('code detector finds literal draft keys and reports their lines', () => {
  const source = [
    "scalar(frontmatter, 'draft');",
    'post.data.draft;',
    'post.data?.draft;',
    'post["draft"];',
    'const fields = {\n  draft : true,\n};',
    'post.data.\n  draft;',
    'post[`draft`];',
  ].join('\n');
  assert.deepEqual(draftCodeLines(source), [1, 2, 3, 4, 6, 9, 10]);
});

test('code detector ignores other keys, comments, and URLs', () => {
  const source = [
    'post.drafting; post.draft$; post.draftStatus; post["draft-date"];',
    'const fields = { isdraft: false, ...draft };',
    "// post['draft'];",
    '/* { draft: true } */',
    'const schema = { $schema: "https://json-schema.org/draft/2020-12/schema" };',
    'const filename = "post.draft.md";',
  ].join('\n');
  assert.deepEqual(draftCodeLines(source), []);
});

test('Markdown detector finds draft keys only inside opening frontmatter', () => {
  const source = [
    '\uFEFF---', 'title: "draft: true"', 'draft: false', '  Draft : true', '"draft": true',
    "'DRAFT': true", '# draft: true', 'draftDate: 2026-10-16', '---', 'draft: true',
  ].join('\r\n');
  assert.deepEqual(draftFrontmatterLines(source), [3, 4, 5, 6]);
  assert.deepEqual(draftFrontmatterLines('Intro\n\n---\ndraft: true\n---\n'), []);
  assert.deepEqual(draftFrontmatterLines('---\ndraft: true\n'), []);
});

test('tracked source and content do not use the removed draft field', () => {
  const files = execFileSync('git', ['ls-files', '-z', '--', 'src/', 'scripts/'], { cwd: root, encoding: 'utf8' });
  const violations = [];
  for (const file of files.split('\0')) {
    const isCode = /\.(?:js|mjs|ts|astro)$/.test(file);
    const isContent = /^src\/content\/.*\.(?:md|mdx|markdown)$/i.test(file);
    if (!isCode && !isContent) continue;
    const path = join(root, file);
    if (!existsSync(path)) continue;
    const source = readFileSync(path, 'utf8');
    const lines = isCode ? draftCodeLines(source) : draftFrontmatterLines(source);
    const rule = isCode ? 'code must not use the removed draft key' : 'frontmatter must not declare the removed draft key';
    violations.push(...lines.map((line) => `${file}:${line}: ${rule}`));
  }
  if (violations.length) assert.fail(violations.join('\n'));
});
