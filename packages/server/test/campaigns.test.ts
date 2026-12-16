import { expect, it } from 'vitest';
import { ack, connect, database, setup } from './table-fixture.ts';
import { colors } from '@vtt/shared/table/protocol.ts';

const base = '/api/table/campaigns';
const edit = { kind: 'edit', name: 'Тайная башня', rules: 'Тайны мастера' };
async function open(path = database()) {
  const table = await setup(path);
  const { app, gm, key } = table;
  const call = (payload: object | Buffer, suffix = '', authority = key, version = gm.view.campaign!.version) =>
    app.inject({ method: 'POST', url: base + suffix, payload, headers: {
      authorization: 'Bearer ' + authority, 'if-match': String(version),
      'content-type': Buffer.isBuffer(payload) ? 'application/zip' : 'application/json',
    } });
  return { ...table, path, call };
}

it('isolates campaign names, settings and files and rotates codes and screens on switch', async () => {
  const { app, gm, key, tv, player, code, path, call } = await open();
  const guest = await connect(app);
  const { key: owner } = ack(await player.send({ type: 'join', code, color: colors[0], name: 'Туман', speed: 30 }));
  const old = gm.view.displayKey!;
  const pin = ack(await guest.send({ type: 'recover' })).pin!;
  const original = gm.view.locationId;
  for (const authority of [old, owner, 'anonymous']) {
    expect((await call(edit, '', authority)).statusCode).toBe(403);
    expect((await call({}, '/export', authority)).statusCode).toBe(403);
    expect((await call(Buffer.from('PK'), '/import', authority)).statusCode).toBe(403);
  }
  expect((await call(edit)).statusCode).toBe(204);
  for (const client of [player, tv]) {
    expect(JSON.stringify(client.traffic)).not.toContain(edit.name);
    expect(client.view.campaigns).toBeUndefined();
    expect(client.view.campaign).toBeUndefined();
  }
  expect((await call(edit, '', key, 1)).statusCode).toBe(409);
  expect((await call({ ...edit, kind: 'create' })).statusCode).toBe(409);
  expect((await call({ ...edit, name: 'Вторая', kind: 'create' })).statusCode).toBe(204);
  const created = gm.view.campaign!.id;
  expect(gm.view.campaigns).toHaveLength(2);
  expect(gm.view.curtain).toBe(true);
  expect(gm.view.tokens).toHaveLength(0);
  expect(gm.view.displayKey).not.toBe(old);
  for (const client of [player, tv]) expect(client.traffic.at(-1)).toEqual({ type: 'reject', reason: 'login' });
  expect(await guest.send({ type: 'login', key: owner! })).toEqual({ type: 'reject', reason: 'login' });
  ack(await gm.send({ type: 'invite', open: true }));
  expect(gm.view.invite?.slice(-4)).not.toBe(code);
  expect((await call({ kind: 'select', id: 'home' })).statusCode).toBe(204);
  expect(gm.view.locationId).toBe(original);
  expect(gm.view.tokens.some(t => t.name === 'Туман')).toBe(true);
  expect(gm.view.campaign?.rules).toBe(edit.rules);
  const id = gm.view.tokens.find(t => t.kind === 'hero')!.id;
  expect(await gm.send({ type: 'transfer', id, pin })).toEqual({ type: 'reject', reason: 'pin' });
  expect((await call({ kind: 'select', id: created })).statusCode).toBe(204);
  await app.close();
  const next = await open(path);
  expect(next.gm.view.campaign).toMatchObject({ id: created, name: 'Вторая' });
  expect(next.gm.view.tokens).toHaveLength(0);
  expect(next.gm.view.campaigns).toHaveLength(2);
});

it('imports an archive as an isolated paused copy, leaves the original active and discards ownership', async () => {
  const { gm, tv, player, code, call } = await open();
  ack(await player.send({ type: 'join', code, color: colors[0], name: 'Туман', speed: 30 }));
  ack(await gm.send({ type: 'turn', id: player.view.self! }));
  const seat = player.traffic.find(m => m.type === 'ack')!;
  const exported = await call({ kind: 'export' }, '/export');
  expect(exported.statusCode).toBe(200);
  expect(exported.headers['content-type']).toContain('application/zip');
  if (seat.type !== 'ack') throw Error();
  expect(exported.rawPayload.includes(seat.key!)).toBe(false);
  const sizes = [player.traffic.length, tv.traffic.length];
  const bad = await call(Buffer.from('not a zip'), '/import');
  expect(bad.statusCode).toBe(400);
  expect(gm.view.campaigns).toHaveLength(1);
  expect((await call(exported.rawPayload, '/import')).statusCode).toBe(204);
  expect([player.traffic.length, tv.traffic.length]).toEqual(sizes);
  expect(gm.view.campaign?.id).toBe('home');
  expect(gm.view.campaigns).toHaveLength(2);
  const copy = gm.view.campaigns![1]!;
  expect((await call({ kind: 'select', id: copy.id })).statusCode).toBe(204);
  expect(gm.view.turn).toBe(player.view.self);
  expect(gm.view.gmHeroes).toContain(player.view.self);
  expect(gm.view.curtain).toBe(true);
  expect(gm.view.invite).toBeUndefined();
  expect(await player.send({ type: 'login', key: seat.key! })).toEqual({ type: 'reject', reason: 'login' });
});
