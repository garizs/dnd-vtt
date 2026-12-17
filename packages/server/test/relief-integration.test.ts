import sharp from 'sharp';
import { expect, it } from 'vitest';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { planMove } from '@vtt/shared/table/movement.ts';
import { colors, defaultGrid, maxHeroes, type Cell } from '@vtt/shared/table/protocol.ts';
import { type Relief, type ReliefKind } from '@vtt/shared/table/relief.ts';
import { resizeTerrain } from '../src/terrain.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const at = (x: number, y: number) => ({ x, y });
const from = at(2, 4), target = at(3, 4);
const blank: Relief = { heights: {}, edges: {} };
function clearing(gate: ReliefKind): Relief {
  const edges: Relief['edges'] = { '2,3,E': gate };
  const heights: Relief['heights'] = { '0,1': -10 };
  for (let y = 0; y < defaultGrid.rows; y++) {
    edges[`2,${y},E`] ??= 'cliff';
    heights[`3,${y}`] = 10;
  }
  return { heights, edges, quick: { '2,4,E': true } };
}
function apply({ view }: Client, relief: Relief) {
  return {
    type: 'terrain', context: view.locationId, revision: view.terrainRevision!, mapRevision: view.mapRevision!,
    change: { kind: 'relief', relief },
  } as const;
}
function preview({ view }: Client, id: string, via?: Cell[]) {
  const actor = view.tokens.find(t => t.id === id)!;
  const plan = planMove(view.tokens, actor, view.turn, target, false, view.grid, view.fog, {
    ground: view.ground, alternating: view.alternating, strictness: view.strictness, waypoints: via,
  });
  return plan.path && { path: plan.path.cells, cost: plan.path.cost, risk: false };
}
async function game(path?: string) {
  const table = await setup(path);
  const { player, gm, code } = table;
  const joined = ack(await player.send({ type: 'join', code, color: colors[0], name: 'Мира', speed: 30 }));
  const id = joined.id!;
  ack(await gm.send({ type: 'turn', id }));
  return { ...table, seatKey: joined.key!, id, move: { type: 'move', from, at: target, turn: id, id } as const };
}

// PHB 2014 pp. 190–192. Three 5 ft steps via the stairs, four units of
// movement via the steep incline. No charge before the exact path is confirmed.
it('rechecks price and every step, denies stale and forged moves and restores the previous layer on undo', async () => {
  const { gm, tv, player, id, move } = await game();
  const open = apply(gm, clearing('stairs'));
  for (const client of [player, tv]) expect(await client.send(open)).toMatchObject({ reason: 'access' });
  const direct = preview(player, id)!;
  expect(direct.cost).toBe(5);
  ack(await gm.send(open));
  const via = [at(3, 3)];
  const walk = { ...move, waypoints: via, preview: preview(player, id, via)! };
  expect(walk.preview).toEqual(preview(gm, id, via));
  expect(walk.preview).toMatchObject({ cost: 15, path: [from, at(2, 3), at(3, 3), target] });
  expect(await player.send({ ...move, preview: direct })).toMatchObject({ reason: 'stale' });
  expect(await player.send(move)).toMatchObject({ reason: 'stale' });
  ack(await gm.send(apply(gm, clearing('steep'))));
  const steep = { ...walk, preview: preview(player, id, via)! };
  expect(steep.preview.cost).toBe(20);
  expect(await player.send(walk)).toMatchObject({ reason: 'stale' });
  const close = apply(gm, clearing('cliff'));
  ack(await gm.send(close));
  expect(preview(gm, id)).toBeUndefined();
  expect(preview(player, id)).toBeUndefined();
  expect(await player.send(steep)).toMatchObject({ reason: 'blocked' });
  expect(await player.send({ ...move, preview: direct, override: true })).toMatchObject({ reason: 'access' });
  expect(player.view.tokens.find(t => t.id === id)).toMatchObject({ ...from, movement: { spent: 0 } });
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(preview(player, id, via)).toEqual(steep.preview);
  expect(await gm.send(close)).toMatchObject({ reason: 'stale' });
  ack(await player.send(steep));
  expect(player.view.tokens.find(t => t.id === id)).toMatchObject({ ...target, movement: { spent: 20 } });
});

