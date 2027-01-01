import { play } from './battle-play.ts';
import { createHash, randomInt, randomUUID } from 'node:crypto';
import { unzipSync } from 'fflate';
import sharp from 'sharp';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import { footprint, type Size } from '@vtt/shared/table/footprint.ts';
import { colors, type Cell, type Command, type Token } from '@vtt/shared/table/protocol.ts';
import { numberWaves } from '@vtt/shared/table/scenes.ts';
import type { TerrainChange, Wall } from '@vtt/shared/table/terrain.ts';
import { currentScene, loadCampaign, type Scene } from '../src/locations.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { arriveWaves } from '../src/waves.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, gather, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<(min: number, max: number) => number>;
afterEach(() => { random.mockReset(); });
/** The next dice of the table. Any further one fails the command. */
function faces(...list: number[]) {
  random.mockReset();
  random.mockImplementation(() => { throw Error('Лишняя кость'); });
  for (const face of list) random.mockReturnValueOnce(face);
}

const at = (x: number, y: number) => ({ x, y });
const refused = (reason: string) => ({ type: 'reject', reason });
const name = 'Серый хищник';
const portrait = 'data:image/jpeg;base64,' + (await sharp({ create: { width: 8, height: 8, channels: 3, background: '#557799' } })
  .jpeg().toBuffer()).toString('base64');
const hash = createHash('sha256').update(portrait).digest('hex');

const waves = (gm: Client) => gm.view.waves ?? [];
const order = (client: Client) => client.view.initiative!.order;
const cells = (gm: Client, ids: string[]) => ids.map(id => at(token(gm, id).x, token(gm, id).y));
const wire = (clients: Client[]) => JSON.stringify(clients.map(c => c.traffic));
const quiet = (clients: Client[]) => clients.map(c => c.traffic.length);
const arrivals = (client: Client) => client.traffic.flatMap(m => m.type === 'view' && m.view.arrival ? [m.view.arrival] : []);
const pass = (gm: Client, by = gm) => by.send({ type: 'advance', id: gm.view.turn!, revision: by.view.initiative!.revision });
async function until(gm: Client, round: number) {
  while (gm.view.initiative!.round < round) ack(await pass(gm));
}
const undo = (gm: Client, cause: string) => gm.send({ type: 'undo', id: gm.view.log!.findLast(e => e.cause === cause)!.id });
/** Подкрепления всегда называют свою сцену. */
const stage = (gm: Client, cmd: Command) => gm.send({ ...cmd, context: gm.view.locationId });
const create = async (gm: Client, round: number | null) => ack(await stage(gm, { type: 'wave', wave: null, round })).id!;
const terrain = (gm: Client, change: TerrainChange) => gm.send({ type: 'terrain', change, context: gm.view.locationId,
  revision: gm.view.terrainRevision!, mapRevision: gm.view.mapRevision! });
const add = async (gm: Client, kind: string, cell: Cell, more: Partial<Extract<Command, { type: 'add' }>> = {}) => ack(await gm.send({
  ...monsterDetails(kind)!.mob, type: 'add', hidden: false, at: cell, ...more })).id!;

/** Герой 15 и гоблин 8, ходит герой. Два волка ждут своего раунда. */
async function ambush({ hidden = false, round = 3, ...options }: Parameters<typeof battle>[0] & { hidden?: boolean; round?: number | null } = {}) {
  const game = await battle(options);
  const { gm, hero, foe, friend } = game;
  ack(await gm.send({ type: 'remove', id: friend }));
  await game.turn(hero);
  ack(await gm.send({ type: 'initiative', revision: gm.view.initiative!.revision, order: [hero, foe], scores: { [hero]: 15, [foe]: 8 } }));
  const wave = await create(gm, round);
  await add(gm, 'wolf', at(10, 4), { name, wave, count: 2, hidden, portrait });
  const pack = waves(gm)[0]!.tokens.map(t => t.id) as [string, string];
  return { ...game, wave, pack, seats: [game.player, game.tv] };
}

