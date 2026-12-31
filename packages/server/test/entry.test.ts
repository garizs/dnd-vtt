import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { expect, it } from 'vitest';
import { fillFog, revealedCells } from '@vtt/shared/table/fog.ts';
import type { Size } from '@vtt/shared/table/footprint.ts';
import { colors, defaultGrid, type Cell, type Command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import type { Relief } from '@vtt/shared/table/relief.ts';
import { portableCampaign } from '../src/archive.ts';
import { DisplayEvents, type DisplayEvent } from '../src/display-events.ts';
import { entryCells, maskOf } from '../src/entry.ts';
import { currentScene, loadCampaign, type Campaign, type Scene } from '../src/locations.ts';
import { compare, revertChanges } from '../src/revert.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

type Client = Awaited<ReturnType<typeof connect>>;
const at = (x: number, y: number) => ({ x, y });
const index = ({ x, y }: Cell) => y * defaultGrid.cols + x;
const rect = (a: Cell, b: Cell) => {
  const cells: Cell[] = [];
  for (let y = a.y; y <= b.y; y++) for (let x = a.x; x <= b.x; x++) cells.push(at(x, y));
  return cells;
};
const mask = (cells: Cell[]) => maskOf(cells.map(index), defaultGrid);
const piece = (kind: Token['kind'], cell: Cell, more: Partial<Token> = {}, size: Size = 'medium'): Token => ({
  id: randomUUID(), kind, ...cell, name: kind, color: colors[0], portrait: null, movement: { speed: 30, spent: 0 },
  figure: { size, side: kind === 'hero' ? 'party' : 'enemy', facing: 0 }, ...more,
});
const goblin = (cell: Cell, more?: Partial<Token>) => piece('mob', cell, more);
const ally = { figure: { size: 'medium', side: 'party', facing: 0 } } as const;

const yard = rect(at(1, 3), at(3, 6));
const all = rect(at(0, 0), at(15, 8));
const without = (cells: Cell[], ...gone: Cell[]) => cells.filter(c => !gone.some(g => index(g) === index(c)));
type Case = { why: string; zone?: Cell[]; tokens?: Token[]; open?: Cell[]; hero?: Token; expected: Cell[] };
// Владелец, 22 декабря: без зоны подходит любая открытая клетка, кроме тумана и клеток вплотную к видимому врагу.
it.each<Case>([
  { why: 'занятые клетки зоны недоступны', zone: yard, tokens: [goblin(at(2, 4)), piece('hero', at(1, 3))],
    expected: without(yard, at(2, 4), at(1, 3)) },
  { why: 'скрытый моб не оставляет дырки', zone: yard, tokens: [goblin(at(2, 4), { hidden: true }), piece('hero', at(1, 3))],
    expected: without(yard, at(1, 3)) },
  { why: 'без зоны не вплотную к видимому врагу', tokens: [goblin(at(5, 5))], expected: without(all, ...rect(at(4, 4), at(6, 6))) },
  { why: 'союзный моб занимает только свою клетку', tokens: [goblin(at(5, 5), ally)], expected: without(all, at(5, 5)) },
  { why: 'поверженный враг тоже', tokens: [goblin(at(5, 5), { defeated: true })], expected: without(all, at(5, 5)) },
  { why: 'скрытый враг и враг в тумане себя не выдают', tokens: [goblin(at(5, 5), { hidden: true }), goblin(at(9, 5))],
    open: rect(at(0, 0), at(8, 8)), expected: rect(at(0, 0), at(8, 8)) },
  { why: 'из полной зоны рядом с ней', zone: [at(0, 0)], tokens: [piece('hero', at(0, 0))], expected: [at(1, 0), at(0, 1), at(1, 1)] },
  { why: 'половина зоны под туманом', zone: yard, open: rect(at(0, 0), at(2, 8)), expected: rect(at(1, 3), at(2, 6)) },
  { why: 'вся зона под туманом', zone: yard, open: rect(at(9, 0), at(15, 8)), expected: yard },
  { why: 'большому герою узкая зона не мешает', zone: rect(at(5, 0), at(5, 8)), hero: piece('hero', at(0, 0), {}, 'large'),
    expected: rect(at(4, 0), at(5, 7)) },
  { why: 'герой за краем и свой прежний след клетку не занимают', zone: [at(0, 0)], tokens: [piece('hero', at(0, 0), { away: true })],
    expected: [at(0, 0)] },
])('клетки входа: $why', ({ zone, tokens = [], open, hero, expected }) => {
  const scene = { tokens, entry: zone && mask(zone), fog: open && mask(open) };
  expect(entryCells(scene, hero)).toEqual(expected.map(index).sort((a, b) => a - b));
});

// PHB RU, с. 191–192.
it('делит клетку между четырьмя Крохотными, обходит запретные клетки и не ставит крупного поперёк стены', () => {
  const tiny = (cell: Cell) => piece('hero', cell, {}, 'tiny');
  const zone = mask([at(1, 1), at(2, 1)]);
  const three = [tiny(at(1, 1)), tiny(at(1, 1)), tiny(at(1, 1))];
  expect(entryCells({ entry: zone, tokens: three }, tiny(at(0, 0)))).toEqual([17, 18]);
  expect(entryCells({ entry: zone, tokens: three })).toEqual([18]);
  expect(entryCells({ entry: zone, tokens: [...three, tiny(at(1, 1))] }, tiny(at(0, 0)))).toEqual([18]);
  const relief: Relief = { heights: {}, edges: {}, excluded: { '2,1': true } };
  expect(entryCells({ entry: zone, tokens: [], terrain: { walls: [], relief } })).toEqual([17]);
  const terrain: Scene['terrain'] = { walls: [{ kind: 'door', closed: true, from: at(2, 0), to: at(2, 9) }] };
  expect(entryCells({ entry: mask(rect(at(0, 0), at(3, 1))), tokens: [], terrain }, piece('hero', at(0, 0), {}, 'large')))
    .toEqual([0, 2]);
});

const token = (client: Client, id: string) => client.view.tokens.find(t => t.id === id)!;
const wolf = { type: 'add', name: 'Серый волк', speed: 40, color: colors[1], hp: 11, ac: 13, hidden: false, note: '' } as const;
const join = { type: 'join', name: 'Мира', color: colors[0], speed: 30 } as const;
const zone = (gm: Client, a: Cell, b: Cell, more: object = {}): Command => ({ type: 'zone', layer: 'entry', on: true, context: gm.view.locationId!,
  mapRevision: gm.view.mapRevision!, shape: { kind: 'rect', points: [a, b], radius: 0 }, ...more });
/** What a restart and a ZIP get. */
function saved(path: string): Campaign {
  const db = new DatabaseSync(path, { readOnly: true });
  const { snapshot } = db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get()!;
  db.close();
  return JSON.parse(String(snapshot));
}
function rewrite(path: string, change: (campaign: Campaign) => void) {
  const campaign = saved(path);
  change(campaign);
  const db = new DatabaseSync(path);
  db.prepare('INSERT INTO journal (action, snapshot) VALUES (?, ?)').run('test', JSON.stringify(campaign));
  db.close();
}
const undo = (gm: Client, cause: string) => gm.send({ type: 'undo', id: gm.view.log!.findLast(e => e.cause === cause)!.id });

it('готовит сцену без героев и показывает её группе без боя', async () => {
  const path = database();
  const first = await setup(path);
  const { gm, player, tv, code } = first;
  const seat = ack(await player.send({ ...join, code }));
  const mira = seat.id!;
  const home = gm.view.activeId!;
  const start = at(token(gm, mira).x, token(gm, mira).y);
  const quiet = [player, tv].map(c => c.traffic.length);
  const crypt = ack(await gm.send({ type: 'createScene', name: 'Склеп', music: null })).id!;
  expect(token(gm, mira)).toMatchObject(start);
  ack(await gm.send({ type: 'selectScene', id: crypt, prep: true }));
  expect(gm.view).toMatchObject({ prep: true, activeId: home, tokens: [{ id: mira, x: 0, y: 0, away: true }] });
  // The former cell of the hero is free.
  const hidden = ack(await gm.send({ ...wolf, at: start })).id!;
  ack(await gm.send({ ...wolf, name: 'Страж', at: at(12, 4) }));
  ack(await gm.send(zone(gm, at(8, 2), at(9, 5))));
  ack(await gm.send(zone(gm, at(4, 4), at(4, 4), { layer: 'cover' })));
  ack(await gm.send({ type: 'hide', id: hidden, hidden: true }));
  expect(await gm.send({ type: 'move', id: mira, turn: null, from: at(0, 0), at: at(3, 3) })).toMatchObject({ reason: 'place' });
  expect([player, tv].map(c => c.traffic.length)).toEqual(quiet);
  // Somebody comes in while the scene is still a draft.
  const guest = await connect(first.app);
  const ivar = ack(await guest.send({ ...join, name: 'Ивар', color: colors[2], code })).id!;
  expect(token(gm, ivar)).toMatchObject({ away: true });
  expect(portableCampaign(saved(path)).scenes[1]).toMatchObject({ prep: true, entry: gm.view.entry, cover: gm.view.cover });
  await first.app.close();

  const next = await setup(path);
  const { gm: master, player: phone, tv: screen } = next;
  ack(await phone.send({ type: 'login', key: seat.key! }));
  expect(master.view).toMatchObject({ prep: true, locationId: crypt, entry: mask(rect(at(8, 2), at(9, 5))), cover: mask([at(4, 4)]) });
  expect(token(master, mira).away).toBe(true);
  ack(await master.send({ type: 'showScene', id: crypt }));
  const cells = revealedCells(master.view.entry, defaultGrid)!;
  for (const id of [mira, ivar]) {
    expect(cells.has(index(token(phone, id)))).toBe(true);
    expect(token(phone, id).away).toBeUndefined();
  }
  expect(master.view).toMatchObject({ activeId: crypt, turn: null });
  expect([master.view.prep, master.view.initiative, phone.view.initiative]).toEqual([undefined, undefined, undefined]);
  const from = at(token(phone, mira).x, token(phone, mira).y);
  ack(await phone.send({ type: 'move', id: mira, turn: null, from, at: at(6, 7) }));
  for (const client of [phone, screen]) {
    expect(token(client, mira)).toMatchObject(at(6, 7));
    const traffic = JSON.stringify(client.traffic);
    for (const secret of [hidden, wolf.name, '"entry"', '"cover"', '"prep"', '"away"', '"waves"']) expect(traffic).not.toContain(secret);
  }
  // The hero has walked since, the former map returns anyway, and so does the draft.
  expect(ack(await undo(master, 'showScene')).kept).toBeUndefined();
  expect(phone.view.locationId).toBe(home);
  expect(token(phone, mira)).toMatchObject(start);
  ack(await master.send({ type: 'selectScene', id: crypt }));
  expect(master.view).toMatchObject({ prep: true, activeId: home });
  expect([mira, ivar].map(id => token(master, id).away)).toEqual([true, true]);
  ack(await undo(master, 'undo'));
  expect(phone.view.locationId).toBe(crypt);
  expect([mira, ivar].map(id => token(master, id).away)).toEqual([undefined, undefined]);
  // Without a drawn zone and prep everything is as before: the party returns where it stood.
  ack(await master.send({ type: 'showScene', id: home }));
  expect(token(phone, mira)).toMatchObject(start);
});

it('не прячет героев там, где идёт бой, и не возвращает их за край после его начала', async () => {
  const { gm, player, code } = await setup();
  const mira = ack(await player.send({ ...join, code })).id!;
  const home = gm.view.activeId!;
  const crypt = ack(await gm.send({ type: 'createScene', name: 'Склеп', music: null })).id!;
  ack(await gm.send({ type: 'turn', id: mira }));
  ack(await gm.send({ type: 'selectScene', id: crypt, prep: true }));
  expect(gm.view.prep).toBeUndefined();
  ack(await gm.send({ type: 'selectScene', id: home, prep: true }));
  expect(gm.view.prep).toBeUndefined();
  ack(await gm.send({ type: 'selectScene', id: crypt }));
  ack(await gm.send({ type: 'turn', id: null }));
  ack(await gm.send({ type: 'selectScene', id: crypt, prep: true }));
  expect(token(gm, mira).away).toBe(true);
  const copy = ack(await gm.send({ type: 'copyScene', id: crypt })).id!;
  expect(gm.view).toMatchObject({ locationId: copy, prep: true, tokens: [{ away: true }] });
  ack(await gm.send({ type: 'showScene', id: crypt }));
  // Without a zone the hero is seated in the usual order.
  expect(token(gm, mira)).toMatchObject(at(2, 4));
  ack(await gm.send({ type: 'turn', id: mira }));
  expect(ack(await undo(gm, 'showScene')).kept).toEqual(['На карте «Склеп» уже идёт бой, герои остались на ней']);
  ack(await gm.send({ type: 'selectScene', id: crypt }));
  expect(gm.view).toMatchObject({ activeId: home, turn: mira });
  expect([gm.view.prep, token(gm, mira).away]).toEqual([undefined, undefined]);
});

it('красит зону только у ГМа, на своей карте и в её пределах', async () => {
  const { gm, player, tv, code } = await setup();
  ack(await player.send({ ...join, code }));
  const quiet = [player, tv].map(c => c.traffic.length);
  const stroke = zone(gm, at(1, 1), at(2, 2));
  for (const client of [player, tv]) expect(await client.send(stroke)).toMatchObject({ reason: 'access' });
  expect(await gm.send({ ...stroke, context: undefined })).toMatchObject({ reason: 'sceneChanged' });
  expect(await gm.send({ ...stroke, mapRevision: 7 } as Command)).toMatchObject({ reason: 'stale' });
  expect(await gm.send(zone(gm, at(1, 1), at(16, 2)))).toMatchObject({ reason: 'invalid' });
  ack(await gm.send(stroke));
  ack(await gm.send(zone(gm, at(2, 2), at(2, 2), { on: false })));
  expect(gm.view.entry).toBe(mask([at(1, 1), at(2, 1), at(1, 2)]));
  ack(await gm.send(zone(gm, at(0, 0), at(5, 5), { on: false })));
  expect(gm.view.entry).toBeUndefined();
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(gm.view.entry).toBe(mask([at(1, 1), at(2, 1), at(1, 2)]));
  expect([player, tv].map(c => c.traffic.length)).toEqual([quiet[0]! + 1, quiet[1]! + 1]);
});

it('сохраняет карту UVTT, рельеф, дверь и свет, когда сцену готовят, копируют и показывают', async () => {
  const path = database();
  const { app, gm, key } = await setup(path);
  const grid = { ...defaultGrid, cellPx: 8 };
  const picture = await sharp({ create: { width: 128, height: 72, channels: 3, background: '#668899' } }).png().toBuffer();
  const file = JSON.stringify({ format: 0.3, image: picture.toString('base64'),
    resolution: { map_origin: at(0, 0), map_size: at(16, 9), pixels_per_grid: 8 }, line_of_sight: [[at(10, 0), at(10, 9)]],
    lights: [{ position: at(2, 1), range: 3, intensity: 1, color: 'FF86AACC' }] });
  const { id: asset } = (await app.inject({ method: 'POST', url: '/api/table/maps/uvtt', payload: Buffer.from(file),
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/octet-stream' } })).json<{ id: string }>();
  const id = ack(await gm.send({ type: 'createScene', name: 'Шахта', music: null, calibration: { asset, grid, revision: 0 } })).id!;
  const edit = (change: Extract<Command, { type: 'terrain' }>['change']) => gm.send({ type: 'terrain', context: id, change,
    revision: gm.view.terrainRevision!, mapRevision: gm.view.mapRevision! });
  ack(await edit({ kind: 'draw', material: 'door', closed: true, points: [at(10, 4), at(10, 5)] }));
  ack(await edit({ kind: 'relief', relief: { heights: { '5,5': 10 }, edges: { '5,5,E': 'steep' } } }));
  const ground = () => saved(path).scenes.filter(s => s.asset).map(({ asset, grid, terrain, lighting }) => ({ asset, grid, terrain, lighting }));
  const [before] = ground();
  expect(before).toMatchObject({ asset, grid, terrain: { relief: { heights: { '5,5': 10 } } }, lighting: { sources: [{ at: at(2, 1) }] } });
  expect(before!.terrain!.walls.map(w => w.kind)).toContain('door');
  ack(await gm.send({ type: 'selectScene', id, prep: true }));
  ack(await gm.send({ type: 'copyScene', id }));
  ack(await gm.send({ type: 'showScene', id }));
  expect(ground()).toEqual([before, before]);
  // A smaller board after another picture: the mask is cut to the cells that remain.
  ack(await gm.send(zone(gm, at(0, 0), at(1, 0))));
  ack(await gm.send({ type: 'map', image: null }));
  expect(gm.view.entry).toBeUndefined();
  ack(await undo(gm, 'map'));
  expect(ground()).toEqual([before, before]);
  expect(gm.view.entry).toBe(mask([at(0, 0), at(1, 0)]));
  // The first map of a scene leaves together with its grid.
  ack(await gm.send({ type: 'selectScene', id: gm.view.locations![0]!.id }));
  ack(await gm.send({ type: 'calibrate', context: gm.view.locationId, asset, grid, revision: 0 }));
  expect(ground()).toHaveLength(3);
  ack(await undo(gm, 'calibrate'));
  expect(ground()).toEqual([before, before]);
});

/** Дорожка нарядов 04 и 05: запуск, расстановка и волна уже в сохранении. */
async function staged() {
  const path = database();
  const first = await setup(path);
  const { gm, player, code } = first;
  const seat = ack(await player.send({ ...join, code }));
  const draft = ack(await gm.send({ type: 'createScene', name: 'Склеп', music: null })).id!;
  const guard = ack(await gm.send({ ...wolf, name: 'Страж', at: at(8, 4) })).id!;
  ack(await gm.send({ type: 'selectScene', id: draft, prep: true }));
  const home = gm.view.activeId!;
  await first.app.close();
  const run = randomUUID(), wave = randomUUID(), pup = randomUUID(), sentry = randomUUID();
  rewrite(path, campaign => {
    const source = campaign.scenes.find(s => s.id === draft)!;
    const { prep, ...rest } = structuredClone(source);
    const mob = rest.tokens.find(t => t.id === guard)!;
    campaign.scenes.push({ ...rest, id: run, template: draft, status: 'live', entry: mask(yard),
      tokens: rest.tokens.map(t => t.id === guard ? { ...t, id: sentry } : t),
      waves: [{ id: wave, number: 1, round: 3, tokens: [{ ...mob, id: pup, name: 'Волчонок', x: 9, y: 4 }] }],
      initiativeCall: { id: randomUUID(), revision: 0, entries: {}, muster: { from: home } } });
    campaign.activeId = campaign.selectedId = run;
  });
  const table = await setup(path);
  ack(await table.player.send({ type: 'login', key: seat.key! }));
  return { ...table, path, mira: seat.id!, draft, home, run, wave, pup, sentry };
}

it('показывает героя за краем только ему самому и ждёт, пока он выберет место', async () => {
  const { app, gm, player, tv, code, mira, run, home, draft } = await staged();
  expect(gm.view).toMatchObject({ template: draft, sceneStatus: 'live' });
  expect(gm.view.locations!.slice(-2)).toEqual([{ id: draft, name: 'Склеп', music: null },
    { id: run, name: 'Склеп', music: null, template: draft, status: 'live' }]);
  expect(player.view.fogged).toBeUndefined();
  expect(token(player, mira)).toMatchObject({ away: true, x: 0, y: 0 });
  expect(token(tv, mira)).toBeUndefined();
  const context = run;
  expect(await player.send({ type: 'move', id: mira, turn: null, from: at(0, 0), at: at(1, 1) })).toMatchObject({ reason: 'place' });
  expect(await player.send({ type: 'signal', context, points: [at(3, 3)] })).toMatchObject({ reason: 'place' });
  expect(await gm.send({ type: 'drag', context, id: mira })).toMatchObject({ reason: 'access' });
  // Latecomers and heroes of the GM wait for a place too. In the other scenes they already stand.
  const guest = await connect(app);
  const ivar = ack(await guest.send({ ...join, name: 'Ивар', color: colors[2], code })).id!;
  const arno = ack(await gm.send({ type: 'addHero', name: 'Арно', color: colors[3], speed: 30, at: at(8, 4) })).id!;
  expect([mira, ivar, arno].map(id => token(gm, id).away)).toEqual([true, true, true]);
  expect(guest.view.tokens.filter(t => t.kind === 'hero').map(t => t.id)).toEqual([ivar]);
  // Coming back to an unfinished start seats nobody.
  ack(await gm.send({ type: 'showScene', id: home }));
  expect(new Set([mira, ivar, arno].map(id => index(token(gm, id)))).size).toBe(3);
  ack(await gm.send({ type: 'showScene', id: run }));
  expect(token(gm, mira).away).toBe(true);
});

it('держит запуски в конце списка, с именем заготовки, и удаляет их вместе с ней', async () => {
  const { gm, home, draft, run } = await staged();
  const order = () => gm.view.locations!.map(s => s.id);
  expect(await gm.send({ type: 'deleteScene', id: draft })).toMatchObject({ reason: 'access' });
  ack(await gm.send({ type: 'updateScene', id: run, name: 'Склеп', music: null }));
  const lake = ack(await gm.send({ type: 'createScene', name: 'Озеро', music: null })).id!;
  expect(order()).toEqual([home, draft, lake, run]);
  expect(await gm.send({ type: 'updateScene', id: lake, name: 'склеп', music: null })).toMatchObject({ reason: 'duplicateScene' });
  expect(await gm.send({ type: 'reorderScene', before: lake, after: run })).toMatchObject({ reason: 'stale' });
  ack(await gm.send({ type: 'reorderScene', before: draft, after: lake }));
  expect(order()).toEqual([home, lake, draft, run]);
  ack(await gm.send({ type: 'showScene', id: home }));
  ack(await gm.send({ type: 'deleteScene', id: draft }));
  expect(order()).toEqual([home, lake]);
  ack(await undo(gm, 'deleteScene'));
  expect(gm.view.locations!.map(s => s.name).slice(-2)).toEqual(['Склеп', 'Склеп']);
  expect(order()).toEqual([home, lake, draft, run]);
});

it('правит моба волны на его доске, не выдавая её, и отдаёт обзор сцен только ГМу', async () => {
  const { app, key, gm, player, tv, run, draft, wave, pup, sentry, path } = await staged();
  const mob = () => gm.view.waves![0]!.tokens.find(t => t.id === pup);
  const quiet = [player, tv].map(c => c.traffic.length);
  const move = { type: 'move', id: pup, turn: null, from: at(9, 4), at: at(8, 4) } as const;
  expect(await gm.send(move)).toMatchObject({ reason: 'occupied' });
  ack(await gm.send({ ...move, at: at(1, 3) }));
  ack(await gm.send({ type: 'edit', id: pup, name: 'Щенок', color: colors[2], speed: 40 }));
  ack(await gm.send({ type: 'health', id: pup, revision: 0, change: { kind: 'damage', amount: 4 } }));
  const figure = { size: 'large', side: 'enemy', facing: 90 } as const;
  ack(await gm.send({ type: 'figure', id: pup, revision: mob()!.figureRevision ?? 0, figure }));
  ack(await gm.send({ type: 'hide', id: pup, hidden: true }));
  expect(mob()).toMatchObject({ ...at(1, 3), name: 'Щенок', hidden: true, health: { current: 7 }, figure });
  for (const cmd of [{ type: 'defeat', id: pup, defeated: true }, { type: 'turn', id: pup }] as const) {
    expect((await gm.send(cmd)).type).toBe('reject');
  }
  const origin = { id: randomUUID(), version: 3 };
  const add = { ...wolf, name: 'Стая', at: at(5, 5), wave, origin };
  expect((await gm.send({ ...add, start: true })).type).toBe('reject');
  expect(await gm.send({ ...add, wave: randomUUID() })).toMatchObject({ reason: 'stale' });
  expect(await gm.send({ ...add, at: at(8, 4) })).toMatchObject({ reason: 'occupied' });
  const pack = ack(await gm.send({ ...add, count: 2 })).id!;
  expect(gm.view.waves![0]!.tokens.map(t => t.name)).toEqual(['Щенок', 'Стая 1', 'Стая 2']);
  expect(gm.view.tokens.map(t => t.id)).not.toContain(pack);
  expect(portableCampaign(saved(path)).scenes.at(-1)!.waves![0]!.tokens).toHaveLength(3);

  const url = '/api/table/scenes';
  for (const headers of [{}, { authorization: 'Bearer ' + gm.view.displayKey }]) {
    expect((await app.inject({ url, headers })).statusCode).toBe(403);
  }
  const overview = await app.inject({ url, headers: { authorization: 'Bearer ' + key } });
  expect(overview.headers['cache-control']).toBe('no-store');
  const scenes = overview.json<{ id: string; pieces: object[] }[]>();
  expect(scenes.find(s => s.id === draft)).toMatchObject({ cols: 16, rows: 9, pieces: [{ name: 'Страж', ...at(8, 4), span: 1, side: 'enemy' }] });
  expect(scenes.find(s => s.id === run)!.pieces).toMatchObject([{ name: 'Страж' },
    { name: 'Щенок', span: 2, hidden: true, wave }, { name: 'Стая 1', wave, origin }, { name: 'Стая 2', wave, origin }]);

  ack(await gm.send({ type: 'remove', id: pup }));
  expect(mob()).toBeUndefined();
  expect(gm.view.tokens.map(t => t.id)).toContain(sentry);
  expect([player, tv].map(c => c.traffic.length)).toEqual(quiet);
  // A copy has mobs and waves of its own.
  ack(await gm.send({ type: 'copyScene', id: run }));
  const copy = gm.view.waves![0]!;
  expect(gm.view).toMatchObject({ prep: true, tokens: [{ away: true }, { name: 'Страж' }] });
  expect([gm.view.template, copy.id === wave, copy.tokens.some(t => t.id === pack), copy.tokens.length]).toEqual([undefined, false, false, 2]);
});

it('ставит опоздавшего в зону и в очередь идущего боя, а новых мобов по броску', async () => {
  const { app, path, run, mira, sentry } = await staged();
  await app.close();
  rewrite(path, campaign => {
    const scene = campaign.scenes.find(s => s.id === run)!;
    delete scene.initiativeCall;
    Object.assign(scene.tokens.find(t => t.id === mira)!, at(1, 3), { away: undefined });
    Object.assign(scene, { turn: mira, initiative: { round: 1, order: [mira, sentry], scores: { [mira]: 40, [sentry]: -40 } } });
  });
  const { gm, code, player } = await setup(path);
  expect(gm.view.locations!.at(-1)).toMatchObject({ fight: true });
  const ivar = ack(await player.send({ ...join, name: 'Ивар', color: colors[2], code })).id!;
  expect(token(gm, ivar)).toMatchObject(at(2, 3));
  expect(gm.view.initiative).toMatchObject({ order: [mira, ivar, sentry], scores: { [ivar]: expect.any(Number) } });
  const late = ack(await gm.send({ ...wolf, at: at(12, 2), roll: true })).id!;
  expect(gm.view.initiative!.order.at(-1)).toBe(sentry);
  expect(gm.view.initiative!.scores).toHaveProperty(late);
  expect(gm.view.turn).toBe(mira);
});

it('объявляет подкрепление один раз и только тем, кто его видит', () => {
  const [seen, hidden] = [goblin(at(1, 1)), goblin(at(2, 2))];
  const view = (...tokens: Token[]): View => ({ tokens, map: null, turn: null });
  const event: Extract<DisplayEvent, { kind: 'arrival' }> = { kind: 'arrival', id: randomUUID(), ids: [seen.id, hidden.id],
    expiresAt: Date.now() + 4000 };
  const tv = new DisplayEvents('crypt');
  expect(tv.project(view(), event)).toBe(false);
  expect(tv.arrival).toBeUndefined();
  expect(tv.project(view(seen), event)).toBe(true);
  expect(tv.arrival).toEqual({ id: event.id, tokens: [seen.id], expiresAt: event.expiresAt });
  // Another frame does not announce it again and forgets the one who left.
  expect(tv.project(view(seen))).toBe(false);
  tv.project(view());
  expect(tv.arrival).toBeUndefined();
  tv.project(view(seen), { ...event, expiresAt: Date.now() - 1 });
  tv.project(view(seen));
  expect(tv.arrival).toBeUndefined();
});

it.each([true, false])('отмена вызова не двоит моба, который уже в игре: %s', busy => {
  const before = loadCampaign();
  const scene = currentScene(before), wave = randomUUID(), pup = goblin(at(1, 1), { figure: undefined });
  scene.waves = [{ id: wave, number: 1, round: null, tokens: [pup] }];
  const after = structuredClone(before);
  const field = currentScene(after);
  field.tokens.push(...field.waves![0]!.tokens);
  delete field.waves;
  const changes = JSON.parse(JSON.stringify(compare(before, after, scene.id)));
  const result = revertChanges(after, changes, scene.id, { acted: () => undefined, touched: id => busy && id === pup.id, rebuilt: () => false, replaced: () => false });
  if (typeof result === 'string') throw Error(result);
  const { tokens, waves } = currentScene(result.draft);
  expect([tokens.some(t => t.id === pup.id), waves?.[0]?.tokens.length]).toEqual(busy ? [true, undefined] : [false, 1]);
  expect(result.kept).toHaveLength(busy ? 1 : 0);
  expect(fillFog(defaultGrid, false)).toBe(maskOf([], defaultGrid));
});
