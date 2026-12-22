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

export function validateFoundSubmission(payload, items) {
  if (!payload || typeof payload !== 'object') return invalid('Expected a form submission.');
  if (typeof payload.website === 'string' && payload.website.length) return { ok: true, honeypot: true };
  const { itemId, mode } = payload;
  if (typeof itemId !== 'string' || !Object.hasOwn(items, itemId) || items[itemId].active !== true) return invalid('Unknown item.');
  if (typeof mode !== 'string' || !Object.hasOwn(MODES, mode)) return invalid('Choose a return option.');
  const clean = { itemId, mode };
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
  const text = [subject, `Received: ${nowIso}`, `Spot/Area: ${clean.spot || 'Not provided'}`, `Contact: ${clean.contact || 'Not provided'}`, `Note: ${clean.note || 'Not provided'}`].join('\n');
  return { subject, text, html: `<p>${escapeHtml(text).replaceAll('\n', '<br>')}</p>`, replyTo: clean.replyTo };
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

export function normalizePhotonResults(raw) {
  const results = [], seen = new Set();
  for (const feature of Array.isArray(raw?.features) ? raw.features : []) {
    const place = feature?.properties ?? {};
    const name = parts(place.name || place.street || place.city);
    if (!name) continue;
    const detail = parts(...[place.street, place.district, place.city, place.state, place.country].filter(value => value !== name));
    const key = parts(name, detail).toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    const kind = place.osm_value === 'cafe' ? 'cafe' : place.osm_key === 'aeroway' ? 'plane' : 'bldg';
    results.push({ name, address: detail, kind });
    if (results.length === 5) break;
  }
  return results;
}