// PHB RU, с. 189: один бросок на группу. 8.9: счёт выше текущего ходит со следующего раунда.
it.each([
  { face: 16, why: 'выше героя: ходят только в четвёртом', line: ['волк', 'волк', 'герой', 'гоблин'], next: ['гоблин', 'волк', 'волк', 'герой'] },
  { face: 9, why: 'между героем и гоблином: ходят сразу', line: ['герой', 'волк', 'волк', 'гоблин'], next: ['волк', 'волк', 'гоблин', 'герой'] },
])('волна приходит в начале своего раунда и бросает одну кость, $why', async ({ face, line, next }) => {
  const { gm, hero, foe, wave, pack, seats } = await ambush();
  const called = (ids: string[]) => ids.map(id => id === hero ? 'герой' : id === foe ? 'гоблин' : pack.includes(id) ? 'волк' : id);
  for (const round of [1, 2]) {
    await until(gm, round);
    expect(waves(gm)).toMatchObject([{ id: wave, round: 3, tokens: [{ name: name + ' 1' }, { name: name + ' 2' }] }]);
    for (const client of [gm, ...seats]) expect(order(client)).toEqual([hero, foe]);
    for (const { view } of seats) expect(view).not.toHaveProperty('waves');
    expect(gm.view.preview).not.toHaveProperty('waves');
  }
  const health = [hero, foe].map(id => token(gm, id).health);
  faces(face);
  await until(gm, 3);
  expect(random.mock.calls).toEqual([[1, 21]]);
  expect(gm.view).toMatchObject({ turn: hero, initiative: { round: 3, scores: { [hero]: 15, [foe]: 8, [pack[0]]: face + 2, [pack[1]]: face + 2 } } });
  expect(called(order(gm))).toEqual(line);
  expect(order(gm).filter(id => pack.includes(id))).toEqual(pack);
  for (const client of seats) expect(client.view).toMatchObject({ turn: hero, initiative: { order: order(gm), round: 3 } });
  expect(gm.view.waves).toBeUndefined();
  expect([hero, foe].map(id => token(gm, id).health)).toEqual(health);
  const turns: string[] = [];
  for (let i = 0; i < next.length; i++) { ack(await pass(gm)); turns.push(gm.view.turn!); }
  expect(called(turns)).toEqual(next);
});

it('до прихода о волне знает только ГМ, а подкрепление объявляют на ТВ один раз', async () => {
  const { app, gm, tv, player, wave, pack, seats } = await ambush();
  const before = quiet(seats);
  ack(await stage(gm, { type: 'wave', wave, round: 777 }));
  const late = await create(gm, 555);
  const shade = await add(gm, 'ogre', at(6, 6), { name: 'Каменный великан', wave: late, portrait });
  ack(await stage(gm, { type: 'assignWave', ids: [shade], wave }));
  ack(await stage(gm, { type: 'wave', wave: late, round: null, remove: true }));
  ack(await gm.send({ type: 'remove', id: shade }));
  ack(await stage(gm, { type: 'wave', wave, round: 3 }));
  const home = gm.view.locationId!;
  // The button in a scene nobody else is looking at.
  ack(await gm.send({ type: 'createScene', name: 'Склеп', music: null }));
  const other = await create(gm, null);
  const guard = await add(gm, 'wolf', at(9, 2), { name: 'Страж склепа', wave: other });
  ack(await stage(gm, { type: 'callWave', wave: other }));
  expect(token(gm, guard)).toMatchObject(at(9, 2));
  expect(gm.view.initiative).toBeUndefined();
  ack(await gm.send({ type: 'selectScene', id: home }));
  expect(quiet(seats)).toEqual(before);
  // Nobody but the GM gives such orders, and the refusal tells nothing about the wave.
  for (const cmd of [{ type: 'wave', wave, round: 2 }, { type: 'assignWave', ids: pack, wave: null }, { type: 'callWave', wave },
    { type: 'callWave', wave: randomUUID() }, { type: 'remove', id: pack[0] }] satisfies Command[]) {
    for (const client of seats) expect(await client.send({ ...cmd, context: home })).toEqual(refused('access'));
  }
  expect(await gm.send({ type: 'callWave', wave, context: randomUUID() })).toEqual(refused('sceneChanged'));

  await until(gm, 2);
  ack(await pass(gm));
  const hush = wire(seats);
  for (const secret of [wave, late, other, guard, shade, ...pack, name, 'Каменный великан', 'Страж склепа', hash, portrait,
    '"waves"', '"arrival"', '"round":555', '"round":777']) expect(hush, secret).not.toContain(secret);

  faces(16);
  ack(await pass(gm));
  random.mockReset();
  expect(gm.view.initiative!.round).toBe(3);
  expect(arrivals(tv)).toEqual([{ id: expect.any(String), tokens: pack, expiresAt: expect.any(Number) }]);
  expect(gm.view.preview!.arrival).toEqual(tv.view.arrival);
  for (const id of pack) for (const client of seats) expect(token(client, id)).toMatchObject({ portrait: hash });
  const second = await connect(app);
  ack(await second.send({ type: 'login', key: gm.view.displayKey! }));
  ack(await pass(gm));
  expect(token(second, pack[0])).toBeDefined();
  expect(new Set(arrivals(tv).map(a => a.id)).size).toBe(1);
  for (const client of [second, player]) expect(arrivals(client)).toEqual([]);
});

