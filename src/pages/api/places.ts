import type { APIRoute } from 'astro';
import { coordinates, normalizePhotonResults, normalizePhotonReverse } from '../../lib/found.mjs';

export const prerender = false;

export const GET: APIRoute = async ({ url }) => {
  const search = url.searchParams.has('q');
  const reply = (data: object, cacheable = search) => Response.json(data, { headers: { 'Cache-Control': cacheable ? 'public, max-age=300' : 'no-store' } });
  const empty = search ? { results: [] } : { label: null };
  const failed = (reason: number | string) => {
    console.warn('places lookup failed', reason);
    return reply({ ...empty, fallback: true }, false);
  };
  const params = new URLSearchParams({ lang: 'en' });
  const number = (key: string) => Number(url.searchParams.get(key)?.trim() || NaN);
  const pin = coordinates(number('lat'), number('lon'), search ? 1 : 5);
  if (search) {
    const query = url.searchParams.get('q')!.trim();
    if (query.length < 2 || query.length > 120) return reply(empty);
    params.set('q', query);
    params.set('limit', '5');
  } else if (!pin) return reply(empty);
  if (pin) for (const [key, value] of Object.entries(pin)) params.set(key, String(value));
  try {
    const base = process.env.PHOTON_BASE_URL?.trim() || 'https://photon.komoot.io';
    const upstream = new URL(search ? 'api' : 'reverse', base.replace(/\/?$/, '/'));
    upstream.search = params.toString();
    const request = (url: URL) => fetch(url, { signal: AbortSignal.timeout(4000), headers: {
      'User-Agent': 'kalebcole.com-found/1.0 (https://kalebcole.com; found@kalebcole.com)', 'Accept-Language': 'en',
    } });
    const response = await request(upstream);
    if (!response.ok) return failed(response.status);
    const raw = await response.json();
    if (!search) return reply({ label: normalizePhotonReverse(raw) });
    const results = normalizePhotonResults(raw);
    if (results.length || !pin) return reply({ results });
    const global = new URL(upstream);
    global.searchParams.delete('lat');
    global.searchParams.delete('lon');
    const retry = await request(global);
    return retry.ok ? reply({ results: normalizePhotonResults(await retry.json()) }) : failed(retry.status);
  } catch (error) { return failed(error instanceof Error ? error.name : 'Error'); }
};
