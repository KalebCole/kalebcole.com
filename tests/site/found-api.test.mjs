import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import test from 'node:test';
import { root } from '../support/root.mjs';
import items from '../../src/data/found-items.json' with { type: 'json' };

const output = join(root, '.vercel/output');
test('active item tags deploy as static pages outside the sitemap', () => {
  const sitemap = readFileSync(join(output, 'static/sitemap-0.xml'), 'utf8');
  assert.doesNotMatch(sitemap, /<loc>https:\/\/kalebcole\.com\/f\//);
  for (const item of Object.values(items).filter(item => item.active)) {
    const html = readFileSync(join(output, 'static/f', item.id, 'index.html'), 'utf8');
    const label = item.showItemName === false ? 'item' : item.label;
    assert.ok(html.includes(`Thanks for finding my ${label}.`));
    assert.ok(html.includes(`Where is my ${label} now?`));
    assert.ok(html.includes(`<title>Found ${label} ${item.id} | Kaleb Cole</title>`));
    assert.doesNotMatch(html + JSON.stringify(item), /\banker\b|\d[\d,]*\s*mAh\b|\$\s*\d/i);
    assert.equal(html.includes('role="note"'), Boolean(item.lost && item.lostNote?.trim()));
    assert.equal(html.includes('send you a prepaid shipping label'), item.mailMode !== 'battery');
    assert.ok(html.includes(`data-item="${item.id}"`));
  }
});

async function endpoint(name) {
  const { routes } = JSON.parse(readFileSync(join(output, 'config.json')));
  const route = routes.find(rule => rule.src && new RegExp(rule.src).test(`/api/${name}`));
  const directory = join(output, 'functions', `${route.dest}.func`);
  const { handler } = JSON.parse(readFileSync(join(directory, '.vc-config.json')));
  const module = await import(new URL(`pages/api/${name}.astro.mjs`, pathToFileURL(join(directory, handler))));
  return module.page();
}

test('hidden item pages escape active lost notices and omit inactive notices entirely', context => {
  const workspace = mkdtempSync(join(tmpdir(), 'found-tag-build-'));
  context.after(() => rmSync(workspace, { recursive: true, force: true }));
  const source = join(workspace, 'src');
  for (const dir of ['pages/f', 'data', 'lib']) mkdirSync(join(source, dir), { recursive: true });
  for (const path of ['pages/f/[id].astro', 'components/ThemeHead.astro', 'lib/found.mjs', 'styles', 'scripts']) cpSync(join(root, 'src', path), join(source, path), { recursive: true });
  symlinkSync(join(root, 'node_modules'), join(workspace, 'node_modules'), 'dir');
  const entry = { label: 'hidden fixture', showItemName: false, lostNote: '<b>fixture notice</b>', active: true };
  writeFileSync(join(source, 'data/found-items.json'), JSON.stringify({ '04': { ...entry, id: '04', lost: true }, '05': { ...entry, id: '05' } }));
  execFileSync(process.execPath, [join(root, 'node_modules/astro/astro.js'), 'build'], { cwd: workspace, stdio: 'pipe' });
  for (const id of ['04', '05']) {
    const html = readFileSync(join(workspace, 'dist/f', id, 'index.html'), 'utf8');
    assert.doesNotMatch(html, /hidden fixture|<b>fixture notice/);
    assert.match(html, /<title>Found item/);
    assert.match(html, /my item now\?/);
    assert.equal(html.includes('role="note">&lt;b&gt;fixture notice&lt;/b&gt;'), id === '04');
    assert.equal(html.includes('fixture notice'), id === '04');
  }
});

test('built scan endpoint silently filters automation and sends only coarse region data once per IP and tag', async context => {
  const { POST, ALL } = await endpoint('found-scan');
  const origin = 'https://kalebcole.com';
  const ip = '192.0.2.10';
  const post = (extra = {}, id = '01') => POST({ request: new Request(`${origin}/api/found-scan`, { method: 'POST',
    headers: { origin, 'sec-fetch-site': 'same-origin', 'user-agent': 'Browser', 'x-forwarded-for': ip, ...extra }, body: JSON.stringify({ id }) }) });
  const original = process.env.RESEND_API_KEY;
  context.after(() => { if (original === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = original; });
  const send = context.mock.method(globalThis, 'fetch', async () => new Response(null, { status: 202 }));
  delete process.env.RESEND_API_KEY;
  assert.equal((await ALL()).status, 405);
  assert.equal((await post({ origin: 'https://outside.example' })).status, 403);
  assert.equal((await post({ 'sec-fetch-site': 'same-site' })).status, 403);
  assert.equal((await post({}, '99')).status, 404);
  assert.equal((await post()).status, 204);
  process.env.RESEND_API_KEY = 'test-only';
  for (const agent of ['HeadlessChrome', 'Slackbot', 'iMessage', 'WhatsApp', 'Python-Requests', 'CURL']) assert.equal((await post({ 'user-agent': agent })).status, 204);
  for (const header of ['purpose', 'sec-purpose', 'x-moz']) assert.equal((await post({ [header]: 'prefetch' })).status, 204);
  assert.equal(send.mock.callCount(), 0);
  assert.equal((await post({ 'x-vercel-ip-city': 'San%20Jos%C3%A9', 'x-vercel-ip-country-region': 'CA', 'x-vercel-ip-country': 'US', 'x-vercel-ip-latitude': 'private-coordinate' })).status, 204);
  await post();
  assert.equal(send.mock.callCount(), 1);
  const [url, options] = send.mock.calls[0].arguments;
  assert.equal(url, 'https://api.resend.com/emails');
  const message = JSON.parse(options.body);
  assert.deepEqual(message.to, ['found@kalebcole.com']);
  assert.equal(message.subject, '[Scan #01] power bank');
  assert.match(message.text, /Marked lost: no\nTime: \d{4}-.*Z\nLos Angeles: .+\nApproximate area: San José, CA, US$/);
  assert.ok(!options.body.includes(ip));
  assert.doesNotMatch(options.body, /private-coordinate|Browser/);
  await post({ 'cf-ipcity': 'Ottawa', 'cf-region': 'ON', 'cf-ipcountry': 'CA' }, '02');
  assert.match(JSON.parse(send.mock.calls[1].arguments[1].body).text, /Ottawa, ON, CA/);
  await post({ 'x-forwarded-for': '192.0.2.11' });
  assert.equal(send.mock.callCount(), 3);
});

test('built sender rejects invalid submissions and reports only confirmed deliveries', async context => {
  const { POST } = await endpoint('found');
  const post = (body, origin = 'https://kalebcole.com') => POST({ request: new Request('https://kalebcole.com/api/found', { method:'POST', headers:{ origin }, body }) });
  const body = JSON.stringify({ itemId:'01', mode:'lost', note:'At the desk', contact:'finder@example.org' });
  const original = process.env.RESEND_API_KEY;
  context.after(() => { if (original === undefined) delete process.env.RESEND_API_KEY; else process.env.RESEND_API_KEY = original; });
  delete process.env.RESEND_API_KEY;
  assert.equal((await post(body, 'https://other.example')).status, 403);
  assert.equal((await post('{')).status, 400);
  assert.equal((await post('{}')).status, 400);
  assert.deepEqual(await (await post('{"website":"bot"}')).json(), { ok:true });
  assert.equal((await post(body)).status, 503);
  process.env.RESEND_API_KEY = 'test-only';
  let upstreamStatus = 403;
  context.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, 'https://api.resend.com/emails');
    const message = JSON.parse(options.body);
    assert.deepEqual(message.to, ['found@kalebcole.com']);
    assert.equal(message.reply_to, 'finder@example.org');
    return new Response('private upstream response', { status:upstreamStatus });
  });
  const failure = await post(body);
  assert.equal(failure.status, 502);
  assert.doesNotMatch(await failure.text(), /private upstream/);
  upstreamStatus = 202;
  assert.deepEqual(await (await post(body)).json(), { ok:true });
});

