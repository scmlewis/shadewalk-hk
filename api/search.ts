import type { IncomingMessage, ServerResponse } from 'node:http';

const MAX_QUERY_LEN = 120;
const UPSTREAM_TIMEOUT_MS = 5000;

function sendJson(
  res: ServerResponse,
  status: number,
  body: string,
  cacheControl = 'no-store',
) {
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': cacheControl,
  });
  res.end(body);
}

export default async function handler(
  req: IncomingMessage,
  res: ServerResponse,
) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.setHeader('Allow', 'GET, HEAD');
    sendJson(res, 405, JSON.stringify({ error: 'Method not allowed' }));
    return;
  }

  const url = new URL(req.url || '/', 'http://localhost');
  const q = (url.searchParams.get('q') || '').trim();
  if (!q) {
    sendJson(res, 400, JSON.stringify({ error: 'Missing query parameter q' }));
    return;
  }
  if (q.length > MAX_QUERY_LEN) {
    sendJson(res, 400, JSON.stringify({ error: 'Query parameter q is too long' }));
    return;
  }

  try {
    const upstream = await fetch(
      `https://www.als.gov.hk/lookup?q=${encodeURIComponent(q)}&n=8`,
      {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      },
    );

    if (!upstream.ok) {
      sendJson(res, 502, JSON.stringify({ error: 'Address lookup unavailable' }));
      return;
    }

    const body = await upstream.text();
    try {
      JSON.parse(body);
    } catch {
      sendJson(res, 502, JSON.stringify({ error: 'Invalid address lookup response' }));
      return;
    }

    sendJson(
      res,
      200,
      body,
      'public, s-maxage=3600, stale-while-revalidate=86400',
    );
  } catch (err: unknown) {
    const isTimeout =
      err instanceof Error &&
      (err.name === 'TimeoutError' || err.name === 'AbortError');
    sendJson(
      res,
      isTimeout ? 504 : 502,
      JSON.stringify({
        error: isTimeout
          ? 'Address lookup timed out'
          : 'Address lookup service error',
      }),
    );
  }
}