it('скрытый моб приходит скрытым и ничем себя не выдаёт', async () => {
  const { gm, hero, foe, pack, seats } = await ambush({ hidden: true });
  await until(gm, 2);
  ack(await pass(gm));
  faces(9);
  ack(await pass(gm));
  expect(order(gm)).toEqual([hero, ...pack, foe]);
  const revision = gm.view.initiative!.revision;
  ack(await pass(gm));
  expect(gm.view.turn).toBe(pack[0]);
  expect(gm.view.initiative!.revision).toBe(revision + 1);
  for (const { view } of seats) expect(view).toMatchObject({ turn: null, masterTurn: true, initiative: { order: [hero, foe], round: 3 } });
  for (const secret of [...pack, name, hash, '"arrival"']) expect(wire(seats)).not.toContain(secret);
});

const piece = (kind: Token['kind'], cell: Cell, size: Size = 'medium', more: Partial<Token> = {}): Token => ({
  id: randomUUID(), kind, ...cell, name: kind, color: colors[0], portrait: null, movement: { speed: 30, spent: 0 },
  figure: { size, side: kind === 'hero' ? 'party' : 'enemy', facing: 0 }, ...more,
});
const mob = (cell: Cell, size?: Size, more?: Partial<Token>) => piece('mob', cell, size, more);
/** Раунд 2, ходит герой в дальнем углу, волна уже должна прийти. */
function due(tokens: Token[], pack: Token[], terrain?: Scene['terrain']) {
  const campaign = loadCampaign(), scene = currentScene(campaign);
  const hero = piece('hero', at(15, 8));
  Object.assign(scene, { terrain, tokens: [hero, ...tokens], turn: hero.id, waves: [{ id: randomUUID(), round: 2, tokens: pack }],
    initiative: { round: 2, order: [hero, ...tokens].map(t => t.id), scores: {} } });
  return { scene, came: arriveWaves(campaign, scene) };
}
const corridor = (...side: Partial<Wall>[]): Scene['terrain'] => ({ walls: [
  { kind: 'wall', from: at(5, 0), to: at(5, 9) },
  ...side.map(w => ({ kind: 'wall', from: at(6, 0), to: at(6, 9), ...w }) as Wall),
] });
const cork = [at(5, 5), at(5, 4), at(5, 6)].map(cell => mob(cell));
type Place = { why: string; size?: Size; from?: Cell; tokens?: Token[]; terrain?: Scene['terrain']; expected: Cell };
// PHB RU, с. 191–192, и решение владельца: «Подкрепление на тело не ставится».
it.each<Place>([
  { why: 'своя клетка свободна', expected: at(5, 5) },
  { why: 'своя клетка занята: соседняя по прямой', tokens: [mob(at(5, 5))], expected: at(6, 5) },
  { why: 'Крохотный четвёртый в клетке', size: 'tiny', tokens: [1, 2, 3].map(n => mob(at(5, 5), 'tiny', { hidden: n > 1 })), expected: at(5, 5) },
  { why: 'Крохотный пятый в клетке, считая скрытых', size: 'tiny', tokens: [1, 2, 3, 4].map(n => mob(at(5, 5), 'tiny', { hidden: n > 2 })), expected: at(6, 5) },
  { why: 'тело Крохотного закрывает клетку и для Крохотного', size: 'tiny', tokens: [mob(at(5, 5), 'tiny', { defeated: true })], expected: at(6, 5) },
  { why: 'запретная клетка', terrain: { walls: [], relief: { heights: {}, edges: {}, excluded: { '5,5': true, '6,5': true } } }, expected: at(5, 6) },
  { why: 'Большой не встаёт поперёк обрыва', size: 'large', terrain: { walls: [], relief: { heights: {}, edges: { '5,5,E': 'cliff' } } }, expected: at(6, 5) },
  { why: 'Большой остаётся целиком на поле', size: 'large', from: at(14, 7), expected: at(13, 7) },
  { why: 'не проходит сквозь стену', tokens: cork, terrain: corridor({}), expected: at(5, 7) },
  { why: 'не проходит сквозь окно', tokens: cork, terrain: corridor({ kind: 'window', closed: false }), expected: at(5, 7) },
  { why: 'не проходит сквозь закрытую дверь', tokens: cork, terrain: corridor({ kind: 'door', closed: true }), expected: at(5, 7) },
  { why: 'проходит в открытую дверь', tokens: cork, terrain: corridor({ kind: 'door', closed: false }), expected: at(6, 5) },
])('место в поле: $why', ({ size, from = at(5, 5), tokens = [], terrain, expected }) => {
  const guest = mob(from, size);
  const { scene, came } = due(tokens, [guest], terrain);
  expect(came).toEqual([guest.id]);
  expect(scene.tokens.at(-1)).toMatchObject({ id: guest.id, ...expected });
  expect(scene).not.toHaveProperty('waves');
});

