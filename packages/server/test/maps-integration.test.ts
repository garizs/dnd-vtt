import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';
import { MapTiles } from '../src/map-tiles.ts';
import { ack, connect, database, setup } from './table-fixture.ts';
import { colors, defaultGrid, exampleSpeed, inBounds } from '@vtt/shared/table/protocol.ts';

type Table = Awaited<ReturnType<typeof setup>>;
type Client = Table['gm'];
const grid = { ...defaultGrid, cellPx: 80 };
const width = grid.cols * grid.cellPx, height = grid.rows * grid.cellPx;
const raster = (background: string) => sharp({ create: { width, height, channels: 3, background } });
const png = await raster('#00ff00').png().toBuffer();
const jpeg = await raster('#ff0000').jpeg().toBuffer();
const uvtt = Buffer.from(JSON.stringify({
  format: 0.3, image: png.toString('base64'),
  resolution: { map_origin: { x: 0, y: 0 }, map_size: { x: grid.cols, y: grid.rows }, pixels_per_grid: grid.cellPx },
  line_of_sight: [[{ x: 10, y: 8 }, { x: 11, y: 8 }]],
  lights: [{ position: { x: 2, y: 1 }, range: 3, color: 'FF86AACC' }],
  notes: 'Секретный вход',
}));

async function table(path?: string) {
  const session = await setup(path);
  const { app, code, gm, tv, player } = session;
  const second = await connect(app);
  const join = (client: Client, name: string, color: typeof colors[number]) =>
    client.send({ type: 'join', code, name, color, speed: exampleSpeed }).then(ack);
  const first = await join(player, 'Мира', colors[0]);
  const other = await join(second, 'Кай', colors[1]);
  const viewers = [
    { client: player, key: first.key! }, { client: second, key: other.key! }, { client: tv, key: gm.view.displayKey! },
  ];
  return { ...session, viewers, first };
}

const current = '/api/table/maps/current';
const tile = (id: string, level = 0, col = 0, row = 0) => `/api/table/tiles/${id}/${level}/${col}/${row}`;
const auth = (key?: string) => key ? { authorization: 'Bearer ' + key } : {};
const get = (app: Table['app'], url: string, key?: string) => app.inject({ method: 'GET', url, headers: auth(key) });
const post = (app: Table['app'], payload: Buffer, key?: string, isUvtt = false) => app.inject({
  method: 'POST', url: '/api/table/maps' + (isUvtt ? '/uvtt' : ''), payload,
  headers: { ...auth(key), 'content-type': 'application/octet-stream' },
});
const calibrate = (gm: Client, asset: string) => ({
  type: 'calibrate' as const, context: gm.view.locationId!, revision: gm.view.mapRevision!, asset, grid,
});

function denied(response: Awaited<ReturnType<typeof get>>) {
  expect(response.statusCode).toBeGreaterThanOrEqual(400);
  expect(response.statusCode).toBeLessThan(500);
  expect(response.headers['content-type']).not.toBe('image/webp');
  expect(response.body).not.toContain('data:image/');
}

async function readTile(app: Table['app'], key: string, url: string) {
  const result = await get(app, url, key);
  expect(result.statusCode).toBe(200);
  expect(result.headers['content-type']).toBe('image/webp');
  expect(result.headers['cache-control']).toContain('no-store');
  return result.rawPayload;
}

async function upload({ app, key }: Table, payload: Buffer, isUvtt = false) {
  const response = await post(app, payload, key, isUvtt);
  expect(response.statusCode).toBe(200);
  expect(response.headers['cache-control']).toContain('no-store');
  const asset = response.json<{ id: string; width: number; height: number; preview: string }>();
  expect(asset).toMatchObject({ width, height, id: expect.stringMatching(/^[\da-f]{64}$/) });
  expect(asset.preview).toMatch(/^data:image\/webp;base64,/);
  expect(response.body).not.toContain(payload.toString('base64'));
  return asset;
}

