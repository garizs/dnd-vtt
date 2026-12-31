import { places } from '@garizs/dnd-core/data/places';
import { expect, it } from 'vitest';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { fillFog, paintFog, visibleCell } from '@vtt/shared/table/fog.ts';
import { footprint } from '@vtt/shared/table/footprint.ts';
import { startInitiative } from '@vtt/shared/table/initiative.ts';
import type { Lighting } from '@vtt/shared/table/lighting.ts';
import { colors, defaultGrid, type Cell } from '@vtt/shared/table/protocol.ts';
import type { TerrainChange, Wall } from '@vtt/shared/table/terrain.ts';
import { currentScene, loadCampaign } from '../src/locations.ts';
import { heavyCells, lineOfSight, sight, unveiled } from '../src/vision.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const xy = (x: number, y = 4) => ({ x, y });
const enemy = 'Полуночный дозор';
const portrait = 'data:image/jpeg;base64,/9j/YWJj';
const roll = (targetId: string) => ({
  type: 'roll', targetId, visibility: 'public', roll: { kind: 'physical', total: 19, formula: '1d20', mode: 'normal' },
} as const);

function edit({ view }: Client, change: TerrainChange) {
  return { type: 'terrain', change, context: view.locationId,
    revision: view.terrainRevision!, mapRevision: view.mapRevision! } as const;
}
function light({ view }: Client, lighting: Lighting) {
  return { type: 'lighting', lighting, context: view.locationId, revision: view.lightingRevision! } as const;
}
async function place(gm: Client, id: string, at: Cell) {
  const t = gm.view.tokens.find(t => t.id === id)!;
  ack(await gm.send({ type: 'move', id, at, turn: gm.view.turn, context: gm.view.locationId,
    revision: actionsOf(t).revision, initiativeRevision: gm.view.initiative?.revision,
    from: xy(t.x, t.y), relocate: true }));
}
function absent(id: string, ...clients: Client[]) {
  for (const client of clients) {
    const json = JSON.stringify(client.traffic);
    expect(json).not.toContain(id);
    expect(json).not.toContain(enemy);
    expect(json).not.toContain(portrait);
    expect(json).not.toMatch(/"lighting"|"heroSight"|Секретный приказ/);
  }
}
function sees(client: Client, id: string) {
  return client.view.tokens.some(token => token.id === id);
}

async function encounter(path?: string) {
  const table = await setup(path);
  const { app, gm, player, code } = table;
  const second = await connect(app);
  const join = { type: 'join', code, speed: 30, color: colors[0] } as const;
  const first = ack(await player.send({ ...join, name: 'Мира' }));
  const back = ack(await second.send({ ...join, name: 'Лия' }));
  await place(gm, back.id!, xy(2, 0));
  ack(await gm.send({ type: 'add', at: xy(8), name: enemy, portrait, color: colors[4], speed: 30,
    hp: 24, ac: 11, note: 'Секретный приказ', hidden: true }));
  const id = gm.view.tokens.find(t => t.name === enemy)!.id;
  ack(await gm.send({ type: 'turn', id: first.id! }));
  return { ...table, second, first, back, id };
}

it('does not reveal the whole encounter during a combat with no observer on the board', async () => {
  const { gm, tv } = await setup();
  const enemy = gm.view.tokens[0]!.id;
  expect(sees(tv, enemy)).toBe(true);
  ack(await gm.send({ type: 'turn', id: enemy }));
  expect(tv.view.tokens).toEqual([]);
  expect(tv.view.initiative?.order).toEqual([]);
  expect(tv.view.turn).toBeNull();
  expect(sees(gm, enemy)).toBe(true);
  ack(await gm.send({ type: 'turn', id: null }));
  expect(sees(tv, enemy)).toBe(true);
});

