import { randomInt, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { expect, it, vi, type Mock } from 'vitest';
import { fillFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid, type Cell, type Command } from '@vtt/shared/table/protocol.ts';
import { maskOf } from '../src/entry.ts';
import type { Campaign, Scene } from '../src/locations.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { profile, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, gather, setup } from './table-fixture.ts';
import { lessonsOf } from '@vtt/shared/table/scenes.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
/** Грани по порядку. Возвращает, сколько костей брошено на самом деле. */
async function dice(faces: number[], run: () => Promise<unknown>) {
  for (const face of faces) random.mockReturnValueOnce(face);
  const before = random.mock.calls.length;
  await run();
  return random.mock.calls.length - before;
}

const at = (x: number, y: number) => ({ x, y });
const index = ({ x, y }: Cell) => y * defaultGrid.cols + x;
const rect = (a: Cell, b: Cell) => {
  const cells: Cell[] = [];
  for (let y = a.y; y <= b.y; y++) for (let x = a.x; x <= b.x; x++) cells.push(at(x, y));
  return cells;
};
const mask = (cells: Cell[]) => maskOf(cells.map(index), defaultGrid);
const without = (cells: Cell[], ...gone: Cell[]) => cells.filter(c => !gone.some(g => index(g) === index(c)));
const reject = (reason: string) => ({ type: 'reject', reason });

function saved(path: string): Campaign {
  const db = new DatabaseSync(path, { readOnly: true });
  const { snapshot } = db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get()!;
  db.close();
  return JSON.parse(String(snapshot));
}
const sceneIn = (path: string, id: string): Scene => saved(path).scenes.find(s => s.id === id)!;

const place = (client: Client, id: string, cell: Cell, more: object = {}) => client.send({ type: 'placeHero',
  context: client.view.locationId!, id, at: cell, call: client.view.muster!.call, ...more });
const roll = (client: Client, id: string, total: number, more: object = {}) => client.send({ type: 'initiativeRoll',
  context: client.view.locationId!, id, call: client.view.initiativeCall!.id, previous: null, roll: { kind: 'physical', total }, ...more });
const finish = (gm: Client, more: object = {}) => gm.send({ type: 'finishInitiative', context: gm.view.locationId!, start: true,
  call: gm.view.initiativeCall!.id, revision: gm.view.initiativeCall!.revision, ...more });
const undo = (gm: Client, cause = gm.view.log!.at(-1)!.cause) =>
  gm.send({ type: 'undo', id: gm.view.log!.findLast(e => e.cause === cause)!.id });
const zone = (gm: Client, [a, b]: [Cell, Cell]): Command => ({ type: 'zone', layer: 'entry', on: true, context: gm.view.locationId!,
  mapRevision: gm.view.mapRevision!, shape: { kind: 'rect', points: [a, b], radius: 0 } });
const states = (client: Client) => client.view.muster!.heroes.map(h => [h.name, h.state, h.total]);
const edge: [Cell, Cell] = [at(1, 3), at(3, 6)];
const yard = rect(...edge);
const inYard = at(2, 4);

/** Заготовка с зоной 3 × 4, стеной, дверью, двумя гоблинами, скрытым волком и волной. Мира с листом, Ивар без. */
async function prepared(entry = edge) {
  const path = database();
  const first = await setup(path);
  const { gm, player, code } = first;
  const seat = ack(await player.send({ type: 'join', code, name: 'Мира', speed: 30, color: colors[0], profile: { ...profile, name: 'Мира' } }));
  const other = ack(await (await connect(first.app)).send({ type: 'join', code, name: 'Ивар', speed: 30, color: colors[1] }));
  const home = gm.view.activeId!;
  const crypt = ack(await gm.send({ type: 'createScene', name: 'Склеп', music: null })).id!;
  ack(await gm.send({ type: 'selectScene', id: crypt, prep: true }));
  ack(await gm.send(zone(gm, entry)));
  for (const [material, y] of [['wall', 2], ['door', 4]] as const) {
    ack(await gm.send({ type: 'terrain', context: crypt, revision: gm.view.terrainRevision!, mapRevision: gm.view.mapRevision!,
      change: { kind: 'draw', material, closed: true, points: [at(10, y), at(10, y + 1)] } }));
  }
  const goblin = { ...monsterDetails('goblin')!.mob, type: 'add', name: 'Гоблин', hidden: false } as const;
  const foe = ack(await gm.send({ ...goblin, at: inYard })).id!;
  ack(await gm.send({ ...goblin, at: at(8, 4) }));
  ack(await gm.send({ ...monsterDetails('wolf')!.mob, type: 'add', name: 'Серый волк', hidden: true, at: at(1, 6) }));
  await first.app.close();
  const campaign = saved(path), scene = campaign.scenes.find(s => s.id === crypt)!;
  const reserve = { ...scene.tokens.find(t => t.id === foe)!, id: randomUUID(), ...at(9, 4) };
  scene.waves = [{ id: randomUUID(), number: 1, round: null, tokens: [reserve] }];
  const db = new DatabaseSync(path);
  db.prepare('INSERT INTO journal (action, snapshot) VALUES (?, ?)').run('test', JSON.stringify(campaign));
  db.close();
  async function open() {
    const table = await setup(path);
    const guest = await connect(table.app);
    ack(await table.player.send({ type: 'login', key: seat.key! }));
    ack(await guest.send({ type: 'login', key: other.key! }));
    return { ...table, guest };
  }
  return { ...await open(), open, path, home, crypt, mira: seat.id!, ivar: other.id!, seat, foe };
}
/** Гоблины выбросили 14, волк 7. */
async function started(entry?: [Cell, Cell]) {
  const table = await prepared(entry);
  let run = '';
  expect(await dice([12, 5], async () => { run = ack(await table.gm.send({ type: 'startScene', id: table.crypt })).id!; })).toBe(2);
  return { ...table, run };
}

it('запускает копию, а заготовку оставляет чистой', async () => {
  const { path, crypt, run, gm, mira, ivar, home } = await started();
  const draft = sceneIn(path, crypt), copy = sceneIn(path, run);
  expect(draft.tokens.filter(t => t.kind === 'mob').map(t => t.name)).toEqual(['Гоблин', 'Гоблин', 'Серый волк']);
  expect(draft).toMatchObject({ prep: true, tokens: [{ id: mira, away: true }, { id: ivar, away: true }, {}, {}, {}] });
  for (const key of ['status', 'template', 'initiativeCall']) expect(draft).not.toHaveProperty(key);
  expect(copy).toMatchObject({ name: 'Склеп', template: crypt, status: 'live', blank: true, terrain: draft.terrain, entry: draft.entry });
  expect(copy).not.toHaveProperty('prep');
  expect(gm.view).toMatchObject({ activeId: run, locationId: run, sceneStatus: 'live' });
  expect(gm.view.locations!.map(s => s.id)).toEqual([home, crypt, run]);
  const everyone = (s: Scene) => [...s.tokens.filter(t => t.kind === 'mob'), ...s.waves!.flatMap(w => w.tokens)];
  expect(everyone(copy).map(t => t.name)).toEqual(['Гоблин 1', 'Гоблин 2', 'Серый волк', 'Гоблин 3']);
  const old = new Set([...everyone(draft).map(t => t.id), draft.waves![0]!.id]);
  for (const id of [...everyone(copy).map(t => t.id), copy.waves![0]!.id]) expect(old.has(id)).toBe(false);
  // One die for both goblins, one for the wolf, none for the mob that has not come yet.
  const [a, b, wolf] = everyone(copy);
  expect(Object.entries(copy.initiativeCall!.entries).map(([id, r]) => [id, r.total])).toEqual([[a!.id, 14], [b!.id, 14], [wolf!.id, 7]]);
  expect(copy.initiativeCall!.muster).toEqual({ from: home });
  expect(states(gm)).toEqual([['Мира', 'place', undefined], ['Ивар', 'place', undefined]]);
  expect(gm.view.initiativeCall!.waiting).toEqual([mira, ivar]);
  expect(await gm.send({ type: 'startScene', id: randomUUID() })).toEqual(reject('sceneChanged'));
  expect(await gm.send({ type: 'startScene', id: run })).toEqual(reject('access'));
});

it('нумерует только повторы и не трогает готовые номера и длину имени', async () => {
  const { gm, crypt, path } = await prepared();
  const long = 'Очень древний страж подземелья А';
  const names = ['Гоблин 2', 'Тролль', 'Крыса 1', 'Крыса 1', long, long];
  for (const [i, name] of names.entries()) {
    ack(await gm.send({ type: 'add', name, speed: 30, color: colors[1], hp: 5, ac: 10, note: '', hidden: false, at: at(4 + i, 8) }));
  }
  const run = ack(await gm.send({ type: 'startScene', id: crypt })).id!;
  const got = sceneIn(path, run).tokens.filter(t => t.kind === 'mob').map(t => t.name);
  expect(got).toEqual(['Гоблин 1', 'Гоблин 3', 'Серый волк', 'Гоблин 2', 'Тролль', 'Крыса 1', 'Крыса 1',
    long.slice(0, 29) + ' 1', long.slice(0, 29) + ' 2']);
  expect(sceneIn(path, run).waves![0]!.tokens[0]!.name).toBe('Гоблин 4');
});

it('номер у открытого моба не выдаёт спрятанного тёзку', async () => {
  const { gm, crypt, path } = await prepared();
  ack(await gm.send({ type: 'add', name: 'Серый волк', speed: 40, color: colors[1], hp: 11, ac: 13, note: '', hidden: false, at: at(4, 8) }));
  const { id: run } = ack(await gm.send({ type: 'startScene', id: crypt }));
  const wolves = sceneIn(path, run!).tokens.filter(t => t.name.startsWith('Серый волк'));
  expect(wolves.map(t => [t.name, !!t.hidden])).toEqual([['Серый волк 2', true], ['Серый волк', false]]);
});

it('пускает к броску только с места, а место даёт менять до броска', async () => {
  const { gm, player, guest, tv, mira, ivar } = await started();
  const free = without(yard, inYard);
  // The hidden wolf leaves no hole in the zone.
  for (const client of [gm, player, guest, tv]) expect(client.view.muster!.zone).toBe(mask(free));
  expect(await roll(player, mira, 15)).toEqual(reject('place'));
  expect(await roll(gm, mira, 15)).toEqual(reject('place'));
  expect(await place(player, mira, at(5, 5))).toEqual(reject('invalid'));
  expect(await place(player, mira, inYard)).toEqual(reject('occupied'));
  expect(await place(player, ivar, at(1, 3))).toEqual(reject('access'));
  expect(await place(player, mira, at(1, 3), { call: randomUUID() })).toEqual(reject('stale'));
  expect(await tv.send({ type: 'placeHero', context: tv.view.locationId!, id: mira, at: at(1, 3), call: tv.view.muster!.call })).toEqual(reject('access'));
  ack(await place(player, mira, at(1, 3)));
  expect(token(guest, mira)).toMatchObject(at(1, 3));
  // Two heroes, one cell: the first request wins, and the second phone no longer offers the cell.
  expect(await place(guest, ivar, at(1, 3))).toEqual(reject('occupied'));
  expect(guest.view.muster!.zone).toBe(mask(without(free, at(1, 3))));
  expect(states(tv)).toEqual([['Мира', 'roll', undefined], ['Ивар', 'place', undefined]]);
  ack(await place(player, mira, at(3, 5)));
  ack(await place(guest, ivar, at(1, 3)));
  ack(await roll(player, mira, 15));
  expect(await place(player, mira, at(3, 6))).toEqual(reject('stale'));
  expect(await roll(player, mira, 20)).toEqual(reject('stale'));
  expect(player.view.muster!.zone).toBeUndefined();
  expect(guest.view.muster!.zone).toBeDefined();
  expect(states(guest)).toEqual([['Мира', 'ready', 15], ['Ивар', 'roll', undefined]]);
  // The GM moves a hero after the roll too, inside the zone and outside it.
  ack(await place(gm, mira, at(6, 7)));
  expect(await place(gm, mira, at(1, 3))).toEqual(reject('occupied'));
  expect(token(tv, mira)).toMatchObject(at(6, 7));
  expect(states(gm)[0]).toEqual(['Мира', 'ready', 15]);
});

// PHB RU, с. 173, 290. Мастер режима не выбирает: стол берёт его из того, что висит на герое.
it('бросает за героя одну кость, а при истощении две и берёт меньшую', async () => {
  for (const [exhaustion, faces, mode, total] of [[0, [15], 'normal', 18], [1, [15, 9], 'disadvantage', 12]] as const) {
    const { gm, player, mira } = await started();
    ack(await place(player, mira, at(1, 3)));
    if (exhaustion) ack(await gm.send({ type: 'effect', context: gm.view.locationId!, change: { kind: 'add', targets: [mira], what: { exhaustion } } } as Command));
    expect(await dice([...faces], async () => { ack(await roll(gm, mira, 0, { roll: { kind: 'digital' } })); })).toBe(faces.length);
    expect(gm.view.initiativeCall!.entries[mira]).toMatchObject({ mode, faces, bonus: 3, total });
  }
});

it('ведёт двух игроков от расстановки до первого хода', async () => {
  const { gm, player, guest, tv, mira, ivar } = await started();
  ack(await place(player, mira, at(1, 3)));
  expect(await place(guest, ivar, at(1, 3))).toEqual(reject('occupied'));
  ack(await place(guest, ivar, at(1, 4)));
  // As the phones ask: the bonus of Мира comes from her sheet, Ивар without a sheet names his own.
  expect(await dice([10, 6, 17], async () => {
    ack(await roll(player, mira, 0, { roll: { kind: 'digital', mode: 'normal' } }));
    ack(await roll(guest, ivar, 0, { roll: { kind: 'digital', mode: 'advantage', bonus: 2 } }));
  })).toBe(3);
  expect(states(tv)).toEqual([['Мира', 'ready', 13], ['Ивар', 'ready', 19]]);
  ack(await finish(gm));
  const goblins = gm.view.tokens.filter(t => t.name.startsWith('Гоблин')).map(t => t.id);
  for (const { view } of [player, guest, tv]) {
    expect(view).toMatchObject({ turn: ivar, initiative: { round: 1, order: [ivar, ...goblins, mira] } });
    expect(view.initiative).not.toHaveProperty('scores');
  }
});

it('без ожидания ставит отставшего в зону и бросает за него', async () => {
  const { gm, player, tv, mira, ivar, run, path } = await started();
  ack(await place(player, mira, at(3, 5)));
  ack(await roll(player, mira, 15));
  expect(await finish(gm)).toEqual(reject('unready'));
  expect(token(gm, ivar).away).toBe(true);
  // The number of the list is not compared here: a late roll only completes it.
  expect(await dice([9], async () => ack(await finish(gm, { force: true, revision: 0 })))).toBe(1);
  expect(yard.map(index)).toContain(index(token(gm, ivar)));
  const [a, b, wolf] = gm.view.tokens.filter(t => t.kind === 'mob').map(t => t.id);
  expect(gm.view.initiative).toMatchObject({ round: 1, order: [mira, a, b, ivar, wolf], scores: { [mira]: 15, [ivar]: 9, [wolf!]: 7 } });
  for (const client of [gm, player, tv]) expect([client.view.turn, client.view.muster]).toEqual([mira, undefined]);
  expect(sceneIn(path, run)).not.toHaveProperty('initiativeCall');
  // Taking the start back returns those the table has placed behind the edge.
  ack(await undo(gm));
  expect(gm.view.initiative).toBeUndefined();
  expect(states(gm)).toEqual([['Мира', 'ready', 15], ['Ивар', 'place', undefined]]);
});

it('ждёт только живых, а ГМ ставит и бросает за игрока', async () => {
  const { gm, player, mira, ivar } = await started();
  ack(await place(player, mira, at(3, 5)));
  ack(await roll(player, mira, 4));
  ack(await place(gm, ivar, at(12, 7)));
  expect(gm.view.initiativeCall!.waiting).toEqual([ivar]);
  ack(await roll(gm, ivar, 20));
  ack(await roll(gm, ivar, 2, { previous: gm.view.initiativeCall!.entries[ivar]!.id }));
  expect(gm.view.initiativeCall!.waiting).toEqual([]);
  ack(await gm.send({ type: 'defeat', id: ivar, defeated: true }));
  expect(states(gm)).toEqual([['Мира', 'ready', 4]]);
  expect(await place(gm, ivar, at(3, 3))).toEqual(reject('access'));
  ack(await finish(gm));
  expect(gm.view.initiative!.order.at(-1)).toBe(ivar);
});

it('первым может ходить скрытый моб', async () => {
  const { gm, player, tv, crypt } = await prepared();
  await dice([1, 20], async () => ack(await gm.send({ type: 'startScene', id: crypt })));
  await dice([10, 10], async () => ack(await finish(gm, { force: true })));
  expect(gm.view.turn).toBe(gm.view.tokens.find(t => t.hidden)!.id);
  for (const client of [player, tv]) expect(client.view).toMatchObject({ turn: null, masterTurn: true });
});

it('из полной зоны предлагает соседние клетки', async () => {
  const { player, guest, mira, ivar } = await started([at(5, 7), at(5, 7)]);
  ack(await place(player, mira, at(5, 7)));
  expect(guest.view.muster!.zone).toBe(mask(without(rect(at(4, 6), at(6, 8)), at(5, 7))));
  ack(await place(guest, ivar, at(4, 6)));
});

it('повторяет место после обрыва связи без второй записи', async () => {
  const { app, gm, player, mira, seat } = await started();
  const requestId = randomUUID(), context = player.view.locationId!, call = player.view.muster!.call;
  const cmd = { type: 'placeHero', context, id: mira, at: at(3, 5), call, requestId } as const;
  ack(await player.send(cmd));
  const written = gm.view.log!.length;
  await player.close();
  const phone = await connect(app);
  ack(await phone.send({ type: 'login', key: seat.key! }));
  ack(await phone.send(cmd));
  expect(token(phone, mira)).toMatchObject(at(3, 5));
  expect(gm.view.log).toHaveLength(written);
});

it('переживает перезапуск и ZIP после места, после броска и посреди боя', async () => {
  let table: Awaited<ReturnType<typeof started>> = await started();
  const { mira, ivar, open } = table;
  const picture = ({ view }: Client) => ({ muster: view.muster, call: view.initiativeCall, initiative: view.initiative, turn: view.turn,
    tokens: view.tokens, waves: view.waves, entry: view.entry, template: view.template, status: view.sceneStatus });
  async function again() {
    const { app, gm, key } = table;
    const before = picture(gm), original = gm.view.campaign!.id;
    const call = async (suffix: string, payload: object | Buffer, status: number) => {
      const response = await app.inject({ method: 'POST', url: '/api/table/campaigns' + suffix, payload,
        headers: { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version),
          'content-type': Buffer.isBuffer(payload) ? 'application/zip' : 'application/json' } });
      expect(response.statusCode).toBe(status);
      return response.rawPayload;
    };
    const known = new Set(gm.view.campaigns!.map(c => c.id));
    await call('/import', await call('/export', { kind: 'export' }, 200), 204);
    const copy = gm.view.campaigns!.find(c => !known.has(c.id))!.id;
    await call('', { kind: 'select', id: copy }, 204);
    expect(gm.view.campaign!.id).toBe(copy);
    // A campaign opens behind the curtain.
    ack(await gm.send({ type: 'curtain', closed: false }));
    expect(picture(gm)).toEqual(before);
    await call('', { kind: 'select', id: original }, 204);
    await app.close();
    table = { ...table, ...await open() };
    ack(await table.gm.send({ type: 'curtain', closed: false }));
    expect(picture(table.gm)).toEqual(before);
  }
  ack(await place(table.player, mira, at(3, 5)));
  await again();
  expect(table.guest.view.muster!.zone).toBe(mask(without(yard, inYard, at(3, 5))));
  ack(await roll(table.player, mira, 15));
  await again();
  ack(await place(table.guest, ivar, at(1, 3)));
  ack(await roll(table.guest, ivar, 11));
  ack(await finish(table.gm));
  ack(await table.player.send({ type: 'advance', context: table.player.view.locationId!, id: mira, revision: table.player.view.initiative!.revision }));
  await again();
  expect(table.gm.view.initiative!.order.indexOf(table.gm.view.turn!)).toBe(1);
}, 20_000);

