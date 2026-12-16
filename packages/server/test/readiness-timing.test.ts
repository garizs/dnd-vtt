import { once } from 'node:events';
import type { WebSocket } from 'ws';
import { afterEach, expect, it, vi } from 'vitest';
import { roundTripStats } from '../src/readiness.ts';
import { setup } from './table-fixture.ts';

afterEach(() => { vi.useRealTimers(); });

const closed = async (socket: WebSocket) => {
  // Let Fastify's in-memory duplex finish the WebSocket closing handshake.
  await vi.advanceTimersByTimeAsync(10);
  if (socket.readyState !== 3) await once(socket, 'close');
};

async function session() {
  const { app, gm, tv, key } = await setup();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'] });
  const headers = { authorization: 'Bearer ' + key };
  const path = '/api/table/readiness';
  const { id } = (await app.inject({ method: 'POST', url: path, headers })).json<{ id: string }>();
  const url = path + '/' + id;
  const phone = '/check/' + id;
  const read = async () => (await app.inject({ url, headers })).json();
  async function link() {
    expect((await app.inject(phone)).statusCode).toBe(200);
    const ack: string[] = [];
    await closed(await app.injectWS(phone + '/socket', {}, {
      onInit: ws => ws.on('message', data => ack.push(String(data))),
    }));
    expect(ack).toEqual(['ok']);
    expect(await read()).toEqual({ page: true, socket: true });
  }
  async function run(reply?: (ws: WebSocket, frame: string) => void) {
    const frames: string[] = [];
    const socket = await app.injectWS(phone + '/rtt', {}, {
      onInit: ws => ws.on('message', data => {
        const frame = String(data);
        frames.push(frame);
        if (!frame.startsWith('{')) reply?.(ws, frame);
      }),
    });
    return { socket, frames };
  }
  return { app, gm, tv, phone, url, headers, read, link, run };
}

it('uses the midpoint median and nearest-rank p95, retaining sub-millisecond precision', () => {
  expect(roundTripStats([])).toEqual({ median: null, p95: null });
  expect(roundTripStats([2.12, 0.1, 4])).toEqual({ median: 2.1, p95: 4 });
  expect(roundTripStats([1.8, 0.4])).toEqual({ median: 1.1, p95: 1.8 });
  expect(roundTripStats([95, 1, 1, 1])).toEqual({ median: 1, p95: 95 });
});

it('reports the same 20 measured round trips to both devices and never joins or updates a game', async () => {
  const { gm, tv, run, link, read } = await session();
  const traffic = [gm.traffic.length, tv.traffic.length];
  await link();
  const { socket, frames } = await run((ws, n) => setTimeout(() => ws.send(n), Number(n)));
  await vi.advanceTimersByTimeAsync(500);
  expect((await read()).timing).toMatchObject({ status: 'running', received: 5, sent: 5 });
  await vi.advanceTimersByTimeAsync(2000);
  await closed(socket);
  expect(frames.slice(0, -1)).toEqual(Array.from({ length: 20 }, (_, i) => String(i + 1)));
  const timing = { status: 'complete', sent: 20, received: 20, median: 10.5, p95: 19 };
  expect(JSON.parse(frames.at(-1)!)).toEqual(timing);
  expect(await read()).toEqual({ page: true, socket: true, timing });
  expect([gm.traffic.length, tv.traffic.length]).toEqual(traffic);
  expect(gm.view.online).toEqual([]);
});

it('ignores duplicates and late replies, closes a silent run, and accepts a new run on the same ticket', async () => {
  const { run, link, read } = await session();
  await link();
  const partial = await run((ws, n) => {
    setTimeout(() => ws.send(n), n === '1' ? 1105 : 12);
    if (n === '2') setTimeout(() => ws.send(n), 13);
  });
  await vi.advanceTimersByTimeAsync(4000);
  await closed(partial.socket);
  const result = { status: 'partial', sent: 20, received: 19, median: 12, p95: 12 };
  expect(JSON.parse(partial.frames.at(-1)!)).toEqual(result);
  expect((await read()).timing).toEqual(result);
  const silent = await run();
  await vi.advanceTimersByTimeAsync(22000);
  await closed(silent.socket);
  expect(JSON.parse(silent.frames.at(-1)!)).toEqual({
    status: 'partial', sent: 20, received: 0, median: null, p95: null,
  });
  const retry = await run();
  await vi.advanceTimersByTimeAsync(10);
  retry.socket.close();
  await closed(retry.socket);
  await vi.advanceTimersByTimeAsync(1000);
  expect((await read()).timing).toMatchObject({ status: 'partial', received: 0, sent: 1 });
});

it('requires the live check page and its initial socket, rejects concurrent runs and never echoes other text', async () => {
  const { run, phone, link, read, app, url, gm, headers } = await session();
  const refused = async () => {
    const { socket, frames } = await run();
    await closed(socket);
    expect(frames).toEqual([]);
  };
  await refused();
  await app.inject(phone);
  await refused();
  await link();
  const malformed = await run(ws => ws.send('unexpected payload'));
  await closed(malformed.socket);
  expect(malformed.frames).toEqual(['1']);
  const running = await run();
  await refused();
  for (const credential of ['', gm.view.displayKey]) {
    expect((await app.inject({ method: 'DELETE', url, headers: { authorization: 'Bearer ' + credential } })).statusCode).toBe(403);
  }
  expect((await read()).timing.status).toBe('running');
  expect((await app.inject({ method: 'DELETE', url, headers })).statusCode).toBe(204);
  await closed(running.socket);
  expect((await app.inject(phone)).statusCode).toBe(404);
  expect((await app.inject({ url, headers })).statusCode).toBe(404);
  await refused();
});

it('does not extend the two-minute deadline for a pending measurement', async () => {
  const { run, phone, link, app, url, headers } = await session();
  await link();
  await vi.advanceTimersByTimeAsync(119900);
  const { socket, frames } = await run();
  await vi.advanceTimersByTimeAsync(100);
  await closed(socket);
  expect(frames).toEqual(['1']);
  expect((await app.inject(phone)).statusCode).toBe(404);
  expect((await app.inject({ url, headers })).statusCode).toBe(404);
});
