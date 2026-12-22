import type { APIRoute } from 'astro';
import { normalizePhotonResults, normalizePhotonReverse } from '../../lib/found.mjs';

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
  if (search) {
    const query = url.searchParams.get('q')!.trim();
    if (query.length < 2 || query.length > 120) return reply(empty);
    params.set('q', query);
    params.set('limit', '5');
  } else {
    for (const [key, bound] of [['lat', 90], ['lon', 180]] as const) {
      const value = url.searchParams.get(key)?.trim();
      if (!value || !Number.isFinite(Number(value)) || Math.abs(Number(value)) > bound) return reply(empty);
      params.set(key, String(Number(value)));
    }
  }
  try {
    const base = process.env.PHOTON_BASE_URL?.trim() || 'https://photon.komoot.io';
    const upstream = new URL(search ? 'api' : 'reverse', base.replace(/\/?$/, '/'));
    upstream.search = params.toString();
    const response = await fetch(upstream, { signal: AbortSignal.timeout(4000), headers: {
      'User-Agent': 'kalebcole.com-found/1.0 (https://kalebcole.com; found@kalebcole.com)', 'Accept-Language': 'en',
    } });
    if (!response.ok) return failed(response.status);
    const raw = await response.json();
    return reply(search ? { results: normalizePhotonResults(raw) } : { label: normalizePhotonReverse(raw) });
  } catch (error) { return failed(error instanceof Error ? error.name : 'Error'); }
};
