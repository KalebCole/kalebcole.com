import { normalizePhotonResults, normalizePhotonReverse } from '../lib/found.mjs';

export async function lookupPlaces(params, signal) {
  const query = new URLSearchParams(params);
  const search = query.has('q');
  const empty = search ? { results: [] } : { label: null };
  const proxy = await fetch(`/api/places?${query}`, { signal });
  if (!proxy.ok) return empty;
  const data = await proxy.json();
  if (data.fallback !== true || signal.aborted) return data;

  query.set('lang', 'en');
  if (search) query.set('limit', '5');
  const direct = await fetch(`https://photon.komoot.io/${search ? 'api' : 'reverse'}?${query}`, {
    signal: AbortSignal.any([signal, AbortSignal.timeout(4000)]), credentials: 'omit', referrerPolicy: 'no-referrer',
  });
  if (!direct.ok) return empty;
  const raw = await direct.json();
  return search ? { results: normalizePhotonResults(raw) } : { label: normalizePhotonReverse(raw) };
}

export function setupPlaces(spot, list, locate, status) {
  let timer, controller, active = -1, revision = 0;
  function close() {
    clearTimeout(timer);
    controller?.abort();
    active = -1;
    list.replaceChildren();
    list.hidden = true;
    spot.setAttribute('aria-expanded', 'false');
    spot.removeAttribute('aria-activedescendant');
  }
  function choose(option) {
    spot.value = option.textContent.slice(0, spot.maxLength);
    close();
  }
  spot.addEventListener('blur', close);
  spot.addEventListener('input', () => {
    revision++;
    close();
    status.textContent = '';
    const query = spot.value.trim();
    if (query.length < 2 || query.length > 120) return;
    const current = new AbortController();
    controller = current;
    timer = setTimeout(async () => {
      try {
        const { results } = await lookupPlaces({ q: query }, current.signal);
        if (current.signal.aborted) return;
        for (const { name, address } of results) {
          const option = document.createElement('li');
          option.id = `place-${list.children.length}`;
          option.setAttribute('role', 'option');
          option.setAttribute('aria-selected', 'false');
          option.textContent = [name, address].filter(Boolean).join(', ');
          option.addEventListener('pointerdown', event => event.preventDefault());
          option.addEventListener('click', () => choose(option));
          list.append(option);
        }
        list.hidden = !list.children.length;
        spot.setAttribute('aria-expanded', String(!list.hidden));
      } catch { if (!current.signal.aborted) close(); }
    }, 350);
  });
  spot.addEventListener('keydown', event => {
    if (event.key === 'Escape') { close(); return; }
    const count = list.children.length;
    if (!count) return;
    if (event.key === 'Enter' && active >= 0) {
      event.preventDefault();
      choose(list.children[active]);
    } else if (['ArrowDown', 'ArrowUp'].includes(event.key)) {
      event.preventDefault();
      active = active < 0 ? (event.key === 'ArrowDown' ? 0 : count - 1) : (active + (event.key === 'ArrowDown' ? 1 : -1) + count) % count;
      Array.from(list.children).forEach((option, index) => option.setAttribute('aria-selected', String(index === active)));
      spot.setAttribute('aria-activedescendant', list.children[active].id);
    }
  });
  locate.addEventListener('click', () => {
    const stamp = ++revision;
    close();
    const done = (message) => {
      locate.disabled = false;
      if (stamp !== revision) return;
      status.textContent = message;
      spot.focus();
    };
    if (!navigator.geolocation) return done('Location is unavailable. Type your spot instead.');
    locate.disabled = true;
    status.textContent = 'Looking up your spot...';
    navigator.geolocation.getCurrentPosition(async ({ coords }) => {
      if (stamp !== revision) return done('');
      const lat = coords.latitude.toFixed(3), lon = coords.longitude.toFixed(3);
      let label;
      try {
        ({ label } = await lookupPlaces({ lat, lon }, AbortSignal.timeout(10000)));
      } catch { label = null; }
      if (stamp === revision) spot.value = (label || `${lat}, ${lon}`).slice(0, spot.maxLength);
      done('Filled in, edit it if you like.');
    }, error => done(error.code === 1 ? 'Location permission was denied. Type your spot instead.' : 'Could not get your location. Type your spot instead.'), { timeout: 8000 });
  });
  return () => { revision++; close(); status.textContent = ''; };
}
