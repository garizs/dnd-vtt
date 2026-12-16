import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import Fastify, { type FastifyInstance } from 'fastify';
import websocket from '@fastify/websocket';
import { afterEach } from 'vitest';
import { registerTable } from '../src/table.ts';
import type { Command, Response, View } from '@vtt/shared/table/protocol.ts';

const apps = new Set<FastifyInstance>();
const directories = new Set<string>();
afterEach(async () => {
  for (const app of apps) await app.close();
  apps.clear();
  for (const directory of directories) rmSync(directory, { recursive: true, force: true });
  directories.clear();
});

export async function connect(app: FastifyInstance) {
  const ws = await app.injectWS('/api/table');
  const traffic: Response[] = [];
  let view: View | undefined;
  ws.on('message', data => {
    const message: Response = JSON.parse(String(data));
    traffic.push(message);
    if (message.type === 'view') view = message.view;
  });
  return {
    traffic,
    get view() {
      if (!view) throw Error('This connection has no table view');
      return view;
    },
    async send(cmd: Command) {
      const index = traffic.length;
      ws.send(JSON.stringify(cmd));
      await new Promise(resolve => setImmediate(resolve));
      const response = traffic[index];
      if (!response || (response.type !== 'ack' && response.type !== 'reject')) throw Error('Missing command response');
      return response;
    },
    async close() {
      const closed = new Promise<void>(resolve => ws.once('close', () => resolve()));
      ws.close();
      await closed;
      await new Promise(resolve => setImmediate(resolve));
    },
  };
}

export async function setup(path = ':memory:', origin: Parameters<typeof registerTable>[2] = 'http://192.168.1.10:8080') {
  const app = Fastify();
  apps.add(app);
  app.addHook('onClose', async () => { apps.delete(app); });
  await app.register(websocket);
  const key = registerTable(app, path, origin);
  await app.ready();
  const gm = await connect(app);
  await gm.send({ type: 'login', key });
  const code = gm.view.invite?.slice(-4) ?? '';
  const tv = await connect(app);
  await tv.send({ type: 'login', key: gm.view.displayKey! });
  return { app, gm, tv, code, key, player: await connect(app) };
}

export function ack(response: Response) {
  if (response.type !== 'ack') throw Error(`Expected ack, got ${JSON.stringify(response)}`);
  return response;
}

export function database() {
  const directory = mkdtempSync(join(tmpdir(), 'vtt-rehearsal-'));
  directories.add(directory);
  return join(directory, 'table.sqlite');
}