it('сначала ставит крупных, а в списке и очереди держит порядок волны', () => {
  const small = mob(at(5, 5), 'medium', { name: 'Волк' }), large = mob(at(5, 5), 'large', { name: 'Огр' });
  const { scene, came } = due([], [small, large]);
  expect(came).toEqual([small.id, large.id]);
  expect(scene.tokens.slice(1)).toMatchObject([{ id: small.id, ...at(4, 5) }, { id: large.id, ...at(5, 5) }]);
});

it('не встаёт ни на тело, ни на героя, даже скрытым', async () => {
  const { gm, hero, foe, wave, pack, put } = await ambush({ hidden: true });
  const [a, b] = waves(gm)[0]!.tokens.map(t => at(t.x, t.y)) as [Cell, Cell];
  await put(foe, a.x, a.y);
  await put(hero, b.x, b.y);
  ack(await gm.send({ type: 'defeat', id: foe, defeated: true }));
  ack(await stage(gm, { type: 'callWave', wave }));
  const places = cells(gm, pack);
  // One straight step aside each.
  expect(places.map(({ x, y }, i) => (x - [a, b][i]!.x) ** 2 + (y - [a, b][i]!.y) ** 2)).toEqual([1, 1]);
  expect(new Set([...places, ...cells(gm, [hero, foe])].map(p => p.x + ',' + p.y)).size).toBe(4);
  expect(gm.view.turn).toBe(hero);
});

it('огр встаёт по эту сторону закрытой двери и выходит за открытую', async () => {
  const { gm, hero, foe, friend, put } = await battle();
  await put(hero, 15, 0);
  await put(foe, 15, 2);
  await put(friend, 15, 4);
  const wave = await create(gm, null);
  const ogre = await add(gm, 'ogre', at(0, 3), { wave });
  ack(await terrain(gm, { kind: 'draw', material: 'wall', points: [at(2, 0), at(2, 9)] }));
  ack(await terrain(gm, { kind: 'draw', material: 'door', closed: true, points: [at(2, 3), at(2, 5)] }));
  for (const cell of [at(1, 4), at(0, 2), at(0, 6)]) await add(gm, 'goblin', cell);
  ack(await stage(gm, { type: 'callWave', wave }));
  expect(cells(gm, [ogre])).toEqual([at(0, 0)]);
  ack(await undo(gm, 'callWave'));
  expect(waves(gm)).toMatchObject([{ id: wave, round: null, tokens: [{ id: ogre, ...at(0, 3) }] }]);
  ack(await terrain(gm, { kind: 'edit', index: gm.view.terrain!.walls.findIndex(w => w.kind === 'door'), material: 'door', closed: false }));
  ack(await stage(gm, { type: 'callWave', wave }));
  expect(cells(gm, [ogre])).toEqual([at(2, 3)]);
});

it('номер волны остаётся за ней до прихода, возвращается при отмене и не достаётся новой', async () => {
  const { app, gm, key, wave, seats } = await ambush({ round: null });
  const empty = await create(gm, null), third = await create(gm, null);
  await add(gm, 'ogre', at(6, 1), { wave: third });
  const numbers = () => waves(gm).map(w => [w.id, w.number]);
  const home = gm.view.locationId!, all = [[wave, 1], [empty, 2], [third, 3]];
  expect(numbers()).toEqual(all);
  // An empty one brings nobody, and the journal says nothing of it.
  const said = gm.view.log!.length;
  expect(await stage(gm, { type: 'callWave', wave: empty })).toEqual(refused('stale'));
  expect(gm.view.log).toHaveLength(said);
  ack(await stage(gm, { type: 'callWave', wave }));
  expect(numbers()).toEqual(all.slice(1));
  ack(await stage(gm, { type: 'callWave', wave: third }));
  const late = await create(gm, null);
  expect(numbers()).toEqual([[empty, 2], [late, 4]]);
  // Undone in the order of the arrivals: each comes back to its own place.
  ack(await undo(gm, 'callWave'));
  ack(await gm.send({ type: 'undo', id: gm.view.log!.find(e => e.cause === 'callWave')!.id }));
  expect(numbers()).toEqual([...all, [late, 4]]);
  ack(await stage(gm, { type: 'wave', wave: empty, round: null, remove: true }));
  ack(await gm.send({ type: 'copyScene', id: home }));
  expect(waves(gm).map(w => w.number)).toEqual([1, 3, 4]);
  const boards = await app.inject({ url: '/api/table/scenes', headers: { authorization: 'Bearer ' + key } });
  expect(boards.json<{ id: string; waves?: object[] }[]>().find(b => b.id === home)!.waves).toEqual([{ id: wave, number: 1 }, { id: third, number: 3 }, { id: late, number: 4 }]);
  expect(wire(seats)).not.toContain('waveTop');
});

