import sharp from 'sharp';
import { expect, it } from 'vitest';
import { fillFog, paintFog, revealedCells } from '@vtt/shared/table/fog.ts';
import { planMove } from '@vtt/shared/table/movement.ts';
import { colors, defaultGrid, type Cell, type Command, type Grid } from '@vtt/shared/table/protocol.ts';
import type { Relief } from '@vtt/shared/table/relief.ts';
import { rescaled } from '@vtt/shared/table/rescale.ts';
import { disguised, drawWalls, editTerrain, knitted, wallPaths, type TerrainChange, type Wall } from '@vtt/shared/table/terrain.ts';
import { takeMap } from '../src/prep.ts';
import { trimTerrain } from '../src/terrain.ts';
import { ack, connect, setup } from './table-fixture.ts';

type Table = Awaited<ReturnType<typeof setup>>;
type Client = Awaited<ReturnType<typeof connect>>;
const at = (x: number, y: number) => ({ x, y });
const join = { type: 'join', name: 'Мира', color: colors[0], speed: 30 } as const;
const wolf = { type: 'add', name: 'Волк', speed: 40, color: colors[1], hp: 11, ac: 13, hidden: false, note: '' } as const;
const large = { figure: { size: 'large', side: 'enemy', facing: 90 } } as const;
const width = 1280, height = 720, wide: Grid = { ...defaultGrid, cellPx: 40, cols: 32, rows: 18 }, small: Grid = { ...defaultGrid, cellPx: 80, cols: 16, rows: 9 };
const png = await sharp({ create: { width, height, channels: 3, background: '#224466' } }).png().toBuffer();
const upload = async ({ app, key }: Table, payload = png) => (await app.inject({ method: 'POST', url: '/api/table/maps', payload,
  headers: { authorization: 'Bearer ' + key, 'content-type': 'application/octet-stream' } })).json<{ id: string }>().id;
const revised = ({ view }: Client) => ({ context: view.locationId!, revision: view.terrainRevision!, mapRevision: view.mapRevision! });
const terrain = (gm: Client, change: TerrainChange) => gm.send({ type: 'terrain', change, ...revised(gm) });
const calibrate = (gm: Client, asset: string, grid: Grid, more: { trim?: true } = {}) =>
  gm.send({ type: 'calibrate', context: gm.view.locationId!, revision: gm.view.mapRevision!, asset, grid, ...more });
const create = async (gm: Client, name: string, more: object = {}) => ack(await gm.send({ type: 'createScene', name, music: null, prep: true, ...more } as Command)).id!;
const undo = async (gm: Client) => ack(await gm.send({ type: 'undo', id: gm.view.sceneUndo!.id }));
const place = (gm: Client, id: string) => { const { x, y } = gm.view.tokens.find(t => t.id === id)!; return at(x, y); };
const open = (mask: string | undefined, grid: Grid) => [...revealedCells(mask, grid) ?? []].map(i => [i % grid.cols, Math.floor(i / grid.cols)]);

