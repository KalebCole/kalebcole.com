import { publicItem } from './found.mjs';

const automated = /bot|crawl|spider|slurp|facebookexternalhit|twitterbot|slackbot|discordbot|whatsapp|telegrambot|imessage|applebot|preview|curl|wget|headless|lighthouse|pingdom|uptime|monitor|python-requests|go-http-client|node-fetch|undici|axios/i;
export function ignoreScan(headers) {
  return automated.test(headers.get('user-agent') || '') || ['purpose', 'sec-purpose', 'x-moz'].some(
    name => /prefetch|preview|prerender/i.test(headers.get(name) || ''));
}

export function scanCooldown(limit = 2048, windowMs = 600000) {
  const expiry = new Map();
  return (key, now) => {
    for (const [oldKey, until] of expiry) {
      if (until > now) break;
      expiry.delete(oldKey);
    }
    if (expiry.has(key)) return true;
    if (expiry.size >= limit) expiry.delete(expiry.keys().next().value);
    expiry.set(key, now + windowMs);
    return false;
  };
}

export function scanEmail(entry, headers, now) {
  const item = publicItem(entry);
  const field = (vercel, cloudflare) => {
    const raw = headers.get(vercel) || headers.get(cloudflare) || '';
    try { return decodeURIComponent(raw).replace(/[\x00-\x1f\x7f]/g, ' ').trim().slice(0, 100); } catch { return ''; }
  };
  const area = [field('x-vercel-ip-city', 'cf-ipcity'), field('x-vercel-ip-country-region', 'cf-region'),
    field('x-vercel-ip-country', 'cf-ipcountry')].filter(Boolean).join(', ');
  const local = new Intl.DateTimeFormat('en-US', { timeZone: 'America/Los_Angeles', dateStyle: 'medium', timeStyle: 'long' }).format(now);
  const subject = `[Scan #${item.id}] ${item.label}`;
  return { subject, text: [subject, `Marked lost: ${item.lost ? 'yes' : 'no'}`, `Time: ${now.toISOString()}`,
    `Los Angeles: ${local}`, `Approximate area: ${area || 'Unknown'}`].join('\n') };
}