it('ждёт вошедшего во время расстановки, а вошедшего в бой ставит сразу', async () => {
  const { app, code, gm, player, guest, mira, ivar } = await started();
  const arno = ack(await (await connect(app)).send({ type: 'join', code, name: 'Арно', speed: 30, color: colors[2] })).id!;
  expect(token(gm, arno).away).toBe(true);
  expect(gm.view.initiativeCall!.waiting).toEqual([mira, ivar, arno]);
  for (const [client, id, cell] of [[player, mira, at(1, 3)], [guest, ivar, at(1, 4)], [gm, arno, at(1, 5)]] as const) {
    ack(await place(client, id, cell));
    ack(await roll(client, id, 10));
  }
  ack(await finish(gm));
  const { order } = gm.view.initiative!;
  let late = '';
  expect(await dice([20], async () => {
    late = ack(await (await connect(app)).send({ type: 'join', code, name: 'Тея', speed: 30, color: colors[3] })).id!;
  })).toBe(1);
  expect(yard.map(index)).toContain(index(token(gm, late)));
  expect(gm.view.initiative).toMatchObject({ order: [late, ...order], round: 1 });
});

it('второй раз не начинает и ждёт с того же места после другой сцены', async () => {
  const { gm, player, tv, crypt, run, home, mira } = await started();
  expect(await gm.send({ type: 'startScene', id: crypt })).toEqual(reject('stale'));
  ack(await place(player, mira, at(3, 5)));
  const before = [gm, player, tv].map(c => c.view.muster);
  ack(await gm.send({ type: 'showScene', id: home }));
  expect([player.view.locationId, player.view.muster]).toEqual([home, undefined]);
  expect(await gm.send({ type: 'startScene', id: crypt })).toEqual(reject('stale'));
  ack(await gm.send({ type: 'showScene', id: run }));
  expect([gm, player, tv].map(c => c.view.muster)).toEqual(before);
});

