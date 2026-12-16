import sharp from 'sharp';
import { expect, it, vi } from 'vitest';
import { MapTiles } from '../src/map-tiles.ts';
import { ack, connect, database, setup } from './table-fixture.ts';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { colors, coord, defaultGrid, exampleSpeed } from '@vtt/shared/table/protocol.ts';

type Table = Awaited<ReturnType<typeof setup>>;
type Client = Table['gm'];
const raster = (width: number, height: number, background: string) =>
  sharp({ create: { width, height, channels: 3, background } });
const png = await raster(1604, 900, '#00ff00').png().toBuffer();
const jpeg = 'data:image/jpeg;base64,' + (await raster(320, 180, '#ff0000').jpeg().toBuffer()).toString('base64');
const start = { x: 2, y: 4 }, step = { x: 3, y: 4 }, enemy = { x: 1, y: 4 };
const closed = fillFog(defaultGrid, false);
const corridor = paintFog(closed, defaultGrid, { kind: 'rect', radius: 0, points: [start, { x: 4, y: 4 }] }, true);
const fog = (gm: Client, mask: string | null) => ({
  type: 'fog' as const, context: gm.view.locationId!, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!, mask,
});
const paused = { paused: true, fogged: true, tokens: [], map: null, turn: null };

async function table(path?: string) {
  const session = await setup(path);
  const { app, gm, code, player } = session;
  const other = await connect(app);
  const first = ack(await player.send({ type: 'join', code, name: 'Лия', speed: exampleSpeed, color: colors[0] }));
  const second = ack(await other.send({ type: 'join', code, name: 'Кай', speed: exampleSpeed, color: colors[1] }));
  return { ...session, other, first, second, display: gm.view.displayKey! };
}

async function calibrate({ app, key, gm }: Table) {
  const upload = await app.inject({
    method: 'POST', url: '/api/table/maps', payload: png,
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/octet-stream' },
  });
  expect(upload.statusCode).toBe(200);
  const { id } = upload.json<{ id: string }>();
  ack(await gm.send({
    type: 'calibrate', context: gm.view.locationId!, asset: id, grid: defaultGrid, revision: gm.view.mapRevision!,
  }));
  return id;
}

async function tile(app: Table['app'], key: string, id: string, level = 0, col = 0) {
  const response = await app.inject({
    method: 'GET', url: `/api/table/tiles/${id}/${level}/${col}/0`,
    headers: { authorization: 'Bearer ' + key },
  });
  expect(response.headers['cache-control']).toContain('no-store');
  if (response.statusCode === 404) {
    expect(response.rawPayload.length).toBe(0);
    return;
  }
  expect(response.statusCode).toBe(200);
  expect(response.headers['content-type']).toBe('image/webp');
  return response.rawPayload;
}

async function alpha(data: Buffer, left: number, top: number) {
  const raw = await sharp(data).extract({ left, top, width: 1, height: 1 }).ensureAlpha().raw().toBuffer();
  return raw[3];
}

it('allows only the GM to edit this scene’s fog and rejects stale, malformed and misaligned masks', async () => {
  const { app, gm, player, tv } = await table();
  const command = fog(gm, corridor);
  for (const client of [await connect(app), tv, player]) {
    expect(await client.send(command)).toMatchObject({ reason: 'access' });
  }
  expect(await gm.send({ ...command, context: undefined })).toMatchObject({ reason: 'sceneChanged' });
  expect(await gm.send({ ...command, mapRevision: command.mapRevision + 1 })).toMatchObject({ reason: 'stale' });
  for (const mask of [closed.slice(1), closed + '0', 'x'.repeat(closed.length)]) {
    expect(await gm.send({ ...command, mask })).toMatchObject({ reason: 'invalid' });
  }
  expect(tv.view.fog).toBeUndefined();
  ack(await gm.send(command));
  expect(await gm.send({ ...command, mask: null })).toMatchObject({ reason: 'stale' });
  expect(tv.view.fog).toBe(corridor);
  expect(tv.view.fogRevision).toBeUndefined();
  const stale = fog(gm, null);
  ack(await gm.send({ type: 'createScene', name: 'Второй зал', music: null }));
  expect(await gm.send(stale)).toMatchObject({ reason: 'sceneChanged' });
  expect(tv.view.fog).toBe(corridor);
});

