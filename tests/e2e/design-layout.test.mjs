import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { startStaticServer } from '../support/static-server.mjs';
import { join } from 'node:path';
import test from 'node:test';
import { eventually, spawnTracked, stopTracked, withChrome } from '../support/chrome.mjs';
import { dist, root } from '../support/root.mjs';

// Measured DESIGN.md rules, checked in headless Chrome on the production build.
// Each check waits for a settled page (exact URL, readyState complete, fonts,
// every image decoded, video metadata, finished animations, two frames) before
// it measures, so nothing depends on a fixed sleep. A load that never settles
// fails with its reason instead of measuring a half-loaded page.
const blogSource = join(root, 'src', 'content', 'blog');
const posts = readdirSync(blogSource)
  .filter((file) => file.endsWith('.md'))
  .map((file) => `/blog/${file.replace(/\.md$/, '')}/`);
const routes = ['/', '/blog/', ...posts, '/recommends/', '/projects/', '/privacy/', '/404.html'];
// DESIGN.md, Composition and spacing: "Detailed media breakout: centered on the
// prose column and capped near 56rem." Writing article: "At 760px and below
// they collapse to the container and never widen the page."
const MEDIA_WIDTHS = [1280, 768, 320];
const MEDIA_CAP_REM = 56;
const COMPACT_MAX = 760;
const TOLERANCE = 1;

async function withBrowser(callback) {
  assert.ok(existsSync(dist), 'dist must exist; run the production build first');
  const { server, origin } = await startStaticServer();
  try {
    await withChrome(async (cdp) => {
      // Overlay scrollbars, as on phones: the layout viewport is the full emulated width.
      await cdp.send('Emulation.setScrollbarsHidden', { hidden: true });
      await callback(cdp, origin);
    }, { label: 'design layout browser session', args: ['--autoplay-policy=user-gesture-required'] });
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
}

async function evaluate(cdp, expression) {
  const evaluation = await cdp.send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true });
  assert.ok(!evaluation.exceptionDetails, `page evaluation failed: ${evaluation.exceptionDetails?.exception?.description ?? evaluation.exceptionDetails?.text}`);
  return evaluation.result.value;
}

// Everything the layout depends on, awaited in the page. Lazy images are
// switched to eager so they load now instead of when scrolled to.
const settle = `(async () => {
  const deadline = (ms, what) => new Promise((_, reject) => setTimeout(() => reject(new Error('timed out waiting for ' + what)), ms));
  await Promise.race([document.fonts.ready, deadline(10000, 'fonts')]);
  const images = [...document.images];
  for (const image of images) image.loading = 'eager';
  await Promise.race([Promise.all(images.map(async (image) => {
    if (!image.complete) await new Promise((resolve) => { image.addEventListener('load', resolve, { once: true }); image.addEventListener('error', resolve, { once: true }); });
    if (!image.naturalWidth) throw new Error('image failed to load: ' + image.currentSrc);
    await image.decode().catch(() => {});
  })), deadline(15000, 'images')]);
  await Promise.race([Promise.all([...document.querySelectorAll('video')].map((video) => {
    if (video.preload === 'none' || video.readyState >= 1) return null;
    return new Promise((resolve, reject) => {
      video.addEventListener('loadedmetadata', resolve, { once: true });
      video.addEventListener('error', () => reject(new Error('video failed to load: ' + video.currentSrc)), { once: true });
    });
  })), deadline(15000, 'video metadata')]);
  await Promise.race([Promise.all(document.getAnimations().map((animation) => animation.finished.catch(() => {}))), deadline(10000, 'animations')]);
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  return { href: location.href, readyState: document.readyState };
})()`;

let navigationCount = 0;
async function open(cdp, origin, route, { javascript = true } = {}) {
  const url = new URL(route, origin);
  url.searchParams.set('__design', String(++navigationCount));
  if (!javascript) url.searchParams.set('__nojs', '1');
  await cdp.send('Page.navigate', { url: url.href });
  await eventually(async () => {
    const state = await evaluate(cdp, '({ href: location.href, readyState: document.readyState })');
    assert.equal(state.href, url.href, 'measurement must observe the requested page, not the previous one');
    assert.equal(state.readyState, 'complete');
  }, 20_000);
  const settled = await evaluate(cdp, settle);
  assert.equal(settled.href, url.href, 'page must not navigate away while settling');
}

// The rendered media itself, not its frame: a 720px video centered inside an
// 896px breakout frame passes, the same video left-aligned in it fails.
const measureMedia = `(() => {
  const prose = document.querySelector('.article-page .prose');
  if (!prose) throw new Error('article has no .prose column');
  const box = (element) => { const rect = element.getBoundingClientRect(); return { left: rect.left, right: rect.right, width: rect.width }; };
  const describe = (element) => {
    if (element.matches('figure.x-post')) return 'X post card ' + (element.querySelector('a[href*="/status/"]')?.getAttribute('href') ?? '');
    const source = element.currentSrc || element.getAttribute('src') || element.querySelector('source')?.getAttribute('src') || '';
    return element.localName + ' ' + source.split('/').pop();
  };
  const media = [...prose.querySelectorAll('img, video, iframe, figure.x-post, pre')]
    .filter((element) => !(element.localName === 'img' && element.closest('.x-post')));
  return {
    rootFontSize: parseFloat(getComputedStyle(document.documentElement).fontSize),
    column: box(prose),
    viewport: document.documentElement.clientWidth,
    scrollWidth: document.documentElement.scrollWidth,
    media: media.map((element) => ({ kind: element.localName === 'figure' ? 'x-post' : element.localName, label: describe(element), ...box(element) })),
  };
})()`;