it('после боя отмечает проведённой и начинает заново с исходной расстановки', async () => {
  const { gm, player, path, crypt, run, home, mira } = await started();
  const draft = sceneIn(path, crypt);
  const goblin = gm.view.tokens.find(t => t.name === 'Гоблин 1')!.id;
  ack(await finish(gm, { force: true }));
  ack(await gm.send({ type: 'health', id: goblin, revision: 0, change: { kind: 'damage', amount: 5 } }));
  ack(await gm.send({ type: 'health', id: mira, revision: token(gm, mira).healthRevision ?? 0, change: { kind: 'damage', amount: 9 } }));
  ack(await gm.send({ type: 'move', id: goblin, turn: gm.view.turn, relocate: true, from: inYard, at: at(7, 7) }));
  expect(gm.view.sceneStatus).toBe('live');
  ack(await gm.send({ type: 'turn', id: null }));
  const status = () => gm.view.locations!.map(s => [s.id, s.status]);
  expect(status()).toEqual([[home, undefined], [crypt, 'done'], [run, 'done']]);
  ack(await undo(gm));
  expect(status()).toEqual([[home, undefined], [crypt, undefined], [run, 'live']]);
  ack(await gm.send({ type: 'turn', id: null }));

  const next = ack(await gm.send({ type: 'startScene', id: crypt })).id!;
  expect(status()).toEqual([[home, undefined], [crypt, 'done'], [next, 'live']]);
  const mobs = (s: { tokens: Scene['tokens'] }) => s.tokens.filter(t => t.kind === 'mob').map(({ x, y, health }) => ({ x, y, health }));
  expect(mobs(gm.view)).toEqual(mobs(draft));
  expect(token(gm, mira)).toMatchObject({ away: true, health: { current: 51 } });
  // The finished run was on the screen. Undo returns it there, unless somebody has already taken a place.
  ack(await undo(gm, 'startScene'));
  expect(gm.view).toMatchObject({ activeId: run, locationId: run });
  expect(status()).toEqual([[home, undefined], [crypt, 'done'], [run, 'done']]);
  const third = ack(await gm.send({ type: 'startScene', id: crypt })).id!;
  ack(await place(player, mira, at(3, 5)));
  expect(await undo(gm, 'startScene')).toEqual({ type: 'reject', reason: 'stale', kept: ['Сцену «Склеп» уже используют'] });
  expect(status()).toEqual([[home, undefined], [crypt, 'done'], [third, 'live']]);
  // The former run is gone, so the group returns to the draft.
  ack(await finish(gm, { start: false }));
  expect(gm.view).toMatchObject({ activeId: crypt, locationId: crypt });
  expect(token(player, mira).away).toBeUndefined();
});