it('limits live messages, queue, targets, signals and damage to witnesses and the shared TV', async () => {
  const { gm, player, second, tv, app, id, first, back } = await encounter();
  const draw = (change: TerrainChange) => gm.send(edit(gm, change));
  ack(await draw({ kind: 'draw', material: 'wall', points: [xy(5, 0), xy(5, 9)] }));
  ack(await draw({ kind: 'draw', material: 'door', closed: true, points: [xy(5), xy(5, 5)] }));
  const door = (closed: boolean) => draw({ kind: 'edit', material: 'door', closed,
    index: gm.view.terrain!.walls.findIndex(w => w.kind === 'door') });
  ack(await gm.send({ type: 'hide', id, hidden: false }));
  expect(sees(gm, id)).toBe(true);
  for (const client of [player, second, tv]) {
    expect(client.view.fog).toBeUndefined();
    expect(visibleCell(client.view.sightMask, defaultGrid, xy(8))).toBe(false);
  }
  const denied = { type: 'reject', reason: 'access' };
  expect(await player.send(roll(id))).toEqual(denied);
  absent(id, player, second, tv);
  ack(await door(false));
  expect(gm.view.heroSight![first.id!]).toContain(id);
  expect(gm.view.heroSight![back.id!]).not.toContain(id);
  for (const client of [player, tv]) {
    expect(sees(client, id)).toBe(true);
    expect(JSON.stringify(client.traffic)).toContain(portrait);
    expect(client.view.initiative?.order).toContain(id);
  }
  expect(await second.send(roll(id))).toEqual(denied);
  ack(await player.send(roll(id)));
  expect(player.view.rolls?.at(-1)?.targetId).toBe(id);
  ack(await gm.send({ type: 'signal', points: [xy(8)], context: gm.view.locationId }));
  ack(await gm.send({ type: 'health', id, revision: 0, change: { kind: 'damage', amount: 3 }, showDamage: true }));
  expect(tv.view.signal?.points).toEqual([xy(8)]);
  expect(tv.view.impacts?.[0]?.token).toBe(id);
  expect(gm.view.preview).toEqual(tv.view);
  expect(second.view.signal).toBeUndefined();
  absent(id, second);
  const restored = await connect(app);
  ack(await restored.send({ type: 'login', key: back.key! }));
  absent(id, restored);
  player.traffic.length = tv.traffic.length = 0;
  ack(await door(true));
  expect(tv.view.signal).toBeUndefined();
  expect(tv.view.impacts).toBeUndefined();
  absent(id, restored, tv, player);
  const afterDoor = await connect(app);
  ack(await afterDoor.send({ type: 'login', key: first.key! }));
  absent(id, afterDoor);
  expect(await afterDoor.send(roll(id))).toEqual(denied);
  expect(gm.view.rolls?.at(-1)?.targetId).toBe(id);
  await place(gm, back.id!, xy(7));
  expect(sees(restored, id)).toBe(true);
  expect(sees(tv, id)).toBe(true);
  absent(id, afterDoor);
  ack(await gm.send({ type: 'hide', id, hidden: true }));
  for (const c of [restored, afterDoor, tv]) expect(JSON.stringify(c.view)).not.toContain(id);
});

it('omits threat markers, waits for reactions and public trails that would reveal an unseen opponent', async () => {
  const { gm, player, second, tv, id, first } = await encounter();
  await place(gm, id, xy(1));
  ack(await gm.send(light(gm, { ambient: 'dark', sources: [], darkvision: {} })));
  ack(await gm.send({ type: 'hide', id, hidden: false }));
  expect(player.view.riskyCells).toEqual([]);
  const actor = player.view.tokens.find(t => t.id === first.id)!;
  ack(await player.send({ type: 'move', id: actor.id, at: xy(3), turn: actor.id, context: player.view.locationId,
    revision: actionsOf(actor).revision, initiativeRevision: player.view.initiative!.revision, from: xy(2) }));
  expect(gm.view.pendingMove).toBeUndefined();
  expect(player.view.tokens.find(t => t.id === first.id)).toMatchObject(xy(3));
  expect(tv.view.trail).toBeUndefined();
  absent(id, player, second, tv);
});