it('limits upload and calibration to the GM and serves only valid WebP tiles to each seat', async () => {
  const session = await table();
  const { app, gm, viewers, key } = session;
  for (const token of [undefined, '0'.repeat(48), ...viewers.map(v => v.key)]) {
    denied(await post(app, png, token));
    denied(await post(app, uvtt, token, true));
  }
  denied(await post(app, Buffer.from('invalid image'), key));
  denied(await post(app, Buffer.from('invalid JSON'), key, true));
  const asset = await upload(session, png);
  const command = calibrate(gm, asset.id);
  denied(await get(app, current, key));
  expect(await gm.send({ ...command, context: undefined })).toMatchObject({ reason: 'sceneChanged' });
  for (const { client } of viewers) {
    expect(await client.send(command)).toMatchObject({ type: 'reject' });
  }
  expect(await gm.send({ ...command, asset: 'f'.repeat(64) })).toMatchObject({ type: 'reject' });
  expect(await gm.send({ ...command, grid: { ...grid, offsetX: 1 } })).toMatchObject({ type: 'reject' });
  expect(gm.view.art).toBeUndefined();
  ack(await gm.send(command));
  expect(await gm.send(command)).toMatchObject({ reason: 'stale' });
  for (const { client, key: token } of [{ client: gm, key }, ...viewers]) {
    expect(client.view).toMatchObject({ grid, map: null });
    const art = client.view.art!.id;
    expect(art).not.toBe(asset.id);
    const frames = JSON.stringify(client.traffic);
    expect(frames).not.toContain(asset.id);
    expect(frames).not.toContain(png.toString('base64'));
    expect(frames).not.toContain(asset.preview);
    expect(client.traffic.some(event => event.type === 'image')).toBe(false);
    const edge = await readTile(app, token, tile(art, 0, 1));
    expect(await sharp(edge).metadata()).toMatchObject({ format: 'webp', width: width - 1024, height });
    const overview = await readTile(app, token, tile(art, 1));
    expect(await sharp(overview).metadata()).toMatchObject({ width: width / 2, height: height / 2 });
  }
  const id = session.tv.view.art!.id;
  denied(await get(app, tile(id)));
  denied(await get(app, tile(id) + '?key=' + key));
  denied(await get(app, tile(id), '0'.repeat(48)));
  for (const bad of [tile(asset.id), tile('f'.repeat(64)), tile(id, -1), tile(id, 0, 2), tile(id, 0, 0, 1), tile(id, 2)]) {
    denied(await get(app, bad, gm.view.displayKey!));
  }
});

it('clips fractional UVTT origins once and distinguishes old saves from deliberately erased walls', async () => {
  const path = database();
  const session = await table(path);
  const { gm } = session;
  const source = JSON.parse(uvtt.toString());
  source.resolution.map_origin = { x: 10.75, y: 8.25 };
  source.line_of_sight = [[{ x: 10.75, y: 11 }, { x: 17, y: 11 }]];
  source.lights[0].position = { x: 13.25, y: 10.5 };
  source.environment = { ambient_light: '000000' };
  const asset = await upload(session, Buffer.from(JSON.stringify(source)), true);
  const shifted = { ...grid, cols: 15, rows: 8, offsetX: 20, offsetY: 60 };
  const expected = [{ kind: 'wall', from: { x: 0, y: 2 }, to: { x: 6, y: 2 } }];
  ack(await gm.send({ ...calibrate(gm, asset.id), grid: shifted }));
  expect(gm.view.terrain?.walls).toEqual(expected);
  const lighting = { ambient: 'dark', darkvision: {}, sources: [{ at: { x: 2, y: 1 }, bright: 15, dim: 15 }] } as const;
  expect(gm.view.lighting).toEqual(lighting);
  await session.app.close();
  const db = new DatabaseSync(path);
  try {
    db.exec(`UPDATE journal SET snapshot = json_remove(snapshot, '$.scenes[0].terrain', '$.scenes[0].terrainRevision',
      '$.scenes[0].lighting', '$.scenes[0].lightingRevision')
      WHERE id = (SELECT max(id) FROM journal)`);
  } finally { db.close(); }
  const old = await setup(path);
  expect(old.gm.view.terrain?.walls).toEqual(expected);
  expect(old.gm.view.lighting).toEqual(lighting);
  ack(await old.gm.send({ type: 'lighting', context: old.gm.view.locationId, revision: old.gm.view.lightingRevision!,
    lighting: { ...lighting, sources: [] } }));
  const edit = (client: Client) => ({
    type: 'terrain' as const, context: client.view.locationId,
    revision: client.view.terrainRevision!, mapRevision: client.view.mapRevision!,
  });
  ack(await old.gm.send({ ...edit(old.gm), change: { kind: 'remove', index: 0 } }));
  await old.app.close();
  const clean = await setup(path);
  expect(clean.gm.view.terrain?.walls).toEqual([]);
  expect(clean.gm.view.lighting?.sources).toEqual([]);
  expect(clean.tv.view.ink).toBeUndefined();
  ack(await clean.gm.send({ ...edit(clean.gm), change: { kind: 'reset' } }));
  expect(clean.gm.view.terrain?.walls).toEqual(expected);
});

