import { once } from 'node:events';
import { Socket } from 'node:net';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { ack, setup } from './table-fixture.ts';
import { colors, defaultGrid, exampleSpeed, type Command, type Response } from '@vtt/shared/table/protocol.ts';
import { fillFog } from '@vtt/shared/table/fog.ts';

const sheet = 'https://garizs.github.io';
const host = 'table.local:8080';
const own = 'http://' + host;
const foreign = ['null', 'http://garizs.github.io', sheet + '.example', sheet + '/dnd-sheet/',
  'https://other.github.io', 'https://' + host, 'http://table.local:8090'];
const path = '/api/table';
const tile = (id: string) => path + '/tiles/' + id + '/0/0/0';
const auth = (key: string) => ({ authorization: 'Bearer ' + key });

it('rejects cross-site WebSockets before upgrading and accepts the GM on the actual host only', async () => {
  const { app, key } = await setup();
  // injectWS normally has no socket, which Fastify uses to determine HTTP vs HTTPS.
  const socket = new Socket();
  try {
    for (const origin of foreign) {
      await expect(app.injectWS(path, { socket, headers: { origin, host } })).rejects.toThrow(/403/);
    }
    const ws = await app.injectWS(path, { socket, headers: { origin: own, host } });
    const answered = once(ws, 'message');
    ws.send(JSON.stringify({ type: 'login', key }));
    expect(JSON.parse(String((await answered)[0]))).toEqual({ type: 'ack' });
    ws.close();
  } finally { socket.destroy(); }
});

it('allows only player seats from the HTTPS sheet, including after a reconnect', async () => {
  const { app, gm, key, code } = await setup();
  async function client() {
    const ws = await app.injectWS(path, { headers: { origin: sheet, host } });
    const traffic: Response[] = [];
    ws.on('message', data => traffic.push(JSON.parse(String(data))));
    return {
      send: async (cmd: Command) => {
        const i = traffic.length;
        ws.send(JSON.stringify(cmd));
        await new Promise(resolve => setImmediate(resolve));
        return traffic[i]!;
      },
      traffic,
      close: async () => {
        const closed = once(ws, 'close');
        ws.close();
        await closed;
      },
    };
  }
  const first = await client();
  for (const forbidden of [key, gm.view.displayKey!]) {
    expect(await first.send({ type: 'login', key: forbidden })).toMatchObject({ type: 'reject', reason: 'login' });
  }
  expect(first.traffic).toHaveLength(2);
  const seat = ack(await first.send({ type: 'join', code, name: 'Тест', color: colors[0], speed: exampleSpeed }));
  expect(first.traffic.at(-1)).toMatchObject({ type: 'view', view: { self: seat.id } });
  expect(await first.send({ type: 'qr', show: false })).toMatchObject({ type: 'reject', reason: 'access' });
  await first.close();
  const again = await client();
  ack(await again.send({ type: 'login', key: seat.key! }));
  expect(again.traffic.at(-1)).toMatchObject({ type: 'view', view: { self: seat.id } });
  for (const client of [first, again]) {
    expect(JSON.stringify(client.traffic)).not.toMatch(/"invite"|"displayKey"|"gmHeroes"|"playUrl"/);
  }
  // Another campaign and back. The seat waits for its own, the key of a TV has nothing to wait for here.
  const display = gm.view.displayKey!;
  const change = (payload: object) => app.inject({ method: 'POST', url: path + '/campaigns', payload,
    headers: { ...auth(key), 'if-match': String(gm.view.campaign!.version) } });
  expect((await change({ kind: 'create', name: 'Вторая', rules: '' })).statusCode).toBe(204);
  expect(again.traffic.at(-1)).toEqual({ type: 'reject', reason: 'campaign' });
  const other = await client();
  expect(await other.send({ type: 'login', key: display })).toEqual({ type: 'reject', reason: 'login' });
  expect((await change({ kind: 'select', id: 'home' })).statusCode).toBe(204);
  expect(again.traffic.at(-1)).toMatchObject({ type: 'view', view: { self: seat.id } });
  expect(other.traffic).toHaveLength(1);
  await other.close();
  await again.close();
});