it('separates full and public renders, revokes old URLs, and never serves a fully covered tile', async () => {
  const session = await table();
  const { app, key, gm, tv, player, other, first, second, display } = session;
  const asset = await calibrate(session);
  const original = tv.view.art!.id;
  const warm = await tile(app, display, original);
  expect(await alpha(warm!, 250, 550)).toBe(255);
  ack(await gm.send(fog(gm, corridor)));
  const partial = tv.view.art!.id;
  expect(partial).not.toBe(original);
  expect(gm.view.art!.id).toBe(original);
  expect(gm.view.preview).toEqual(tv.view);
  expect(player.view.art!.id).toBe(partial);
  expect(other.view).toEqual(paused);
  expect(await tile(app, second.key!, partial)).toBeUndefined();
  expect((await tile(app, key, original))!.equals(warm!)).toBe(true);
  const preview = await tile(app, key, partial);
  expect(await alpha(preview!, 250, 450)).toBe(255);
  expect(await alpha(preview!, 250, 550)).toBe(0);
  for (const token of [first.key!, display]) {
    expect((await tile(app, token, partial))!.equals(preview!)).toBe(true);
    expect(await tile(app, token, partial, 0, 1)).toBeUndefined();
    expect(await tile(app, token, original)).toBeUndefined();
    expect(await tile(app, token, asset)).toBeUndefined();
    const overview = await tile(app, token, partial, 1);
    expect(await alpha(overview!, 125, 225)).toBe(255);
    expect(await alpha(overview!, 125, 275)).toBe(0);
  }
  ack(await gm.send(fog(gm, closed)));
  const dark = tv.view.art!.id;
  expect(player.view).toEqual(paused);
  expect(tv.view.tokens).toEqual([]);
  for (const token of [display, first.key!, second.key!, key]) {
    expect(await tile(app, token, partial)).toBeUndefined();
    for (const [level, col] of [[0, 0], [0, 1], [1, 0]] as const) {
      expect(await tile(app, token, dark, level, col)).toBeUndefined();
    }
  }
  ack(await gm.send(fog(gm, null)));
  expect(other.view.self).toBe(second.id);
  for (const old of [partial, dark]) expect(await tile(app, display, old)).toBeUndefined();
  expect((await tile(app, second.key!, other.view.art!.id))!.equals(warm!)).toBe(true);
});

it('rechecks fog after rendering, before sending a previously permitted tile', async () => {
  const session = await table();
  const { app, gm, tv, display } = session;
  await calibrate(session);
  const original = tv.view.art!.id;
  const render = MapTiles.prototype.tile;
  const spy = vi.spyOn(MapTiles.prototype, 'tile').mockImplementationOnce(async function (this: MapTiles, ...args) {
    const pixels = await render.apply(this, args);
    expect(pixels).toBeDefined();
    ack(await gm.send(fog(gm, corridor)));
    return pixels;
  });
  try {
    expect(await tile(app, display, original)).toBeUndefined();
    expect(spy).toHaveBeenCalledOnce();
  } finally {
    spy.mockRestore();
  }
});

it('keeps a legacy JPEG off the wire during preparation, under fog, and on reconnect', async () => {
  const { app, gm, tv, player, first, other, display, key } = await table();
  const firstScene = gm.view.activeId!;
  const scene = ack(await gm.send({ type: 'createScene', name: 'Стража', music: null, map: jpeg })).id!;
  const hash = gm.view.map!;
  ack(await gm.send(fog(gm, corridor)));
  const art = gm.view.preview!.art!.id;
  expect(await tile(app, display, art)).toBeUndefined();
  const preview = await tile(app, key, art, 1);
  ack(await gm.send({ type: 'showScene', id: scene }));
  const again = await connect(app);
  ack(await again.send({ type: 'login', key: first.key! }));
  for (const client of [tv, player, other, again]) {
    const traffic = JSON.stringify(client.traffic);
    expect(traffic).not.toContain(hash);
    expect(traffic).not.toContain(jpeg);
    expect(client.view.map).toBeNull();
  }
  expect(other.view).toEqual(paused);
  expect(again.view).toMatchObject({ grid: defaultGrid, art: { id: art }, fog: corridor });
  for (const token of [display, first.key!]) {
    expect(await tile(app, token, hash)).toBeUndefined();
    expect(await tile(app, token, art, 0, 1)).toBeUndefined();
    const overview = await tile(app, token, art, 1);
    expect(overview!.equals(preview!)).toBe(true);
    expect(await alpha(overview!, 125, 225)).toBe(255);
    expect(await alpha(overview!, 125, 275)).toBe(0);
  }
  ack(await gm.send({ type: 'showScene', id: firstScene }));
  expect(await tile(app, display, art)).toBeUndefined();
  ack(await gm.send({ type: 'showScene', id: scene }));
  expect(tv.view.fog).toBe(corridor);
  ack(await gm.send(fog(gm, null)));
  expect(await tile(app, display, art)).toBeUndefined();
  expect(tv.view.fog).toBeUndefined();
});

