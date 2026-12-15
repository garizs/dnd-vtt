// In the application these imports resolve inside the unpacked runtime.
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { mkdtempSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { parseArgs } from 'node:util';
import fastifyStatic from '@fastify/static';
import websocket from '@fastify/websocket';
import Fastify from 'fastify';
import { registerTable } from './server/table.ts';
import { lanAddresses } from './server/lan.ts';
import { beforeUpdate, markStarted } from './backups.mjs';
import { readHttps, serveHttps } from './https.mjs';

export async function openTable(db, port, address, secure) {
  const app = Fastify({ bodyLimit: 5 * 1024 * 1024 });
  try {
    await app.register(fastifyStatic, { root: join(import.meta.dirname, 'www') });
    await app.register(websocket, { options: { maxPayload: 4 * 1024 * 1024 } });
    // A bare URL is never an invitation. Only an explicit launch by the
    // local application can create a short-lived, single-use desktop ticket.
    let origin;
    let tls;
    app.addHook('preClose', async () => { tls?.close(); });
    const local = req => !req.raw.socket.encrypted && req.ip === '127.0.0.1' && 'http://' + req.headers.host === origin;
    const desktop = req => local(req) && req.headers.origin === origin;
    const tickets = new Map();
    function launch() {
      const ticket = randomBytes(24).toString('hex');
      const entry = { used: false, expires: Date.now() + 90_000 };
      tickets.set(ticket, entry);
      setTimeout(() => tickets.delete(ticket), 90_000).unref();
      return origin + '/gm/open/' + ticket;
    }
    function redeem(ticket, req) {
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
      const entry = tickets.get(ticket);
      if (!desktop(req) || !entry?.used || entry.expires <= Date.now()
          || req.headers.authorization !== 'Bearer ' + gm) return reply.code(403).send();
      tickets.delete(ticket);
      console.log('Окно мастера открыто. Вход подтверждён.');
      return reply.code(204).send();
    });
    app.get('/sheet', (req, reply) => reply.redirect('/sheet/' + new URL(req.url, 'http://localhost').search));
    // A WebSocket close publishes once more after server.address() becomes null.
    let boundPort = port;
    const gm = registerTable(app, db, () => secure?.origin ?? 'http://' + (address ?? 'localhost') + ':' + boundPort, redeem);
    await app.listen({ host: address && !secure ? '0.0.0.0' : '127.0.0.1', port });
    boundPort = app.server.address().port;
    origin = 'http://127.0.0.1:' + boundPort;
    if (secure) tls = await serveHttps(app, secure);
    return { app, gm, origin, launch, waiting: url => tickets.has(url.split('/').at(-1)) };
  } catch (error) {
    await app.close();
    throw error;
  }
}

export async function run(home, args) {
  const { values } = parseArgs({ args, options: {
    port: { type: 'string', default: '8080' },
    local: { type: 'boolean' },
    'no-browser': { type: 'boolean' },
    'self-test': { type: 'boolean' },
    'test-browser': { type: 'boolean' },
  } });
  if (values['self-test']) {
    const { verify } = await import('./verify.mjs');
    await verify(join(mkdtempSync(join(home, 'check-')), 'test.sqlite'));
    return;
  }
  const test = values['test-browser'];
  if (test && !process.connected) throw Error('Нужен локальный процесс проверки.');
  const port = test ? 0 : Number(values.port);
  if (!Number.isInteger(port) || port < 0 || port > 65535) throw Error('Некорректный порт.');
  const lan = test || values.local ? undefined : lanAddresses()[0]?.ip;
  const secure = test || values.local ? undefined : readHttps(home);
  const db = test ? join(mkdtempSync(join(home, 'browser-')), 'test.sqlite') : join(home, 'rehearsal.sqlite');
  const saved = !test && await beforeUpdate(home);
  const { app, origin, gm, launch, waiting } = await openTable(db, port, lan, secure);
  try {
    if (!test) markStarted(home);
    console.log('Стол запущен. Адрес сервера без прав мастера', origin);
    console.log('База партии', db);
    if (saved) console.log('Резервная копия перед обновлением', saved);
    console.log(secure ? 'Стол доступен по HTTPS. Приглашение в окне мастера.'
      : lan ? 'Игроки могут присоединиться по QR в окне мастера.' : 'Локальный режим. Доступ только с этого ПК.');
    console.log('M и Enter — заново открыть стол мастера. Enter на пустой строке — сохранить и завершить.');
    const show = () => {
      if (test) return;
      const url = launch();
      console.log('Открываем стол мастера в системном браузере…');
      // Pass only a local path with a one-use ticket. A Windows URL handler
      // can discard the fragment, and never needs the actual GM credential.
      const child = spawn(join(process.env.SystemRoot, 'explorer.exe'), [url], {
        windowsHide: true, stdio: 'ignore',
      });
      child.on('error', () => console.error('Не удалось открыть браузер. Нажмите M и Enter для повтора.'));
      child.unref();
      setTimeout(() => {
        if (waiting(url)) console.log('Вход ещё не подтверждён. Проверьте окно браузера. Для повтора введите M и нажмите Enter.');
      }, 15_000).unref();
    };
    await new Promise(done => {
      const lines = createInterface({ input: process.stdin });
      const stop = () => lines.close();
      process.once('SIGINT', stop);
      process.once('SIGTERM', stop);
      lines.once('SIGINT', stop);
      lines.once('close', () => {
        process.stdin.unref?.();
        process.off('SIGINT', stop);
        process.off('SIGTERM', stop);
        done();
      });
      lines.on('line', line => {
        if (/^[mмь]$/iu.test(line.trim())) show();
        else if (!line.trim()) stop();
      });
      // Only a disposable loopback campaign can send credentials to its test
      // parent. Never put the key in output, a URL returned by HTTP, or a file.
      if (test) process.send({ origin, gm, launch: launch() }, () => process.disconnect());
      else if (!values['no-browser']) show();
    });
  } finally {
    await app.close();
    console.log('Стол остановлен.');
  }
}
