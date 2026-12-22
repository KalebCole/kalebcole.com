import type { APIRoute } from 'astro';
import items from '../../data/found-items.json';
import { ignoreScan, scanCooldown, scanEmail } from '../../lib/found-scan.mjs';

export const prerender = false;
const coolingDown = scanCooldown();
const silent = () => new Response(null, { status: 204 });
export const ALL: APIRoute = () => new Response(null, { status: 405, headers: { Allow: 'POST' } });

export const POST: APIRoute = async ({ request }) => {
  const { headers } = request;
  if ((headers.has('origin') && headers.get('origin') !== new URL(request.url).origin) ||
      (headers.has('sec-fetch-site') && headers.get('sec-fetch-site') !== 'same-origin')) return new Response(null, { status: 403 });
  const payload = await request.json().catch(() => null);
  if (typeof payload?.id !== 'string' || !Object.hasOwn(items, payload.id)) return new Response(null, { status: 404 });
  const item = items[payload.id as keyof typeof items];
  if (!item.active) return new Response(null, { status: 404 });
  const key = process.env.RESEND_API_KEY;
  if (!key || ignoreScan(headers)) return silent();
  const ip = (headers.get('x-vercel-forwarded-for') || headers.get('x-forwarded-for') || headers.get('cf-connecting-ip'))?.split(',')[0].trim();
  const now = new Date();
  if (coolingDown(`${item.id}:${ip || 'unknown'}`, now.getTime())) return silent();
  try {
    await fetch('https://api.resend.com/emails', { method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: "Kaleb's Found Page <found@kalebcole.com>", to: ['found@kalebcole.com'], ...scanEmail(item, headers, now) }) });
  } catch {}
  return silent();
};