it('reopens an old map at its original 5 ft step and retains a printed scale across SQLite restarts', async () => {
  const path = database();
  const old = await table(path);
  const asset = await upload(old, png);
  ack(await old.gm.send(calibrate(old.gm, asset.id)));
  await old.app.close();
  const session = await setup(path);
  expect(session.gm.view.grid).toStrictEqual(grid);
  const scaled = { ...grid, cellPx: 40, cols: 32, rows: 18, printedFeet: 10, opacity: 0 };
  ack(await session.gm.send({ ...calibrate(session.gm, asset.id), grid: scaled }));
  await session.app.close();
  const restored = await setup(path);
  expect(restored.gm.view.grid).toStrictEqual(scaled);
  expect((await get(restored.app, current, restored.key)).json().initial).toStrictEqual(scaled);
});

it('keeps UVTT geometry in SQLite and restores the selected map, grid and player seat', async () => {
  const path = database();
  const session = await table(path);
  const { app, key, gm, viewers, first } = session;
  const asset = await upload(session, uvtt, true);
  const geometry = {
    walls: [{ kind: 'wall', from: { x: 10, y: 8 }, to: { x: 11, y: 8 } }],
    lights: [{ color: 'FF86AACC' }],
  };
  expect(asset).toMatchObject({ uvtt: true, initial: grid });
  expect(JSON.stringify(asset)).not.toContain('FF86AACC');
  const wrongGrid = { ...grid, cellPx: 40, rows: grid.rows * 2, cols: grid.cols * 2 };
  expect(await gm.send({ ...calibrate(gm, asset.id), grid: wrongGrid })).toMatchObject({ reason: 'invalid' });
  expect(await gm.send({ ...calibrate(gm, asset.id), grid: { ...grid, printedFeet: 10 } })).toMatchObject({ reason: 'invalid' });
  ack(await gm.send(calibrate(gm, asset.id)));
  const before = await readTile(app, first.key!, tile(session.player.view.art!.id));
  denied(await get(app, current));
  for (const { key: token, client } of viewers) {
    denied(await get(app, current, token));
    const frames = JSON.stringify(client.traffic);
    for (const secret of [png.toString('base64'), asset.preview, 'Секретный вход', 'FF86AACC', '"uvtt"', '"walls"', '"lights"', '"lighting"']) {
      expect(frames).not.toContain(secret);
    }
  }
  const oldDisplay = gm.view.displayKey!;
  const revision = gm.view.mapRevision;
  await app.close();
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    expect(new MapTiles(db).info(asset.id)?.uvtt).toMatchObject(geometry);
  } finally {
    db.close();
  }
  const restored = await setup(path);
  ack(await restored.player.send({ type: 'login', key: first.key! }));
  expect(restored.gm.view).toMatchObject({ grid, mapRevision: revision });
  expect(restored.player.view).toMatchObject({ grid, self: first.id });
  const info = await get(restored.app, current, restored.key);
  expect(info.statusCode).toBe(200);
  expect(info.headers['cache-control']).toContain('no-store');
  expect(info.json()).toMatchObject({ id: asset.id, width, height, preview: asset.preview, initial: grid, uvtt: true });
  expect(info.body).not.toContain(png.toString('base64'));
  const url = tile(restored.player.view.art!.id);
  expect((await readTile(restored.app, first.key!, url)).equals(before)).toBe(true);
  for (const old of [oldDisplay, key]) denied(await get(restored.app, url, old));
  denied(await get(restored.app, current, key));
});

