import sharp from 'sharp';
import { expect, it, vi } from 'vitest';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid, exampleSpeed } from '@vtt/shared/table/protocol.ts';
import { loadCampaign } from '../src/locations.ts';
import { MapTiles } from '../src/map-tiles.ts';
import { locationForGM } from '../src/maps.ts';
import { ack, setup } from './table-fixture.ts';

async function prepare() {
  const { app, gm, tv, player, code, key } = await setup();
  const hero = ack(await player.send({ type: 'join', name: 'Мира', color: colors[0], speed: exampleSpeed, code }));
  const display = gm.view.displayKey!;
  const active = gm.view.activeId!;
  const traffic = () => [player.traffic.length, tv.traffic.length];
  const initial = traffic();
  const id = ack(await gm.send({ type: 'createScene', name: 'Подземелье', music: null })).id!;
  const source = await sharp({ create: { width: 1600, height: 900, channels: 3, background: '#ff0000' } }).png().toBuffer();
  const upload = await app.inject({
    method: 'POST', url: '/api/table/maps', payload: source,
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/octet-stream' },
  });
  const asset = upload.json<{ id: string }>().id;
  ack(await gm.send({ type: 'calibrate', context: id, asset, grid: defaultGrid, revision: gm.view.mapRevision! }));
  const mask = paintFog(fillFog(defaultGrid, false), defaultGrid,
    { kind: 'brush', radius: 0, points: [{ x: 2, y: 4 }] }, true);
  ack(await gm.send({ type: 'fog', context: id, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!, mask }));
  const publicId = gm.view.preview!.art!.id;
  const full = gm.view.art!.id;
  ack(await gm.send({ type: 'selectScene', id: active }));
  const plan = gm.view.locations!.find(s => s.id === id)!.preload!;
  const get = (art: string, token?: string, level = 1, col = 0, origin?: string) => app.inject({
    method: 'GET', url: `/api/table/tiles/${art}/${level}/${col}/0`,
    headers: { ...(token && { authorization: 'Bearer ' + token }), ...(origin && { origin }) },
  });
  return { get, gm, tv, player, key, seats: [display, hero.key!], active, id, plan, publicId, full, asset, initial, traffic };
}

it('plans only two coarse layers within five tiles for large and fractional pyramids', () => {
  const scene = loadCampaign().scenes[0]!;
  expect(locationForGM(scene).preload).toBeUndefined();
  for (const [size, level] of [[128, 0], [1024, 0], [1025, 1], [4097, 2], [8192, 3], [16384, 4]] as const) {
    const grid = { ...defaultGrid, cols: 16, rows: 16, cellPx: size / 16 };
    const plan = locationForGM({ ...scene, grid, asset: 'test' }).preload!;
    expect(plan.tiles.length).toBeLessThanOrEqual(5);
    expect(plan.tiles[0]).toEqual({ level, col: 0, row: 0 });
    if (size === 16384) expect(plan.tiles.map(t => t.level)).toEqual([4, 3, 3, 3, 3]);
  }
});

it('keeps a live masked TV projection while editing another map and revokes access behind the curtain', async () => {
  const { gm, tv, player, key, seats, active, id, full, publicId, get } = await prepare();
  ack(await gm.send({ type: 'showScene', id }));
  expect(gm.view.live).toBeUndefined();
  const publicTile = await get(publicId, seats[0]);
  expect(publicTile.statusCode).toBe(200);
  ack(await gm.send({ type: 'selectScene', id: active }));
  expect(gm.view.preview!.locationId).toBe(active);
  expect(gm.view.live).toEqual(tv.view);
  expect(gm.view.live!.art!.id).toBe(publicId);
  expect(gm.view.live!.tokens.some(t => t.hidden || t.stats || t.health)).toBe(false);
  expect((await get(publicId, key)).statusCode).toBe(404);
  expect((await get(publicId, gm.view.displayKey)).rawPayload).toEqual(publicTile.rawPayload);
  expect((await get(publicId, gm.view.displayKey, 0, 1)).statusCode).toBe(404);
  expect((await get(full, key)).statusCode).toBe(404);
  expect((await get(publicId, gm.view.displayKey, 1, 0, 'https://garizs.github.io')).statusCode).toBe(404);
  for (const receiver of [tv, player]) {
    expect(receiver.view.live).toBeUndefined();
    expect(receiver.view.preview).toBeUndefined();
    expect(JSON.stringify(receiver.traffic)).not.toContain(full);
  }
  ack(await gm.send({ type: 'curtain', closed: true }));
  expect(gm.view.live).toBeUndefined();
  expect((await get(publicId, key)).statusCode).toBe(404);
  expect((await get(publicId, gm.view.displayKey)).statusCode).toBe(404);
  ack(await gm.send({ type: 'curtain', closed: false }));
  expect(gm.view.live).toEqual(tv.view);
  expect((await get(publicId, gm.view.displayKey)).statusCode).toBe(200);
});