/** Проведённая копия на экранах: Мира на 3:5, Ивар на 1:3, первый гоблин ранен, второй повержен, пришёл ещё один моб, дверь открыта. */
async function fought() {
  const table = await started(), { gm, player, guest, path, crypt, run, mira, ivar } = table;
  ack(await place(player, mira, at(3, 5)));
  ack(await place(guest, ivar, at(1, 3)));
  ack(await finish(gm, { force: true }));
  ack(await gm.send({ type: 'turn', id: null, verdict: 'victory' }));
  const [hurt, dead] = gm.view.tokens.filter(t => t.kind === 'mob').map(t => t.id) as [string, string];
  ack(await gm.send({ type: 'health', id: hurt, revision: 0, change: { kind: 'damage', amount: 3 } }));
  ack(await gm.send({ type: 'defeat', id: dead, defeated: true }));
  const guard = ack(await gm.send({ ...monsterDetails('goblin')!.mob, type: 'add', name: 'Страж', hidden: false, at: at(12, 8) })).id!;
  ack(await gm.send({ type: 'fog', context: run, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!, mask: mask(rect(at(0, 0), at(14, 9))) }));
  const door = gm.view.terrain!.walls.findIndex(w => w.kind === 'door');
  ack(await gm.send({ type: 'terrain', context: run, revision: gm.view.terrainRevision!, mapRevision: gm.view.mapRevision!,
    change: { kind: 'edit', index: door, material: 'door', closed: false } }));
  expect(gm.view).toMatchObject({ sceneStatus: 'done', activeId: run });
  return { ...table, hurt, dead, guard, map: sceneIn(path, run), draft: sceneIn(path, crypt) };
}
/** Всё, что видно на карте: сбор и счётчики правок сюда не входят. */
const mapOf = ({ initiativeCall, revision, status, battleRevision, engine, ...scene }: Scene) => ({ ...scene, active: engine?.active, actors: engine?.actors });

