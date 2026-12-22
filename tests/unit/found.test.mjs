import assert from 'node:assert/strict';
import test from 'node:test';
import { lookupPlaces } from '../../src/scripts/found-places.mjs';
import items from '../../src/data/found-items.json' with { type: 'json' };
import { MODES, escapeHtml, formatFoundEmail, isAllowedOrigin, normalizePhotonResults, normalizePhotonReverse, publicItem, returnModes, validateFoundSubmission } from '../../src/lib/found.mjs';
import { scanCooldown, scanEmail } from '../../src/lib/found-scan.mjs';

const validate = (extra) => validateFoundSubmission({ itemId: '01', mode: 'lost', ...extra }, items);
test('browser retries only explicitly flagged proxy responses and normalizes direct Photon lookups', async context => {
  const signal = new AbortController().signal;
  const fetcher = context.mock.method(globalThis, 'fetch', async () => Response.json({ results: [] }));
  assert.deepEqual(await lookupPlaces({ q: 'Seattle' }, signal), { results: [] });
  assert.equal(fetcher.mock.callCount(), 1);
  fetcher.mock.mockImplementation(async url => url.startsWith('/api/places?') ? Response.json({ fallback: true }) : Response.json({ features: url.includes('q=') && url.includes('lat=') ? [] : [{ geometry:{coordinates:[2,1]}, properties: { name: 'Market', city: 'Seattle' } }] }));
  assert.deepEqual(await lookupPlaces({ q: 'Pike Place', lat:1.2, lon:2.3 }, signal), { results: [{ name: 'Market', address: 'Seattle', kind: 'pin', lat:1, lon:2 }] });
  assert.match(fetcher.mock.calls.at(-2).arguments[0], /komoot.io\/api\?q=Pike\+Place&lat=1.2&lon=2.3/);
  assert.equal(fetcher.mock.calls.at(-1).arguments[0], 'https://photon.komoot.io/api?q=Pike+Place&limit=10&lang=en');
  assert.deepEqual(await lookupPlaces({ lat: '1', lon: '2' }, signal), { label: 'Market, Seattle' });
  assert.equal(fetcher.mock.calls.at(-1).arguments[0], 'https://photon.komoot.io/reverse?lat=1&lon=2&lang=en');
  fetcher.mock.mockImplementation(async () => new Response(null, { status: 502 }));
  const previous = fetcher.mock.callCount();
  assert.deepEqual(await lookupPlaces({ q: 'Seattle' }, signal), { results: [], fallback: true });
  assert.equal(fetcher.mock.callCount(), previous + 1);
});

test('active item registry matches numbered tags and published copy', () => {
  for (const [id, label, mailMode] of [['01', 'power bank', 'battery'], ['02', 'carry-on', 'standard'], ['03', 'backpack', 'standard']]) {
    assert.deepEqual(items[id], { id, label, mailMode, showItemName: true, lost: false, lostNote: null, active: true });
  }
  for (const [id, item] of Object.entries(items)) {
    assert.match(id, /^\d{2,}$/);
    assert.equal(item.id, id);
  }
  assert.deepEqual(Object.keys(MODES), ['lost', 'nearby', 'mail']);
  assert.ok(!JSON.stringify([MODES, items]).includes(String.fromCodePoint(0x2014)));
});

