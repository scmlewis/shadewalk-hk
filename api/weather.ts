import type { IncomingMessage, ServerResponse } from 'node:http';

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

  try {
    const upstream = await fetch(
      'https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=en',
      {
        headers: { Accept: 'application/json' },
        signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
      },
    );

    if (!upstream.ok) {
      sendJson(res, 502, JSON.stringify({ error: 'Weather service unavailable' }));
      return;
    }

    const body = await upstream.text();
    try {
      JSON.parse(body);
    } catch {
      sendJson(res, 502, JSON.stringify({ error: 'Invalid weather service response' }));
      return;
    }

    sendJson(
      res,
      200,
      body,
      'public, s-maxage=900, stale-while-revalidate=1800',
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
          ? 'Weather service timed out'
          : 'Weather service error',
      }),
    );
  }
}