it('на карте законченного боя следующий начинается с того, что на ней стоит', async () => {
  const { gm, player, tv, path, crypt, run, home, mira, ivar, hurt, dead, guard, map, draft } = await fought();
  expect(ack(await gm.send({ type: 'startScene', id: run })).id).toBe(run);
  expect(mapOf(sceneIn(path, run))).toEqual(mapOf(map));
  expect(gm.view.locations!.map(s => [s.id, s.status])).toEqual([[home, undefined], [crypt, 'done'], [run, 'live']]);
  // Nobody chooses a place: the players only roll. The defeated one is not rolled for.
  expect(states(tv)).toEqual([['Мира', 'roll', undefined], ['Ивар', 'roll', undefined]]);
  expect(player.view.muster!.zone).toBeUndefined();
  expect(await place(player, mira, at(1, 4))).toEqual(reject('stale'));
  const wolf = gm.view.tokens.find(t => t.name === 'Серый волк')!.id;
  expect(Object.keys(gm.view.initiativeCall!.entries).sort()).toEqual([hurt, wolf, guard].sort());
  for (const id of [run, crypt]) expect(await gm.send({ type: 'startScene', id })).toEqual(reject(id === run ? 'access' : 'stale'));
  ack(await roll(player, mira, 12));
  expect(await finish(gm)).toEqual(reject('unready'));
  ack(await finish(gm, { force: true }));
  expect(Object.keys(gm.view.initiative!.scores!).sort()).toEqual([mira, ivar, hurt, wolf, guard].sort());
  expect(gm.view.initiative!.round).toBe(1);
  // The body lies where it lay and never has a turn.
  const turns = new Set<string>();
  while (gm.view.initiative!.round === 1) {
    turns.add(gm.view.turn!);
    ack(await gm.send({ type: 'advance', id: gm.view.turn!, revision: gm.view.initiative!.revision }));
  }
  expect([...turns].sort()).toEqual([mira, ivar, hurt, wolf, guard].sort());
  expect(token(gm, dead)).toMatchObject({ defeated: true });
  expect([token(gm, mira), token(gm, ivar)]).toMatchObject([at(3, 5), at(1, 3)]);
  ack(await gm.send({ type: 'turn', id: null }));
  expect(gm.view).toMatchObject({ sceneStatus: 'done', locationId: run });
  expect(mapOf(sceneIn(path, crypt))).toEqual(mapOf(draft));
  // The clean repeat is still there: from the draft, in the preparation.
  const next = ack(await gm.send({ type: 'startScene', id: crypt })).id!;
  expect(next).not.toBe(run);
  expect(gm.view.tokens.filter(t => t.kind === 'mob').map(t => [t.name, t.defeated])).toEqual([['Гоблин 1', undefined], ['Гоблин 2', undefined], ['Серый волк', undefined]]);
  expect(token(gm, mira).away).toBe(true);
});