test('public item defaults, hidden labels and lost notes apply consistently', () => {
  const entry = { id: '04', label: 'hidden type' };
  assert.deepEqual(publicItem(entry), { ...entry, mailMode: 'standard', lost: false, lostNote: null });
  const hidden = { ...entry, showItemName: false, lostNote: '  At the desk  ' };
  assert.equal(publicItem(hidden).label, 'item');
  assert.equal(publicItem(hidden).lostNote, null);
  assert.equal(publicItem({ ...hidden, lost: true }).lostNote, 'At the desk');
  assert.equal(publicItem({ ...hidden, lost: true, lostNote: '  ' }).lostNote, null);
  const mail = formatFoundEmail(hidden, { mode: 'lost' }, 'now');
  assert.match(mail.subject, /#04\] item/);
  assert.doesNotMatch(JSON.stringify(mail), /hidden type/);
  const alert = scanEmail({ ...hidden, lost: true }, new Headers(), new Date('2026-07-04T20:00:00Z'));
  assert.match(alert.text, /Marked lost: yes/);
  assert.match(alert.text, /1:00:00 PM PDT/);
  assert.match(alert.text, /Approximate area: Unknown/);
  assert.doesNotMatch(JSON.stringify(alert), /hidden type|At the desk/);
});

test('battery mail asks for email without promising a label', () => {
  const { mail } = returnModes('battery');
  assert.equal(mail.sub, "Leave your email and I'll send you everything you need, prepaid. Thank you!");
  assert.equal(mail.contactLabel, 'Email');
  assert.doesNotMatch(Object.values(mail).join(' '), /label|drop.off/i);
  assert.equal(returnModes('standard').mail, MODES.mail);
  assert.equal(validate({ mode: 'mail', contact: 'ask for Alex' }).ok, false);
  assert.equal(validate({ mode: 'mail', contact: ' alex@example.org ' }).clean.replyTo, 'alex@example.org');
});

test('cooldown expires at ten minutes and bounds retained keys', () => {
  const seen = scanCooldown(2);
  assert.equal(seen('one', 0), false);
  assert.equal(seen('one', 599999), true);
  assert.equal(seen('one', 600000), false);
  assert.equal(seen('two', 600001), false);
  assert.equal(seen('three', 600002), false);
  assert.equal(seen('one', 600003), false);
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
    assert.equal(validate({ itemId: '02', mode, contact: ' ask for Alex ' }).clean.contact, 'ask for Alex');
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
  assert.equal(email.subject, '[Found #01] power bank (Left at lost and found)');
  assert.equal(email.replyTo, 'friend@example.org');
  assert.match(email.text, /Received: 2026-12-01T10:00:00Z[\s\S]*Note: <desk>/);
  assert.match(email.html, /Note: &lt;desk&gt;/);
});

test('optional pins require a finite pair and generate escaped map links only when selected', () => {
  const submit = coords => validate({ note:'desk', ...coords });
  const absent = submit({}).clean;
  assert.deepEqual([absent.lat, absent.lon], [null, null]);
  assert.doesNotMatch(formatFoundEmail(items['01'], absent, 'now').text, /Coordinates|Maps|OpenStreetMap/);
  for (const coords of [{lat:0}, {lon:0}, {lat:91,lon:0}, {lat:0,lon:-181}, {lat:'1',lon:2}, {lat:NaN,lon:2}]) assert.equal(submit(coords).ok, false);
  const {clean} = submit({lat:0,lon:-12.123456});
  assert.deepEqual([clean.lat,clean.lon], [0,-12.12346]);
  const email = formatFoundEmail(items['01'],clean,'now');
  for (const url of ['https://www.openstreetmap.org/?mlat=0&mlon=-12.12346#map=17/0/-12.12346','https://www.google.com/maps/search/?api=1&query=0,-12.12346']) {
    assert.ok(email.text.includes(url)); assert.ok(email.html.includes(`href="${escapeHtml(url)}"`));
  }
});

test('only exact origins, same-origin, previews and local development are accepted', () => {
  const request = 'https://custom.example/api/found';
  for (const origin of [null, 'https://kalebcole.com', 'https://www.kalebcole.com', 'https://preview.vercel.app', 'https://custom.example', 'http://localhost:3000', 'http://127.0.0.1:4321']) assert.ok(isAllowedOrigin(origin, request));
  for (const origin of ['null', '', 'https://kalebcole.com.evil.example', 'https://preview.vercel.app.evil.example', 'https://evil.example/localhost', 'ftp://foo.vercel.app']) assert.equal(isAllowedOrigin(origin, request), false);
});

test('Photon results deduplicate, classify, cap and omit unusable records', () => {
  const feature = (properties, coordinates = [2,1]) => ({ properties, geometry:{coordinates} });
  const cafe = feature({ name: 'Cafe', street: 'First', city: 'Town', osm_value: 'cafe' });
  const features = [null, cafe, cafe, feature({ name: 'Airport', osm_key: 'aeroway' }), ...Array.from({ length: 12 }, (_, index) => feature({ name: `Hall ${index}` }))];
  const results = normalizePhotonResults({ features });
  assert.equal(results.length, 5);
  assert.equal(normalizePhotonResults({ features }, 10).length, 10);
  assert.deepEqual(normalizePhotonResults({ features }, 0), []);
  assert.deepEqual(results[0], { name: 'Cafe', address: 'First, Town', kind: 'cafe', lat:1, lon:2 });
  assert.deepEqual(results.map(place => place.kind), ['cafe', 'plane', 'pin', 'pin', 'pin']);
  assert.deepEqual(normalizePhotonResults({features:[feature({name:'invalid'}, [0,91]),feature({name:'invalid'}, [181,0]),feature({name:'invalid'}, [null,0])]}), []);
  assert.deepEqual(normalizePhotonResults({features:[feature({name:'A',osm_key:'shop'}),feature({name:'B',osm_value:'park'}),feature({name:'C',osm_key:'building'})]}).map(place=>place.kind), ['shop','park','bldg']);
  assert.equal(normalizePhotonReverse({ features: [cafe] }), 'Cafe, First, Town');
  assert.equal(normalizePhotonReverse({ features: [feature({ street: 'First', city: 'Town' })] }), 'First, Town');
  assert.equal(normalizePhotonReverse({}), null);
  assert.deepEqual(normalizePhotonResults(null), []);
});