function staticMediaCount(route) {
  const html = readFileSync(join(dist, ...route.split('/').filter(Boolean), 'index.html'), 'utf8');
  const prose = html.match(/<div class="prose">([\s\S]*)<footer class="article-ending">/)?.[1] ?? '';
  const withoutCards = prose.replace(/<figure class="x-post">[\s\S]*?<\/figure>/g, '<figure class="x-post"></figure>');
  return (withoutCards.match(/<(?:img|video|iframe|pre)\b/g) ?? []).length + (prose.match(/<figure class="x-post"/g) ?? []).length;
}

export function mediaFailures(measurement, { route, width, mode }) {
  const failures = [];
  const where = `${route} at ${width}px (${mode})`;
  const cap = MEDIA_CAP_REM * measurement.rootFontSize;
  const columnCenter = (measurement.column.left + measurement.column.right) / 2;
  for (const item of measurement.media) {
    const offset = (item.left + item.right) / 2 - columnCenter;
    if (Math.abs(offset) > TOLERANCE) {
      failures.push(`${where}: ${item.label} is ${offset.toFixed(1)}px off the prose column center (media ${item.left.toFixed(1)}-${item.right.toFixed(1)}, column ${measurement.column.left.toFixed(1)}-${measurement.column.right.toFixed(1)})`);
    }
    if (item.width > cap + TOLERANCE) failures.push(`${where}: ${item.label} is ${item.width.toFixed(1)}px wide, over the ${cap}px (56rem) cap`);
    if (width <= COMPACT_MAX && (item.left < measurement.column.left - TOLERANCE || item.right > measurement.column.right + TOLERANCE)) {
      failures.push(`${where}: ${item.label} (${item.left.toFixed(1)}-${item.right.toFixed(1)}) leaves the ${measurement.column.width.toFixed(1)}px prose column; at 760px and below media stays in the column`);
    }
    if (item.left < -TOLERANCE || item.right > measurement.viewport + TOLERANCE) failures.push(`${where}: ${item.label} runs off the ${measurement.viewport}px viewport`);
  }
  if (measurement.scrollWidth > measurement.viewport) failures.push(`${where}: page scrolls sideways (${measurement.scrollWidth}px > ${measurement.viewport}px)`);
  return failures;
}

test('theme control announces its next action after a system preference change', async () => {
  await withBrowser(async (cdp, origin) => {
    const prefer = value => cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
    const state = `(() => {
      const button = document.querySelector('[data-theme-toggle]');
      return [document.documentElement.dataset.mode, button.getAttribute('aria-label'), button.title];
    })()`;
    const expectMode = (mode, label) => eventually(async () => assert.deepEqual(await evaluate(cdp, state), [mode, label, label]));
    await prefer('light');
    await open(cdp, origin, '/privacy/');
    await expectMode('light', 'Switch to blue-hour mode');
    await prefer('dark');
    await expectMode('dark', 'Switch to light mode');
    await evaluate(cdp, `document.querySelector('[data-theme-toggle]').click()`);
    await expectMode('light', 'Switch to blue-hour mode');
  });
});

test('explicit theme survives system changes for this page when storage is blocked', async () => {
  await withBrowser(async (cdp, origin) => {
    const prefer = value => cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `
      for (const method of ['getItem', 'setItem']) Storage.prototype[method] = () => { throw new DOMException('Blocked', 'SecurityError'); };
      window.systemChanges = [];
      matchMedia('(prefers-color-scheme: dark)').addEventListener('change', event => systemChanges.push(event.matches));` });
    await prefer('dark');
    await open(cdp, origin, '/privacy/');
    const mode = 'document.documentElement.dataset.mode';
    assert.equal(await evaluate(cdp, mode), 'dark');
    await evaluate(cdp, `document.querySelector('[data-theme-toggle]').click()`);
    assert.equal(await evaluate(cdp, mode), 'light');
    await prefer('light');
    await eventually(async () => assert.deepEqual(await evaluate(cdp, 'systemChanges'), [false]));
    await prefer('dark');
    await eventually(async () => assert.deepEqual(await evaluate(cdp, 'systemChanges'), [false, true]));
    assert.equal(await evaluate(cdp, mode), 'light');
    await open(cdp, origin, '/privacy/');
    assert.equal(await evaluate(cdp, mode), 'dark');
  });
});