test('built Photon proxy validates coordinates, caches searches only, and tolerates outages', async context => {
  const { GET } = await endpoint('places');
  const get = (query, headers = {}) => {
    const url = new URL(`https://kalebcole.com/api/places?${query}`);
    return GET({ url, request:new Request(url, { headers }) });
  };
  const shared = 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400';
  const upstream = context.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.searchParams.get('lang'), 'en');
    assert.equal(url.pathname, url.searchParams.has('q') ? '/api' : '/reverse');
    if (url.searchParams.has('q')) assert.equal(url.searchParams.get('limit'), '10');
    return Response.json({ features:url.searchParams.has('lat') && url.searchParams.has('q') ? [] : [{ geometry:{coordinates:[-122,47]}, properties:{ name:'Cafe', city:'Town' } }] });
  });
  for (const query of ['q=a', `q=${'a'.repeat(121)}`, 'lat=&lon=0', 'lat=90&lon=181', 'lat=-91&lon=0']) await get(query);
  assert.equal(upstream.mock.callCount(), 0);
  const search = await get('q=cafe');
  assert.equal(search.headers.get('cache-control'), shared);
  const matches = { results:[{ name:'Cafe', address:'Town', kind:'pin', lat:47, lon:-122 }] };
  assert.deepEqual(await search.json(), matches);
  const vercel = { 'x-vercel-ip-latitude':'12.3456', 'x-vercel-ip-longitude':'-98.7654' };
  const explicit = await get('q=cafe&lat=47.6094&lon=-122.3414', vercel);
  assert.equal(explicit.headers.get('cache-control'), shared);
  assert.deepEqual(await explicit.json(), matches);
  const [biased, global] = upstream.mock.calls.slice(-2).map(call => call.arguments[0].searchParams);
  assert.deepEqual([biased.get('lat'), biased.get('lon')], ['47.6','-122.3']);
  assert.ok(!global.has('lat') && !global.has('lon'));
  for (const headers of [vercel, { 'cf-iplatitude':'12.3456', 'cf-iplongitude':'-98.7654' }]) {
    const regional = await get('q=cafe', headers);
    assert.deepEqual(await regional.json(), matches);
    assert.equal(regional.headers.get('cache-control'), 'private, max-age=300');
    const [local, retry] = upstream.mock.calls.slice(-2).map(call => call.arguments[0].searchParams);
    assert.deepEqual([local.get('lat'), local.get('lon')], ['12.3','-98.8']);
    assert.ok(!retry.has('lat') && !retry.has('lon'));
  }
  const invalidHeaders = await get('q=cafe', { ...vercel, 'x-vercel-ip-latitude':'91' });
  assert.equal(invalidHeaders.headers.get('cache-control'), shared);
  assert.ok(!upstream.mock.calls.at(-1).arguments[0].searchParams.has('lon'));
  assert.deepEqual(await (await get('q=cafe&lat=91&lon=0')).json(), matches);
  assert.ok(!upstream.mock.calls.at(-1).arguments[0].searchParams.has('lat'));
  const reverse = await get('lat=0&lon=0');
  assert.equal(reverse.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await reverse.json(), { label:'Cafe, Town' });
  upstream.mock.mockImplementation(async () => Response.json({ features:Array.from({ length:12 }, (_, index) => ({
    geometry:{ coordinates:[2,1] }, properties:{ name:`Market ${index}` },
  })) }));
  const localMatches = await get('q=market', vercel);
  assert.equal(localMatches.headers.get('cache-control'), 'private, max-age=300');
  assert.equal((await localMatches.json()).results.length, 10);
  const originalBase = process.env.PHOTON_BASE_URL;
  try {
    for (const [base, expected] of [[undefined, 'https://photon.komoot.io/api'], ['', 'https://photon.komoot.io/api'], ['https://example.org/photon', 'https://example.org/photon/api']]) {
      if (base === undefined) delete process.env.PHOTON_BASE_URL;
      else process.env.PHOTON_BASE_URL = base;
      upstream.mock.mockImplementation(async () => Response.json({ features:[] }));
      await get('q=cafe');
      const [url] = upstream.mock.calls.at(-1).arguments;
      assert.equal(url.origin + url.pathname, expected);
    }
  } finally {
    if (originalBase === undefined) delete process.env.PHOTON_BASE_URL;
    else process.env.PHOTON_BASE_URL = originalBase;
  }
  const warn = context.mock.method(console, 'warn', () => {});
  upstream.mock.mockImplementation(async () => Response.json({ features:[] }));
  const noMatches = await get('q=cafe');
  assert.deepEqual(await noMatches.json(), { results:[] });
  assert.equal(noMatches.headers.get('cache-control'), shared);
  assert.equal(warn.mock.callCount(), 0);

  for (const [query, fetcher, expected, reason] of [
    ['q=cafe', async () => new Response(null, { status:429 }), { results:[] }, 429],
    ['lat=0&lon=0', async () => { throw new DOMException('private upstream details', 'TimeoutError'); }, { label:null }, 'TimeoutError'],
  ]) {
    upstream.mock.mockImplementation(fetcher);
    const failure = await get(query);
    assert.equal(failure.status, 200);
    assert.equal(failure.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await failure.json(), { ...expected, fallback:true });
    assert.deepEqual(warn.mock.calls.at(-1).arguments, ['places lookup failed', reason]);
  }
});
