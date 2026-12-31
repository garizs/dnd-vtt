import { expect, it } from 'vitest';
import { ack, database, framesOf, setup, type connect } from './table-fixture.ts';
import { resizeTerrain } from '../src/terrain.ts';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { fillFog, paintFog, revealedCells } from '@vtt/shared/table/fog.ts';
import { planMove } from '@vtt/shared/table/movement.ts';
import { colors, defaultGrid, type Cell } from '@vtt/shared/table/protocol.ts';
import type { TerrainChange } from '@vtt/shared/table/terrain.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const xy = (x: number, y: number) => ({ x, y });
const barrier = { kind: 'draw', material: 'wall', points: [xy(5, 0), xy(5, 9)] } satisfies TerrainChange;
const open = { kind: 'draw', material: 'door', points: [xy(5, 4), xy(5, 5)], closed: false } satisfies TerrainChange;
const rough = (point: Cell) => ({ kind: 'brush', points: [point], radius: 0, difficult: true }) satisfies TerrainChange;

async function game(path?: string, speed = 30) {
  const table = await setup(path);
  const { player, code } = table;
  const { id, key } = ack(await player.send({ type: 'join', name: 'Мира', speed, color: colors[0], code }));
  return { ...table, id: id!, key: key! };
}

function edit({ view }: Client, change: TerrainChange) {
  return {
    type: 'terrain', change, context: view.locationId,
    revision: view.terrainRevision!, mapRevision: view.mapRevision!,
  } as const;
}

function actor({ view }: Client) {
  return view.tokens.find(t => t.id === view.self)!;
}

function route(player: Client, at: Cell, waypoints: Cell[] = [], risk = false) {
  const t = actor(player);
  const { tokens, turn, grid, fog, strictness, ground, alternating, locationId, initiative } = player.view;
  const plan = planMove(tokens, t, turn, at, false, grid, fog, { strictness, ground, alternating, waypoints });
  const preview = { path: plan.path!.cells, cost: plan.path!.cost, risk };
  return {
    type: 'move', id: t.id, turn, from: xy(t.x, t.y), at, waypoints, context: locationId, preview,
    revision: actionsOf(t).revision, initiativeRevision: initiative?.revision ?? 0,
  } as const;
}

it('rejects a stale route through a closed door and recovers the opening on undo', async () => {
  const { gm, player, tv } = await game();
  const wall = edit(gm, barrier);
  for (const client of [player, tv]) expect(await client.send(wall)).toMatchObject({ reason: 'access' });
  ack(await gm.send(wall));
  ack(await gm.send(edit(gm, open)));
  expect(gm.view.terrain!.walls.map(w => w.kind)).toEqual(['wall', 'wall', 'door']);
  const walk = route(player, xy(6, 4), [xy(5, 4)]);
  expect(walk.preview.cost).toBe(20);
  const close = edit(gm, { kind: 'edit', material: 'door', index: 2, closed: true });
  ack(await gm.send(close));
  expect(await player.send(walk)).toMatchObject({ reason: 'blocked' });
  expect(await player.send({ ...walk, override: true })).toMatchObject({ reason: 'access' });
  expect(actor(player)).toMatchObject(xy(2, 4));
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(await gm.send(close)).toMatchObject({ reason: 'stale' });
  expect(player.view.ink?.open).toBeTruthy();
  ack(await player.send(walk));
  expect(actor(player)).toMatchObject(xy(6, 4));
  expect(await player.send(walk)).toMatchObject({ reason: 'stale' });
  for (const { traffic } of [player, tv]) {
    expect(JSON.stringify(traffic)).not.toMatch(/"terrain(Source|Revision)?"|"walls"/);
  }
});

it('emits nothing for edits in fog and checks just the exposed part of a boundary', async () => {
  const { gm, player, tv, id } = await game();
  const mask = paintFog(fillFog(defaultGrid, false), defaultGrid,
    { kind: 'rect', points: [xy(0, 3), xy(7, 5)], radius: 0 }, true);
  ack(await gm.send({ type: 'fog', context: gm.view.locationId, revision: 0, mapRevision: 0, mask }));
  const lengths = () => [player, tv].map(c => c.traffic.length);
  const before = lengths();
  ack(await gm.send(edit(gm, { ...barrier, points: [xy(2, 1), xy(6, 1)] })));
  ack(await gm.send(edit(gm, rough(xy(4, 1)))));
  expect(lengths()).toEqual(before);
  const walk = route(player, xy(6, 4));
  ack(await gm.send(edit(gm, barrier)));
  for (const { view } of [player, tv]) {
    expect(view.ink).toBeUndefined();
    expect(view.ground?.difficult).toBeUndefined();
    const rows = view.ground!.blocked!.match(/.{16}/g)!;
    expect(rows.filter(row => /[^0]/.test(row))).toHaveLength(3);
    expect(rows[1]).toBe('0'.repeat(16));
  }
  expect(await player.send(walk)).toMatchObject({ reason: 'blocked' });
  ack(await gm.send({ type: 'fog', context: gm.view.locationId, revision: 1, mapRevision: 0, mask: null }));
  expect(tv.view.ink?.count).toBe(2);
  expect(player.view.ground).toEqual(gm.view.ground);
  ack(await gm.send({ type: 'move', id, turn: null, at: walk.at, from: walk.from, override: true }));
  expect(actor(player)).toMatchObject(walk.at);
});

