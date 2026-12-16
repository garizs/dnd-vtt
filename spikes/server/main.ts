/**
 * Stage 0 lab server: serves the spike pages over HTTPS (if .data/cert exists) or HTTP,
 * tiles from .data/tiles, a WebSocket for latency tests and /api/report for measurements.
 *
 *   pnpm lab                 build the pages and start (HTTPS :443 with a certificate, else HTTP :8080)
 *   pnpm lab -- --port 8443  another port
 */
import { randomBytes } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';
import fastifyStatic from '@fastify/static';
import fastifyWebsocket from '@fastify/websocket';
import Fastify, { type FastifyInstance } from 'fastify';
import QRCode from 'qrcode';
import type { WebSocket } from 'ws';
import { lanAddresses } from '@vtt/server/lan.ts';
import { registerTable } from '@vtt/server/table.ts';
import { args, DATA, CERT_DIR, ensureDir, REPORTS_DIR, TILES_DIR, WEB_DIST } from './paths.ts';

const a = args();
const certFile = resolve(CERT_DIR, 'fullchain.pem');
const keyFile = resolve(CERT_DIR, 'privkey.pem');
const https = existsSync(certFile) && existsSync(keyFile) && a.http !== true;
const certInfo = https ? (JSON.parse(readFileSync(resolve(CERT_DIR, 'info.json'), 'utf8')) as { domain: string; staging: boolean }) : null;
const port = Number(a.port ?? (https ? 443 : 8080));

const app = (
  https
    ? Fastify({ https: { cert: readFileSync(certFile), key: readFileSync(keyFile) }, bodyLimit: 5 * 1024 * 1024 })
    : Fastify({ bodyLimit: 5 * 1024 * 1024 })
) as unknown as FastifyInstance;

if (!existsSync(WEB_DIST)) {
  console.error('Нет spikes/dist-web: запустите pnpm lab (он собирает страницы) или pnpm lab:build');
  process.exit(1);
}
await app.register(fastifyStatic, { root: WEB_DIST, prefix: '/' });
await app.register(fastifyStatic, {
  root: ensureDir(TILES_DIR),
  prefix: '/tiles/',
  decorateReply: false,
  maxAge: '7d',
  immutable: true,
});
await app.register(fastifyWebsocket, { options: { maxPayload: 4 * 1024 * 1024 } });

const lan = lanAddresses();
const local = `http://localhost:${port}`;
const address = a.lan ?? lan[0]?.ip;
const origin = certInfo
  ? `https://${certInfo.domain}${port === 443 ? '' : ':' + port}`
  : address ? `http://${address}:${port}` : local;
const gmKey = registerTable(app, resolve(DATA, 'rehearsal.sqlite'), origin);

// ---- WebSocket: ping echo + token-move relay from phones to /display ----
type Role = 'display' | 'phone' | 'other';
const clients = new Map<WebSocket, Role>();
app.get('/ws', { websocket: true }, (socket) => {
  clients.set(socket, 'other');
  socket.on('message', (raw) => {
    let msg: { t?: string; role?: Role; [k: string]: unknown };
    try {
      msg = JSON.parse(String(raw));
    } catch {
      return;
    }
    switch (msg.t) {
      case 'hello':
        clients.set(socket, msg.role ?? 'other');
        break;
      case 'ping':
        socket.send(JSON.stringify({ ...msg, t: 'pong', srv: Date.now() }));
        break;
      case 'move': // phone → displays
        for (const [ws, role] of clients) if (role === 'display') ws.send(JSON.stringify(msg));
        break;
      case 'shown': // display → phones
        for (const [ws, role] of clients) if (role === 'phone') ws.send(JSON.stringify(msg));
        break;
    }
  });
  socket.on('close', () => clients.delete(socket));
});

// ---- Measurements ----
app.post('/api/report', async (req) => {
  const body = req.body as { kind?: string; runId?: string };
  const kind = String(body.kind ?? 'misc').replace(/[^a-z0-9-]/gi, '') || 'misc';
  const dir = ensureDir(resolve(REPORTS_DIR, kind));
  // A run that reports repeatedly (the display page every 30 s) overwrites its own file.
  const run = typeof body.runId === 'string' && /^[a-z0-9-]{4,64}$/.test(body.runId) ? body.runId : null;
  const file = run ? `${run}.json` : `${new Date().toISOString().replace(/[:.]/g, '-')}-${randomBytes(3).toString('hex')}.json`;
  const record = { ...body, received: { at: new Date().toISOString(), ip: req.ip, ua: req.headers['user-agent'] } };
  writeFileSync(resolve(dir, file), JSON.stringify(record, null, 2));
  console.log(`отчёт ${kind}: ${file} от ${req.ip}`);
  return { ok: true, file: `${kind}/${file}` };
});

app.get('/api/info', async (req) => ({
  https,
  domain: certInfo?.domain ?? null,
  staging: certInfo?.staging ?? false,
  origin: `${https ? 'https' : 'http'}://${req.headers.host}`,
  lan: lanAddresses(),
  tiles: readdirSync(TILES_DIR, { withFileTypes: true })
    .filter((d) => d.isDirectory() && existsSync(resolve(TILES_DIR, d.name, 'info.json')))
    .map((d) => d.name),
}));

app.get('/qr.svg', async (req, reply) => {
  const path = String((req.query as { path?: string }).path ?? '/');
  const host = certInfo ? `${certInfo.domain}${port === 443 ? '' : `:${port}`}` : req.headers.host;
  const url = `${https ? 'https' : 'http'}://${host}${path.startsWith('/') ? path : '/'}`;
  reply.type('image/svg+xml');
  return QRCode.toString(url, { type: 'svg', margin: 1, errorCorrectionLevel: 'M' });
});

await app.listen({ port, host: '0.0.0.0' });
console.log('');
console.log(`Репетиция · личная ссылка ГМа (не показывать игрокам): ${https ? origin : local}/gm#${gmKey}`);
if (!address && !https) console.warn('Нет адреса LAN для QR. Укажите --lan <IPv4 компьютера>.');
if (https && certInfo) {
  console.log(`HTTPS: https://${certInfo.domain}${port === 443 ? '' : `:${port}`}/  ${certInfo.staging ? '(STAGING-сертификат: браузер ругается, это нормально только для пробы)' : ''}`);
} else {
  console.log(`HTTP (без сертификата): ${lan.map((l) => `http://${l.ip}:${port}/`).join('  ')}  и http://localhost:${port}/`);
}
console.log(`LAN-адреса ПК: ${lan.map((l) => `${l.ip} (${l.iface})`).join(', ') || 'не найдены'}`);
console.log('Отчёты пишутся в .data/reports/. Остановить: Ctrl+C');