it('у волн из прежнего архива номера по порядку, а совпавший номер достаётся первой', () => {
  for (const [from, top, to] of [[[undefined, undefined], 0, [1, 2]], [[2, 2, 5], 0, [2, 6, 5]], [[undefined], 3, [4]]] as const) {
    const rows = from.map((number, i) => ({ id: String(i), number }));
    numberWaves(rows, top);
    expect(rows.map(w => w.number)).toEqual(to);
  }
});

it('кому не нашлось места, ждёт кнопки', async () => {
  const { gm, tv, hero, foe, wave, pack, seats } = await ambush();
  ack(await stage(gm, { type: 'wave', wave, round: null, remove: true }));
  const closed = await create(gm, 2);
  const [first, second] = [await add(gm, 'wolf', at(0, 0), { name: 'Узник 1', wave: closed }), await add(gm, 'wolf', at(1, 1), { name: 'Узник 2', wave: closed })];
  ack(await terrain(gm, { kind: 'draw', material: 'wall', points: [at(2, 0), at(2, 2), at(0, 2)] }));
  for (const cell of [at(1, 0), at(0, 1), at(1, 1)]) await add(gm, 'goblin', cell, { hidden: true });
  faces(12);
  await until(gm, 2);
  expect(cells(gm, [first])).toEqual([at(0, 0)]);
  expect(waves(gm)).toMatchObject([{ id: closed, round: null, tokens: [{ id: second, ...at(1, 1) }] }]);
  expect(order(gm).slice(0, 3)).toEqual([hero, first, foe]);
  // Nobody sees into a closed room, so nobody hears of him.
  expect(arrivals(tv)).toEqual([]);
  expect(wire(seats)).not.toContain(first);
  // The room is full: the button leaves everything as it was. Nobody rolls for those who wait.
  ack(await stage(gm, { type: 'callWave', wave: closed }));
  expect(waves(gm)).toMatchObject([{ id: closed, round: null, tokens: [{ id: second }] }]);
  ack(await gm.send({ type: 'remove', id: first }));
  faces(12);
  ack(await stage(gm, { type: 'callWave', wave: closed }));
  expect(cells(gm, [second])).toEqual([at(0, 0)]);
  expect(gm.view.waves).toBeUndefined();
  expect(gm.view.tokens.some(t => pack.includes(t.id))).toBe(false);
});

it('отмена хода игрока уводит волну обратно, отмена отмены возвращает её без двойников и новых костей', async () => {
  const { gm, player, hero, foe, pack, turn } = await ambush();
  await turn(foe);
  ack(await gm.send({ type: 'initiative', revision: gm.view.initiative!.revision, order: [foe, hero], scores: { [foe]: 20, [hero]: 15 } }));
  await until(gm, 2);
  ack(await pass(gm));
  const waiting = structuredClone(waves(gm));
  expect(gm.view).toMatchObject({ turn: hero, initiative: { round: 2 } });
  faces(9);
  ack(await pass(gm, player));
  const entry = gm.view.log!.at(-1)!;
  expect(entry).toMatchObject({ cause: 'advance', by: hero });
  expect(gm.view).toMatchObject({ turn: foe, initiative: { round: 3, order: [foe, hero, ...pack] } });
  const places = cells(gm, pack);
  expect(ack(await gm.send({ type: 'undo', id: entry.id })).kept).toBeUndefined();
  expect(gm.view.tokens.map(t => t.id)).toEqual([hero, foe]);
  expect(waves(gm)).toEqual(waiting);
  expect(gm.view).toMatchObject({ turn: hero, initiative: { round: 2, order: [foe, hero] } });
  ack(await undo(gm, 'undo'));
  expect(gm.view).toMatchObject({ turn: foe, initiative: { round: 3, order: [foe, hero, ...pack], scores: { [pack[0]]: 11, [pack[1]]: 11 } } });
  expect(gm.view.tokens.filter(t => t.kind === 'mob').map(t => t.id).sort()).toEqual([foe, ...pack].sort());
  expect([cells(gm, pack), gm.view.waves]).toEqual([places, undefined]);
  ack(await pass(gm));
  expect(gm.view.tokens).toHaveLength(4);
  expect(gm.view.waves).toBeUndefined();
});