it('потайная дверь для игроков и ТВ — та же стена, пока ГМ её не открыл', async () => {
  const { gm, player, tv, code } = await setup(), mira = ack(await player.send({ ...join, code })).id!;
  ack(await terrain(gm, { kind: 'draw', material: 'wall', points: [at(5, 0), at(5, 9)] }));
  const known = [player, tv].map(({ view }) => JSON.stringify([view.ink, view.ground])), quiet = [player, tv].map(c => c.traffic.length);
  ack(await terrain(gm, { kind: 'draw', material: 'door', points: [at(5, 4), at(5, 5)], secret: true }));
  expect(gm.view.terrain!.walls.at(-1)).toEqual({ kind: 'door', from: at(5, 4), to: at(5, 5), closed: true, secret: true });
  // Not a byte has come: the wall is drawn, counted and cut by the same line as before.
  expect([player, tv].map(({ view }) => JSON.stringify([view.ink, view.ground]))).toEqual(known);
  expect([player, tv].map(c => c.traffic.length)).toEqual(quiet);
  expect(JSON.stringify([gm.view.preview, player.traffic, tv.traffic])).not.toMatch(/secret|"hidden":"M/);
  const walk = () => {
    const { tokens, turn, grid, fog, strictness, ground, alternating } = player.view;
    return planMove(tokens, tokens.find(t => t.id === mira)!, turn, at(6, 4), false, grid, fog, { strictness, ground, alternating, waypoints: [at(4, 4), at(5, 4)] });
  };
  expect(walk().path).toBeUndefined();
  // The fight takes the secret along, and the wall holds there as well.
  const home = gm.view.activeId!;
  ack(await gm.send({ ...wolf, at: at(9, 4) }));
  const run = ack(await gm.send({ type: 'startScene', id: home })).id!;
  expect(gm.view.terrain!.walls.filter(w => w.secret)).toHaveLength(1);
  expect(player.view.ink).toEqual(JSON.parse(known[0]!)[0]);
  const door = gm.view.terrain!.walls.findIndex(w => w.secret);
  ack(await terrain(gm, { kind: 'edit', index: door, material: 'door', closed: false }));
  expect(gm.view.locationId).toBe(run);
  for (const { view } of [player, tv]) expect(view.ink!.open).toBe('M5 4L5 5');
  // Whoever has seen it knows it: shut again it is an ordinary door.
  ack(await terrain(gm, { kind: 'edit', index: door, material: 'door', closed: true }));
  for (const { view } of [player, tv]) expect(view.ink!.door).toBe('M5 4L5 5');
  expect(await terrain(gm, { kind: 'edit', index: 0, material: 'wall', closed: true, secret: true })).toMatchObject({ type: 'ack' });
  expect(gm.view.terrain!.walls[0]).toEqual({ kind: 'wall', from: at(5, 0), to: at(5, 4) });
});

it('дверь из файла UVTT, сделанная потайной, срастается со своей стеной и в сцене, которую открыли до этой правки', async () => {
  const base = await setup(), { app, gm, key, player, tv, code } = base;
  ack(await player.send({ ...join, code }));
  const picture = await sharp({ create: { width: 128, height: 72, channels: 3, background: '#668899' } }).png().toBuffer();
  const file = JSON.stringify({ format: 0.3, image: picture.toString('base64'), resolution: { map_origin: at(0, 0), map_size: at(16, 9), pixels_per_grid: 8 },
    line_of_sight: [[at(10, 0), at(10, 4)], [at(10, 5), at(10, 9)], [at(2, 7), at(10, 7)]], portals: [{ bounds: [at(10, 4), at(10, 5)], closed: true }] });
  const { id: asset } = (await app.inject({ method: 'POST', url: '/api/table/maps/uvtt', payload: Buffer.from(file),
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/octet-stream' } })).json<{ id: string }>();
  ack(await calibrate(gm, asset, { ...defaultGrid, cellPx: 8 }));
  const door = gm.view.terrain!.walls.findIndex(w => w.kind === 'door');
  ack(await terrain(gm, { kind: 'edit', index: door, material: 'door', closed: true, secret: true }));
  for (const { view } of [player, tv]) expect(view.ink).toMatchObject({ wall: expect.stringMatching(/^(?=.*M10 0L10 9).{0,24}$/), door: '' });
});

it('стены файла помнят друг друга только через проём', () => {
  const wall = (from: Cell, to: Cell): Wall => ({ kind: 'wall', from, to }), door = (from: Cell, to: Cell): Wall => ({ kind: 'door', from, to, closed: true });
  const file = [wall(at(0, 0), at(3, 0)), wall(at(3, 0), at(5, 0)), door(at(6, 0), at(5, 0)), door(at(6, 0), at(7, 0)), wall(at(9, 0), at(7, 0)), wall(at(5, 0), at(5, 4)), door(at(5, 4), at(5, 6)), wall(at(5, 6), at(9, 6))];
  const secret = knitted(file).map(w => w.kind === 'door' ? { ...w, secret: true as const } : w);
  expect(disguised(secret)).toEqual([wall(at(0, 0), at(3, 0)), wall(at(3, 0), at(9, 0)), wall(at(5, 0), at(5, 6)), wall(at(5, 6), at(9, 6))]);
});

it('стена с потайными дверями неотличима от целой: наклонная, в углу, две подряд', () => {
  const wall = (from: Cell, to: Cell): Wall => ({ kind: 'wall', from, to });
  const cut = (walls: Wall[], from: Cell, to: Cell) => drawWalls(walls, { kind: 'draw', material: 'door', points: [from, to], secret: true })!;
  const room = [wall(at(0, 0), at(12, 4)), wall(at(12, 4), at(12, 9)), wall(at(2, 9), at(12, 9))], slope = (n: number) => at(12 * n, 4 * n);
  let walls = cut(cut(room, slope(.3), slope(.4)), slope(.4), slope(.55));
  walls = cut(cut(cut(walls, at(12, 9), at(12, 8)), at(12, 6), at(12, 5)), at(5, 9), at(4, 9));
  expect(walls.filter(w => w.secret)).toHaveLength(5);
  expect(wallPaths(disguised(walls))).toEqual(wallPaths(room));
  // A door that stands by itself is a piece of wall, and the pieces drawn one by one stay as they are.
  expect(disguised(cut([wall(at(0, 1), at(3, 1))], at(6, 6), at(7, 6)))).toEqual([wall(at(0, 1), at(3, 1)), wall(at(6, 6), at(7, 6))]);
  expect(disguised(cut([wall(at(0, 0), at(3, 0)), wall(at(3, 0), at(9, 0))], at(5, 0), at(6, 0)))).toEqual([wall(at(0, 0), at(3, 0)), wall(at(3, 0), at(9, 0))]);
});

it('потайная дверь срастается только со своей стеной: открытая комната не теряет стену из-за тумана в соседней', async () => {
  const { gm, player, tv, code } = await setup();
  ack(await player.send({ ...join, code }));
  ack(await terrain(gm, { kind: 'draw', material: 'wall', points: [at(0, 3), at(5, 3), at(10, 3)] }));
  const mask = paintFog(fillFog(defaultGrid, false), defaultGrid, { kind: 'rect', points: [at(0, 3), at(4, 6)], radius: 0 }, true);
  ack(await gm.send({ type: 'fog', context: gm.view.locationId!, mask, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision! }));
  for (const { view } of [player, tv]) expect(view.ink?.wall).toBe('M0 3L5 3');
  const quiet = [player, tv].map(c => c.traffic.length);
  ack(await terrain(gm, { kind: 'draw', material: 'door', points: [at(5, 3), at(6, 3)], secret: true }));
  for (const { view } of [player, tv]) expect(view.ink?.wall).toBe('M0 3L5 3');
  expect([player, tv].map(c => c.traffic.length)).toEqual(quiet);
});

it('без потайной двери пришло бы то же самое, как бы стена ни была разбита на отрезки', () => {
  const row = (...xs: number[]) => xs.slice(1).map((x, i): Wall => ({ kind: 'wall', from: at(xs[i]!, 3), to: at(x, 3) })), shown = (walls: Wall[]) => wallPaths(disguised(walls));
  const door = (walls: Wall[], from: number, to: number, secret?: true) => drawWalls(walls, { kind: 'draw', material: 'door', points: [at(from, 3), at(to, 3)], closed: true, secret })!;
  const edit = (walls: Wall[], change: Parameters<typeof editTerrain>[2]) => editTerrain({ walls }, defaultGrid, change)!.walls;
  // Over the joint, over two short lengths taken whole, and over a wall that both rooms have drawn.
  for (const walls of [row(0, 5, 10), row(0, 4, 5, 6, 10), [...row(0, 9), ...row(3, 12)], [...row(0, 9), ...row(0, 9)]]) {
    const cut = door(walls, 4, 6, true);
    expect(shown(cut)).toEqual(wallPaths(walls));
    expect(shown(door(cut, 6, 7, true))).toEqual(wallPaths(walls));
    expect(shown(door(cut, 5, 7, true))).toEqual(wallPaths(walls));
    expect(shown(door(cut, 1, 2))).toEqual(wallPaths(door(walls, 1, 2)));
  }
  // An ordinary door that has become a secret one, and one shut and hidden again.
  const plain = door(row(0, 5, 10), 5, 6), index = plain.findIndex(w => w.kind === 'door'), again = (walls: Wall[], secret?: true) => edit(walls, { kind: 'edit', index, material: 'door', closed: !!secret, secret });
  expect(shown(again(plain, true))).toEqual(wallPaths(row(0, 5, 10)));
  expect(shown(again(again(again(plain, true)), true))).toEqual(wallPaths(row(0, 5, 10)));
  // A wall drawn across the door afterwards is whole as well.
  expect(shown(drawWalls(door(row(0, 5), 4, 5, true), { kind: 'draw', material: 'wall', points: [at(4, 3), at(9, 3)] })!)).toEqual(wallPaths([...row(0, 5), ...row(4, 9)]));
  // A door in the gap that another one has left does not make one wall of two.
  const gap = edit(door(row(0, 10), 5, 6), { kind: 'remove', index: 2 });
  expect(gap).toEqual([...row(0, 5), ...row(6, 10)]);
  expect(shown(door(gap, 5, 6, true))).toEqual(wallPaths([...row(0, 5), ...row(6, 10), ...row(5, 6)]));
  // The smaller board cuts the wall and the door together.
  const { walls } = trimTerrain({ walls: door(row(0, 5, 10), 6, 8, true) }, defaultGrid, { ...defaultGrid, cols: 7 });
  expect(shown(walls)).toEqual(wallPaths(row(0, 5, 7)));
});

it('на меньшем поле подтягивает фигуры, волны, метки и лампы, туман не стирает, о стенах спрашивает', async () => {
  const session = await setup(), { gm, player, tv, code } = session;
  ack(await player.send({ ...join, code }));
  const asset = await upload(session);
  await create(gm, 'Склеп', { calibration: { asset, grid: wide, revision: 0 } });
  const quiet = [player, tv].map(c => c.traffic.length);
  const near = ack(await gm.send({ ...wolf, at: at(15, 8) })).id!, far = ack(await gm.send({ ...wolf, at: at(31, 17) })).id!;
  const ogre = ack(await gm.send({ ...wolf, ...large, name: 'Огр', at: at(30, 7) })).id!;
  const wave = ack(await gm.send({ type: 'wave', wave: null, round: 2, context: gm.view.locationId! } as Command)).id!;
  ack(await gm.send({ ...wolf, name: 'Дрозд', wave, at: at(20, 2) }));
  ack(await gm.send({ type: 'mark', context: gm.view.locationId!, revision: gm.view.markRevision!, mapRevision: gm.view.mapRevision!, change: { from: null, mark: { ...at(25, 3), kind: 'trap', label: 'Яма', note: '', revealed: true } } }));
  ack(await gm.send({ type: 'lighting', context: gm.view.locationId!, revision: gm.view.lightingRevision!, lighting: { ambient: 'dark', sources: [{ at: at(30, 1), bright: 20, dim: 40 }], darkvision: {} } }));
  const mask = paintFog(fillFog(wide, false), wide, { kind: 'rect', points: [at(2, 2), at(4, 3)], radius: 0 }, true);
  ack(await gm.send({ type: 'fog', context: gm.view.locationId!, mask, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision! }));
  const before = structuredClone(gm.view);
  ack(await calibrate(gm, asset, small));
  expect(gm.view.picture).toBe(before.picture);
  expect(JSON.stringify(gm.view)).not.toContain(asset);
  expect(place(gm, near)).toEqual(at(15, 8));
  expect(place(gm, ogre)).toEqual(at(14, 6));
  expect(place(gm, far)).toEqual(at(14, 8));
  expect(gm.view.waves![0]!.tokens).toMatchObject([at(15, 2)]);
  expect(gm.view.marks).toMatchObject([{ ...at(15, 3), label: 'Яма', revealed: true }]);
  expect(gm.view.lighting!.sources).toMatchObject([{ at: at(15, 1) }]);
  expect(open(gm.view.fog, small)).toEqual(open(mask, wide));
  await undo(gm);
  for (const key of ['grid', 'fog', 'marks', 'lighting'] as const) expect(gm.view[key], key).toEqual(before[key]);
  expect([near, far, ogre].map(id => place(gm, id))).toEqual([at(15, 8), at(31, 17), at(30, 7)]);
  expect(gm.view.waves![0]!.tokens).toMatchObject([at(20, 2)]);

  // The zone of entry and the cover beyond the edge are the work of the GM as well.
  for (const layer of ['entry', 'cover'] as const) {
    const zone = (on: boolean) => gm.send({ type: 'zone', layer, on, mapRevision: gm.view.mapRevision!, context: gm.view.locationId!, shape: { kind: 'rect', points: [at(14, 2), at(17, 2)], radius: 0 } } as Command);
    ack(await zone(true));
    expect(await calibrate(gm, asset, small), layer).toMatchObject({ reason: 'edge' });
    ack(await calibrate(gm, asset, small, { trim: true }));
    expect(open(gm.view[layer], small)).toEqual([[14, 2], [15, 2]]);
    await undo(gm);
    ack(await zone(false));
  }

  ack(await terrain(gm, { kind: 'draw', material: 'wall', points: [at(10, 4), at(20, 4)] }));
  ack(await terrain(gm, { kind: 'brush', points: [at(12, 5), at(28, 5)], radius: 0, difficult: true, rect: true }));
  ack(await terrain(gm, { kind: 'relief', relief: { heights: { '3,3': 10, '25,5': 10 }, edges: { '24,5,E': 'cliff' } } }));
  expect(await calibrate(gm, asset, small)).toMatchObject({ reason: 'edge' });
  expect(gm.view.grid).toEqual(wide);
  ack(await calibrate(gm, asset, small, { trim: true }));
  expect(gm.view.terrain).toMatchObject({ walls: [{ from: at(10, 4), to: at(16, 4) }], relief: { heights: { '3,3': 10 }, edges: {} } });
  expect(open(gm.view.terrain!.difficult, small)).toEqual([[12, 5], [13, 5], [14, 5], [15, 5]]);
  await undo(gm);
  expect(gm.view.terrain!.walls).toEqual([{ kind: 'wall', from: at(10, 4), to: at(20, 4) }]);
  expect(gm.view.terrain!.relief!.heights).toEqual({ '3,3': 10, '25,5': 10 });

  // Nobody is lost in silence: whoever finds no room is named, and everything stays.
  const tiny = { ...defaultGrid, cellPx: 720, cols: 1, rows: 1 };
  expect(await calibrate(gm, asset, tiny, { trim: true })).toMatchObject({ reason: 'fit', who: expect.arrayContaining(['Огр']) });
  expect(gm.view.grid).toEqual(wide);
  expect([player, tv].map(c => c.traffic.length)).toEqual(quiet);
});

/** The printed cell is 40 points long in both: ten feet are 64 × 36 cells, five are half as many. */
const ten: Grid = { ...defaultGrid, cellPx: 20, cols: 64, rows: 36, printedFeet: 10 }, five = wide;
it('другие футы в клетке рисунка: всё нарисованное остаётся на своём месте картинки, одна отмена возвращает', async () => {
  const session = await setup(), { gm, player, tv, code } = session;
  ack(await player.send({ ...join, code }));
  const asset = await upload(session);
  await create(gm, 'Склеп', { calibration: { asset, grid: ten, revision: 0 } });
  const quiet = [player, tv].map(c => c.traffic.length), context = gm.view.locationId!;
  const rect = (a: Cell, b: Cell) => ({ kind: 'rect' as const, points: [a, b], radius: 0 });
  ack(await terrain(gm, { kind: 'draw', material: 'wall', points: [at(8, 8), at(20, 8), at(32, 8), at(32, 24)] }));
  // One is cut in the wall, the other has taken a length of it whole.
  ack(await terrain(gm, { kind: 'draw', material: 'door', points: [at(12, 8), at(14, 8)], secret: true }));
  ack(await terrain(gm, { kind: 'draw', material: 'door', points: [at(20, 8), at(32, 8)], secret: true }));
  ack(await terrain(gm, { kind: 'brush', points: [at(10, 10), at(13, 11)], radius: 0, difficult: true, rect: true }));
  ack(await terrain(gm, { kind: 'relief', relief: { heights: { '20,20': 10, '21,20': 10, '20,21': 10, '21,21': 10 }, edges: { '21,20,E': 'cliff', '21,21,E': 'cliff' }, bounds: { x: 2, y: 2, width: 60, height: 32 } } }));
  for (const layer of ['entry', 'cover'] as const) ack(await gm.send({ type: 'zone', layer, on: true, mapRevision: gm.view.mapRevision!, context, shape: rect(at(16, 12), at(19, 15)) }));
  const mask = paintFog(fillFog(ten, false), ten, rect(at(8, 8), at(31, 23)), true);
  ack(await gm.send({ type: 'fog', context, mask, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision! }));
  ack(await gm.send({ type: 'place', context, revision: gm.view.fieldRevision ?? 0, change: { kind: 'put', what: { custom: { name: 'Лава', art: 'lava' } }, cells: [at(24, 12), at(25, 12), at(24, 13), at(25, 13)] } }));
  const wolfs = ack(await gm.send({ ...wolf, at: at(10, 9) })).id!, ogre = ack(await gm.send({ ...wolf, ...large, name: 'Огр', at: at(8, 20) })).id!;
  const wave = ack(await gm.send({ type: 'wave', wave: null, round: 2, context } as Command)).id!;
  ack(await gm.send({ ...wolf, name: 'Дрозд', wave, at: at(40, 30) }));
  ack(await gm.send({ type: 'mark', context, revision: gm.view.markRevision!, mapRevision: gm.view.mapRevision!, change: { from: null, mark: { ...at(26, 20), kind: 'trap', label: 'Яма', note: '', revealed: true } } }));
  ack(await gm.send({ type: 'lighting', context, revision: gm.view.lightingRevision!, lighting: { ambient: 'dark', sources: [{ at: at(30, 10), bright: 20, dim: 40 }], darkvision: {} } }));
  const before = structuredClone(gm.view), layers = ['grid', 'terrain', 'entry', 'cover', 'fog', 'field', 'marks', 'lighting'] as const;
  const block = (x: number, y: number, w: number, h: number) => Array.from({ length: w * h }, (_, i) => [x + i % w, y + Math.floor(i / w)]);

  ack(await calibrate(gm, asset, five));
  const half = before.terrain!.walls.map(w => JSON.parse(JSON.stringify(w), (key, n) => (key === 'x' || key === 'y') ? n / 2 : n) as Wall);
  expect(gm.view.terrain!.walls).toEqual(half);
  expect(gm.view.terrain!.walls).toContainEqual({ kind: 'door', from: at(6, 4), to: at(7, 4), closed: true, secret: true });
  expect(half.some(w => w.of) && half.some(w => w.over)).toBe(true);
  // The players would get the same corner of the room without a trace of the doors.
  expect(wallPaths(disguised(gm.view.terrain!.walls)).wall).toContain('M10 4L16 4');
  expect(gm.view.terrain!.relief).toEqual({ heights: { '10,10': 10 }, edges: { '10,10,E': 'cliff' }, bounds: { x: 1, y: 1, width: 30, height: 16 } });
  expect(open(gm.view.terrain!.difficult, five)).toEqual(block(5, 5, 2, 1));
  for (const layer of ['entry', 'cover'] as const) expect(open(gm.view[layer], five)).toEqual(block(8, 6, 2, 2));
  expect(open(gm.view.fog, five)).toEqual(block(4, 4, 12, 8));
  expect(gm.view.field).toMatchObject([{ at: at(12, 6), cells: [at(12, 6)] }]);
  expect([wolfs, ogre].map(id => place(gm, id))).toEqual([at(5, 4), at(3, 9)]);
  expect(gm.view.waves![0]!.tokens).toMatchObject([at(20, 15)]);
  expect(gm.view.marks).toMatchObject([{ ...at(13, 10), revealed: true }]);
  expect(gm.view.lighting!.sources).toEqual([{ at: at(15, 5), bright: 20, dim: 40 }]);
  await undo(gm);
  for (const key of layers) expect(gm.view[key], key).toEqual(before[key]);
  expect([wolfs, ogre].map(id => place(gm, id))).toEqual([at(10, 9), at(8, 20)]);

  // And the other way: from five to ten and nothing of the drawing has moved.
  ack(await calibrate(gm, asset, five));
  const coarse = structuredClone(gm.view);
  ack(await calibrate(gm, asset, ten));
  for (const key of layers.filter(key => !['field', 'marks', 'lighting'].includes(key))) expect(gm.view[key], key).toEqual(before[key]);
  expect(gm.view.field![0]!.cells).toHaveLength(4);
  expect([wolfs, ogre].map(id => place(gm, id))).toEqual([at(10, 8), at(7, 19)]);
  await undo(gm);
  for (const key of layers) expect(gm.view[key], key).toEqual(coarse[key]);
  expect([player, tv].map(c => c.traffic.length)).toEqual(quiet);
});

it('крупнее клетка — стол спрашивает о том, что не ляжет ровно, мобы встают рядом и по свою сторону стены', async () => {
  const session = await setup(), { gm } = session, asset = await upload(session);
  await create(gm, 'Склеп', { calibration: { asset, grid: ten, revision: 0 } });
  ack(await terrain(gm, { kind: 'draw', material: 'wall', points: [at(8, 0), at(8, 36)] }));
  const west = ack(await gm.send({ ...wolf, at: at(7, 4) })).id!, first = ack(await gm.send({ ...wolf, at: at(8, 4) })).id!, second = ack(await gm.send({ ...wolf, at: at(9, 4), hidden: true })).id!;
  const ogre = ack(await gm.send({ ...wolf, ...large, name: 'Огр', at: at(8, 20) })).id!;
  // Figures alone are no question: they stay within a cell of their place.
  ack(await calibrate(gm, asset, five));
  expect([west, first, second].map(id => place(gm, id))).toEqual([at(3, 2), at(4, 2), at(4, 1)]);
  expect(place(gm, ogre).x).toBe(4);
  await undo(gm);

  const { cols } = ten, zone = (on: boolean, a: Cell, b: Cell) => gm.send({ type: 'zone', layer: 'cover', on, mapRevision: gm.view.mapRevision!, context: gm.view.locationId!, shape: { kind: 'rect', points: [a, b], radius: 0 } });
  // A pillar in a quarter of a new cell, a strip over a half of two and a room that hangs over by one column.
  for (const [a, b] of [[at(21, 5), at(21, 5)], [at(30, 9), at(33, 9)], [at(40, 10), at(44, 13)]] as const) ack(await zone(true, a, b));
  expect(await calibrate(gm, asset, five)).toMatchObject({ reason: 'edge' });
  expect(gm.view.grid).toEqual(ten);
  ack(await calibrate(gm, asset, five, { trim: true }));
  expect(open(gm.view.cover, five)).toEqual([[10, 2], [15, 4], [16, 4], ...[5, 6].flatMap(y => [20, 21, 22].map(x => [x, y]))]);
  await undo(gm);
  ack(await zone(false, at(0, 0), at(cols - 1, 35)));
  // A wall in the middle of a cell stays where it is drawn. The fog opens nothing that has been closed.
  ack(await terrain(gm, { kind: 'draw', material: 'wall', points: [at(41, 3), at(41, 9)] }));
  expect(await calibrate(gm, asset, five)).toMatchObject({ reason: 'edge' });
  ack(await calibrate(gm, asset, five, { trim: true }));
  expect(gm.view.terrain!.walls.at(-1)).toEqual({ kind: 'wall', from: at(20.5, 1.5), to: at(20.5, 4.5) });
  await undo(gm);
  ack(await terrain(gm, { kind: 'remove', index: 1 }));
  const mask = paintFog(fillFog(ten, false), ten, { kind: 'rect', points: [at(10, 10), at(14, 13)], radius: 0 }, true);
  ack(await gm.send({ type: 'fog', context: gm.view.locationId!, mask, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision! }));
  expect(await calibrate(gm, asset, five)).toMatchObject({ reason: 'edge' });
  ack(await calibrate(gm, asset, five, { trim: true }));
  expect(open(gm.view.fog, five)).toEqual([[5, 5], [6, 5], [5, 6], [6, 6]]);
});

it('отмена масштаба ставит всех назад сразу, а более ранняя, чем новая правка, не разводит разметку с рисунком', async () => {
  const session = await setup(), { gm } = session, asset = await upload(session);
  await create(gm, 'Склеп', { calibration: { asset, grid: five, revision: 0 } });
  // The second comes to the very cell the first has left, and both are beyond the edge of the former board or in each other's way back.
  const cells = [at(8, 4), at(4, 2), at(30, 16)], ids: string[] = [];
  for (const cell of cells) ids.push(ack(await gm.send({ ...wolf, at: cell })).id!);
  ack(await terrain(gm, { kind: 'relief', relief: { heights: {}, edges: {}, excluded: { '16,8': true } } }));
  ack(await calibrate(gm, asset, ten));
  expect(place(gm, ids[1]!)).toEqual(cells[0]);
  const scaled = gm.view.sceneUndo!.id;
  ack(await terrain(gm, { kind: 'draw', material: 'wall', points: [at(50, 4), at(50, 20)] }));
  const drawn = structuredClone(gm.view);
  expect(await gm.send({ type: 'undo', id: scaled })).toMatchObject({ type: 'reject', kept: [expect.stringContaining('сначала отмените поздние')] });
  expect([gm.view.grid, gm.view.terrain]).toEqual([drawn.grid, drawn.terrain]);
  await undo(gm);
  await undo(gm);
  expect(gm.view.grid).toEqual(five);
  expect(ids.map(id => place(gm, id))).toEqual(cells);
  expect(gm.view.terrain!.relief!.excluded).toEqual({ '16,8': true });
  ack(await gm.send({ type: 'undo', id: gm.view.sceneRedo!.id }));
  expect([gm.view.grid, place(gm, ids[1]!)]).toEqual([ten, cells[0]]);
});

it('масштаб: край холма остаётся краем холма, что за последней целой клеткой — отрезается с вопросом', () => {
  const board = (cols: number, rows: number) => ({ cols, rows });
  const hill: Relief = { heights: { '3,0': 10, '3,1': 10 }, edges: { '2,0,E': 'cliff', '2,1,E': 'cliff' }, quick: { '2,0,E': true } };
  const { laid, uneven } = rescaled({ terrain: { walls: [], relief: hill } }, board(6, 2), board(3, 1), .5);
  expect([laid.terrain!.relief, [...uneven]]).toEqual([{ heights: { '1,0': 10 }, edges: { '0,0,E': 'cliff' }, quick: { '0,0,E': true } }, ['relief']]);
  const back = rescaled({ terrain: { walls: [], relief: laid.terrain!.relief } }, board(3, 1), board(6, 2), 2);
  expect(back.uneven.size + back.cut.size).toBe(0);
  expect(back.laid.terrain!.relief).toEqual({ heights: { '2,0': 10, '3,0': 10, '2,1': 10, '3,1': 10 }, edges: { '1,0,E': 'cliff', '1,1,E': 'cliff' }, quick: { '1,0,E': true, '1,1,E': true } });
  const odd = rescaled({ terrain: { walls: [{ kind: 'wall', from: at(0, 2), to: at(7, 2) }] } }, board(7, 2), board(3, 1), .5);
  expect([...odd.cut]).toEqual(['walls']);
  // Fifteen feet and back to five: a third taken three times is a whole.
  const third = rescaled({ terrain: { walls: [{ kind: 'wall', from: at(3, 9), to: at(21, 9) }] } }, board(30, 30), board(10, 10), 5 / 15);
  expect([third.laid.terrain!.walls, third.uneven.size]).toEqual([[{ kind: 'wall', from: at(1, 3), to: at(7, 3) }], 0]);
});

it('берёт карту другой сцены со стенами, но без её мобов и тумана', async () => {
  const session = await setup(), { gm } = session, asset = await upload(session);
  const inn = await create(gm, 'Таверна', { calibration: { asset, grid: wide, revision: 0 } });
  ack(await terrain(gm, { kind: 'draw', material: 'wall', points: [at(3, 3), at(9, 3)] }));
  ack(await terrain(gm, { kind: 'draw', material: 'door', points: [at(4, 3), at(5, 3)], secret: true }));
  ack(await gm.send({ ...wolf, at: at(6, 6) }));
  const { walls } = gm.view.terrain!;
  const night = await create(gm, 'Таверна ночью', { from: inn });
  expect(gm.view).toMatchObject({ locationId: night, prep: true, grid: wide, terrain: { walls } });
  expect(gm.view.tokens.filter(t => t.kind === 'mob')).toEqual([]);
  ack(await terrain(gm, { kind: 'remove', index: 0 }));
  const cellar = await create(gm, 'Подвал');
  const guard = ack(await gm.send({ ...wolf, at: at(12, 4) })).id!;
  expect(await gm.send({ type: 'takeMap', context: cellar, from: cellar, revision: gm.view.mapRevision! })).toMatchObject({ reason: 'stale' });
  ack(await gm.send({ type: 'takeMap', context: cellar, from: inn, revision: gm.view.mapRevision! }));
  expect(gm.view.terrain!.walls).toEqual(walls);
  expect(place(gm, guard)).toEqual(at(12, 4));
  await undo(gm);
  expect([gm.view.art, gm.view.terrain?.walls ?? []]).toEqual([undefined, []]);
});

it('на показанную сцену не кладёт карту, где огр встал бы поперёк обрыва или в вырезанную клетку, а в подготовке отодвигает его', async () => {
  const session = await setup(), { gm } = session, shown = gm.view.activeId!, asset = await upload(session);
  const take = (from: string) => gm.send({ type: 'takeMap', context: gm.view.locationId!, from, revision: gm.view.mapRevision! });
  const ogre = async () => ack(await gm.send({ ...wolf, ...large, name: 'Огр', at: at(2, 2) })).id!;
  const sources: string[] = [];
  const cliff: Relief = { heights: { '3,2': 10 }, edges: { '2,2,E': 'cliff' } }, hole: Relief = { heights: {}, edges: {}, excluded: { '3,3': true } };
  for (const relief of [cliff, hole]) {
    sources.push(await create(gm, 'Обрыв ' + sources.length, { calibration: { asset, grid: wide, revision: 0 } }));
    ack(await terrain(gm, { kind: 'relief', relief }));
  }
  for (const from of sources) {
    await create(gm, 'Подвал ' + from);
    const id = await ogre();
    ack(await take(from));
    expect(place(gm, id)).not.toEqual(at(2, 2));
  }
  ack(await gm.send({ type: 'selectScene', id: shown }));
  const id = await ogre(), before = structuredClone(gm.view);
  for (const from of sources) expect(await take(from)).toMatchObject({ reason: 'fit' });
  expect(gm.view).toEqual(before);
  // Beside the cliff he is in nobody's way, and the heights can still be changed afterwards.
  ack(await gm.send({ type: 'move', id, from: at(2, 2), turn: null, at: at(6, 6) }));
  ack(await take(sources[0]!));
  expect(gm.view.terrain!.relief!.heights).toEqual({ '3,2': 10 });
  ack(await terrain(gm, { kind: 'relief', relief: { heights: {}, edges: {} } }));
});

it('карта другой сцены вместо пропавшей картинки: рисунок и открытый туман прежней не остаются', () => {
  const walls: Wall[] = [{ kind: 'wall', from: at(1, 1), to: at(4, 1) }], source = { id: 'a', tokens: [], map: 'xx' };
  const scene = { id: 'b', tokens: [], map: null, grid: defaultGrid, terrain: { walls }, fog: paintFog(fillFog(defaultGrid, false), defaultGrid, { kind: 'brush', points: [at(1, 1)], radius: 0 }, true) };
  expect(takeMap({ scenes: [source, scene], activeId: 'q' } as unknown as Parameters<typeof takeMap>[0], scene as unknown as Parameters<typeof takeMap>[1], 'a')).toBeUndefined();
  expect(scene).toMatchObject({ map: 'xx', fog: fillFog(defaultGrid, false) });
  expect(scene.terrain).toBeUndefined();
});

it('один мазок ластика стирает всё под собой и возвращается одной отменой', async () => {
  const { gm, player } = await setup();
  await create(gm, 'Склеп');
  const zone = (layer: 'entry' | 'cover') => gm.send({ type: 'zone', context: gm.view.locationId!, layer, on: true, mapRevision: gm.view.mapRevision!, shape: { kind: 'rect', points: [at(2, 2), at(6, 2)], radius: 0 } });
  ack(await zone('entry'));
  ack(await zone('cover'));
  ack(await terrain(gm, { kind: 'brush', points: [at(2, 2), at(6, 2)], radius: 0, difficult: true, rect: true }));
  ack(await terrain(gm, { kind: 'draw', material: 'wall', points: [at(4, 0), at(4, 6)] }));
  ack(await terrain(gm, { kind: 'relief', relief: { heights: { '3,2': 10 }, edges: { '2,2,E': 'cliff', '3,2,E': 'gentle', '8,2,E': 'ledge' }, quick: { '8,2,E': true } } }));
  ack(await gm.send({ type: 'fog', context: gm.view.locationId!, mask: fillFog(defaultGrid, false), revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision! }));
  const before = structuredClone(gm.view), stroke = { type: 'erase' as const, points: [at(3, 2), at(4, 2)], radius: 0, walls: [0] };
  ack(await gm.send({ ...stroke, ...revised(gm), fog: true as const }));
  const kept = [[2, 2], [5, 2], [6, 2]];
  expect([gm.view.entry, gm.view.cover, gm.view.terrain!.difficult].map(mask => open(mask, defaultGrid))).toEqual([kept, kept, kept]);
  expect(gm.view.terrain).toMatchObject({ walls: [], relief: { heights: {}, edges: { '8,2,E': 'ledge' } } });
  expect(open(gm.view.fog, defaultGrid)).toEqual([[3, 2], [4, 2]]);
  await undo(gm);
  for (const key of ['entry', 'cover', 'terrain', 'fog'] as const) expect(gm.view[key], key).toEqual(before[key]);
  // Where the players look the eraser leaves the fog alone.
  ack(await gm.send({ type: 'selectScene', id: gm.view.activeId! }));
  expect(await gm.send({ ...stroke, walls: [], ...revised(gm), fog: true as const })).toMatchObject({ reason: 'access' });
  expect(await player.send({ ...stroke, walls: [], ...revised(gm) })).toMatchObject({ type: 'reject' });
});

it('под огром волны край не пройдёт: ни уступом, ни границей поля, ни отменой', async () => {
  const { gm } = await setup();
  await create(gm, 'Склеп');
  const wave = ack(await gm.send({ type: 'wave', context: gm.view.locationId!, wave: null, round: null })).id!;
  const id = ack(await gm.send({ ...wolf, ...large, name: 'Огр', at: at(5, 3), wave })).id!, ogre = () => gm.view.waves![0]!.tokens[0]!;
  const lay = (relief: Relief) => terrain(gm, { kind: 'relief', relief }), blank: Relief = { heights: {}, edges: {} };
  const half: Relief = { ...blank, heights: { '5,3': 10 }, edges: { '5,3,E': 'ledge' } }, whole: Relief = { ...blank, heights: { '5,3': 10, '6,3': 10, '5,4': 10, '6,4': 10 } };
  for (const relief of [half, { ...blank, excluded: { '6,4': true } }, { ...blank, bounds: { x: 0, y: 0, width: 6, height: 9 } }] satisfies Relief[]) expect(await lay(relief)).toMatchObject({ reason: 'fit' });
  // Neither a hill under the whole of it nor a way through is an obstacle.
  ack(await lay({ ...blank, edges: { '5,3,E': 'pass' } }));
  ack(await lay({ ...blank, heights: { '5,3': 10, '6,3': 10, '5,4': 10, '6,4': 10 }, edges: { '4,3,E': 'ledge', '6,3,E': 'ledge' } }));
  // It can be turned and may change sides, as the GM has put it.
  for (const figure of [{ ...ogre().figure!, facing: 135 }, { ...ogre().figure!, side: 'neutral' as const }]) ack(await gm.send({ type: 'figure', id, figure, revision: ogre().figureRevision ?? 0 }));
  ack(await gm.send({ type: 'move', id, from: at(5, 3), turn: null, at: at(10, 5) }));
  ack(await lay(half));
  ack(await lay(blank));
  const cleared = gm.view.sceneUndo!.id;
  ack(await gm.send({ type: 'move', id, from: at(10, 5), turn: null, at: at(5, 3) }));
  // The hill that has been taken away since does not come back under it.
  expect(JSON.stringify(await gm.send({ type: 'undo', id: cleared }))).toContain('на перепаде уже стоят мобы волны');
  expect([gm.view.terrain?.relief, ogre()]).toMatchObject([undefined, at(5, 3)]);
});
