import { randomBytes } from 'node:crypto';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify, { type FastifyRequest } from 'fastify';
import { SCHEMA_VERSION } from '@vtt/shared';
import type { Watch } from './campaigns.ts';
import { registerTable, type Bench } from './table.ts';
import { registerTrial } from './trial.ts';

export interface HostOptions {
  root: string;
  db: string;
  port: number;
  address?: string | { ip: string; iface: string }[];
  secureOrigin?: string;
  onReady?: () => void;
  /** The one-time address the GM has been given before this table could start, see launch. */
  ticket?: string;
  /** The process that starts the table again when it falls. */
  watch?: Watch;
}

// One authoritative host for the source distribution and the Windows executable.
// With a separate TLS listener the plaintext endpoint remains loopback-only.
export async function createApp({ root, db, port, address, secureOrigin, onReady, ticket: given, watch }: HostOptions) {
  const app = Fastify({ bodyLimit: 5 * 1024 * 1024 });
  try {
    app.get('/api/health', async () => ({ ok: true, schema: SCHEMA_VERSION }));
    await app.register(fastifyStatic, { root,
      // The name of a built file carries its content: a phone without Wi-Fi keeps the drawings it has seen.
      setHeaders: (reply, path) => { if (/[\\/]assets[\\/]/.test(path)) reply.header('Cache-Control', 'public, max-age=31536000, immutable'); } });
    await app.register(websocket, { options: { maxPayload: 4 * 1024 * 1024 } });
    // A bare URL is never an invitation. Only an explicit launch by the
    // local application can create a short-lived, single-use desktop ticket.
    let origin = '';
    const local = (req: FastifyRequest) => !('encrypted' in req.raw.socket && req.raw.socket.encrypted) && req.ip === '127.0.0.1' && 'http://' + req.headers.host === origin;
    const desktop = (req: FastifyRequest) => local(req) && req.headers.origin === origin;
    const tickets = new Map<string, { used: boolean; expires: number }>();
    const expiry = setInterval(() => {
      for (const [token, ticket] of tickets) if (ticket.expires <= Date.now()) tickets.delete(token);
    }, 30_000).unref();
    app.addHook('onClose', async () => { clearInterval(expiry); tickets.clear(); });
    function launch(ticket = randomBytes(24).toString('hex')) {
      tickets.set(ticket, { used: false, expires: Date.now() + 90_000 });
      return origin + '/gm/open/' + ticket;
    }
    function redeem(ticket: string, req: FastifyRequest) {
      const entry = tickets.get(ticket);
      if (!desktop(req) || !entry || entry.used || entry.expires <= Date.now()) return false;
      entry.used = true;
      return true;
    }
    app.get('/', (req, reply) => reply.redirect(local(req) ? '/gm' : '/sheet/'));
    app.get('/gm/open/:ticket', (req, reply) => {
      reply.header('Cache-Control', 'no-store').header('Referrer-Policy', 'no-referrer');
      if (!local(req)) return reply.code(404).send();
      return reply.sendFile('table.html', { cacheControl: false });
    });
    app.post('/api/table/desktop-ready', async (req, reply) => {
      const ticket = req.headers['x-table-launch'];
      const entry = typeof ticket === 'string' && tickets.get(ticket);
      if (!desktop(req) || typeof ticket !== 'string' || !entry || !entry.used || entry.expires <= Date.now()
          || req.headers.authorization !== 'Bearer ' + gm) return reply.code(403).send();
      tickets.delete(ticket);
      onReady?.();
      return reply.code(204).send();
    });
    app.get('/sheet', (req, reply) => reply.redirect('/sheet/' + new URL(req.url, 'http://localhost').search));
    // A WebSocket close publishes once more after server.address() becomes null.
    let boundPort = port;
    const adapters = typeof address === 'string' ? [{ ip: address, iface: '' }] : address ?? [];
    let bench: Bench | undefined;
    const gm = registerTable(app, db, () => {
      if (secureOrigin) return secureOrigin;
      if (!adapters.length) return 'http://localhost:' + boundPort;
      return adapters.map(a => ({ origin: 'http://' + a.ip + ':' + boundPort, label: a.iface }));
    }, redeem, watch, table => { bench = table; });
    await registerTrial(app, bench!, gm);
    const lan = adapters.some(a => a.ip !== '127.0.0.1');
    if (given) launch(given);
    await app.listen({ host: lan && !secureOrigin ? '0.0.0.0' : '127.0.0.1', port });
    const bound = app.server.address();
    if (!bound || typeof bound === 'string') throw Error('Не удалось определить порт стола.');
    boundPort = bound.port;
    origin = 'http://127.0.0.1:' + boundPort;
    return { app, gm, origin, launch: () => launch(), waiting: (url: string) => tickets.has(url.split('/').at(-1) ?? '') };
  } catch (error) {
    await app.close();
    throw error;
  }
}