it('уводит моба с поля в волну посреди боя и возвращает только на свободное место', async () => {
  const { gm, player, hero, foe, wave, pack, seats, put } = await ambush();
  const assign = (ids: string[], to: string | null) => stage(gm, { type: 'assignWave', ids, wave: to });
  expect(await assign([hero], wave)).toEqual(refused('access'));
  expect(await assign([foe, hero], wave)).toEqual(refused('access'));
  expect(await assign([foe, randomUUID()], wave)).toEqual(refused('stale'));
  expect(await assign([foe], randomUUID())).toEqual(refused('stale'));
  expect(await assign([foe], null)).toEqual(refused('stale'));
  expect(await assign([pack[0]], wave)).toEqual(refused('stale'));
  const goblin = token(gm, foe);
  ack(await assign([foe], wave));
  expect(order(gm)).toEqual([hero]);
  expect(gm.view).toMatchObject({ turn: hero, waves: [{ id: wave, tokens: [{}, {}, goblin] }] });
  for (const client of [gm, ...seats]) expect(token(client, foe)).toBeUndefined();
  expect(order(player)).toEqual([hero]);

  await put(hero, goblin.x, goblin.y);
  const before = structuredClone(gm.view), sent = quiet(seats);
  expect(await assign([foe], null)).toEqual(refused('occupied'));
  // A free cell of one doesn't help the other: nobody moves.
  expect(await assign([pack[0], foe], null)).toEqual(refused('occupied'));
  expect(gm.view).toEqual(before);
  expect(quiet(seats)).toEqual(sent);
  await put(hero, 2, 4);
  const spare = await create(gm, null);
  ack(await assign([pack[0], foe], spare));
  expect(waves(gm).map(w => w.tokens.map(t => t.id))).toEqual([[pack[1]], [pack[0], foe]]);
  ack(await assign([foe], null));
  expect(token(gm, foe)).toMatchObject({ x: goblin.x, y: goblin.y, health: goblin.health });
  expect(order(gm)).toEqual([hero, foe]);
  ack(await pass(gm));
  expect(await assign([foe], wave)).toEqual(refused('access'));
});

it('в новой волне моб стоит на свободной клетке, а свою бережёт, пока она не занята', async () => {
  const { gm, pack } = await ambush(), next = await create(gm, null), { x, y } = waves(gm)[0]!.tokens[0]!;
  const ogre = await add(gm, 'ogre', at(x, y), { wave: next }), there = () => waves(gm).find(w => w.id === next)!.tokens;
  ack(await stage(gm, { type: 'assignWave', ids: [...pack], wave: next }));
  const all = there().flatMap(t => footprint(t).map(({ x, y }) => x + ',' + y));
  expect([there().length, new Set(all).size]).toEqual([3, all.length]);
  expect(there().find(t => t.id === ogre)).toMatchObject({ x, y });
  // Nobody stands there: the place the GM has chosen stays.
  const empty = await create(gm, null), was = there().find(t => t.id === pack[1])!;
  ack(await stage(gm, { type: 'assignWave', ids: [pack[1]], wave: empty }));
  expect(waves(gm).find(w => w.id === empty)!.tokens).toMatchObject([{ id: pack[1], x: was.x, y: was.y }]);
});

// PHB RU, с. 203, 290: без источника нет ни его концентрации, ни страха перед ним.
it('моб, ушедший в волну, уносит концентрацию и страх перед собой, а своё наложение сохраняет', async () => {
  const { app, gm, key, hero, foe, wave } = await ambush();
  const impose = (targets: string[], what: object, more: object = {}) =>
    gm.send({ type: 'effect', change: { kind: 'add', targets, what, ...more } } as Command).then(ack);
  const names = (t?: Token) => t?.effects?.map(e => e.key).sort();
  await impose([foe], { condition: 'poisoned' });
  await impose([hero, foe], { known: 'bless' }, { from: foe, concentration: true });
  await impose([hero], { condition: 'frightened' }, { from: foe });
  expect(names(token(gm, hero))).toEqual(['bless', 'frightened']);
  expect(names(token(gm, foe))).toEqual(['bless', 'concentration', 'poisoned']);
  ack(await stage(gm, { type: 'assignWave', ids: [foe], wave }));
  expect(token(gm, hero).effects).toBeUndefined();
  expect(names(waves(gm)[0]!.tokens.find(t => t.id === foe))).toEqual(['poisoned']);

  // Такая кампания проходит проверку ZIP.
  const call = (suffix: string, payload: object | Buffer) => app.inject({ method: 'POST', url: '/api/table/campaigns' + suffix, payload,
    headers: { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version),
      'content-type': Buffer.isBuffer(payload) ? 'application/zip' : 'application/json' } });
  const file = await call('/export', { kind: 'export' });
  expect((await call('/import', file.rawPayload)).statusCode).toBe(204);

  ack(await stage(gm, { type: 'assignWave', ids: [foe], wave: null }));
  expect(names(token(gm, foe))).toEqual(['poisoned']);
});