it('preloads an unselected map for the GM alone, then reuses the masked server tile only after reveal', async () => {
  const { gm, tv, player, key, seats, active, id, plan, full, publicId, asset, get, initial, traffic } = await prepare();
  expect(plan.art).toBe(full);
  expect(plan.tiles).toHaveLength(3);
  expect(gm.view).toMatchObject({ locationId: active, activeId: active });
  for (const token of [undefined, '0'.repeat(48), ...seats]) {
    for (const art of [plan.id, full, publicId]) expect((await get(art, token)).statusCode).toBe(404);
  }
  expect((await get(plan.id, key, 1, 0, 'https://garizs.github.io')).statusCode).toBe(404);
  expect((await get(full, key)).statusCode).toBe(404);
  expect((await get(plan.id, key, 1, 1)).statusCode).toBe(404);
  const tiles = vi.spyOn(MapTiles.prototype, 'tile');
  try {
    const response = await get(plan.id, key);
    expect(response.statusCode).toBe(200);
    expect(response.headers['cache-control']).toContain('no-store');
    expect(tiles).toHaveBeenCalledTimes(2);
    const masked = await tiles.mock.results[1]!.value;
    expect(masked).toBeInstanceOf(Buffer);
    expect(response.rawPayload.equals(masked!)).toBe(false);
    expect(traffic()).toEqual(initial);
    expect(gm.view.locationId).toBe(active);
    for (const frame of [player.traffic, tv.traffic]) {
      for (const secret of [plan.id, id, full, publicId, asset, 'Подземелье']) expect(JSON.stringify(frame)).not.toContain(secret);
    }
    ack(await gm.send({ type: 'curtain', closed: true }));
    ack(await gm.send({ type: 'showScene', id }));
    for (const token of seats) expect((await get(publicId, token)).statusCode).toBe(404);
    ack(await gm.send({ type: 'curtain', closed: false }));
    for (const token of seats) {
      expect((await get(plan.id, token)).statusCode).toBe(404);
      expect((await get(full, token)).statusCode).toBe(404);
      expect((await get(publicId, token, 0, 1)).statusCode).toBe(404);
      const visible = await get(publicId, token);
      expect(visible.statusCode).toBe(200);
      expect(visible.rawPayload.equals(masked!)).toBe(true);
      // Object identity proves the already rendered tile was used.
      expect(await tiles.mock.results.at(-1)!.value).toBe(masked);
    }
    expect((await get(full, key)).rawPayload.equals(response.rawPayload)).toBe(true);
  } finally { tiles.mockRestore(); }
});

it('revokes a stale preload on a fog edit and drops a pending response on scene deletion', async () => {
  const { get, gm, key, plan, id, initial, traffic } = await prepare();
  ack(await gm.send({ type: 'selectScene', id }));
  ack(await gm.send({ type: 'fog', context: id, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!, mask: null }));
  const changed = gm.view.locations!.find(s => s.id === id)!.preload!;
  expect(changed.id).not.toBe(plan.id);
  expect((await get(plan.id, key)).statusCode).toBe(404);
  const render = MapTiles.prototype.tile;
  const spy = vi.spyOn(MapTiles.prototype, 'tile').mockImplementationOnce(async function (this: MapTiles, ...args) {
    const bytes = await render.apply(this, args);
    ack(await gm.send({ type: 'deleteScene', id }));
    return bytes;
  });
  try {
    expect((await get(changed.id, key)).statusCode).toBe(404);
    expect((await get(changed.id, key)).statusCode).toBe(404);
    expect(spy).toHaveBeenCalledOnce();
    expect(traffic()).toEqual(initial);
  } finally { spy.mockRestore(); }
});