function measurePlaceSelection() {
  const selected = document.querySelector('#places li[aria-selected=true]');
  const other = document.querySelector('#places li[aria-selected=false]');
  const active = getComputedStyle(selected), inactive = getComputedStyle(other);
  const pixel = document.createElement('canvas').getContext('2d');
  function backgroundLayers(element) {
    return element ? [...backgroundLayers(element.parentElement), getComputedStyle(element).backgroundColor] : [];
  }
  function luminance(layers) {
    pixel.fillStyle = 'white';
    pixel.fillRect(0, 0, 1, 1);
    for (const color of layers) {
      pixel.fillStyle = color;
      pixel.fillRect(0, 0, 1, 1);
    }
    const [red, green, blue] = Array.from(pixel.getImageData(0, 0, 1, 1).data, byte => {
      const channel = byte / 255;
      return channel <= .04045 ? channel / 12.92 : ((channel + .055) / 1.055) ** 2.4;
    });
    return .2126 * red + .7152 * green + .0722 * blue;
  }
  const contrast = (left, right) => (Math.max(left, right) + .05) / (Math.min(left, right) + .05);
  const fills = [backgroundLayers(selected), backgroundLayers(other)];
  function boundaryContrast(edge) {
    const style = `${edge}Style`, width = `${edge}Width`;
    if (['none', 'hidden'].includes(active[style]) || parseFloat(active[width]) <= 0 ||
        (active[style] === inactive[style] && active[width] === inactive[width])) return 0;
    return Math.min(...fills.map(fill => contrast(luminance([...fill, active[`${edge}Color`]]), luminance(fill))));
  }
  return {
    fill: contrast(...fills.map(luminance)),
    outline: boundaryContrast('outline'),
    border: Math.min(...['Top', 'Right', 'Bottom', 'Left'].map(side => boundaryContrast(`border${side}`))),
  };
}

test('finder keyboard place selection has a contrasting boundary', async (context) => {
  await withBrowser(async (cdp, origin) => {
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `
      window.fetch = async () => Response.json({results:[{name:'Park'}, {name:'Square'}]});` });
    for (const mode of ['light', 'dark', 'forced-colors']) {
      await context.test(mode, async () => {
        await cdp.send('Emulation.setEmulatedMedia', { features: [mode === 'forced-colors'
          ? { name: 'forced-colors', value: 'active' } : { name: 'prefers-color-scheme', value: mode }] });
        await open(cdp, origin, '/f/01/');
        await evaluate(cdp, `document.querySelector('#spot').focus()`);
        await cdp.send('Input.insertText', { text: 'pa' });
        await eventually(async () => assert.equal(await evaluate(cdp, `document.querySelectorAll('#places:not([hidden]) li').length`), 2));
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyDown', key: 'ArrowDown' });
        await cdp.send('Input.dispatchKeyEvent', { type: 'keyUp', key: 'ArrowDown' });
        const { outline, border, fill } = await evaluate(cdp, `(${measurePlaceSelection})()`);
        context.diagnostic(`${mode} measured outline contrast: ${outline.toFixed(2)}:1`);
        assert.ok(Math.max(outline, border) >= 3,
          `/f/01/ ${mode}: selected place needs a distinct 3:1 boundary (outline ${outline.toFixed(2)}, border ${border.toFixed(2)}, background ${fill.toFixed(2)})`);
      });
    }
  });
});