it.each(['Отменить', 'undo'])('%s второго боя оставляет карту как была', async way => {
  const { gm, player, path, crypt, run, mira, map, draft } = await fought();
  ack(await gm.send({ type: 'startScene', id: run }));
  if (way === 'undo') ack(await undo(gm, 'startScene'));
  else {
    ack(await roll(player, mira, 12));
    ack(await finish(gm, { start: false }));
  }
  expect(gm.view).toMatchObject({ activeId: run, locationId: run, sceneStatus: 'done' });
  expect(gm.view.initiative).toBeUndefined();
  for (const client of [gm, player]) expect(client.view.muster).toBeUndefined();
  expect(mapOf(sceneIn(path, run))).toEqual(mapOf(map));
  expect(sceneIn(path, run)).not.toHaveProperty('initiativeCall');
  expect(sceneIn(path, crypt)).toEqual(draft);
  expect(ack(await gm.send({ type: 'startScene', id: run })).id).toBe(run);
});

it('проведённую копию, которую игроки не видят, на месте не начинает', async () => {
  const { gm, run, home } = await fought();
  ack(await gm.send({ type: 'showScene', id: home }));
  expect(await gm.send({ type: 'startScene', id: run })).toEqual(reject('access'));
});

it('на показанной заготовке герои остаются там, где стояли', async () => {
  const { gm, player, tv, crypt, mira, ivar } = await prepared();
  ack(await gm.send({ type: 'showScene', id: crypt }));
  ack(await player.send({ type: 'move', id: mira, turn: null, from: at(token(player, mira).x, token(player, mira).y), at: at(6, 7) }));
  const spot = at(token(gm, ivar).x, token(gm, ivar).y);
  ack(await gm.send({ type: 'startScene', id: crypt }));
  expect([token(player, mira), token(gm, ivar)]).toMatchObject([at(6, 7), spot]);
  for (const client of [gm, player, tv]) expect(client.view.muster!.zone).toBeUndefined();
  expect(states(tv)).toEqual([['Мира', 'roll', undefined], ['Ивар', 'roll', undefined]]);
  expect(await place(player, mira, at(1, 3))).toEqual(reject('stale'));
  ack(await place(gm, ivar, at(1, 3)));
  ack(await roll(player, mira, 12));
  ack(await finish(gm, { start: false }));
  expect(gm.view).toMatchObject({ activeId: crypt, locationId: crypt });
  expect([token(gm, mira), token(gm, ivar)]).toMatchObject([at(6, 7), spot]);
});

it('правки копии не доходят до заготовки', async () => {
  const { gm, path, crypt, run } = await started();
  const draft = sceneIn(path, crypt);
  const [goblin, other] = gm.view.tokens.filter(t => t.kind === 'mob').map(t => t.id) as [string, string];
  const door = gm.view.terrain!.walls.findIndex(w => w.kind === 'door');
  ack(await gm.send({ type: 'terrain', context: run, revision: gm.view.terrainRevision!, mapRevision: gm.view.mapRevision!,
    change: { kind: 'edit', index: door, material: 'door', closed: false } }));
  ack(await gm.send({ type: 'fog', context: run, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!, mask: mask(yard) }));
  ack(await gm.send({ type: 'health', id: goblin, revision: 0, change: { kind: 'damage', amount: 3 } }));
  ack(await gm.send({ type: 'remove', id: other }));
  expect(sceneIn(path, crypt)).toEqual(draft);
  expect(sceneIn(path, run).terrain!.walls[door]).toMatchObject({ closed: false });
  expect(await gm.send({ type: 'deleteScene', id: crypt })).toEqual(reject('access'));
});

it('в заготовке: трое разом получают номера, «???» и глаз раздела переходят в бой, а глаз открывает раздел на всех таких', async () => {
  const { gm, player, crypt } = await prepared();
  ack(await gm.send({ type: 'selectScene', id: crypt, prep: true }));
  const orc = { ...monsterDetails('orc')!.mob, type: 'add', name: 'Орк', hidden: false, count: 3, at: at(3, 1), reveal: { name: false, portrait: false } } as const;
  ack(await gm.send(orc));
  ack(await gm.send({ ...orc, count: undefined, reveal: undefined, at: at(3, 6) }));
  const orcs = () => gm.view.tokens.filter(t => t.name.startsWith('Орк')), [first, , , last] = orcs();
  expect(orcs()).toHaveLength(4);
  const [kind] = lessonsOf(first!);
  ack(await gm.send({ type: 'known', kind: kind!, parts: ['ac'] }));
  // Пока вид «???» — тайна, его изучают отдельно: открытое у них не выдаёт, что это орки, и наоборот.
  expect(orcs().map(t => lessonsOf(t).includes(kind!))).toEqual([true, true, true, true]);
  expect(orcs().map(t => lessonsOf(t)[0] === kind)).toEqual([true, true, true, false]);
  // Одна фигура: размер, сторона, поворот, хиты, группа.
  ack(await gm.send({ type: 'figure', id: last!.id, revision: 0, figure: { size: 'large', side: 'neutral', facing: 90, emblem: 'druid' } }));
  ack(await gm.send({ type: 'health', id: last!.id, revision: 0, change: { kind: 'set', max: 40, current: 7, temp: 0 } }));
  ack(await gm.send({ type: 'group', context: crypt, previous: null, expected: [], name: 'Засада', members: [first!.id, last!.id] }));
  ack(await gm.send({ type: 'zone', context: crypt, layer: 'entry', on: true, mapRevision: gm.view.mapRevision!, shape: { kind: 'rect', points: [at(0, 0), at(4, 8)], radius: 0 } }));
  ack(await gm.send({ type: 'startScene', id: crypt }));
  expect(new Set(orcs().map(t => t.name)).size).toBe(4);
  // Туман открыт над зоной входа, там стоят все четверо.
  const names = orcs().map(({ id }) => player.view.tokens.find(t => t.id === id)?.name);
  expect(names).toEqual(['???', '???', '???', 'Орк 4']);
  expect(orcs().map(({ id }) => player.view.studies![id]!.ac)).toEqual([13, 13, 13, 13]);
  expect(orcs().filter(t => t.group === 'Засада')).toHaveLength(2);
  expect(orcs().find(t => t.figure?.size === 'large')).toMatchObject({ figure: { side: 'neutral', facing: 90, emblem: 'druid' }, health: { current: 7, max: 40 } });
  expect(JSON.stringify(player.view)).not.toContain('Засада');
});