it('keeps private geometry absent from live traffic, reconnects and route checks until revealed', async () => {
  const { app, gm, player, tv, seatKey, id } = await game();
  const mask = paintFog(fillFog(defaultGrid, false), defaultGrid,
    { kind: 'rect', points: [at(1, 3), at(2, 5)], radius: 0 }, true);
  ack(await gm.send({ type: 'fog', context: gm.view.locationId, mapRevision: 0, revision: 0, mask }));
  const before = preview(player, id);
  const lengths = () => [player.traffic.length, tv.traffic.length];
  const sizes = lengths();
  const privateLayer: Relief = {
    ...clearing('ask'), show: true, bounds: { x: 1, y: 1, width: 14, height: 7 }, excluded: { '7,5': true },
  };
  ack(await gm.send(apply(gm, privateLayer)));
  expect(lengths()).toEqual(sizes);
  expect(gm.view.preview?.ground?.relief).toBeUndefined();
  expect(preview(player, id)).toEqual(before);
  const reconnect = await connect(app);
  ack(await reconnect.send({ type: 'login', key: seatKey }));
  for (const client of [reconnect, tv]) {
    expect(client.view.terrain).toBeUndefined();
    expect(JSON.stringify(client.traffic)).not.toMatch(/"relief"|"heights"|"edges"|"excluded"|"bounds"/);
  }
  ack(await gm.send({ type: 'fog', context: gm.view.locationId, mapRevision: 0, revision: 1, mask: null }));
  for (const client of [reconnect, tv]) {
    expect(client.view.ground?.relief).toMatchObject({
      heights: privateLayer.heights, edges: privateLayer.edges, excluded: { '0,0': true, '7,5': true }, show: true,
    });
    expect(client.view.ground?.relief?.quick).toBeUndefined();
    expect(client.view.ground?.relief?.bounds).toBeUndefined();
  }
});

it('blocks exclusions for every role, direct relocations, new figures and bulk placement', async () => {
  const { gm, player, id, move } = await game();
  const old = preview(player, id)!;
  const invalid = { ...blank, excluded: { '2,4': true as const } };
  expect(await gm.send(apply(gm, invalid))).toMatchObject({ reason: 'fit' });
  expect(await gm.send(apply(gm, { ...blank, edges: { '15,0,E': 'ledge' } }))).toMatchObject({ reason: 'invalid' });
  const field: Relief = { ...blank, bounds: { x: 1, y: 1, width: 14, height: 7 }, excluded: { '3,4': true } };
  ack(await gm.send(apply(gm, field)));
  expect(await player.send({ ...move, preview: old })).toMatchObject({ reason: 'blocked' });
  expect(await gm.send({ ...move, relocate: true })).toMatchObject({ reason: 'blocked' });
  const figure = { name: 'Страж', color: colors[1], speed: 30, at: at(0, 2) };
  expect(await gm.send({ type: 'addHero', ...figure })).toMatchObject({ reason: 'blocked' });
  const mob = { type: 'add', ...figure, hidden: true, hp: 10, ac: 14, note: '' } as const;
  expect(await gm.send({ ...mob, at: target })).toMatchObject({ reason: 'blocked' });
  expect(await gm.send({ ...mob, at: at(2, 3), figure: { side: 'enemy', size: 'large', facing: 0 } }))
    .toMatchObject({ reason: 'blocked' });
  ack(await gm.send({ ...mob, at: at(1, 1), count: 8 }));
  expect(gm.view.tokens.every(t => t.x > 0 && t.y > 0 && !(t.x === 3 && t.y === 4))).toBe(true);
});