test('finder can choose a spot, recover from delivery failure, and confirm a handoff', async () => {
  await withBrowser(async (cdp, origin) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width:390, height:844, deviceScaleFactor:2, mobile:true });
    await cdp.send('Emulation.setEmulatedMedia', { features:[{ name:'prefers-reduced-motion', value:'reduce' }] });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `
      window.tileUrls = [];
      const src = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
      Object.defineProperty(HTMLImageElement.prototype, 'src', {...src, set(value) {
        if (value.startsWith('https://tile.openstreetmap.org/')) {
          tileUrls.push(value); value='data:image/gif;base64,R0lGODlhAQABAAD/ACwAAAAAAQABAAACADs=';
        }
        src.set.call(this,value);
      }});
      window.locationRequests = 0;
      navigator.geolocation.getCurrentPosition = success => {
        window.locationRequests++;
        success({ coords: {latitude: 1.23456, longitude: 2.34567} });
      };
      window.fetch = async (path, options) => {
        if (path.includes('?q=')) { window.query = path; return Response.json({results:[{name:'Cafe',address:'Town',kind:'cafe',lat:12,lon:24}]}); }
        if (path.includes('?lat=')) { window.reverseQuery = path; return Response.json({label:null}); }
        if (path !== '/api/found') throw Error('Unexpected request');
        window.submitted = JSON.parse(options.body);
        return Response.json({ok:!!window.accept}, {status:window.accept ? 200 : 502});
      };` });
    await open(cdp, origin, '/f/01/');
    assert.equal(await evaluate(cdp, 'window.locationRequests'), 0);
    assert.deepEqual(await evaluate(cdp, '[tileUrls.length, locBtn.offsetHeight, pinCard.hidden]'), [0,44,true]);
    await evaluate(cdp, `document.querySelector('[aria-checked=true]').dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowDown'}));
      document.querySelector('#locBtn').click();`);
    await eventually(async () => assert.deepEqual(await evaluate(cdp, '[spot.value, pinCard.hidden, tileUrls.length > 0]'), ['1.23456, 2.34567', false,true]));
    assert.deepEqual(await evaluate(cdp, '[document.documentElement.scrollWidth-innerWidth,document.querySelector(".pin-frame").offsetHeight,getComputedStyle(pinView).touchAction, document.activeElement===spot]'), [0,156,'auto',false]);
    await evaluate(cdp, `adjustPin.click(); pinZoom.firstElementChild.click(); pinView.dispatchEvent(new KeyboardEvent('keydown',{key:'ArrowRight'}));`);
    assert.ok(await evaluate(cdp, `spot.value !== '1.23456, 2.34567' && tileUrls.some(url=>url.includes('/18/')) && getComputedStyle(pinView).touchAction==='none'`));
    await evaluate(cdp, `pinView.scrollIntoView({block:'center'}); new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)))`);
    const [panX,panY,oldPin] = await evaluate(cdp, `const rect=pinView.getBoundingClientRect(); [rect.left+50,rect.top+50,pinCoords.textContent]`);
    await cdp.send('Input.dispatchMouseEvent',{type:'mousePressed',x:panX,y:panY,button:'left',clickCount:1});
    await cdp.send('Input.dispatchMouseEvent',{type:'mouseMoved',x:panX+40,y:panY,buttons:1});
    await cdp.send('Input.dispatchMouseEvent',{type:'mouseReleased',x:panX+40,y:panY,button:'left',clickCount:1});
    await eventually(async () => {
      const [lat,lon,path] = await evaluate(cdp, `[...pinCoords.textContent.split(', '),reverseQuery]`);
      assert.notEqual(`${lat}, ${lon}`,oldPin);
      assert.equal(Number(new URL(path,origin).searchParams.get('lon')),Number(lon));
    });
    await evaluate(cdp, 'changePin.click()');
    assert.deepEqual(await evaluate(cdp, '[spot.value,pinCard.hidden,document.activeElement===spot]'), ['',true,true]);
    await evaluate(cdp, `const spotField = document.querySelector('#spot'); spotField.value='caf'; spotField.dispatchEvent(new Event('input'))`);
    await eventually(async () => assert.equal(await evaluate(cdp, 'spotField.getAttribute("aria-expanded")'), 'true'));
    assert.deepEqual(await evaluate(cdp, `[new URL(query,location.origin).searchParams.get('lat'),new URL(query,location.origin).searchParams.get('lon'),places.querySelector('strong').textContent,places.querySelector('small').textContent,places.firstElementChild.offsetHeight>=44]`), ['1.2','2.3','Cafe','Town',true]);
    await evaluate(cdp, `for (const key of ['ArrowDown','Enter']) spotField.dispatchEvent(new KeyboardEvent('keydown', {key}));
      document.querySelector('#contact').value='friend@example.org'; document.querySelector('#note').value='<desk>';
      document.querySelector('#finder').requestSubmit();`);
    await eventually(async () => assert.equal(await evaluate(cdp, 'document.querySelector("#formError a").hidden'), false));
    assert.equal(await evaluate(cdp, 'document.querySelector("#sent").hidden'), true);
    await evaluate(cdp, 'window.accept=true; document.querySelector("#finder").requestSubmit()');
    await eventually(async () => assert.equal(await evaluate(cdp, 'document.activeElement.textContent'), 'Sent, thank you!'));
    assert.deepEqual(await evaluate(cdp, 'window.submitted'), { itemId:'01', mode:'nearby', spot:'Cafe, Town', contact:'friend@example.org', note:'<desk>', website:'',lat:12,lon:24 });
    assert.equal(await evaluate(cdp, 'document.querySelector("#sent dd:last-child").textContent'), '<desk>');
  });
});

test('place search warms on lookup focus, keeps prefix matches and reuses cached queries', async () => {
  await withBrowser(async (cdp, origin) => {
    await cdp.send('Emulation.setFocusEmulationEnabled', {enabled:true});
    await cdp.send('Network.enable');
    await cdp.send('Network.setBlockedURLs', {urls:['https://tile.openstreetmap.org/*']});
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {source:`
      window.queries = [];
      window.fetch = path => new Promise(resolve => {
        queries.push(path);
        window.answer = names => resolve(Response.json({results:names.map(([name,address]) => ({name,address,lat:1,lon:2,kind:'pin'}))}));
      });
      window.warmState = () => [document.querySelectorAll('link[rel=preconnect][href^="https://tile.openstreetmap.org"]').length,
        performance.getEntriesByType('resource').filter(entry => entry.name.startsWith('https://tile.openstreetmap.org/')).length];
      window.typeQuery = value => { spot.value=value; spot.dispatchEvent(new Event('input')); };
      window.optionsState = () => [places.hidden, places.getAttribute('aria-busy'), ...Array.from(places.querySelectorAll('strong'), row=>row.textContent)];`});
    await open(cdp, origin, '/f/02/');
    assert.deepEqual(await evaluate(cdp,'warmState()'), [0,0]);
    await evaluate(cdp,`document.querySelectorAll('[role=radio]')[2].click(); spot.focus()`);
    assert.deepEqual(await evaluate(cdp,'warmState()'), [0,0]);
    await evaluate(cdp,`spot.blur(); document.querySelectorAll('[role=radio]')[0].click(); spot.focus()`);
    assert.deepEqual(await evaluate(cdp,'warmState()'), [1,0]);
    await evaluate(cdp,`locBtn.focus(); spot.focus(); typeQuery('sea')`);
    assert.deepEqual(await evaluate(cdp,'warmState()'), [1,0]);
    await eventually(async () => assert.equal(await evaluate(cdp,'queries.length'),1));
    await evaluate(cdp,`answer([['Market','Seattle'],['Seaside','Oregon']])`);
    await eventually(async () => assert.deepEqual(await evaluate(cdp,'optionsState()'), [false,null,'Market','Seaside']));
    assert.deepEqual(await evaluate(cdp,`typeQuery('seatt'); optionsState()`), [false,'true','Market']);
    await eventually(async () => assert.equal(await evaluate(cdp,'queries.length'),2));
    assert.deepEqual(await evaluate(cdp,'optionsState()'), [false,'true','Market']);
    await evaluate(cdp,`answer([['Seattle Center','Seattle']])`);
    await eventually(async () => assert.deepEqual(await evaluate(cdp,'optionsState()'), [false,null,'Seattle Center']));
    assert.deepEqual(await evaluate(cdp,`typeQuery(' SEA '); optionsState()`), [false,null,'Market','Seaside']);
    await evaluate(cdp,'new Promise(resolve => setTimeout(resolve, 250))');
    assert.equal(await evaluate(cdp,'queries.length'),2);
  });
});

