import assert from 'node:assert/strict';
import test from 'node:test';
import { lookupPlaces } from '../../src/scripts/found-places.mjs';
import items from '../../src/data/found-items.json' with { type: 'json' };
import { MODES, escapeHtml, formatFoundEmail, isAllowedOrigin, normalizePhotonResults, normalizePhotonReverse, validateFoundSubmission } from '../../src/lib/found.mjs';

const validate = (extra) => validateFoundSubmission({ itemId: '01', mode: 'lost', ...extra }, items);
test('browser retries only explicitly flagged proxy responses and normalizes direct Photon lookups', async context => {
  const signal = new AbortController().signal;
  const fetcher = context.mock.method(globalThis, 'fetch', async () => Response.json({ results: [] }));
  assert.deepEqual(await lookupPlaces({ q: 'Seattle' }, signal), { results: [] });
  assert.equal(fetcher.mock.callCount(), 1);
  fetcher.mock.mockImplementation(async url => url.startsWith('/api/places?') ? Response.json({ fallback: true }) : Response.json({ features: [{ properties: { name: 'Market', city: 'Seattle' } }] }));
  assert.deepEqual(await lookupPlaces({ q: 'Pike Place' }, signal), { results: [{ name: 'Market', address: 'Seattle', kind: 'bldg' }] });
  assert.equal(fetcher.mock.calls.at(-1).arguments[0], 'https://photon.komoot.io/api?q=Pike+Place&lang=en&limit=5');
  assert.deepEqual(await lookupPlaces({ lat: '1', lon: '2' }, signal), { label: 'Market, Seattle' });
  assert.equal(fetcher.mock.calls.at(-1).arguments[0], 'https://photon.komoot.io/reverse?lat=1&lon=2&lang=en');
  fetcher.mock.mockImplementation(async () => new Response(null, { status: 502 }));
  const previous = fetcher.mock.callCount();
  assert.deepEqual(await lookupPlaces({ q: 'Seattle' }, signal), { results: [] });
  assert.equal(fetcher.mock.callCount(), previous + 1);
});

test('active item registry matches numbered tags and published copy', () => {
  assert.deepEqual(items['01'], { id: '01', name: 'Anker Laptop Power Bank 25,000mAh', shortName: 'power bank', active: true });
  for (const [id, item] of Object.entries(items)) {
    assert.match(id, /^\d{2,}$/);
    assert.equal(item.id, id);
  }
  assert.deepEqual(Object.keys(MODES), ['lost', 'nearby', 'mail']);
  assert.ok(!JSON.stringify([MODES, items]).includes(String.fromCodePoint(0x2014)));
});

test('honeypot exits before validation; unknown and inactive items never send', () => {
  assert.deepEqual(validateFoundSubmission({ website: 'bot' }, {}), { ok: true, honeypot: true });
  for (const body of [null, [], { itemId: '__proto__' }, { itemId: 'missing' }, { mode: 'constructor' }, { mode: ['mail'] }]) {
    assert.equal(validateFoundSubmission(body, items).ok, false);
  }
  assert.equal(validateFoundSubmission({ itemId: '02', mode: 'lost', note: 'desk' }, { '02': { active: false } }).ok, false);
});

test('validation enforces trimmed lengths and mode-specific required fields', () => {
  assert.equal(validate({ contact: 'friend@example.org', note: ' ' }).ok, false);
  assert.equal(validate({ note: ' at the desk ' }).clean.note, 'at the desk');
  for (const mode of ['nearby', 'mail']) {
    assert.equal(validate({ mode, spot: 'desk', contact: '  ' }).ok, false);
    assert.equal(validate({ mode, contact: ' ask for Alex ' }).clean.contact, 'ask for Alex');
  }
  for (const [key, limit] of Object.entries({ spot: 250, contact: 250, note: 1000 })) {
    assert.equal(validate({ spot: 'desk', [key]: 'a'.repeat(limit) }).ok, true);
    assert.equal(validate({ spot: 'desk', [key]: 'a'.repeat(limit + 1) }).ok, false);
    assert.equal(validate({ spot: 'desk', [key]: [] }).ok, false);
  }
});

test('emails escape finder input and only use a standalone email for reply-to', () => {
  assert.equal(escapeHtml(`<>&"'`), '&lt;&gt;&amp;&quot;&#39;');
  for (const contact of ['phone', 'friend@example.org\nOther: text', 'friend@domain']) assert.equal(validate({ note: 'desk', contact }).clean.replyTo, undefined);
  const { clean } = validate({ note: '<desk>', contact: ' friend@example.org ' });
  const email = formatFoundEmail(items['01'], clean, '2026-12-01T10:00:00Z');
  assert.equal(email.subject, '[Found #01] Anker Laptop Power Bank 25,000mAh (Left at lost and found)');
  assert.equal(email.replyTo, 'friend@example.org');
  assert.match(email.text, /Received: 2026-12-01T10:00:00Z[\s\S]*Note: <desk>/);
  assert.match(email.html, /Note: &lt;desk&gt;/);
});

test('only exact origins, same-origin, previews and local development are accepted', () => {
  const request = 'https://custom.example/api/found';
  for (const origin of [null, 'https://kalebcole.com', 'https://www.kalebcole.com', 'https://preview.vercel.app', 'https://custom.example', 'http://localhost:3000', 'http://127.0.0.1:4321']) assert.ok(isAllowedOrigin(origin, request));
  for (const origin of ['null', '', 'https://kalebcole.com.evil.example', 'https://preview.vercel.app.evil.example', 'https://evil.example/localhost', 'ftp://foo.vercel.app']) assert.equal(isAllowedOrigin(origin, request), false);
});

test('Photon results deduplicate, classify, cap and omit unusable records', () => {
  const feature = properties => ({ properties });
  const cafe = feature({ name: 'Cafe', street: 'First', city: 'Town', osm_value: 'cafe' });
  const features = [null, cafe, cafe, feature({ name: 'Airport', osm_key: 'aeroway' }), ...Array.from({ length: 5 }, (_, index) => feature({ name: `Hall ${index}` }))];
  const results = normalizePhotonResults({ features });
  assert.equal(results.length, 5);
  assert.deepEqual(results[0], { name: 'Cafe', address: 'First, Town', kind: 'cafe' });
  assert.deepEqual(results.map(place => place.kind), ['cafe', 'plane', 'bldg', 'bldg', 'bldg']);
  assert.equal(normalizePhotonReverse({ features: [cafe] }), 'Cafe, First, Town');
  assert.equal(normalizePhotonReverse({ features: [feature({ street: 'First', city: 'Town' })] }), 'First, Town');
  assert.equal(normalizePhotonReverse({}), null);
  assert.deepEqual(normalizePhotonResults(null), []);
});