it('свет, метки, опасные места, музыка и заметка переходят в бой, повтор начинается с чистого, а Ctrl+Z их снимает', async () => {
  const { gm, path, crypt } = await prepared();
  ack(await gm.send({ type: 'selectScene', id: crypt, prep: true }));
  const things = (scene: Scene) => ({ lighting: scene.lighting, marks: scene.marks, field: scene.field?.length && scene.field.map(({ uid, ...one }) => one) || undefined, music: scene.music, note: scene.note });
  const empty = things(sceneIn(path, crypt)), rev = () => ({ context: gm.view.locationId!, mapRevision: gm.view.mapRevision! });
  const light = (x: number, bright: number) => gm.send({ type: 'lighting', context: gm.view.locationId!, revision: gm.view.lightingRevision!, lighting: { ambient: 'dark', sources: [{ at: at(x, 5), bright, dim: 40 }], darkvision: {} } });
  const mark = { ...at(12, 7), kind: 'cache', label: 'Тайник', note: 'Ключ', revealed: false } as const;
  ack(await light(4, 20));
  ack(await gm.send({ type: 'mark', ...rev(), revision: gm.view.markRevision!, change: { from: null, mark } }));
  ack(await gm.send({ type: 'place', context: crypt, revision: gm.view.fieldRevision!, change: { kind: 'put', cells: [at(13, 1)], what: { preset: 'lava' } } }));
  ack(await gm.send({ type: 'updateScene', id: crypt, name: 'Склеп', music: { videoId: 'dQw4w9WgXcQ', start: 5 }, note: 'Не забыть про мост' }));
  // Переименование заметку не трогает.
  ack(await gm.send({ type: 'updateScene', id: crypt, name: 'Склеп', music: { videoId: 'dQw4w9WgXcQ', start: 5 } }));
  expect(gm.view.locations!.find(({ id }) => id === crypt)).toMatchObject({ note: 'Не забыть про мост' });
  const draft = things(sceneIn(path, crypt));
  expect(draft).toMatchObject({ lighting: { ambient: 'dark' }, marks: [mark], field: [{ cells: [at(13, 1)] }], note: 'Не забыть про мост' });
  const start = async () => ack(await gm.send({ type: 'startScene', id: crypt })).id!, run = await start();
  expect(things(sceneIn(path, run))).toEqual(draft);
  ack(await light(6, 10));
  ack(await gm.send({ type: 'mark', ...rev(), revision: gm.view.markRevision!, change: { from: at(12, 7), mark: null } }));
  ack(await gm.send({ type: 'place', context: run, revision: gm.view.fieldRevision!, change: { kind: 'remove', uid: gm.view.field![0]!.uid } }));
  expect(things(sceneIn(path, crypt))).toEqual(draft);
  ack(await finish(gm, { start: false }));
  expect(things(sceneIn(path, await start()))).toEqual(draft);
  ack(await finish(gm, { start: false }));
  ack(await gm.send({ type: 'selectScene', id: crypt, prep: true }));
  for (let left = 0; left < 5; left++) ack(await gm.send({ type: 'undo', id: gm.view.sceneUndo!.id }));
  expect(things(sceneIn(path, crypt))).toEqual({ ...empty, marks: [] });
});

it.each(['Отменить', 'undo'])('%s возвращает группу на прежнюю карту, где бой цел', async way => {
  const { gm, player, tv, path, home, crypt, mira } = await prepared();
  ack(await gm.send({ type: 'selectScene', id: home }));
  ack(await gm.send({ type: 'turn', id: mira }));
  const fight = sceneIn(path, home), draft = sceneIn(path, crypt);
  const run = ack(await gm.send({ type: 'startScene', id: crypt })).id!;
  expect(sceneIn(path, home)).toEqual(fight);
  const back = () => way === 'undo' ? undo(gm) : finish(gm, { start: false });
  expect(ack(await back()).kept).toBeUndefined();
  for (const client of [gm, player, tv]) expect(client.view).toMatchObject({ locationId: home, turn: mira });
  expect([sceneIn(path, home), sceneIn(path, crypt), sceneIn(path, run)]).toEqual([fight, draft, undefined]);
  // It can be taken back as well: the heroes choose their places again.
  ack(await undo(gm));
  expect(player.view).toMatchObject({ locationId: run, muster: { heroes: [{ state: 'place' }, { state: 'place' }] } });
  ack(await place(player, mira, at(3, 5)));
});

it('после чужого хода не отменяет начало, а говорит почему', async () => {
  const { gm, player, tv, path, mira, run } = await started();
  ack(await place(player, mira, at(3, 5)));
  const before = saved(path);
  expect(await undo(gm, 'startScene')).toEqual({ type: 'reject', reason: 'stale', kept: ['Сцену «Склеп» уже используют'] });
  expect(saved(path)).toEqual(before);
  for (const client of [gm, player, tv]) expect(client.view.locationId).toBe(run);
});

it('до начала боя не выдаёт ни мобов, ни чужих бросков', async () => {
  const table = await prepared();
  const { gm, player, guest, tv, crypt, mira, ivar } = table;
  const out = [player, guest, tv];
  const from = out.map(c => c.traffic.length);
  const run = await dice([17, 18], async () => ack(await gm.send({ type: 'startScene', id: crypt })));
  expect(run).toBe(2);
  ack(await place(player, mira, at(3, 5)));
  ack(await roll(player, mira, 15));
  ack(await place(gm, ivar, at(1, 3)));
  ack(await gm.send({ type: 'surprise', context: gm.view.locationId!, call: gm.view.initiativeCall!.id, ids: [ivar] }));
  expect(gm.view.initiativeCall!.surprised).toEqual([ivar]);
  const wolf = gm.view.tokens.find(t => t.hidden)!, reserve = gm.view.waves![0]!;
  const text = out.map((c, i) => JSON.stringify(c.traffic.slice(from[i]).filter(m => m.type !== 'image'))).join('\n');
  for (const secret of [wolf.id, wolf.name, reserve.id, reserve.tokens[0]!.id, 'Гоблин 3', crypt]) expect(text, secret).not.toContain(secret);
  for (const field of ['waves', 'entry', 'scores', 'waiting', 'surprised', 'dex', 'template', 'sceneStatus', 'prep', 'origin', 'from']) {
    expect(text, field).not.toContain('"' + field + '"');
  }
  expect(Object.keys(player.view.initiativeCall!.entries)).toEqual([mira]);
  expect(guest.view.initiativeCall).toMatchObject({ revision: 0, entries: {} });
  expect(tv.view.initiativeCall).toBeUndefined();
  expect(tv.view.muster!.heroes).toEqual([
    { id: mira, name: 'Мира', color: colors[0], portrait: null, state: 'ready', total: 15 },
    { id: ivar, name: 'Ивар', color: colors[1], portrait: null, state: 'roll' },
  ]);
  expect(player.view.muster!.heroes).toEqual(tv.view.muster!.heroes);
});

