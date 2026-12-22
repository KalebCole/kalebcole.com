export const MODES = {
  lost: {
    choice: 'Left at lost and found', sub: 'Front desk, counter, or lost and found bin',
    step2: 'Share where you left it', spotLabel: 'Where did you leave it?', spotPh: 'Search a cafe, building, or airport',
    contactLabel: 'Contact', contactOpt: 'Optional, if you want a thank you', contactPh: 'Phone or email',
    notePh: 'Barista name, hours, or where to ask', sent: "You're awesome. Kaleb will grab it from there.",
  },
  nearby: {
    choice: 'I have it nearby', sub: 'You kept it and can hand it off',
    step2: 'Share where you are', spotLabel: 'Where are you?', spotPh: 'Search a cafe, neighborhood, or landmark',
    contactLabel: 'Phone or email', contactOpt: 'So Kaleb can reach you', contactPh: 'Phone or email',
    notePh: 'Best time to meet, or a landmark nearby', sent: "You're awesome. Kaleb will reach out to meet up.",
  },
  mail: {
    choice: 'I can mail it', sub: "I'll send you a prepaid shipping label",
    step2: 'Share where to send a label', spotLabel: 'Your city or area', spotPh: 'City or neighborhood',
    contactLabel: 'Phone or email', contactOpt: 'For the prepaid shipping label', contactPh: 'Email for the prepaid label, or phone',
    notePh: 'Anything Kaleb should know', sent: "You're awesome. Kaleb will email you a prepaid label.",
  },
};

const invalid = (error) => ({ ok: false, error });
export function publicItem({ id, label, showItemName = true, mailMode = 'standard', lost = false, lostNote = null }) {
  return { id, label: showItemName ? label : 'item', mailMode, lost,
    lostNote: lost && typeof lostNote === 'string' ? lostNote.trim() || null : null };
}

export function returnModes(mailMode) {
  if (mailMode !== 'battery') return MODES;
  return { ...MODES, mail: { ...MODES.mail,
    sub: "Leave your email and I'll send you everything you need, prepaid. Thank you!",
    step2: 'Share your email', contactLabel: 'Email', contactOpt: 'So Kaleb can arrange shipping',
    contactPh: 'you@example.com', sent: "You're awesome. Kaleb will email you about shipping.",
  } };
}

export function coordinates(lat, lon, digits = 5) {
  if (!Number.isFinite(lat) || Math.abs(lat) > 90 || !Number.isFinite(lon) || Math.abs(lon) > 180) return null;
  return { lat: Number(lat.toFixed(digits)), lon: Number(lon.toFixed(digits)) };
}

export function validateFoundSubmission(payload, items) {
  if (!payload || typeof payload !== 'object') return invalid('Expected a form submission.');
  if (typeof payload.website === 'string' && payload.website.length) return { ok: true, honeypot: true };
  const { itemId, mode } = payload;
  if (typeof itemId !== 'string' || !Object.hasOwn(items, itemId) || items[itemId].active !== true) return invalid('Unknown item.');
  if (typeof mode !== 'string' || !Object.hasOwn(MODES, mode)) return invalid('Choose a return option.');
  const pin = coordinates(payload.lat, payload.lon);
  if (!pin && (payload.lat != null || payload.lon != null)) return invalid('Please check the selected coordinates.');
  const clean = { itemId, mode, lat: pin?.lat ?? null, lon: pin?.lon ?? null };
  for (const [field, limit] of Object.entries({ spot: 250, contact: 250, note: 1000 })) {
    const value = payload[field] ?? '';
    if (typeof value !== 'string' || value.trim().length > limit) return invalid(`Please check the ${field} field (maximum ${limit} characters).`);
    clean[field] = value.trim();
  }
  if (mode === 'lost' && !clean.spot && !clean.note) return invalid('Add a spot or a note so Kaleb knows where to look.');
  clean.replyTo = /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean.contact) ? clean.contact : undefined;
  if (mode === 'mail' && items[itemId].mailMode === 'battery' && !clean.replyTo) return invalid('Add an email address so Kaleb can arrange shipping.');
  if (mode !== 'lost' && !clean.contact) return invalid('Add a phone number or email so Kaleb can reach you.');
  return { ok: true, clean };
}

export function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value).replace(/[&<>"']/g, (char) => entities[char]);
}

export function formatFoundEmail(item, clean, nowIso) {
  const choice = MODES[clean.mode].choice;
  const subject = `[Found #${item.id}] ${publicItem(item).label} (${choice})`;
  const lines = [subject, `Received: ${nowIso}`, `Spot/Area: ${clean.spot || 'Not provided'}`, `Contact: ${clean.contact || 'Not provided'}`, `Note: ${clean.note || 'Not provided'}`];
  const links = [];
  const pin = coordinates(clean.lat, clean.lon);
  if (pin) {
    const { lat, lon } = pin;
    lines.push(`Coordinates: ${lat}, ${lon}`);
    links.push(['OpenStreetMap', `https://www.openstreetmap.org/?mlat=${lat}&mlon=${lon}#map=17/${lat}/${lon}`], ['Google Maps', `https://www.google.com/maps/search/?api=1&query=${lat},${lon}`]);
  }
  return { subject, text: [...lines, ...links.map(([name, url]) => `${name}: ${url}`)].join('\n'),
    html: `<p>${[escapeHtml(lines.join('\n')).replaceAll('\n', '<br>'), ...links.map(([name, url]) => `<a href="${escapeHtml(url)}">${name}</a>`)].join('<br>')}</p>`, replyTo: clean.replyTo };
}

export function isAllowedOrigin(originHeader, requestUrl) {
  if (originHeader === null || originHeader === undefined) return true;
  try {
    const url = new URL(originHeader);
    if (url.origin !== originHeader || !['https:', 'http:'].includes(url.protocol)) return false;
    return url.origin === new URL(requestUrl).origin || ['https://kalebcole.com', 'https://www.kalebcole.com'].includes(url.origin)
      || (url.protocol === 'https:' && url.hostname.endsWith('.vercel.app') && !url.port)
      || (url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname));
  } catch { return false; }
}

const parts = (...values) => [...new Set(values.filter((value) => typeof value === 'string').map((value) => value.trim()).filter(Boolean))].join(', ');
export function normalizePhotonReverse(raw) {
  const place = raw?.features?.[0]?.properties ?? {};
  return parts(place.name, place.street, place.district, place.city || place.county) || null;
}

export function normalizePhotonResults(raw, limit = 5) {
  const results = [], seen = new Set();
  if (!Number.isInteger(limit) || limit < 1) return results;
  for (const feature of Array.isArray(raw?.features) ? raw.features : []) {
    const place = feature?.properties ?? {};
    const name = parts(place.name || place.street || place.city);
    const position = feature?.geometry?.coordinates;
    const pin = coordinates(position?.[1], position?.[0]);
    if (!name || !pin) continue;
    const detail = parts(...[place.street, place.district, place.city, place.state, place.country].filter(value => value !== name));
    const key = parts(name, detail).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const kind = ['cafe', 'restaurant', 'fast_food', 'bar', 'pub'].includes(place.osm_value) ? 'cafe'
      : place.osm_key === 'shop' ? 'shop' : ['aeroway', 'public_transport', 'railway'].includes(place.osm_key) || place.osm_value === 'bus_stop' ? 'plane'
      : place.osm_value === 'park' ? 'park' : place.osm_key === 'building' || place.type === 'house' ? 'bldg' : 'pin';
    results.push({ name, address: detail, kind, ...pin });
    if (results.length === limit) break;
  }
  return results;
}