it('never republishes a missed roll or evicts a witness history through unseen traffic, even at capacity', async () => {
  const { gm, player, second, tv, app, id, back } = await encounter();
  const draw = (change: TerrainChange) => gm.send(edit(gm, change));
  ack(await draw({ kind: 'draw', material: 'wall', points: [xy(5, 0), xy(5, 9)] }));
  ack(await draw({ kind: 'draw', material: 'door', closed: false, points: [xy(5), xy(5, 5)] }));
  ack(await gm.send({ type: 'hide', id, hidden: false }));
  for (let i = 1; i <= 12; i++) ack(await gm.send({
    type: 'roll', visibility: 'public', roll: { kind: 'physical', total: i },
  }));
  expect(second.view.rolls).toHaveLength(12);
  const count = second.traffic.length;
  for (let total = 7340; total < 7355; total++) {
    ack(await player.send({ ...roll(id), roll: { kind: 'physical', total, formula: '9d1000', mode: 'normal' } }));
  }
  expect(second.traffic.length).toBe(count);
  expect(second.view.rolls).toHaveLength(12);
  absent(id, second);
  expect(tv.view.rolls?.[0]?.total).toBe(7354);
  await place(gm, back.id!, xy(3));
  expect(sees(second, id)).toBe(true);
  expect(second.view.rolls?.some(r => r.targetId === id)).toBe(false);
  expect(JSON.stringify(second.traffic)).not.toContain('"total":7354');
  await second.close();
  const restored = await connect(app);
  ack(await restored.send({ type: 'login', key: back.key! }));
  expect(sees(restored, id)).toBe(true);
  expect(restored.view.rolls).toBeUndefined();
  ack(await player.send(roll(id)));
  expect(restored.view.rolls?.[0]?.targetId).toBe(id);
  ack(await gm.send({ type: 'hide', id, hidden: true }));
  ack(await gm.send({ type: 'hide', id, hidden: false }));
  for (const c of [restored, tv, player]) expect(c.view.rolls?.some(r => r.targetId === id)).toBeFalsy();
});

it('Н-32, PHB RU с. 249. Свечение следует за фигурой до конца концентрации, скрытая фигура светом себя не выдаёт', async () => {
  const { gm, player, tv, id, first } = await encounter();
  ack(await gm.send(light(gm, { ambient: 'dark', sources: [], darkvision: {} })));
  const from = tv.traffic.length;
  ack(await gm.send({ type: 'effect', change: { kind: 'add', from: first.id!, targets: [id], what: { known: 'faerie-fire' } } }));
  expect(visibleCell(player.view.sightMask, defaultGrid, xy(8))).toBe(false);
  // Пока фигура скрыта, о заклинании на ней не знает никто. На виду её знак видят все: наложил герой.
  expect(JSON.stringify(tv.traffic.slice(from))).not.toMatch(/faerie-fire|Огонь фей/);
  ack(await gm.send({ type: 'hide', id, hidden: false }));
  for (const client of [player, tv]) expect(client.view.tokens.find(t => t.id === id)!.laid).toMatchObject([{ key: 'faerie-fire' }]);
  for (const client of [player, tv]) {
    expect(sees(client, id)).toBe(true);
    expect(visibleCell(client.view.sightMask, defaultGrid, xy(6))).toBe(true);
    expect(visibleCell(client.view.sightMask, defaultGrid, xy(5))).toBe(false);
    expect(visibleCell(client.view.brightMask, defaultGrid, xy(8))).toBe(false);
  }
  const hold = gm.view.tokens.find(t => t.id === first.id)!.effects!.find(e => e.uid === e.concentration)!;
  ack(await gm.send({ type: 'effect', change: { kind: 'end', uids: [hold.uid] } }));
  expect([player, tv].map(c => sees(c, id))).toEqual([false, false]);
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect([player, tv].map(c => sees(c, id))).toEqual([true, true]);
});