it('правит моба волны, и он приходит уже таким', async () => {
  const { gm, wave, pack: [wolf, other] } = await ambush();
  const waiting = () => waves(gm)[0]!.tokens.find(t => t.id === wolf)!;
  const { x, y } = waiting();
  ack(await gm.send({ type: 'edit', id: wolf, name: 'Вожак', color: colors[2], speed: 50 }));
  ack(await gm.send({ type: 'move', id: wolf, turn: gm.view.turn, from: at(x, y), at: at(12, 6) }));
  const figure = { size: 'large', side: 'enemy', facing: 90 } as const;
  ack(await gm.send({ type: 'figure', id: wolf, revision: waiting().figureRevision ?? 0, figure }));
  ack(await gm.send({ type: 'hide', id: wolf, hidden: true }));
  ack(await gm.send({ type: 'remove', id: other }));
  for (const cmd of [{ type: 'defeat', id: wolf, defeated: true }, { type: 'turn', id: wolf }] satisfies Command[]) {
    expect(await gm.send(cmd)).toEqual(refused('access'));
  }
  const changed = { ...at(12, 6), name: 'Вожак', hidden: true, figure, movement: { speed: 50 } };
  expect(waves(gm)).toMatchObject([{ id: wave, round: 3, tokens: [changed] }]);
  await until(gm, 3);
  expect(token(gm, wolf)).toMatchObject(changed);
  expect(token(gm, other)).toBeUndefined();
});

it('переживает перезапуск и ZIP перед своим раундом', async () => {
  const path = database();
  const first = await ambush({ path });
  const { pack, hero, foe, wave } = first;
  await until(first.gm, 2);
  ack(await pass(first.gm));
  const waiting = structuredClone(waves(first.gm));
  await first.app.close();

  const { app, gm, key } = await setup(path);
  expect(waves(gm)).toEqual(waiting);
  const call = (payload: object | Buffer, suffix = '') => app.inject({ method: 'POST', url: '/api/table/campaigns' + suffix, payload, headers: {
    authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version),
    'content-type': Buffer.isBuffer(payload) ? 'application/zip' : 'application/json' } });
  const zip = (await call({}, '/export')).rawPayload;
  expect(Object.keys(unzipSync(zip))).toContain('images/' + hash + '.jpg');
  expect((await call(zip, '/import')).statusCode).toBe(204);
  async function arrive() {
    expect(waves(gm)).toMatchObject([{ id: wave, round: 3, tokens: pack.map(id => ({ id, portrait: hash })) }]);
    faces(9);
    ack(await pass(gm));
    random.mockReset();
    expect(gm.view).toMatchObject({ turn: hero, initiative: { round: 3, order: [hero, ...pack, foe] } });
    expect(gm.view.waves).toBeUndefined();
    return cells(gm, pack);
  }
  const places = await arrive();
  expect((await call({ kind: 'select', id: gm.view.campaigns![1]!.id })).statusCode).toBe(204);
  expect(await arrive()).toEqual(places);
});

it('копия сцены ведёт свою волну', async () => {
  const { gm, wave, pack } = await ambush();
  const home = gm.view.locationId!, waiting = structuredClone(waves(gm));
  ack(await gm.send({ type: 'copyScene', id: home }));
  const [copy] = waves(gm);
  expect(copy).toMatchObject({ round: 3, tokens: waiting[0]!.tokens.map(({ name, x, y }) => ({ name, x, y })) });
  expect([copy!.id, ...copy!.tokens.map(t => t.id)].filter(id => [wave, ...pack].includes(id))).toEqual([]);
  expect(await stage(gm, { type: 'callWave', wave })).toEqual(refused('stale'));
  ack(await stage(gm, { type: 'wave', wave: copy!.id, round: 7 }));
  ack(await gm.send({ type: 'remove', id: copy!.tokens[0]!.id }));
  ack(await stage(gm, { type: 'callWave', wave: copy!.id }));
  expect(token(gm, copy!.tokens[1]!.id)).toBeDefined();
  ack(await gm.send({ type: 'selectScene', id: home }));
  expect(waves(gm)).toEqual(waiting);
});

