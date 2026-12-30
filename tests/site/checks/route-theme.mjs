import assert from 'node:assert/strict';
import { join } from 'node:path';
import { eventually, withChrome } from '../../support/chrome.mjs';
import { startStaticServer } from '../../support/static-server.mjs';
import { collect, root, text } from './helpers.mjs';

const lightOnlyExceptions = new Map();

function inspectTheme(source, scheme, lightOnly) {
  const shared = new CSSStyleSheet();
  shared.replaceSync(source);
  const definitions = new Set();
  const sharedNames = new Set();
  const probe = document.createElement('span').style;
  const darkQuery = '(prefers-color-scheme: dark)';
  let ground;
  let hasDarkGround = false;
  function inspect(rules, canonical, media = '') {
    for (const rule of rules) {
      if (rule.cssRules) inspect(rule.cssRules, canonical, rule.media?.mediaText ?? media);
      if (!rule.selectorText) continue;
      for (const name of rule.style) {
        if (!name.startsWith('--')) continue;
        const value = rule.style.getPropertyValue(name).trim();
        probe.color = '';
        probe.color = value;
        const key = [media, rule.selectorText, name, probe.color || value].join('|');
        if (canonical) {
          definitions.add(key);
          sharedNames.add(name);
          if (name === '--ground' && document.documentElement.matches(rule.selectorText) && (!media || matchMedia(media).matches)) ground = value;
        } else if (definitions.has(key)) {
          if (name === '--ground' && media === darkQuery) hasDarkGround = true;
        } else if (sharedNames.has(name) || (probe.color && !value.includes('var(')) || /#[\da-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\(/i.test(value)) {
          throw Error(`page-local palette: ${rule.selectorText} defines ${name}: ${value}`);
        }
      }
    }
  }
  inspect(shared.cssRules, true);
  for (const sheet of document.styleSheets) inspect(sheet.cssRules, false, sheet.media.mediaText);
  if (!lightOnly && !hasDarkGround) throw Error('missing shared prefers-color-scheme: dark ground');
  const tags = [...document.querySelectorAll('meta[name="theme-color"]')].filter(tag => matchMedia(tag.media).matches);
  if (tags.length !== 1 || !CSS.supports('color', tags[0].content)) throw Error(`missing or invalid ${scheme} theme-color`);
  const canvas = document.createElement('canvas').getContext('2d');
  function pixel(color) {
    canvas.clearRect(0, 0, 1, 1);
    canvas.fillStyle = color;
    canvas.fillRect(0, 0, 1, 1);
    return canvas.getImageData(0, 0, 1, 1).data.join(',');
  }
  const body = getComputedStyle(document.body).backgroundColor;
  const background = pixel(body) === '0,0,0,0' ? getComputedStyle(document.documentElement).backgroundColor : body;
  if (pixel(tags[0].content) !== pixel(background)) throw Error(`${scheme} theme-color ${tags[0].content} does not match background ${background}`);
  if (!(lightOnly && scheme === 'dark') && pixel(ground) !== pixel(background)) throw Error(`${scheme} background ${background} must use shared ground ${ground}`);
}

export const check = collect('route-theme', async ({ routes }) => {
  const source = text(join(root, 'src/styles/theme.css'));
  const { server, origin } = await startStaticServer();
  try {
    await withChrome(async cdp => {
      for (const scheme of ['light', 'dark']) {
        await cdp.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value: scheme }] });
        for (const route of routes.keys()) {
          const url = `${origin}${route === '/404' ? '/404.html' : route}?__nojs`;
          await cdp.send('Page.navigate', { url });
          await eventually(async () => {
            const { result } = await cdp.send('Runtime.evaluate', { expression: `location.href === ${JSON.stringify(url)} && document.readyState === 'complete'` });
            assert.ok(result.value, `${route} must finish loading in ${scheme} mode`);
          });
          const exception = lightOnlyExceptions.get(route);
          if (exception) assert.ok(exception.criterion && exception.impact && exception.owner && /^#\d+$/.test(exception.expiryIssue), `${route} incomplete dark-mode exception`);
          const { exceptionDetails } = await cdp.send('Runtime.evaluate', { expression: `(${inspectTheme})(${JSON.stringify(source)}, '${scheme}', ${Boolean(exception)})` });
          assert.ok(!exceptionDetails, `${route}: ${exceptionDetails?.exception?.description}`);
        }
      }
    }, { label: 'built route themes without JavaScript' });
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
