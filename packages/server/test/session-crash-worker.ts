// Spawned only by sheet-integration.test. Use a real SQLite journal and
// in-memory WebSocket. No network listener and no application shutdown.
import { once } from 'node:events';
import Fastify from 'fastify';
import websocket from '@fastify/websocket';
import { registerTable } from '../src/table.ts';
import type { Response } from '@vtt/shared/table/protocol.ts';

if (!process.send || !process.argv[2]) throw Error('Нужна временная кампания теста.');
const app = Fastify();
await app.register(websocket);
const key = registerTable(app, process.argv[2], 'http://127.0.0.1');
await app.ready();
const ws = await app.injectWS('/api/table');
const receive = async (): Promise<Response> => JSON.parse(String((await once(ws, 'message'))[0]));
const loggedIn = receive();
ws.send(JSON.stringify({ type: 'login', key }));
if ((await loggedIn).type !== 'ack') throw Error('Мастер не вошёл.');
// Allow the initial projection to finish before listening for the final ACK.
await new Promise(resolve => setImmediate(resolve));
const confirmed = receive();
ws.send(JSON.stringify({ type: 'time', minutes: 60 }));
const reply = await confirmed;
if (reply.type !== 'ack') throw Error('Команда не записана.');
process.send('confirmed');
setInterval(() => {}, 60_000);