it('по кнопке приходит без боя и во время сбора инициативы', async () => {
  const { gm, tv, hero, foe, wave, pack, turn } = await ambush({ round: null });
  await turn(null);
  const context = gm.view.locationId!;
  faces();
  ack(await stage(gm, { type: 'callWave', wave }));
  expect([gm.view.turn, gm.view.initiative]).toEqual([null, undefined]);
  expect(arrivals(tv)).toMatchObject([{ tokens: pack }]);
  expect(await stage(gm, { type: 'callWave', wave })).toEqual(refused('stale'));
  ack(await undo(gm, 'callWave'));
  expect(waves(gm)).toMatchObject([{ id: wave, round: null }]);

  // Враг на карте бросил сразу, волна бросает, когда пришла.
  faces(4);
  await gather(gm);
  faces(16);
  ack(await stage(gm, { type: 'callWave', wave }));
  const call = gm.view.initiativeCall!;
  expect(Object.keys(call.entries).sort()).toEqual([...pack, foe].sort());
  for (const id of pack) expect(call.entries[id]).toMatchObject({ faces: [16], total: 18 });
  expect(tv.view.initiativeCall).toBeUndefined();
  // Героя бросает стол: игрок не успел.
  faces(5);
  ack(await gm.send({ type: 'finishInitiative', context, call: call.id, revision: call.revision, start: true, force: true }));
  expect(gm.view).toMatchObject({ turn: pack[0], initiative: { order: [...pack, hero, foe], round: 1 } });
});

it('пока стол ждёт ответа, волна не приходит', async () => {
  const ward = { id: 'ward', max: 1, used: 0, reset: 'long' as const, unlimited: false };
  const shield = { ...profile.spells[0]!, id: 'shield', level: 1, economy: 'reaction' as const, save: null, resourceId: 'ward', fixedSlot: 1 };
  const { gm, hero, foe, wave, pack, strike, answer } = await ambush({ more: { resources: [...profile.resources, ward], spells: [...profile.spells, shield] } });
  await until(gm, 2);
  ack(await pass(gm));
  expect(gm.view.turn).toBe(foe);
  faces(16);
  ack(await strike());
  expect(gm.view.prompts).toHaveLength(1);
  expect(await stage(gm, { type: 'callWave', wave })).toEqual(refused('pending'));
  ack(await stage(gm, { type: 'wave', wave, round: 2 }));
  expect(waves(gm)).toMatchObject([{ round: 2, tokens: [{}, {}] }]);
  faces(3, 9);
  ack(await answer('pass'));
  expect(gm.view.prompts).toBeUndefined();
  expect(gm.view).toMatchObject({ turn: foe, initiative: { round: 2, order: [hero, ...pack, foe] } });
  expect(gm.view.waves).toBeUndefined();
});

it('участник действия, которое ждёт ответа, с поля в волну не уходит', async () => {
  const fireball = { ...profile.spells[0]!, id: 'fireball', level: 3 };
  const { gm, player, hero, foe, wave } = await ambush({ more: { spells: [fireball], slots: { max: [4, 0, 1, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) } } });
  const other = await add(gm, 'goblin', at(13, 1));
  ack(await player.send({ type: 'habit', id: hero, dice: 'hand' }));
  faces(5);
  ack(await play(player, hero, 'fireball', { point: { x: 4, y: 5 }, slot: 3 }));
  expect(gm.view.prompts).toMatchObject([{ to: hero }]);
  expect(await stage(gm, { type: 'assignWave', ids: [foe], wave })).toEqual(refused('answer'));
  ack(await stage(gm, { type: 'assignWave', ids: [other], wave }));
  expect(gm.view.prompts).toMatchObject([{ to: hero }]);
  expect(waves(gm)[0]!.tokens).toHaveLength(3);
});
it('держит не больше 32 волн и убирает поле вместе с последней', async () => {
  const { gm } = await setup();
  const ids: string[] = [];
  for (let i = 0; i < 32; i++) ids.push(await create(gm, i % 2 ? null : i + 2));
  expect(waves(gm).map(w => w.id)).toEqual(ids);
  expect(await stage(gm, { type: 'wave', wave: null, round: null })).toEqual(refused('full'));
  expect(await stage(gm, { type: 'wave', wave: randomUUID(), round: 5 })).toEqual(refused('stale'));
  const wolf = await add(gm, 'wolf', at(3, 3), { wave: ids[0]! });
  for (const wave of ids) ack(await stage(gm, { type: 'wave', wave, round: null, remove: true }));
  expect(gm.view.waves).toBeUndefined();
  expect(token(gm, wolf)).toBeUndefined();
  expect(await stage(gm, { type: 'wave', wave: ids[0]!, round: null, remove: true })).toEqual(refused('stale'));
  // Made in the middle of a fight, it waits to be filled and comes as soon as somebody is in it.
  ack(await gm.send({ type: 'turn', id: gm.view.tokens[0]!.id }));
  await until(gm, 3);
  const late = await create(gm, 2);
  expect(waves(gm)).toMatchObject([{ id: late, round: 2, tokens: [] }]);
  const pack = await add(gm, 'wolf', at(3, 3), { wave: late, count: 2 });
  expect(token(gm, pack)).toMatchObject(at(3, 3));
  expect(gm.view.waves).toBeUndefined();
});