it('refuses a new closed edge through any occupied square of a large figure', async () => {
  const { gm } = await game();
  ack(await gm.send({ type: 'add', name: 'Медведь', color: colors[1], speed: 30, at: at(5, 6),
    hp: 10, ac: 14, hidden: false, note: '', figure: { side: 'enemy', size: 'large', facing: 0 } }));
  const version = gm.view.terrainRevision;
  for (const edge of ['5,6,E', '5,7,E', '5,6,S', '6,6,S']) {
    expect(await gm.send(apply(gm, { ...blank, edges: { [edge]: 'cliff' } }))).toMatchObject({ reason: 'fit' });
    expect(gm.view.terrainRevision).toBe(version);
  }
  ack(await gm.send(apply(gm, { ...blank, edges: { '5,6,E': 'stairs', '6,6,E': 'cliff' } })));
});

it('keeps personal sight and light masks private and bounded on a 200 × 200 board', async () => {
  const { app, key, gm, tv, player, code } = await setup();
  const payload = await sharp({ create: { width: 400, height: 400, channels: 3, background: '#557766' } }).png().toBuffer();
  const upload = await app.inject({ method: 'POST', url: '/api/table/maps', payload,
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/octet-stream' } });
  const grid = { ...defaultGrid, cols: 200, rows: 200, cellPx: 2 };
  ack(await gm.send({ type: 'calibrate', context: gm.view.locationId, revision: 0, asset: upload.json().id, grid }));
  const ids: string[] = [], clients = [player];
  for (let i = 0; i < maxHeroes; i++) {
    if (i) clients.push(await connect(app));
    const seat = ack(await clients[i]!.send({ type: 'join', name: 'Герой ' + i, code, color: colors[i]!, speed: 30 }));
    ids.push(seat.id!);
  }
  const last = gm.view.tokens.find(t => t.id === ids.at(-1))!;
  ack(await gm.send({ type: 'move', id: last.id, turn: null, from: at(last.x, last.y), at: at(185, 185), relocate: true }));
  ack(await gm.send({ type: 'turn', id: ids[0]! }));
  expect(gm.view.heroMasks).toBeUndefined();
  ack(await gm.send({ type: 'lighting', context: gm.view.locationId, revision: gm.view.lightingRevision!,
    lighting: { ambient: 'dark', sources: [], darkvision: Object.fromEntries(ids.map((id, i) => [id, 5 + i * 5])) } }));
  for (const [i, client] of clients.entries()) {
    const { sightMask, brightMask } = client.view;
    expect(sightMask).toHaveLength(10_000);
    expect(brightMask).toHaveLength(10_000);
    expect(gm.view.heroMasks?.[ids[i]!]).toEqual({ sightMask, brightMask });
    expect(sightMask).not.toBe(tv.view.sightMask);
  }
  for (const client of [...clients, tv]) expect(JSON.stringify(client.traffic)).not.toMatch(/"heroMasks"|"heroSight"/);
  expect(JSON.stringify(gm.view.preview)).not.toMatch(/"heroMasks"|"heroSight"/);
  const bytes = (value: unknown) => Buffer.byteLength(JSON.stringify(value));
  const masks = bytes(gm.view.heroMasks), frame = bytes(gm.traffic.at(-1));
  console.info('200 × 200, героев', ids.length, 'маски, байт', masks, 'кадр мастера, байт', frame);
  expect(masks).toBeLessThanOrEqual(maxHeroes * 20_100);
  expect(frame).toBeLessThan(256 * 1024);
});

it('persists active movement, copies independent geometry, and restores routing after restart and ZIP import', async () => {
  const path = database();
  const first = await game(path);
  const { gm, player, id } = first;
  const source = gm.view.locationId!;
  const data = clearing('stairs');
  ack(await gm.send(apply(gm, data)));
  const route = preview(player, id)!;
  const copy = ack(await gm.send({ type: 'copyScene', id: source })).id!;
  ack(await gm.send(apply(gm, clearing('cliff'))));
  expect(preview(gm, id)).toBeUndefined();
  expect(preview(player, id)).toEqual(route);
  ack(await gm.send({ type: 'selectScene', id: source }));
  await first.app.close();
  const next = await setup(path);
  ack(await next.player.send({ type: 'login', key: first.seatKey }));
  expect(next.gm.view.turn).toBe(id);
  expect(preview(next.player, id)).toEqual(route);
  expect(next.gm.view.terrain?.relief).toEqual(data);
  const request = (suffix: string, payload: object | Buffer) => next.app.inject({
    method: 'POST', url: '/api/table/campaigns' + suffix, payload, headers: {
      authorization: 'Bearer ' + next.key, 'if-match': String(next.gm.view.campaign!.version),
      'content-type': Buffer.isBuffer(payload) ? 'application/zip' : 'application/json',
    },
  });
  const archive = await request('/export', {});
  expect(archive.statusCode).toBe(200);
  expect((await request('/import', archive.rawPayload)).statusCode).toBe(204);
  expect((await request('', { kind: 'select', id: next.gm.view.campaigns![1]!.id })).statusCode).toBe(204);
  expect(preview(next.gm, id)).toEqual(route);
  expect(next.gm.view.terrain?.relief).toEqual(data);
  ack(await next.gm.send({ type: 'selectScene', id: copy }));
  expect(preview(next.gm, id)).toBeUndefined();
});

it('preserves independent brushes and refuses calibration crops through a relief edge', () => {
  const relief = clearing('stairs');
  const difficult = paintFog(fillFog(defaultGrid, false), defaultGrid,
    { kind: 'brush', radius: 0, points: [at(0, 1)] }, true);
  const terrain = { walls: [], relief, difficult };
  expect(resizeTerrain(terrain, defaultGrid, { ...defaultGrid, rows: 8 })).toBeUndefined();
  expect(resizeTerrain(terrain, defaultGrid, { ...defaultGrid, cols: 20 })?.relief).toEqual(relief);
});

it('keeps calibration and templates in the GM library across restarts, reusing only independent copies', async () => {
  const path = database();
  const first = await game(path);
  const { app, key, gm, seatKey } = first;
  const payload = await sharp({ create: { width: 320, height: 180, channels: 3, background: '#567971' } }).png().toBuffer();
  const upload = (table: Awaited<ReturnType<typeof setup>>) => table.app.inject({
    method: 'POST', url: '/api/table/maps', payload,
    headers: { authorization: 'Bearer ' + table.key, 'content-type': 'application/octet-stream' },
  });
  const asset = (await upload(first)).json().id;
  const grid = { ...defaultGrid, cellPx: 20 };
  ack(await gm.send({ type: 'calibrate', context: gm.view.locationId, revision: 0, asset, grid }));
  const url = '/api/table/library/relief/' + gm.view.art!.id;
  const preset: Relief = { ...clearing('stairs'), bounds: { x: 1, y: 1, width: 13, height: 7 } };
  const store = (owner: string, body: Relief) => app.inject({
    method: 'PUT', url, payload: body, headers: { authorization: 'Bearer ' + owner },
  });
  for (const owner of [seatKey, gm.view.displayKey!]) {
    expect((await store(owner, preset)).statusCode).toBe(403);
    expect((await app.inject({ method: 'GET', url, headers: { authorization: 'Bearer ' + owner } })).statusCode).toBe(403);
  }
  expect((await store(key, { ...preset, excluded: { '20,1': true } })).statusCode).toBe(400);
  expect((await store(key, { ...preset, show: true })).statusCode).toBe(204);
  expect(gm.view.terrain?.relief).toBeUndefined();
  await app.close();
  const restored = await setup(path);
  const headers = { authorization: 'Bearer ' + restored.key };
  expect((await restored.app.inject({ method: 'GET', url, headers })).json()).toEqual(preset);
  expect((await upload(restored)).json().initial).toEqual(grid);
  const second = restored.gm;
  ack(await second.send({ type: 'createScene', name: 'Другая поляна', music: null, calibration: { asset, revision: 0, grid } }));
  expect(second.view.terrain?.relief).toEqual(preset);
  ack(await second.send(apply(second, blank)));
  expect((await restored.app.inject({ method: 'GET', url, headers })).statusCode).toBe(409);
  const current = '/api/table/library/relief/' + second.view.art!.id;
  expect((await restored.app.inject({ method: 'GET', url: current, headers })).json()).toEqual(preset);
});
