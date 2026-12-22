import type { APIRoute } from 'astro';
import registry from '../../data/found-items.json';
import { formatFoundEmail, isAllowedOrigin, validateFoundSubmission } from '../../lib/found.mjs';

export const prerender = false;
const items: Record<string, (typeof registry)[keyof typeof registry]> = registry;
const failure = (status: number, error: string) => Response.json({ ok: false, error }, { status });

export const POST: APIRoute = async ({ request }) => {
  if (!isAllowedOrigin(request.headers.get('origin'), request.url)) return failure(403, 'Origin not allowed.');
  let body;
  try { body = await request.json(); } catch { return failure(400, 'Invalid JSON.'); }
  const result = validateFoundSubmission(body, items);
  if ('error' in result) return failure(400, result.error);
  if (!result.clean) return Response.json({ ok: true });
  const key = process.env.RESEND_API_KEY || import.meta.env.RESEND_API_KEY;
  if (!key) return failure(503, "Online sending isn't ready yet. Please email found@kalebcole.com directly.");
  const { subject, text, html, replyTo } = formatFoundEmail(items[result.clean.itemId], result.clean, new Date().toISOString());
  try {
    const response = await fetch('https://api.resend.com/emails', {
      method: 'POST', signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ from: "Kaleb's Found Page <found@kalebcole.com>", to: ['found@kalebcole.com'], reply_to: replyTo, subject, text, html }),
    });
    if (response.ok) return Response.json({ ok: true });
  } catch {}
  return failure(502, 'Could not send right now. Please email found@kalebcole.com directly.');
};