it('permits the preflight only on tiles and on the own hero, without credentials or wildcard access', async () => {
  const { app, key } = await setup();
  const url = tile('a'.repeat(64));
  const headers = {
    origin: sheet, host, 'access-control-request-headers': 'authorization', 'access-control-request-method': 'GET',
  };
  const request = (href: string, change: Record<string, string> = {}) =>
    app.inject({ method: 'OPTIONS', url: href, headers: { ...headers, ...change } });
  const preflight = await request(url);
  expect(preflight.statusCode).toBe(204);
  expect(preflight.headers).toMatchObject({
    'access-control-allow-origin': sheet, 'access-control-allow-methods': 'GET',
    'access-control-allow-headers': 'Authorization', 'cache-control': 'no-store',
  });
  expect(preflight.headers.vary).toContain('Origin');
  expect(preflight.headers['access-control-allow-credentials']).toBeUndefined();
  const invalid: Record<string, string>[] = [
    { 'access-control-request-method': 'POST' }, { 'access-control-request-headers': 'authorization,content-type' },
    ...foreign.map(origin => ({ origin })),
  ];
  for (const change of invalid) {
    const denied = await request(url, change);
    expect(denied.statusCode).toBe(403);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  }
  for (const [endpoint, method, names] of [['/hero', 'GET', 'authorization'], ['/hero/texts', 'PUT', 'authorization,content-type,x-hero-root'], ['/hero/books', 'PUT', 'authorization, content-type, x-hero-root']] as const) {
    const ask = { 'access-control-request-method': method, 'access-control-request-headers': names };
    expect((await request(path + endpoint, ask)).headers).toMatchObject({ 'access-control-allow-origin': sheet, 'access-control-allow-methods': method });
    for (const change of [{ ...ask, origin: foreign[0]! }, { ...ask, 'access-control-request-method': 'DELETE' }, { ...ask, 'access-control-request-headers': 'cookie' }]) {
      expect((await request(path + endpoint, change)).statusCode).toBe(403);
    }
    // The origin opens nothing without the key of the seat, and the sheet can read why.
    const denied = await app.inject({ method, url: path + endpoint, headers: { origin: sheet, host }, payload: method === 'PUT' ? {} : undefined });
    expect([denied.statusCode, denied.headers['access-control-allow-origin']]).toEqual([401, sheet]);
  }
  for (const endpoint of ['/hero/files', '', '/maps/current', '/campaigns/export', '/library', '/library/srd/monsters', '/readiness']) {
    for (const method of ['GET', 'OPTIONS', 'POST'] as const) {
      const denied = await app.inject({ method, url: path + endpoint, headers: { ...headers, ...auth(key) } });
      expect(denied.statusCode).toBe(403);
      expect(denied.headers['access-control-allow-origin']).toBeUndefined();
    }
  }
  const sameOrigin = await app.inject({ url: path + '/library', headers: { host, origin: own, ...auth(key) } });
  expect(sameOrigin.statusCode).toBe(200);
  expect(sameOrigin.headers['access-control-allow-origin']).toBeUndefined();
});

it('checks the live player seat, role and fog even after a successful CORS preflight', async () => {
  const { app, gm, player, code, key } = await setup();
  const seat = ack(await player.send({ type: 'join', code, name: 'Лея', color: colors[0], speed: exampleSpeed }));
  const grid = { ...defaultGrid, cellPx: 40 };
  const payload = await sharp({ create: {
    width: grid.cols * 40, height: grid.rows * 40, channels: 3, background: '#354634',
  } }).png().toBuffer();
  const upload = await app.inject({
    url: path + '/maps', method: 'POST', payload,
    headers: { host, origin: own, ...auth(key), 'content-type': 'application/octet-stream' },
  });
  expect(upload.statusCode).toBe(200);
  const context = gm.view.locationId;
  ack(await gm.send({ type: 'calibrate', context, asset: upload.json().id, revision: gm.view.mapRevision!, grid }));
  const url = tile(player.view.art!.id);
  const read = (token: string, origin = sheet, href = url) => app.inject({
    url: href, headers: { host, origin, ...auth(token) },
  });
  const open = await read(seat.key!);
  expect(open.statusCode).toBe(200);
  expect(open.headers).toMatchObject({
    'access-control-allow-origin': sheet, vary: 'Origin', 'content-type': 'image/webp', 'cache-control': 'no-store',
  });
  for (const token of [key, gm.view.displayKey!, '0'.repeat(48)]) {
    const denied = await read(token);
    expect(denied.statusCode).toBe(404);
    expect(denied.body).toBe('');
  }
  for (const origin of foreign) {
    const denied = await read(seat.key!, origin);
    expect(denied.statusCode).toBe(403);
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  }
  ack(await gm.send({
    type: 'fog', context, mask: fillFog(grid, false),
    revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!,
  }));
  expect((await read(seat.key!)).statusCode).toBe(404);
  expect((await read(key, sheet, tile(gm.view.art!.id))).statusCode).toBe(404);
  expect((await read(key, own, tile(gm.view.art!.id))).statusCode).toBe(200);
});