it('limits light, darkvision and manual fog by role and keeps edits on disk', async () => {
  const path = database();
  const { gm, player, second, tv, app, id, first, back } = await encounter(path);
  const darkness: Lighting = { ambient: 'dark', sources: [], darkvision: {} };
  const dark = light(gm, darkness);
  for (const c of [player, second, tv]) expect(await c.send(dark)).toMatchObject({ reason: 'access' });
  ack(await gm.send(dark));
  expect(await gm.send(dark)).toMatchObject({ reason: 'stale' });
  ack(await gm.send({ type: 'hide', id, hidden: false }));
  absent(id, player, second, tv);
  ack(await gm.send(light(gm, { ...darkness, darkvision: { [first.id!]: 30, [back.id!]: 25 } })));
  expect(sees(player, id)).toBe(true);
  expect(sees(tv, id)).toBe(true);
  expect(visibleCell(player.view.brightMask, defaultGrid, xy(8))).toBe(false);
  absent(id, second);
  const lamp = { ...darkness, sources: [{ at: xy(9), bright: 5, dim: 10 }] };
  ack(await gm.send(light(gm, lamp)));
  for (const client of [player, second, tv]) {
    expect(sees(client, id)).toBe(true);
    expect(visibleCell(client.view.brightMask, defaultGrid, xy(8))).toBe(true);
    expect(visibleCell(client.view.brightMask, defaultGrid, xy(7))).toBe(false);
    expect(visibleCell(client.view.sightMask, defaultGrid, xy(7))).toBe(true);
    expect(visibleCell(client.view.sightMask, defaultGrid, xy(6))).toBe(false);
  }
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(sees(second, id)).toBe(false);
  expect(sees(player, id)).toBe(true);
  const mask = paintFog(fillFog(defaultGrid, true), defaultGrid, { kind: 'brush', radius: 0, points: [xy(8)] }, false);
  ack(await gm.send({ type: 'fog', mask, context: gm.view.locationId,
    revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision! }));
  expect(sees(player, id)).toBe(false);
  expect(sees(tv, id)).toBe(false);
  await app.close();
  const restored = await setup(path);
  expect(restored.gm.view.lighting).toEqual(gm.view.lighting);
  expect(restored.tv.view.sightMask).toEqual(tv.view.sightMask);
  absent(id, restored.tv);
});

it('agrees with centre-to-centre rays on corners, reversed, diagonal and collinear walls, separating windows from solid obstacles', () => {
  const campaign = loadCampaign();
  const scene = currentScene(campaign);
  const hero = scene.tokens[0]!;
  Object.assign(hero, xy(2, 3), { kind: 'hero' });
  scene.initiative = startInitiative([hero.id], hero.id);
  const seat = { role: 'play', id: hero.id } as const;
  const wall = (from: Cell, to: Cell): Wall => ({ from, to, kind: 'wall' });
  const lines = [
    wall(xy(5, 0), xy(5, 4)), wall(xy(4.25, 7), xy(7.75, 2.75)),
    wall(xy(1, 1), xy(10, 1)), wall(xy(0, 1), xy(2, 3)), wall(xy(4, 5), xy(6, 7)),
    wall(xy(2.5, 3.5), xy(4, 5)), wall(xy(0, 1), xy(4, 5)), wall(xy(8, 5), xy(0, 5)),
  ];
  for (const segment of lines.flatMap(w => [w, wall(w.to, w.from)])) {
    const room = { ...scene, terrain: { walls: [segment] } };
    const { sightMask } = sight(campaign, room, seat);
    for (let x = 0; x < defaultGrid.cols; x++) for (let y = 0; y < defaultGrid.rows; y++) {
      const at = xy(x, y);
      expect(visibleCell(sightMask, defaultGrid, at), JSON.stringify({ segment, at })).toBe(lineOfSight(room, hero, at));
    }
  }
  const through = xy(7, 3);
  scene.terrain = { walls: [{ ...lines[0]!, kind: 'window', closed: true }] };
  expect(lineOfSight(scene, hero, through)).toBe(true);
  expect(lineOfSight(scene, hero, through, true)).toBe(false);
  expect(visibleCell(sight(campaign, scene, seat).sightMask, defaultGrid, through)).toBe(true);
});

