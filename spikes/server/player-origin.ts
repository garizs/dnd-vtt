import type { FastifyInstance, FastifyRequest } from 'fastify';

// The installed sheet stays on its HTTPS origin. Origins do not include the
// /dnd-sheet/ path. A matching Origin is never a substitute for a seat key.
const sheet = 'https://garizs.github.io';
const tile = '/api/table/tiles/:id/:level/:col/:row';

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
    const isTile = req.routeOptions.url === tile;
    if (isTile) reply.header('Vary', req.method === 'OPTIONS'
      ? 'Origin, Access-Control-Request-Method, Access-Control-Request-Headers' : 'Origin');
    if (!isSheetOrigin(req) && sameOrigin(req)) return;

    reply.header('Cache-Control', 'no-store');
    if (!isSheetOrigin(req)) return reply.code(403).send();
    if (req.ws && req.method === 'GET' && req.routeOptions.url === '/api/table') return;
    if (req.ws || !isTile || (req.method !== 'GET' && req.method !== 'OPTIONS')) return reply.code(403).send();
    if (req.method === 'GET') reply.header('Access-Control-Allow-Origin', sheet);
  });

  // Browsers send the requested header names, not the credential, on OPTIONS.
  // All actual tile reads go through the live seat and fog checks in maps.ts.
  app.options(tile, async (req, reply) => {
    const headers = req.headers['access-control-request-headers'];
    if (!isSheetOrigin(req) || req.headers['access-control-request-method'] !== 'GET'
        || (headers != null && (typeof headers !== 'string' || headers.trim().toLowerCase() !== 'authorization'))) {
      return reply.code(403).send();
    }
    return reply.header('Access-Control-Allow-Origin', sheet)
      .header('Access-Control-Allow-Methods', 'GET')
      .header('Access-Control-Allow-Headers', 'Authorization')
      .code(204).send();
  });
}