it('rechecks the active scene and curtain on each request, including cached tiles and a reconnect', async () => {
  const session = await table();
  const { app, gm, viewers, key } = session;
  ack(await gm.send(calibrate(gm, (await upload(session, png)).id)));
  const first = tile(session.tv.view.art!.id);
  const counts = viewers.map(v => v.client.traffic.length);
  const scene = ack(await gm.send({ type: 'createScene', name: 'Потайной ход', music: null })).id!;
  const prepared = await upload(session, jpeg);
  ack(await gm.send(calibrate(gm, prepared.id)));
  const second = tile(gm.view.art!.id);
  expect(second).not.toBe(first);
  const privateTile = await readTile(app, key, second);
  denied(await get(app, first, key));
  expect(viewers.map(v => v.client.traffic.length)).toEqual(counts);
  for (const { client, key: token } of viewers) {
    expect(JSON.stringify(client.traffic)).not.toContain(prepared.id);
    denied(await get(app, second, token));
    expect((await readTile(app, token, first)).equals(privateTile)).toBe(false);
  }
  ack(await gm.send({ type: 'curtain', closed: true }));
  ack(await gm.send({ type: 'showScene', id: scene }));
  const reconnected = await connect(app);
  ack(await reconnected.send({ type: 'login', key: session.first.key! }));
  for (const client of [...viewers.map(v => v.client), reconnected]) {
    expect(client.view.art).toBeUndefined();
    expect(JSON.stringify(client.traffic)).not.toContain('Потайной ход');
  }
  for (const { key: token } of viewers) {
    denied(await get(app, first, token));
    denied(await get(app, second, token));
  }
  // A refusal behind the curtain must not reveal where the hidden grid ends.
  const step = { type: 'move', id: session.first.id!, turn: null, from: { x: 2, y: 4 } } as const;
  for (const client of [session.player, session.tv, await connect(app)]) {
    const inside = await client.send({ ...step, at: { x: 3, y: 4 } });
    expect(inside.type).toBe('reject');
    expect(await client.send({ ...step, at: { x: grid.cols, y: 4 } })).toEqual(inside);
  }
  ack(await gm.send({ type: 'curtain', closed: false }));
  for (const { client, key: token } of viewers) {
    expect(client.view.locationId).toBe(scene);
    denied(await get(app, first, token));
    expect((await readTile(app, token, tile(client.view.art!.id))).equals(privateTile)).toBe(true);
  }
  const shown = tile(session.tv.view.art!.id);
  ack(await gm.send({ type: 'present', image: 'data:image/jpeg;base64,/9j/dGVzdA==', caption: 'Улика' }));
  for (const { client, key: token } of viewers) {
    expect(client.view.art).toBeUndefined();
    denied(await get(app, shown, token));
  }
  ack(await gm.send({ type: 'present', image: null, caption: '' }));
  expect((await readTile(app, gm.view.displayKey!, tile(session.tv.view.art!.id))).equals(privateTile)).toBe(true);
});

it('withholds a response if the curtain closes while the server is rendering it', async () => {
  const session = await table();
  const { app, gm, first, player } = session;
  ack(await gm.send(calibrate(gm, (await upload(session, png)).id)));
  const url = tile(player.view.art!.id);
  const render = MapTiles.prototype.tile;
  const spy = vi.spyOn(MapTiles.prototype, 'tile').mockImplementationOnce(async function (this: MapTiles, ...args) {
    const bytes = await render.apply(this, args);
    expect(bytes).toBeDefined();
    ack(await gm.send({ type: 'curtain', closed: true }));
    return bytes;
  });
  try {
    denied(await get(app, url, first.key!));
    expect(spy).toHaveBeenCalledOnce();
  } finally {
    spy.mockRestore();
  }
});

