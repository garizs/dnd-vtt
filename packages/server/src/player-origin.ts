import type { FastifyInstance, FastifyRequest } from 'fastify';

// The installed sheet stays on its HTTPS origin. Origins do not include the
// /dnd-sheet/ path. A matching Origin is never a substitute for a seat key.
const sheet = 'https://garizs.github.io';
const tile = '/api/table/tiles/:id/:level/:col/:row', hero = '/api/table/hero';
/** What the installed sheet asks for over HTTP: the map and the own hero of the seat, see hero-http.ts. */
const open: Record<string, { method: 'GET' | 'PUT'; headers: string[] }> = {
  [tile]: { method: 'GET', headers: ['Authorization'] },
  [hero]: { method: 'GET', headers: ['Authorization', 'X-Hero-Root'] },
  [hero + '/texts/past']: { method: 'GET', headers: ['Authorization', 'X-Hero-Root'] },
  [hero + '/texts']: { method: 'PUT', headers: ['Authorization', 'Content-Type', 'X-Hero-Root'] },
  [hero + '/books']: { method: 'PUT', headers: ['Authorization', 'Content-Type', 'X-Hero-Root'] },
};

export function isSheetOrigin(req: FastifyRequest) {
  return req.headers.origin === sheet;
}

function sameOrigin(req: FastifyRequest) {
  const { origin, host } = req.headers;
  if (origin === undefined) return true; // Native clients and same-origin GETs.
  if (!host || !origin || origin === 'null') return false;
  try {
    // Use the actual socket protocol and Host. The invitation may have a
    // different LAN address from the browser on the GM's own computer.
    return origin === new URL(req.protocol + '://' + host).origin;
  } catch { return false; }
}

export function registerPlayerOrigin(app: FastifyInstance) {
  app.addHook('onRequest', async (req, reply) => {
    const way = open[req.routeOptions.url ?? ''];
    if (way) reply.header('Vary', req.method === 'OPTIONS'
      ? 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers' : 'Origin');
    if (!isSheetOrigin(req) && sameOrigin(req)) return;

    reply.header('Cache-Control', 'no-store');
    if (!isSheetOrigin(req)) return reply.code(403).send();
    if (req.ws && req.method === 'GET' && req.routeOptions.url === '/api/table') return;
    if (req.ws || !way || (req.method !== way.method && req.method !== 'OPTIONS')) return reply.code(403).send();
    if (req.method !== 'OPTIONS') reply.header('Access-Control-Allow-Origin', sheet);
  });

  // Browsers send the requested header names, not the credential, on OPTIONS.
  // The reads and writes themselves go through the live seat, see maps.ts and hero-http.ts.
  for (const [url, { method, headers }] of Object.entries(open)) app.options(url, async (req, reply) => {
    const asked = req.headers['access-control-request-headers'], known = headers.map(name => name.toLowerCase());
    if (!isSheetOrigin(req) || req.headers['access-control-request-method'] !== method
        || (asked != null && (typeof asked !== 'string' || !asked.split(',').every(name => known.includes(name.trim().toLowerCase()))))) {
      return reply.code(403).send();
    }
    return reply.header('Access-Control-Allow-Origin', sheet)
      .header('Access-Control-Allow-Methods', method)
      .header('Access-Control-Allow-Headers', headers.join(', '))
      .code(204).send();
  });
}