it('finds the cells behind the fog in one pass exactly as cell by cell', () => {
  const campaign = loadCampaign(), scene = currentScene(campaign), hero = scene.tokens[0]!;
  Object.assign(hero, xy(7, 5), { kind: 'hero', hidden: false });
  scene.tokens = [hero];
  scene.initiative = startInitiative([hero.id], hero.id);
  const all = Array.from({ length: defaultGrid.cols * defaultGrid.rows }, (_, i) => xy(i % defaultGrid.cols, Math.floor(i / defaultGrid.cols)));
  for (const size of ['medium', 'large'] as const) for (let k = 0; k < 40; k++) {
    // A fixed scatter from single cells to a solid bank of fog.
    const cells = all.filter(({ x, y }) => k < 25 ? (x * 7 + y * 13 + x * y * (k + 1) + k * k) % 23 <= k / 6 : Math.max(Math.abs(x - k % 9), Math.abs(y - k % 5)) < 2);
    if (!cells.length) continue;
    Object.assign(hero, { figure: { size } });
    const foggy = { ...scene, field: [{ uid: 'fog', what: places.smoke!.what, power: 0, at: cells[0]!, cells, since: { round: 1, turn: '', n: 1 } }] };
    const heavy = heavyCells(foggy), eyes = footprint(hero), { sightMask } = sight(campaign, foggy, { role: 'play', id: hero.id });
    expect(all.filter(at => visibleCell(sightMask, defaultGrid, at)), `${size} ${k}`)
      .toEqual(all.filter(at => eyes.some(({ x, y }) => x === at.x && y === at.y) || unveiled(heavy, defaultGrid, eyes, at)));
  }
});

// PHB RU, с. 183. Дым кладёт мастер, правило то же, что у тумана и тьмы заклинаний.
it('does not see into, out of or through heavy obscurement, and darkvision does not help', async () => {
  const { gm, player, tv, first, id } = await encounter();
  ack(await gm.send({ type: 'hide', id, hidden: false }));
  ack(await gm.send(light(gm, { ambient: 'bright', darkvision: { [first.id!]: 60 }, sources: [] })));
  const { x } = gm.view.tokens.find(t => t.id === first.id)!;
  for (const [cell, seen] of [[xy(8), false], [xy(5), false], [xy(x), false], [xy(5, 5), true]] as const) {
    const uid = ack(await gm.send({ type: 'place', context: gm.view.locationId, revision: gm.view.fieldRevision!,
      change: { kind: 'put', what: { preset: 'smoke' }, cells: [cell] } })).id!;
    expect(sees(player, id), JSON.stringify(cell)).toBe(seen);
    expect(sees(tv, first.id!)).toBe(true);
    ack(await gm.send({ type: 'place', context: gm.view.locationId, revision: gm.view.fieldRevision!, change: { kind: 'remove', uid } }));
    expect(sees(player, id)).toBe(true);
  }
});

it('takes a mob behind a door shut in the middle of a fight away from the players, and undo gives it back', async () => {
  const { gm, player, tv, id } = await encounter();
  ack(await gm.send(edit(gm, { kind: 'draw', material: 'wall', points: [xy(5, 0), xy(5, 9)] })));
  ack(await gm.send(edit(gm, { kind: 'draw', material: 'door', closed: false, points: [xy(5), xy(5, 5)] })));
  ack(await gm.send({ type: 'hide', id, hidden: false }));
  expect([player, tv].map(client => sees(client, id))).toEqual([true, true]);
  ack(await gm.send(edit(gm, { kind: 'edit', material: 'door', closed: true, index: gm.view.terrain!.walls.findIndex(w => w.kind === 'door') })));
  expect([gm, player, tv].map(client => sees(client, id))).toEqual([true, false, false]);
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect([player, tv].map(client => sees(client, id))).toEqual([true, true]);
});

