// Spawned only by running.test. A real table whose lines are driven by the test, one process per life of the table.
// It dies while it saves a roll of 7d7 or a wound: that is before SQLite has heard of it.
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import { inspection } from '../src/journal.ts';
import type { Campaign } from '../src/locations.ts';
import { registerTable } from '../src/table.ts';

if (!process.send || !process.argv[2]) throw Error('Нужна временная кампания теста.');
inspection.saving = snapshot => {
  const { rolls = [], scenes }: Campaign = JSON.parse(snapshot);
  if (rolls.some(roll => roll.kind === 'digital' && roll.formula === '7d7')
    || scenes.some(s => s.tokens.some(t => t.health && t.health.current < t.health.max))) process.exit(1);
};
const app = Fastify();
await app.register(websocket);
const key = registerTable(app, process.argv[2], 'http://127.0.0.1');
await app.ready();
const lines = new Map<string, ReturnType<typeof app.injectWS>>();
process.on('message', async ({ line, data }: { line: string; data: object }) => {
  if (!lines.has(line)) lines.set(line, app.injectWS('/api/table').then(ws => {
    ws.on('ping', () => ws.pong());
    ws.on('message', message => process.send!({ line, message: JSON.parse(String(message)) }));
    return ws;
  }));
  (await lines.get(line)!).send(JSON.stringify(data));
});
process.send({ line: 'ready', message: { key } });
