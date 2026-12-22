import type { APIRoute } from 'astro';
import { coordinates, normalizePhotonResults, normalizePhotonReverse } from '../../lib/found.mjs';

export const prerender = false;

export const GET: APIRoute = async ({ url, request }) => {
  const search = url.searchParams.has('q');
  const useHeaders = search && !url.searchParams.has('lat') && !url.searchParams.has('lon');
  const number = (value: string | null) => Number(value?.trim() || NaN);
  const headerPin = (prefix: string) => coordinates(number(request.headers.get(`${prefix}latitude`)), number(request.headers.get(`${prefix}longitude`)), 1);
  const ipBias = useHeaders ? headerPin('x-vercel-ip-') ?? headerPin('cf-ip') : null;
  const cache = ipBias ? 'private, max-age=300' : 'public, max-age=300, s-maxage=3600, stale-while-revalidate=86400';
  const reply = (data: object, cacheable = search) => Response.json(data, { headers: {
    'Cache-Control': cacheable ? cache : 'no-store',
    ...(useHeaders ? { Vary: 'x-vercel-ip-latitude, x-vercel-ip-longitude, cf-iplatitude, cf-iplongitude' } : {}),
  } });
  const empty = search ? { results: [] } : { label: null };
  const failed = (reason: number | string) => {
    console.warn('places lookup failed', reason);
    return reply({ ...empty, fallback: true }, false);
  };
  const params = new URLSearchParams({ lang: 'en' });
  const pin = ipBias ?? coordinates(number(url.searchParams.get('lat')), number(url.searchParams.get('lon')), search ? 1 : 5);
  if (search) {
    const query = url.searchParams.get('q')!.trim();
    if (query.length < 2 || query.length > 120) return reply(empty);
    params.set('q', query);
    params.set('limit', '10');
  } else if (!pin) return reply(empty);
  if (pin) for (const [key, value] of Object.entries(pin)) params.set(key, String(value));
  try {
    const base = process.env.PHOTON_BASE_URL?.trim() || 'https://photon.komoot.io';
    const upstream = new URL(search ? 'api' : 'reverse', base.replace(/\/?$/, '/'));
    upstream.search = params.toString();
    const fetchPhoton = (url: URL) => fetch(url, { signal: AbortSignal.timeout(4000), headers: {
      'User-Agent': 'kalebcole.com-found/1.0 (https://kalebcole.com; found@kalebcole.com)', 'Accept-Language': 'en',
    } });
    const response = await fetchPhoton(upstream);
    if (!response.ok) return failed(response.status);
    const raw = await response.json();
    if (!search) return reply({ label: normalizePhotonReverse(raw) });
    const results = normalizePhotonResults(raw, 10);
    if (results.length || !pin) return reply({ results });
    const global = new URL(upstream);
    global.searchParams.delete('lat');
    global.searchParams.delete('lon');
    const retry = await fetchPhoton(global);
    return retry.ok ? reply({ results: normalizePhotonResults(await retry.json(), 10) }) : failed(retry.status);
  } catch (error) { return failed(error instanceof Error ? error.name : 'Error'); }
};
