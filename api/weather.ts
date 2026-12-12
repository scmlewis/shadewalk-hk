import type { IncomingMessage, ServerResponse } from 'node:http';

export default async function handler(
  _req: IncomingMessage,
  res: ServerResponse,
) {
  try {
    const upstream = await fetch(
      'https://data.weather.gov.hk/weatherAPI/opendata/weather.php?dataType=rhrread&lang=en',
      { headers: { Accept: 'application/json' } },
    );
    const body = await upstream.text();
    res.writeHead(upstream.status, {
      'Content-Type': 'application/json',
      'Cache-Control': 'public, s-maxage=900, stale-while-revalidate=1800',
    });
    res.end(body);
  } catch (err: unknown) {
    res.writeHead(502, { 'Content-Type': 'application/json' });
    res.end(
      JSON.stringify({
        error: err instanceof Error ? err.message : 'Upstream HKO error',
      }),
    );
  }
}
