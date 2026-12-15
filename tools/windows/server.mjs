// In the application these imports resolve inside the unpacked runtime.
import { spawn } from 'node:child_process';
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

export async function openTable(db, port, address) {
  const app = Fastify({ bodyLimit: 5 * 1024 * 1024 });
  try {
    await app.register(fastifyStatic, { root: join(import.meta.dirname, 'www') });
    await app.register(websocket, { options: { maxPayload: 4 * 1024 * 1024 } });
    app.get('/', (_, reply) => reply.redirect('/sheet/'));
    app.get('/sheet', (req, reply) => reply.redirect('/sheet/' + new URL(req.url, 'http://localhost').search));
    // A WebSocket close publishes once more after server.address() becomes null.
    let boundPort = port;
    const gm = registerTable(app, db, () => 'http://' + (address ?? 'localhost') + ':' + boundPort);
    await app.listen({ host: address ? '0.0.0.0' : '127.0.0.1', port });
    boundPort = app.server.address().port;
    return { app, gm, origin: 'http://127.0.0.1:' + boundPort };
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
  const db = test ? join(mkdtempSync(join(home, 'browser-')), 'test.sqlite') : join(home, 'rehearsal.sqlite');
  const saved = !test && await beforeUpdate(home);
  const { app, origin, gm } = await openTable(db, port, lan);
  try {
    if (!test) markStarted(home);
    console.log('Стол запущен', origin);
    console.log('База партии', db);
    if (saved) console.log('Резервная копия перед обновлением', saved);
    console.log(lan ? 'Игроки могут присоединиться по QR в окне мастера.' : 'Локальный режим. Доступ только с этого ПК.');
    console.log('Enter или Ctrl+C — сохранить и завершить. M — открыть окно мастера.');
    const show = () => {
      if (test || values['no-browser']) return;
      const child = spawn(join(process.env.SystemRoot, 'explorer.exe'), [origin + '/gm#' + gm], {
        windowsHide: true, stdio: 'ignore',
      });
      child.on('error', () => console.error('Не удалось открыть браузер. Нажмите M и Enter для повтора.'));
      child.unref();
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
        if (line.trim().toLowerCase() === 'm') show();
        else if (!line.trim()) stop();
      });
      // Only a disposable loopback campaign can send credentials to its test
      // parent. Never put the key in output, a URL returned by HTTP, or a file.
      if (test) process.send({ origin, gm }, () => process.disconnect());
      show();
    });
  } finally {
    await app.close();
    console.log('Стол остановлен.');
  }
}