test('finder shows the shipping note only for mail and keeps the map corner credit', async () => {
  await withBrowser(async (cdp, origin) => {
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: 'dark' }] });
    for (const route of ['/f/01/', '/f/02/', '/f/03/']) {
      await open(cdp, origin, route);
      assert.equal(await evaluate(cdp, 'document.documentElement.dataset.mode'), 'dark', route);
      assert.equal(await evaluate(cdp, `document.querySelectorAll('.topbar, a[href="/"]').length`), 0, `${route} must not link back to the main site`);
      assert.equal(await evaluate(cdp, `document.querySelector('a.skip-link[href="#main-content"]')?.textContent`), 'Skip to content', route);
      const checkMode = async (mode) => {
        assert.deepEqual(await evaluate(cdp, `[
          document.querySelector('[role=radio][aria-checked=true]').dataset.mode,
          document.querySelector('#mailShippingNote').getClientRects().length > 0
        ]`), [mode, mode === 'mail'], route);
      };
      await checkMode('lost');
      assert.equal(await evaluate(cdp, `document.querySelector('#mailShippingNote').textContent`), "I'll cover shipping.", route);
      assert.equal(await evaluate(cdp, `document.querySelector('footer').textContent`), 'Prefer email? found@kalebcole.com', route);
      assert.doesNotMatch(await evaluate(cdp, `document.querySelector('#locationTools').textContent`), /Used once to fill the spot|Place lookup: Photon/, route);
      assert.equal(await evaluate(cdp, `document.querySelector('.pin-frame .map-credit').textContent`), '© OpenStreetMap contributors', route);
      for (const mode of ['mail', 'nearby', 'mail']) {
        await evaluate(cdp, `document.querySelector('[data-mode="${mode}"]').click()`);
        await checkMode(mode);
      }
      assert.ok(await evaluate(cdp, `document.querySelector('#mailShippingNote + #contactLabel') !== null`), route);
      assert.equal(await evaluate(cdp, `document.querySelector('#spot').getClientRects().length > 0`), route !== '/f/01/', route);
      await evaluate(cdp, `document.querySelector('[data-mode="mail"]').dispatchEvent(new KeyboardEvent('keydown', {key:'ArrowRight'}))`);
      await checkMode('lost');
    }
  });
});