it('restores fog from SQLite and closes the entire board when the same image shifts by a pixel', async () => {
  const path = database();
  const session = await table(path);
  const asset = await calibrate(session);
  ack(await session.gm.send(fog(session.gm, corridor)));
  const revision = session.gm.view.fogRevision;
  const id = session.tv.view.art!.id;
  await session.app.close();
  const { app, gm, player, tv } = await setup(path);
  ack(await player.send({ type: 'login', key: session.first.key! }));
  expect(gm.view).toMatchObject({ fog: corridor, fogRevision: revision });
  expect(player.view).toMatchObject({ fog: corridor, art: { id } });
  const reapply = (offsetX: number) => gm.send({
    type: 'calibrate', asset, grid: { ...defaultGrid, color: '#33aabb', offsetX },
    context: gm.view.locationId!, revision: gm.view.mapRevision!,
  });
  ack(await reapply(0));
  expect(tv.view.fog).toBe(corridor);
  const prior = tv.view.art!.id;
  const stale = fog(gm, null);
  ack(await reapply(1));
  expect(player.view).toEqual(paused);
  expect(tv.view).toMatchObject({ fog: closed, tokens: [] });
  expect(await gm.send(stale)).toMatchObject({ reason: 'stale' });
  for (const old of [id, prior, tv.view.art!.id]) expect(await tile(app, gm.view.displayKey!, old)).toBeUndefined();
});

it('hides the occupant, portrait, turn and risk until the GM reveals the relevant cell', async () => {
  const { gm, tv, player, other, first, second } = await table();
  ack(await gm.send(fog(gm, corridor)));
  const id = first.id!;
  const name = 'Засадный страж';
  const guard = ack(await gm.send({
    type: 'add', name, color: colors[1], at: enemy, hidden: false, speed: exampleSpeed,
    portrait: jpeg, hp: 12, ac: null, note: '',
  })).id!;
  const portrait = gm.view.tokens.find(t => t.id === guard)!.portrait!;
  ack(await gm.send({ type: 'turn', id: guard }));
  expect(gm.view.initiative!.order).toContain(guard);
  for (const client of [player, tv]) {
    expect(client.view.tokens.map(t => t.id)).toEqual([id]);
    expect(client.view.turn).toBeNull();
    expect(client.view.initiative!.order).toEqual([id]);
  }
  expect(other.view).toEqual(paused);
  expect(await other.send({ type: 'move', id: second.id!, turn: null, from: { x: 2, y: 5 }, at: step }))
    .toMatchObject({ reason: 'paused' });
  ack(await gm.send({ type: 'turn', id }));
  expect(player.view.riskyCells).toEqual([]);
  const move = (at: typeof step) => ({
    type: 'move' as const, id, from: start, at, turn: id,
    revision: actionsOf(player.view.tokens.find(t => t.id === id)!).revision,
    initiativeRevision: player.view.initiative!.revision,
  });
  for (const at of [enemy, { x: 1, y: 5 }]) {
    expect(await player.send(move(at))).toMatchObject({ reason: 'blocked' });
  }
  // The GM's move can provoke a reaction from a guard the phone cannot see.
  ack(await gm.send(move(step)));
  const { request } = gm.view.pendingMove!;
  expect(player.view.pendingMove).toBeUndefined();
  expect(await gm.send(fog(gm, null))).toMatchObject({ reason: 'pending' });
  ack(await gm.send({ type: 'cancelMove', id, request }));
  for (const client of [player, tv, other]) {
    const traffic = JSON.stringify(client.traffic);
    for (const secret of [guard, name, portrait, jpeg, request]) expect(traffic).not.toContain(secret);
  }
  const visible = paintFog(corridor, defaultGrid, { kind: 'brush', points: [enemy], radius: 0 }, true);
  ack(await gm.send(fog(gm, visible)));
  for (const client of [player, tv]) {
    expect(client.view.initiative!.order).toContain(guard);
    expect(client.traffic).toContainEqual({ type: 'image', hash: portrait, data: jpeg });
  }
  expect(player.view.riskyCells).toContain(coord(step));
  expect(JSON.stringify(other.traffic)).not.toContain(guard);
});
