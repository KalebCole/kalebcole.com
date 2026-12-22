import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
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
    assert.ok(html.includes(`Thanks for finding my ${item.shortName}.`));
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
  const get = query => GET({ url:new URL(`https://kalebcole.com/api/places?${query}`) });
  const upstream = context.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url.searchParams.get('lang'), 'en');
    assert.equal(url.pathname, url.searchParams.has('q') ? '/api' : '/reverse');
    return Response.json({ features:[{ properties:{ name:'Cafe', city:'Town' } }] });
  });
  for (const query of ['q=a', `q=${'a'.repeat(121)}`, 'lat=&lon=0', 'lat=90&lon=181', 'lat=-91&lon=0']) await get(query);
  assert.equal(upstream.mock.callCount(), 0);
  const search = await get('q=cafe');
  assert.equal(search.headers.get('cache-control'), 'public, max-age=300');
  assert.deepEqual(await search.json(), { results:[{ name:'Cafe', address:'Town', kind:'bldg' }] });
  const reverse = await get('lat=0&lon=0');
  assert.equal(reverse.headers.get('cache-control'), 'no-store');
  assert.deepEqual(await reverse.json(), { label:'Cafe, Town' });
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
  assert.equal(noMatches.headers.get('cache-control'), 'public, max-age=300');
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