test('manual spot entry survives failed lookups and mail modes never send hidden pins', async () => {
  await withBrowser(async (cdp, origin) => {
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', {source:`
      navigator.geolocation.getCurrentPosition = (_,fail) => fail();
      window.fetch = async (path,options) => {
        if (path === '/api/found') window.payload = JSON.parse(options.body);
        return Response.json(path === '/api/found' ? {ok:true} : {results:[]});
      };`});
    for (const id of ['01','02']) {
      await open(cdp, origin, '/f/'+id+'/');
      await evaluate(cdp, `locBtn.click();`);
      assert.equal(await evaluate(cdp, 'locNote.textContent'), 'Location is off. Search or type a spot instead.');
      await evaluate(cdp, `spot.value='Town'; spot.dispatchEvent(new Event('input'))`);
      await eventually(async () => assert.equal(await evaluate(cdp,'searchStatus.textContent'),'No matches. Type it directly or paste a map link.'));
      await evaluate(cdp,'clearSpot.click()');
      assert.deepEqual(await evaluate(cdp,'[spot.value,searchStatus.textContent,document.activeElement===spot]'), ['', '',true]);
      await evaluate(cdp,`document.querySelectorAll('[role=radio]')[2].click()`);
      assert.deepEqual(await evaluate(cdp,'[spot.offsetHeight>0,spot.hasAttribute("aria-expanded"),locationTools.offsetHeight,clearSpot.offsetHeight]'), [id==='02',false,0,0]);
      await evaluate(cdp, `if (spot.offsetHeight) spot.value='Town'; contact.value='friend@example.org'; finder.requestSubmit()`);
      await eventually(async () => assert.deepEqual(await evaluate(cdp,`[payload.spot,'lat' in payload,'lon' in payload]`), [id==='02'?'Town':'',false,false]));
    }
  });
});

test('mobile found page animates and paints retina confetti only with motion enabled', async () => {
  await withBrowser(async (cdp, origin) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width:390, height:844, deviceScaleFactor:2, mobile:true });
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `
      window.entrances = {};
      document.addEventListener('animationstart', event => { window.entrances[event.animationName] = event.target.className; });` });
    for (const preference of ['no-preference', 'reduce']) {
      await cdp.send('Emulation.setEmulatedMedia', { features:[{ name:'prefers-reduced-motion', value:preference }] });
      const url = origin + '/f/01/?motion=' + preference;
      await cdp.send('Page.navigate', { url });
      await eventually(async () => assert.equal(await evaluate(cdp, `location.href === ${JSON.stringify(url)} && document.readyState === 'complete'`), true));
      assert.equal(await evaluate(cdp, 'getComputedStyle(document.querySelector(".wave")).transformOrigin'), '22.4px 25.6px');
      if (preference === 'reduce') {
        assert.deepEqual(await evaluate(cdp, `['.card','.photo-wrap','.wave','.pick'].map(selector => getComputedStyle(document.querySelector(selector)).animationName)`), Array(4).fill('none'));
        assert.equal(await evaluate(cdp, `getComputedStyle(document.querySelector('#confetti')).display`), 'none');
      } else {
        await eventually(async () => assert.equal(await evaluate(cdp, `(() => {
          const canvas = document.querySelector('#confetti');
          if (canvas.width !== 780 || canvas.height !== 1688) return false;
          const rect = document.querySelector('.photo-wrap').getBoundingClientRect();
          const pixels = canvas.getContext('2d').getImageData((rect.left - 35)*2, (rect.top - 35)*2, 320, 320).data;
          return pixels.some((value, index) => index % 4 === 3 && value > 0);
        })()`), true));
        await eventually(async () => assert.deepEqual(await evaluate(cdp, 'window.entrances'), { pop:'card', photoPop:'photo-wrap', rise:'pick', wave:'wave' }));
        assert.equal(await evaluate(cdp, 'document.documentElement.scrollWidth'), 390);
      }
    }
  });
});

test('tag scans wait for visibility, dedupe per tab and skip automation', async () => {
  await withBrowser(async (cdp, origin) => {
    await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: `
      window.scans = [];
      window.state = 'hidden';
      Object.defineProperty(document, 'visibilityState', {get: () => window.state});
      Object.defineProperty(navigator, 'webdriver', {get: () => new URLSearchParams(location.search).has('robot')});
      window.fetch = async (path, options) => { window.scans.push([path, options.method, options.keepalive, JSON.parse(options.body)]); return new Response(null, {status:204}); };` });
    for (const [id, suffix, expected] of [['03', '?robot', false], ['03', '', true], ['02', '', true], ['02', '', false], ['01', '', true]]) {
      await open(cdp, origin, `/f/${id}/${suffix}`);
      assert.equal(await evaluate(cdp, 'scans.length'), 0);
      await evaluate(cdp, `state = 'visible'; document.dispatchEvent(new Event('visibilitychange')); document.dispatchEvent(new Event('visibilitychange'));`);
      assert.deepEqual(await evaluate(cdp, 'scans'), expected ? [['/api/found-scan', 'POST', true, { id }]] : []);
      await evaluate(cdp, `document.querySelector('[data-mode="mail"]').click()`);
      assert.equal(await evaluate(cdp, 'document.querySelector("#contact").type'), id === '01' ? 'email' : 'text');
    }
  });
});

test('media failure reporting catches off-center, oversized, and escaping media', () => {
  const column = { left: 200, right: 880, width: 680 };
  const base = { rootFontSize: 16, column, viewport: 1280, scrollWidth: 1280 };
  assert.deepEqual(mediaFailures({ ...base, media: [{ label: 'centered', left: 280, right: 800, width: 520 }] }, { route: '/r/', width: 1280, mode: 'js' }), []);
  assert.match(mediaFailures({ ...base, media: [{ label: 'left', left: 192, right: 912, width: 720 }] }, { route: '/r/', width: 1280, mode: 'js' })[0], /12\.0px off the prose column center/);
  assert.match(mediaFailures({ ...base, media: [{ label: 'wide', left: 140, right: 940, width: 900 }] }, { route: '/r/', width: 1280, mode: 'js' })[0], /over the 896px \(56rem\) cap/);
  assert.match(mediaFailures({ ...base, viewport: 320, scrollWidth: 320, column: { left: 20, right: 300, width: 280 }, media: [{ label: 'escape', left: 10, right: 310, width: 300 }] }, { route: '/r/', width: 320, mode: 'js' })[0], /leaves the 280\.0px prose column/);
});

test('article media is centered on the prose column and capped at 56rem (DESIGN.md media breakout)', async () => {
  const failures = [];
  let measured = 0;
  await withBrowser(async (cdp, origin) => {
    for (const mode of ['js', 'no-js']) {
      for (const width of MEDIA_WIDTHS) {
        await cdp.send('Emulation.setDeviceMetricsOverride', { width, height: 900, deviceScaleFactor: 1, mobile: false });
        for (const route of posts) {
          await open(cdp, origin, route, { javascript: mode === 'js' });
          const measurement = await evaluate(cdp, measureMedia);
          assert.equal(measurement.media.length, staticMediaCount(route), `${route} at ${width}px (${mode}) must measure every image, video, iframe, code block, and X card in its prose`);
          measured += measurement.media.length;
          failures.push(...mediaFailures(measurement, { route, width, mode }));
        }
      }
    }
  });
  assert.ok(measured > 0, 'at least one published post must contain media for this check to mean anything');
  assert.deepEqual(failures, [], `article media must be centered on the prose column and capped at 56rem:\n${failures.join('\n')}`);
});

test('navigation height, touch targets, and text wrapping follow DESIGN.md on every route', async () => {
  const failures = [];
  await withBrowser(async (cdp, origin) => {
    // Composition and spacing: navigation is at least 86px tall. Shell maximum is
    // 1280px (DESIGN.md Composition and spacing).
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1000, deviceScaleFactor: 1, mobile: false });
    for (const route of routes) {
      await open(cdp, origin, route);
      const nav = await evaluate(cdp, `document.querySelector('nav[aria-label="Primary navigation"]')?.getBoundingClientRect().height ?? 0`);
      if (nav < 86 - TOLERANCE) failures.push(`${route} at 1920px: navigation is ${nav}px tall, under 86px`);
    }
    // Shared navigation: at narrow widths the mode control stays a 44px target;
    // navigation targets (release gates) and Recommends filters reach 44px on coarse pointers.
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 320, height: 740, deviceScaleFactor: 2, mobile: true });
    await cdp.send('Emulation.setTouchEmulationEnabled', { enabled: true, maxTouchPoints: 5 });
    await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'pointer', value: 'coarse' }, { name: 'hover', value: 'none' }] });
    for (const route of routes) {
      await open(cdp, origin, route);
      const value = await evaluate(cdp, `(() => {
        const nav = document.querySelector('nav[aria-label="Primary navigation"]');
        const visible = (element) => { const rect = element.getBoundingClientRect(); const style = getComputedStyle(element); return rect.width > 0 && rect.height > 0 && style.visibility !== 'hidden'; };
        // Typography: text-wrap balance on headings and pretty on prose.
        const wrap = (element) => getComputedStyle(element).textWrapStyle || getComputedStyle(element).textWrap;
        return {
          headings: [...document.querySelectorAll('main :is(h1, h2, h3)')].filter((element) => !wrap(element).includes('balance')).map((element) => element.localName + ' "' + element.textContent.trim().slice(0, 40) + '": ' + wrap(element)),
          prose: [...document.querySelectorAll('.article-page .prose > p')].filter((element) => !wrap(element).includes('pretty')).map((element) => '"' + element.textContent.trim().slice(0, 40) + '": ' + wrap(element)),
          nav: nav.getBoundingClientRect().height,
          targets: [...nav.querySelectorAll('a, button'), ...document.querySelectorAll('[data-recommend-filter]')].filter(visible).map((element) => {
            const rect = element.getBoundingClientRect();
            return { label: (element.getAttribute('aria-label') || element.textContent).trim().replace(/\\s+/g, ' '), button: element.localName === 'button', filter: element.hasAttribute('data-recommend-filter'), width: rect.width, height: rect.height };
          }),
        };
      })()`);
      for (const heading of value.headings) failures.push(`${route}: heading must use text-wrap: balance, ${heading}`);
      for (const paragraph of value.prose) failures.push(`${route}: prose paragraph must use text-wrap: pretty, ${paragraph}`);
      if (value.nav < 86 - TOLERANCE) failures.push(`${route} at 320px: navigation is ${value.nav}px tall, under 86px`);
      if (route === '/recommends/' && value.targets.filter((target) => target.filter).length !== 4) failures.push(`/recommends/ at 320px: expected four visible filter buttons, found ${value.targets.filter((target) => target.filter).length}`);
      if (!value.targets.some((target) => target.button)) failures.push(`${route} at 320px: no visible navigation or mode control button`);
      for (const target of value.targets) {
        if (target.height < 44 - TOLERANCE || (target.button && target.width < 44 - TOLERANCE)) {
          failures.push(`${route} at 320px coarse pointer: "${target.label}" is ${target.width.toFixed(1)}x${target.height.toFixed(1)}px, under the 44px target`);
        }
      }
    }
  });
  assert.deepEqual(failures, [], `navigation, targets, and text wrapping must match DESIGN.md:\n${failures.join('\n')}`);
});

// Records every animation and transition that starts inside the article, from
// before the first script runs: CSS animations and transitions through their
// start events, script animations by wrapping Element.prototype.animate. A
// short animation that finishes during load is still in the history.
export const motionRecorder = `(() => {
  const history = [];
  Object.defineProperty(window, '__articleMotion', { value: history });
  const note = (target, what) => {
    if (target instanceof Element && target.closest('main article')) history.push((target.className || target.localName) + ' ' + what);
  };
  addEventListener('animationstart', (event) => note(event.target, 'animation ' + event.animationName), true);
  addEventListener('transitionrun', (event) => note(event.target, 'transition ' + event.propertyName), true);
  const animate = Element.prototype.animate;
  Element.prototype.animate = function (...args) {
    note(this, 'Element.animate');
    return animate.apply(this, args);
  };
})()`;

// Scroll to the bottom instantly (the site sets scroll-behavior: smooth) and
// wait until the page is really there, then read the history.
const scrollToBottomThenReadMotion = `(async () => {
  const bottom = () => Math.max(0, document.documentElement.scrollHeight - innerHeight);
  window.scrollTo({ top: bottom(), behavior: 'instant' });
  const deadline = performance.now() + 10000;
  while (Math.abs(scrollY - bottom()) > 1) {
    if (performance.now() > deadline) throw new Error('scroll never reached the bottom: ' + scrollY + ' of ' + bottom());
    await new Promise((resolve) => requestAnimationFrame(resolve));
  }
  await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  const running = document.getAnimations()
    .filter((animation) => animation.effect?.target?.closest?.('main article'))
    .map((animation) => (animation.effect.target.className || animation.effect.target.localName) + ' ' + (animation.animationName || animation.constructor.name));
  return { scrollY, bottom: bottom(), motion: [...new Set([...window.__articleMotion, ...running])] };
})()`;

async function articleMotion(cdp, url) {
  const { identifier } = await cdp.send('Page.addScriptToEvaluateOnNewDocument', { source: motionRecorder });
  try {
    await cdp.send('Page.navigate', { url });
    await eventually(async () => {
      const state = await evaluate(cdp, '({ href: location.href, readyState: document.readyState })');
      assert.equal(state.href, url);
      assert.equal(state.readyState, 'complete');
    }, 20_000);
    return await evaluate(cdp, scrollToBottomThenReadMotion);
  } finally {
    await cdp.send('Page.removeScriptToEvaluateOnNewDocument', { identifier });
  }
}

// A page that breaks the rule in the two ways a load-time snapshot misses: a
// 1ms animation that is over before readyState is complete, and an animation
// started only once a smooth-scrolling page reaches its last paragraph.
const motionFixture = `data:text/html,${encodeURIComponent(`<!doctype html>
<style>
  html { scroll-behavior: smooth; }
  @keyframes blink { from { opacity: 0; } to { opacity: 1; } }
  .quick { animation: blink 1ms; }
  .late.seen { animation: blink 5s; }
  p { height: 3000px; }
</style>
<main><article><p class="quick">first</p><p class="late">last</p></article></main>
<script>
  new IntersectionObserver((entries) => entries.forEach((entry) => entry.isIntersecting && entry.target.classList.add('seen')))
    .observe(document.querySelector('.late'));
</script>`)}`;

test('article motion check sees load-time and scroll-triggered animations on a smooth-scrolling page', async () => {
  await withBrowser(async (cdp) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    const result = await articleMotion(cdp, motionFixture);
    assert.ok(result.bottom > 0 && Math.abs(result.scrollY - result.bottom) <= 1, `fixture must be scrolled to the bottom, at ${result.scrollY} of ${result.bottom}`);
    assert.ok(result.motion.includes('quick animation blink'), `the 1ms load animation must be recorded: ${result.motion.join(', ')}`);
    assert.ok(result.motion.some((entry) => entry.startsWith('late seen')), `the scroll-triggered animation must be recorded: ${result.motion.join(', ')}`);
  });
});

// DESIGN.md Writing article / No Article-Page Motion: article prose and media
// remain still. Shared header settle may still run on article routes; this check
// scopes to content inside the article.
test('article content holds still: nothing inside the article animates (DESIGN.md No Article-Page Motion)', async () => {
  const failures = [];
  await withBrowser(async (cdp, origin) => {
    await cdp.send('Emulation.setDeviceMetricsOverride', { width: 1280, height: 900, deviceScaleFactor: 1, mobile: false });
    for (const route of posts) {
      const url = new URL(route, origin);
      url.searchParams.set('__design', String(++navigationCount));
      const { motion } = await articleMotion(cdp, url.href);
      for (const animation of motion) failures.push(`${route}: animation inside the article: ${animation}`);
    }
  });
  assert.deepEqual(failures, [], `article pages must not animate:\n${failures.join('\n')}`);
});

test('browser cleanup finishes when the child has already exited', async () => {
  const tracked = spawnTracked(process.execPath, ['-e', ''], { stdio: 'ignore' });
  await tracked.exited;
  let timer;
  const stopped = await Promise.race([
    stopTracked(tracked).then(() => true),
    new Promise((resolve) => { timer = setTimeout(() => resolve(false), 2000); }),
  ]).finally(() => clearTimeout(timer));
  assert.ok(stopped, 'stopping an already exited child must not wait for an exit event that already fired');
});
