import { coordinates, normalizePhotonResults, normalizePhotonReverse } from '../lib/found.mjs';

export async function lookupPlaces(params, signal) {
  const query = new URLSearchParams(params), search = query.has('q');
  if (search) query.set('limit', '10');
  const empty = search ? { results: [], fallback: true } : { label: null };
  const proxy = await fetch(`/api/places?${query}`, { signal });
  if (!proxy.ok) return empty;
  const data = await proxy.json();
  if (data.fallback !== true || signal.aborted) return data;
  query.set('lang', 'en');
  async function direct() {
    const response = await fetch(`https://photon.komoot.io/${search ? 'api' : 'reverse'}?${query}`, {
      signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]), credentials: 'omit', referrerPolicy: 'no-referrer',
    });
    return response.ok ? response.json() : null;
  }
  let raw = await direct();
  if (!search) return { label: normalizePhotonReverse(raw) };
  let results = normalizePhotonResults(raw, 10);
  if (raw && !results.length && query.has('lat')) {
    query.delete('lat'); query.delete('lon');
    raw = await direct();
    results = normalizePhotonResults(raw, 10);
  }
  return raw ? { results } : empty;
}

const paths = {
  cafe:'M3 6h13v6a6 6 0 0 1-12 0ZM16 7h2a3 3 0 0 1 0 6h-2M3 21h15', shop:'M3 9l2-6h14l2 6ZM5 10v11h14V10M9 21v-7h5v7',
  plane:'m3 13 7-2 4-8 2 1-2 8 6 4-1 2-7-3-4 3-2-1 2-4Z', park:'m12 2-7 9h3l-5 6h8v5h2v-5h8l-5-6h3Z',
  bldg:'M4 21V3h14v18ZM8 7h2m2 0h2m-6 4h2m2 0h2m-5 10v-6h4v6', pin:'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0Zm-5 0a2 2 0 1 0-4 0 2 2 0 0 0 4 0Z',
};
function optionRow(place, index) {
  const option = document.createElement('li'), copy = document.createElement('span');
  const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  const path = document.createElementNS(icon.namespaceURI, 'path');
  for (const [name, value] of Object.entries({ viewBox:'0 0 24 24', width:'20', height:'20', fill:'none', stroke:'currentColor', 'stroke-width':'1.8', 'aria-hidden':'true' })) icon.setAttribute(name, value);
  path.setAttribute('d', paths[place.kind] || paths.pin);
  icon.append(path);
  for (const [tag, value] of [['strong', place.name], ['small', place.address]]) {
    const line = document.createElement(tag); line.textContent = value; copy.append(line);
  }
  option.append(icon, copy);
  option.id = `place-${index}`;
  option.setAttribute('role', 'option'); option.setAttribute('aria-selected', 'false');
  return option;
}