it('binds tile URLs to each calibration and scene, including a private copy of the same image', async () => {
  const session = await table();
  const { app, gm, key, player, first } = session;
  const asset = await upload(session, png);
  ack(await gm.send(calibrate(gm, asset.id)));
  const old = tile(player.view.art!.id);
  const tokens = player.view.tokens;
  const larger = { ...grid, cellPx: 40, cols: 32, rows: 18 };
  ack(await gm.send({ ...calibrate(gm, asset.id), grid: larger }));
  const active = tile(player.view.art!.id);
  expect(active).not.toBe(old);
  expect(player.view.tokens).toEqual(tokens);
  denied(await get(app, old, first.key!));
  const bytes = await readTile(app, first.key!, active);
  const copy = ack(await gm.send({ type: 'copyScene', id: gm.view.locationId! })).id!;
  const privateUrl = tile(gm.view.art!.id);
  expect(privateUrl).not.toBe(active);
  expect((await readTile(app, key, privateUrl)).equals(bytes)).toBe(true);
  denied(await get(app, privateUrl, first.key!));
  ack(await gm.send({ type: 'showScene', id: copy }));
  denied(await get(app, active, first.key!));
  expect((await readTile(app, first.key!, privateUrl)).equals(bytes)).toBe(true);
});

it('protects heroes at the edge of a larger map on shrink and when creating a default scene', async () => {
  const session = await table();
  const { gm, player, first } = session;
  const asset = await upload(session, png);
  const large = { ...grid, cellPx: 40, cols: 32, rows: 18 };
  ack(await gm.send({ ...calibrate(gm, asset.id), grid: large }));
  const from = player.view.tokens.find(token => token.id === first.id)!;
  const at = { x: 20, y: 12 };
  ack(await gm.send({ type: 'move', id: first.id!, from, at, turn: null, relocate: true }));
  const active = player.view;
  expect(await gm.send(calibrate(gm, asset.id))).toMatchObject({ reason: 'fit' });
  expect(await gm.send({ type: 'map', image: null })).toMatchObject({ reason: 'fit' });
  const id = ack(await gm.send({ type: 'createScene', name: 'Новый зал', music: null })).id!;
  expect(player.view).toEqual(active);
  expect(player.view.tokens.find(token => token.id === first.id)).toMatchObject(at);
  const heroes = gm.view.tokens.filter(token => token.kind === 'hero');
  expect(heroes).toHaveLength(2);
  expect(heroes.every(hero => inBounds(hero, defaultGrid))).toBe(true);
  expect(new Set(heroes.map(hero => hero.x + ',' + hero.y)).size).toBe(2);
  ack(await gm.send({ type: 'showScene', id }));
  expect(player.view.art).toBeUndefined();
  expect(inBounds(player.view.tokens.find(token => token.id === first.id)!, defaultGrid)).toBe(true);
});

it('revokes cached tile access on phone transfer without interrupting another player or the TV', async () => {
  const session = await table();
  const { app, gm, viewers, first } = session;
  ack(await gm.send(calibrate(gm, (await upload(session, jpeg)).id)));
  const url = tile(session.player.view.art!.id);
  const before = await readTile(app, first.key!, url);
  const phone = await connect(app);
  const pin = ack(await phone.send({ type: 'recover' })).pin!;
  const index = phone.traffic.length;
  ack(await gm.send({ type: 'transfer', id: first.id!, pin }));
  const replacement = ack(phone.traffic[index]!).key!;
  denied(await get(app, url, first.key!));
  for (const token of [replacement, ...viewers.slice(1).map(v => v.key)]) {
    expect((await readTile(app, token, url)).equals(before)).toBe(true);
  }
});