it('помнит застигнутых врасплох списком, и в расстановке, и в обычном сборе', async () => {
  const { gm, player, home, mira, ivar } = await started();
  const mark = (ids: string[], by = gm, call = gm.view.initiativeCall!.id) =>
    by.send({ type: 'surprise', context: gm.view.locationId!, call, ids });
  const goblin = gm.view.tokens.find(t => t.name === 'Гоблин 1')!.id;
  expect(await mark([mira], player)).toEqual(reject('access'));
  expect(await mark([mira], gm, randomUUID())).toEqual(reject('stale'));
  expect(await mark([mira, randomUUID()])).toEqual(reject('stale'));
  ack(await mark([mira, goblin]));
  ack(await mark([ivar, goblin]));
  expect(gm.view.initiativeCall!.surprised).toEqual([ivar, goblin]);
  ack(await gm.send({ type: 'remove', id: goblin }));
  expect(gm.view.initiativeCall!.surprised).toEqual([ivar]);
  ack(await mark([]));
  expect(gm.view.initiativeCall).not.toHaveProperty('surprised');
  ack(await finish(gm, { start: false }));
  expect(gm.view.locationId).toBe(home);
  expect(await mark([mira], gm, randomUUID())).toEqual(reject('stale'));
  await gather(gm);
  ack(await mark([mira]));
  expect(gm.view.initiativeCall).toMatchObject({ surprised: [mira], waiting: [mira, ivar] });
  ack(await finish(gm, { force: true }));
  expect(gm.view.initiativeCall).toBeUndefined();
});

it('копирует карту UVTT, рельеф, свет и сетку и открывает туман над зоной', async () => {
  const path = database();
  const { app, gm, key, player, code } = await setup(path);
  const mira = ack(await player.send({ type: 'join', code, name: 'Мира', speed: 30, color: colors[0] })).id!;
  const grid = { ...defaultGrid, cellPx: 8 };
  const picture = await sharp({ create: { width: 128, height: 72, channels: 3, background: '#668899' } }).png().toBuffer();
  const file = JSON.stringify({ format: 0.3, image: picture.toString('base64'),
    resolution: { map_origin: at(0, 0), map_size: at(16, 9), pixels_per_grid: 8 }, line_of_sight: [[at(10, 0), at(10, 9)]],
    lights: [{ position: at(2, 1), range: 3, intensity: 1, color: 'FF86AACC' }] });
  const { id: asset } = (await app.inject({ method: 'POST', url: '/api/table/maps/uvtt', payload: Buffer.from(file),
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/octet-stream' } })).json<{ id: string }>();
  const mine = ack(await gm.send({ type: 'createScene', name: 'Шахта', music: null, calibration: { asset, grid, revision: 0 } })).id!;
  const relief = (heights: Record<string, number>, edges: Record<string, 'steep' | 'ledge'>) => gm.send({ type: 'terrain',
    context: gm.view.locationId!, revision: gm.view.terrainRevision!, mapRevision: gm.view.mapRevision!, change: { kind: 'relief', relief: { heights, edges } } });
  ack(await relief({ '5,5': 10 }, { '5,5,E': 'steep' }));
  ack(await gm.send({ type: 'selectScene', id: mine, prep: true }));
  ack(await gm.send(zone(gm, edge)));
  ack(await gm.send({ type: 'fog', context: mine, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!, mask: mask([at(0, 0)]) }));
  const draft = sceneIn(path, mine);
  const run = ack(await gm.send({ type: 'startScene', id: mine })).id!;
  const ground = ({ asset, grid, terrain, lighting }: Scene) => ({ asset, grid, terrain, lighting });
  expect(ground(sceneIn(path, run))).toEqual(ground(draft));
  expect(draft.lighting!.sources).toHaveLength(1);
  expect(sceneIn(path, run)).toMatchObject({ fog: mask([at(0, 0), ...yard]), fogRevision: draft.fogRevision! + 1 });
  expect(player.view).toMatchObject({ fog: mask([at(0, 0), ...yard]), muster: { zone: mask(yard) } });
  ack(await relief({}, { '7,4,E': 'ledge' }));
  expect(sceneIn(path, mine)).toEqual(draft);
  // The GM may use the whole board, but not a ledge under a large figure.
  ack(await gm.send({ type: 'figure', id: mira, revision: 0, figure: { size: 'large', side: 'party', facing: 0 } }));
  expect(await place(gm, mira, at(7, 4))).toEqual(reject('blocked'));
  expect(await place(gm, mira, at(15, 4))).toEqual(reject('fit'));
  ack(await place(gm, mira, at(6, 4)));
  // A zone over the rest of the fog leaves no fog at all.
  ack(await gm.send({ type: 'selectScene', id: mine }));
  ack(await gm.send(zone(gm, [at(0, 0), at(15, 8)])));
  ack(await gm.send({ type: 'showScene', id: run }));
  ack(await finish(gm, { start: false }));
  const whole = ack(await gm.send({ type: 'startScene', id: mine })).id!;
  expect(sceneIn(path, whole)).not.toHaveProperty('fog');
  expect(sceneIn(path, mine).fog).not.toBe(fillFog(defaultGrid, true));
});
