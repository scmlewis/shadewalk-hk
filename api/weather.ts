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
    const [rhrreadRes, warnsumRes] = await Promise.all([
      fetch(
        'https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=en',
        {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        },
      ),
      fetch(
        'https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=warnsum&lang=en',
        {
          headers: { Accept: 'application/json' },
          signal: AbortSignal.timeout(UPSTREAM_TIMEOUT_MS),
        },
      ).catch(() => null),
    ]);

    if (!rhrreadRes.ok) {
      sendJson(res, 502, JSON.stringify({ error: 'Weather service unavailable' }));
      return;
    }

    const rhrreadText = await rhrreadRes.text();
    let rhrreadJson: Record<string, unknown>;
    try {
      const parsed: unknown = JSON.parse(rhrreadText);
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new Error('Unexpected payload');
      }
      rhrreadJson = parsed as Record<string, unknown>;
    } catch {
      sendJson(res, 502, JSON.stringify({ error: 'Invalid weather service response' }));
      return;
    }

    let warnsum: Record<string, unknown> = {};
    if (warnsumRes && warnsumRes.ok) {
      try {
        const wParsed: unknown = await warnsumRes.json();
        if (wParsed && typeof wParsed === 'object' && !Array.isArray(wParsed)) {
          warnsum = wParsed as Record<string, unknown>;
        }
      } catch {
        // Ignore warnsum parse errors and return base weather data
      }
    }

    sendJson(
      res,
      200,
      JSON.stringify({ ...rhrreadJson, warnsum }),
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
