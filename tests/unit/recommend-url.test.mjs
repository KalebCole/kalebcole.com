import assert from "node:assert/strict";
import test from "node:test";

import { recommendUrl, recommendUrlProblems } from "../../src/lib/recommend-url.mjs";

test("accepts publishable HTTP URLs", () => {
  for (const url of [
    "https://example.com/",
    "http://example.com/path",
    "https://example.com/path#section",
    "https://example.com/path?expires=2026-12-18&v=2",
  ]) {
    assert.deepEqual(recommendUrlProblems(url), []);
  }
});

test("reports invalid and non-http URLs", () => {
  assert.deepEqual(recommendUrlProblems("not a URL"), ["must be an absolute http or https URL"]);
  assert.deepEqual(recommendUrlProblems("mailto:hello@example.com"), ["must use http or https, not mailto:"]);
});

test("reports non-canonical URLs", () => {
  assert.deepEqual(recommendUrlProblems("https://EXAMPLE.com/path"), ["must be in canonical URL form. Use https://example.com/path"]);
  assert.deepEqual(recommendUrlProblems("https://example.com"), ["must be in canonical URL form. Use https://example.com/"]);
});

test("reports spaces, userinfo, blocked parameters, and empty queries without exposing secrets", () => {
  assert.match(recommendUrlProblems("https://example.com/a b")[0], /^must not contain spaces/);
  const problem = recommendUrlProblems("https://user:superSecret123@example.com/a?si=secret&utm_source=private")[0];
  assert.match(problem, /userinfo/);
  assert.match(problem, /si, utm_source/);
  assert.match(problem, /Use https:\/\/example.com\/a/);
  assert.doesNotMatch(problem, /:superSecret123@|=secret|=private/);
  assert.match(recommendUrlProblems("https://example.com/path?")[0], /must not end with an empty query string/);
});

test("schema reports the same message as recommendUrlProblems", () => {
  const clean = "https://example.com/path";
  assert.equal(recommendUrl.safeParse(clean).success, true);
  const dirty = "https://example.com/path?si=secret";
  const parsed = recommendUrl.safeParse(dirty);
  assert.equal(parsed.success, false);
  assert.equal(parsed.error.issues[0].message, recommendUrlProblems(dirty)[0]);
});