it('creates a private calibrated UVTT scene in one step and guards subsequent edits', async () => {
  const session = await table();
  const { gm, viewers, app } = session;
  const active = gm.view.locationId!;
  const { id: asset } = await upload(session, uvtt, true);
  const calibration = { asset, grid, revision: 0 };
  const create = { type: 'createScene' as const, name: 'Затопленный зал', music: null, calibration };
  const counts = viewers.map(v => v.client.traffic.length);
  const before = gm.view.locations;
  expect(await gm.send({ ...create, calibration: { ...calibration, revision: 1 } })).toMatchObject({ reason: 'stale' });
  expect(await gm.send({ ...create, calibration: { ...calibration, asset: '0'.repeat(64) } })).toMatchObject({ reason: 'invalid' });
  expect(await gm.send({ ...create, map: 'data:image/jpeg;base64,' + jpeg.toString('base64') })).toMatchObject({ reason: 'invalid' });
  expect(gm.view.locations).toEqual(before);
  const id = ack(await gm.send(create)).id!;
  expect(gm.view).toMatchObject({ locationId: id, activeId: active, grid, mapRevision: 1, terrainSource: true });
  expect(gm.view.terrain?.walls).toHaveLength(1);
  for (const { key } of viewers) denied(await get(app, tile(gm.view.art!.id), key));

  const other = await upload(session, png);
  const edit = { type: 'updateScene' as const, context: id, id, name: 'Порт', music: null,
    calibration: { ...calibration, asset: other.id, revision: 1 } };
  expect(await gm.send({ ...edit, context: undefined })).toMatchObject({ reason: 'sceneChanged' });
  expect(await gm.send({ ...edit, id: active })).toMatchObject({ reason: 'sceneChanged' });
  expect(await gm.send({ ...edit, calibration })).toMatchObject({ reason: 'stale' });
  expect(await gm.send({ ...edit, calibration: { ...edit.calibration, grid: { ...grid, cols: 1 } } }))
    .toMatchObject({ reason: 'invalid' });
  expect(gm.view).toMatchObject({ locationName: create.name, mapRevision: 1, terrainSource: true });
  ack(await gm.send(edit));
  expect(gm.view).toMatchObject({ locationName: edit.name, mapRevision: 2, activeId: active, terrainSource: false });
  expect(viewers.map(v => v.client.traffic.length)).toEqual(counts);
  ack(await gm.send({ type: 'showScene', id }));
  for (const { client } of viewers) {
    expect(client.view).toMatchObject({ locationId: id, grid });
    expect(JSON.stringify(client.traffic)).not.toContain(asset);
  }
});

it('places the whole party on the final grid and refuses a smaller scene without moving anyone', async () => {
  const session = await table();
  const { gm } = session;
  const { id: asset } = await upload(session, png);
  const before = gm.view;
  const tiny = { ...grid, cols: 1, rows: 1, cellPx: height };
  const create = { type: 'createScene' as const, name: 'Причал', music: null, calibration: { asset, grid: tiny, revision: 0 } };
  expect(await gm.send(create)).toMatchObject({ reason: 'fit' });
  expect(gm.view).toEqual(before);
  const narrow = { ...grid, cols: 2, rows: 1, cellPx: width / 2 };
  const id = ack(await gm.send({ ...create, calibration: { asset, grid: narrow, revision: 0 } })).id!;
  expect(gm.view).toMatchObject({ locationId: id, grid: narrow });
  expect(gm.view.tokens.map(t => t.x).sort()).toEqual([0, 1]);
  expect(gm.view.tokens.every(t => t.y === 0)).toBe(true);
  expect(await gm.send({ type: 'updateScene', name: 'Новая', music: null, id, context: id,
    calibration: { ...create.calibration, revision: 1 } })).toMatchObject({ reason: 'fit' });
  expect(gm.view).toMatchObject({ locationName: create.name, mapRevision: 1, grid: narrow });
  ack(await gm.send({ type: 'selectScene', id: before.locationId! }));
  expect(gm.view.tokens).toEqual(before.tokens);
});
