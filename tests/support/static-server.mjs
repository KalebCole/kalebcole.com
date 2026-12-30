import { createReadStream, existsSync, readFileSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize } from 'node:path';
import { dist } from './root.mjs';

const types = {
  '.css': 'text/css', '.html': 'text/html', '.js': 'text/javascript', '.mjs': 'text/javascript', '.svg': 'image/svg+xml',
  '.webp': 'image/webp', '.avif': 'image/avif', '.jpg': 'image/jpeg', '.png': 'image/png', '.gif': 'image/gif',
  '.woff2': 'font/woff2', '.mp4': 'video/mp4', '.webm': 'video/webm', '.vtt': 'text/vtt', '.pdf': 'application/pdf',
};

// Static server with byte ranges, so Chrome can read video metadata the way it
// does in production. A page requested with ?__nojs is served with its scripts
// removed: the no-JavaScript reading of the page, while the test itself can
// still run measurement code (CDP's script switch would block that too).
export async function startStaticServer() {
  const server = createServer((request, response) => {
    const requestUrl = new URL(request.url, 'http://localhost');
    const requested = normalize(join(dist, decodeURIComponent(requestUrl.pathname)));
    const file = existsSync(requested) && !requested.endsWith('/') && extname(requested) ? requested : join(requested, 'index.html');
    if (!file.startsWith(dist) || !existsSync(file)) return response.writeHead(404).end();
    if (extname(file) === '.html' && requestUrl.searchParams.has('__nojs')) {
      const html = readFileSync(file, 'utf8').replace(/<script\b(?![^>]*type="application\/ld\+json")[\s\S]*?<\/script>/gi, '');
      return response.writeHead(200, { 'content-type': 'text/html' }).end(html);
    }
    const size = statSync(file).size;
    const headers = { 'content-type': types[extname(file)] ?? 'application/octet-stream', 'accept-ranges': 'bytes' };
    const range = /^bytes=(\d*)-(\d*)$/.exec(request.headers.range ?? '');
    if (range && (range[1] || range[2])) {
      const start = range[1] ? Number(range[1]) : Math.max(0, size - Number(range[2]));
      const end = range[1] && range[2] ? Math.min(Number(range[2]), size - 1) : size - 1;
      if (start >= size || start > end) return response.writeHead(416, { 'content-range': `bytes */${size}` }).end();
      response.writeHead(206, { ...headers, 'content-range': `bytes ${start}-${end}/${size}`, 'content-length': end - start + 1 });
      return createReadStream(file, { start, end }).pipe(response);
    }
    response.writeHead(200, { ...headers, 'content-length': size });
    createReadStream(file).pipe(response);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return { server, origin: `http://127.0.0.1:${server.address().port}` };
}