export function setupPlaces(spot, onSelection) {
  const byId = id => document.getElementById(id);
  const list = byId('places'), locate = byId('locBtn'), status = byId('locNote'), searchStatus = byId('searchStatus'), clear = byId('clearSpot');
  let enabled = true, active = -1, timer, search, reverseTimer, reverse, revision = 0;
  let bias, label, selection, map, mapModule;
  let warmed = false;
  const cache = new Map();
  function remember(key, entry) {
    cache.delete(key); cache.set(key, entry);
    if (cache.size > 60) cache.delete(cache.keys().next().value);
  }
  function render(results) {
    active = -1; spot.removeAttribute('aria-activedescendant');
    list.replaceChildren(...results.map((place, index) => {
      const option = optionRow(place, index);
      option.addEventListener('pointerdown', event => event.preventDefault());
      option.addEventListener('click', () => pick(place, 'suggestion', [place.name, place.address].filter(Boolean).join(', ')));
      return option;
    }));
    list.hidden = !results.length;
    if (enabled) spot.setAttribute('aria-expanded', String(!list.hidden));
  }
  function finish(results) {
    render(results); list.removeAttribute('aria-busy');
    searchStatus.textContent = results.length ? `${results.length} suggestions.` : 'No matches. Type it directly or paste a map link.';
  }
  function stopSearch() { clearTimeout(timer); search?.abort(); }
  function close() {
    stopSearch(); render([]); list.removeAttribute('aria-busy'); searchStatus.textContent = '';
  }
  function cancel(keepOptions = false) {
    revision++; if (keepOptions) stopSearch(); else close();
    clearTimeout(reverseTimer); reverse?.abort(); locate.disabled = false; status.textContent = '';
  }
  function forget() { selection = label = null; onSelection(null); map?.hide(); }
  function fill(value) { label = spot.value = value.slice(0, spot.maxLength); clear.hidden = !enabled || !spot.value; }
  function clearLocation() { cancel(); forget(); spot.value = ''; clear.hidden = true; spot.focus(); }
  function loadMap() { return mapModule ??= import('./found-map.mjs'); }
  function warmMap() {
    if (!enabled || warmed) return;
    warmed = true;
    const link = document.createElement('link');
    link.rel = 'preconnect'; link.href = 'https://tile.openstreetmap.org'; document.head.append(link);
    loadMap().catch(() => {});
  }
  function pick(pin, source, value) {
    cancel(); fill(value);
    const selected = selection = { lat:pin.lat, lon:pin.lon, source };
    onSelection(selected);
    byId('pinCoords').textContent = `${pin.lat.toFixed(5)}, ${pin.lon.toFixed(5)}`;
    if (source !== 'adjusted') {
      bias = coordinates(pin.lat, pin.lon, 1);
      loadMap().then(({ setupMap }) => {
        if (selection !== selected) return;
        map ??= setupMap(point => selectPoint(point, 'adjusted'));
        map.show(pin);
      }).catch(() => {});
    }
  }
  function selectPoint(point, source) {
    const pin = coordinates(point.lat, point.lon);
    if (!pin) return;
    pick(pin, source, `${pin.lat.toFixed(5)}, ${pin.lon.toFixed(5)}`);
    const stamp = revision;
    const current = reverse = new AbortController();
    reverseTimer = setTimeout(async () => {
      try {
        const { label: name } = await lookupPlaces(pin, AbortSignal.any([current.signal, AbortSignal.timeout(10000)]));
        if (stamp === revision && name) fill(name);
      } catch {} finally { if (stamp === revision) status.textContent = 'Filled in, edit it if you like.'; }
    }, source === 'adjusted' ? 350 : 0);
  }
  spot.addEventListener('blur', close);
  spot.addEventListener('focus', warmMap);
  locate.addEventListener('focus', warmMap);
  locate.addEventListener('pointerenter', warmMap);
  spot.addEventListener('input', () => {
    cancel(true); if (label !== spot.value) forget(); clear.hidden = !enabled || !spot.value;
    const query = spot.value.trim().replace(/\s+/g, ' ').toLowerCase();
    if (!enabled || query.length < 2 || query.length > 120) return close();
    const scope = `${bias?.lat ?? ''}|${bias?.lon ?? ''}`, key = `${query}|${scope}`;
    const hit = cache.get(key);
    if (hit) { remember(key, hit); finish(hit.results); return; }
    const prefix = [...cache.values()].reverse().find(entry => entry.scope === scope && query.startsWith(entry.query));
    const matches = prefix?.results.filter(place => `${place.name} ${place.address}`.toLowerCase().includes(query));
    if (matches?.length) render(matches);
    searchStatus.textContent = 'Searching...'; list.setAttribute('aria-busy', 'true');
    const current = search = new AbortController();
    timer = setTimeout(async () => {
      let results = [];
      try {
        const data = await lookupPlaces({ q: query, ...bias }, AbortSignal.any([current.signal, AbortSignal.timeout(15000)]));
        if (Array.isArray(data.results)) {
          results = data.results;
          if (!current.signal.aborted && !data.fallback) remember(key, { query, scope, results });
        }
      } catch {}
      if (current.signal.aborted) return;
      finish(results);
    }, 110);
  });
  spot.addEventListener('keydown', event => {
    if (event.key === 'Escape') { close(); return; }
    const count = list.children.length;
    if (!count) return;
    if (event.key === 'Enter' && active >= 0) { event.preventDefault(); list.children[active].click(); }
    if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      active = active < 0 ? (event.key === 'ArrowDown' ? 0 : count - 1) : (active + (event.key === 'ArrowDown' ? 1 : -1) + count) % count;
      Array.from(list.children).forEach((option, index) => option.setAttribute('aria-selected', String(index === active)));
      spot.setAttribute('aria-activedescendant', list.children[active].id);
      list.children[active].scrollIntoView({ block:'nearest' });
    }
  });
  locate.addEventListener('click', () => {
    cancel(); const stamp = revision;
    const fail = () => { if (stamp === revision) { locate.disabled = false; status.textContent = 'Location is off. Search or type a spot instead.'; } };
    if (!navigator.geolocation) return fail();
    locate.disabled = true; status.textContent = 'Looking up your spot...';
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      if (stamp === revision) selectPoint({ lat:coords.latitude, lon:coords.longitude }, 'gps');
    }, fail, { timeout:8000, enableHighAccuracy:true });
  });
  clear.addEventListener('click', clearLocation); byId('changePin').addEventListener('click', clearLocation);
  return { cancel, setMode(mail, battery) {
    cancel();
    const allowLookup = !mail;
    if (enabled !== allowLookup) { forget(); spot.value = ''; }
    enabled = allowLookup; clear.hidden = !enabled || !spot.value;
    byId('locationTools').hidden = mail;
    spot.parentElement.classList.toggle('plain', mail);
    spot.parentElement.hidden = byId('spotLabel').hidden = mail && battery;
    for (const [key, value] of Object.entries({ role:'combobox', 'aria-autocomplete':'list', 'aria-expanded':'false', 'aria-controls':'places' })) {
      if (mail) spot.removeAttribute(key); else spot.setAttribute(key, value);
    }
  } };
}