it('recomputes range and price after brush edits, including a mandatory detour and a confirmed overrun', async () => {
  const { gm, player, id } = await game(undefined, 10);
  ack(await gm.send({ type: 'turn', id }));
  const target = xy(4, 4), via = [xy(3, 3)];
  const old = route(player, target, via);
  expect(old.preview.cost).toBe(10);
  ack(await gm.send(edit(gm, rough(via[0]!))));
  expect(await player.send({ ...old, confirmRange: true })).toMatchObject({ reason: 'range' });
  ack(await gm.send(edit(gm, { kind: 'rules', strictness: 'warn', alternating: false })));
  expect(await player.send({ ...old, confirmRange: true })).toMatchObject({ reason: 'stale' });
  const walk = route(player, target, via);
  expect(walk.preview.cost).toBe(15);
  expect(await player.send(walk)).toMatchObject({ reason: 'range' });
  expect(await player.send({ ...walk, preview: undefined, confirmRange: true })).toMatchObject({ reason: 'range' });
  ack(await player.send({ ...walk, confirmRange: true }));
  expect(actor(player).movement?.spent).toBe(15);
  expect(await player.send({ ...walk, confirmRange: true })).toMatchObject({ reason: 'stale' });
  ack(await gm.send(edit(gm, barrier)));
  ack(await gm.send(edit(gm, { kind: 'rules', strictness: 'off', alternating: false })));
  ack(await player.send(route(player, xy(6, 4))));
  expect(actor(player)).toMatchObject({ ...xy(6, 4), movement: { spent: 25 } });
});

it('keeps route checks read-only and restores an interrupted detour with its diagonal parity', async () => {
  const path = database();
  const { app, gm, player, tv, key, id } = await game(path);
  const guard = ack(await gm.send({
    type: 'add', name: 'Страж', speed: 30, color: colors[1], at: xy(1, 4),
    reach: 5, hidden: false, hp: 20, ac: null, note: '',
  })).id!;
  ack(await gm.send(edit(gm, { kind: 'rules', strictness: 'block', alternating: true })));
  ack(await gm.send(edit(gm, rough(xy(3, 3)))));
  ack(await gm.send({ type: 'opportunities', enabled: true, by: 'gm' }));
  ack(await gm.send({ type: 'turn', id }));
  const walk = route(player, xy(4, 3), [xy(3, 3)], true);
  const check = { ...walk, type: 'checkRoute' } as const;
  expect(await tv.send(check)).toMatchObject({ reason: 'access' });
  const sizes = [framesOf(gm), framesOf(tv)];
  expect(await player.send({ ...check, preview: { ...walk.preview, cost: 1 } })).toMatchObject({ reason: 'stale' });
  expect(await player.send(check)).toEqual({ type: 'ack', id: 'risk' });
  expect([framesOf(gm), framesOf(tv)]).toEqual(sizes);
  expect(actor(player).movement?.spent).toBe(0);
  ack(await player.send(walk));
  const { request } = gm.view.pendingMove!;
  expect(player.view.pendingMove).toMatchObject({ cost: 15, waypoints: walk.waypoints });
  expect(await gm.send(edit(gm, barrier))).toMatchObject({ reason: 'pending' });
  expect(await gm.send(edit(gm, { kind: 'rules', strictness: 'off', alternating: false }))).toMatchObject({ reason: 'pending' });
  await app.close();
  const next = await setup(path);
  ack(await next.player.send({ type: 'login', key }));
  expect(next.gm.view.pendingMove?.request).toBe(request);
  const answer = { type: 'answerPrompt' as const, id: 'gm', prompt: request, choice: 'choices', choices: [guard], context: next.gm.view.locationId };
  ack(await next.gm.send(answer));
  expect(actor(next.player).movement).toMatchObject({ spent: 15, odd: true });
  expect(await next.gm.send(answer)).toMatchObject({ reason: 'stale' });
  await next.app.close();
  const restored = await setup(path);
  ack(await restored.player.send({ type: 'login', key }));
  // DMG 2014 pp. 251–252. The second diagonal in a turn costs 10 ft.
  const second = route(restored.player, xy(5, 2));
  expect(second.preview.cost).toBe(10);
  ack(await restored.player.send(second));
  expect(actor(restored.player).movement).toEqual({ speed: 30, spent: 25 });
  expect(JSON.stringify(restored.player.traffic)).not.toMatch(/"reach"|"exits"/);
});

it('keeps painted cell coordinates on resize and refuses to crop any edits', () => {
  const difficult = paintFog(fillFog(defaultGrid, false), defaultGrid, rough(xy(8, 6)), true);
  const terrain = { walls: [{ kind: 'wall' as const, from: xy(0, 0), to: xy(15, 1) }], difficult };
  const wider = { ...defaultGrid, cols: 20 };
  expect(revealedCells(resizeTerrain(terrain, defaultGrid, wider)!.difficult, wider)).toEqual(new Set([128]));
  expect(resizeTerrain(terrain, defaultGrid, { ...defaultGrid, cols: 14 })).toBeUndefined();
  expect(resizeTerrain(terrain, defaultGrid, { ...defaultGrid, rows: 6 })).toBeUndefined();
});
