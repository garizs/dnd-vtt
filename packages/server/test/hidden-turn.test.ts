import { play } from './battle-play.ts';
import { randomInt } from 'node:crypto';
import { expect, it, vi, type Mock } from 'vitest';
import type { Campaign } from '../src/locations.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { parseCampaign } from '../src/validate-campaign.ts';
import { battle, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<(min: number, max: number) => number>;

const name = 'Тень';
/** Герой, скрытый моб, гоблин, второй герой. Ходит первый герой. */
async function ambush(path?: string) {
  const game = await battle({ path });
  const { gm, hero, foe, friend, player, guest, tv } = game;
  const lurk = async (called = name, at = { x: 1, y: 4 }) => ack(await gm.send({
    ...monsterDetails('goblin')!.mob, type: 'add', name: called, hidden: true, at })).id!;
  const shade = await lurk();
  await game.turn(hero);
  const seats = [player, guest, tv];
  const reorder = (...order: string[]) => gm.send({ type: 'initiative', revision: gm.view.initiative!.revision, order, scores: {} });
  ack(await reorder(hero, shade, foe, friend));
  return {
    ...game, shade, seats, lurk, reorder,
    pass: (by: Client = gm) => by.send({ type: 'advance', id: gm.view.turn!, revision: by.view.initiative!.revision }),
    stab: (target = hero) => play(gm, shade, /скимитар/i, { targets: [target] }),
  };
}
const wire = (clients: Client[]) => JSON.stringify(clients.map(c => c.traffic));
const undo = (gm: Client) => gm.send({ type: 'undo', id: gm.view.undo!.id });
const unseen = { turn: null, masterTurn: true, initiative: { round: 1 } };

// Р-3. PHB 2014 p. 189: скрытое существо ходит как все.
it('на ходу скрытого ГМ управляет им, а игроки и ТВ знают только, что ходит мастер', async () => {
  const { gm, player, hero, foe, friend, shade, seats, pass } = await ambush();
  ack(await pass(player));
  expect(gm.view).toMatchObject({ turn: shade, initiative: { order: [hero, shade, foe, friend], round: 1 } });
  expect(gm.view).not.toHaveProperty('masterTurn');
  // Предпросмотр у ГМа такой же, как экран ТВ.
  expect(gm.view.preview).toMatchObject(unseen);
  for (const { view } of seats) {
    expect(view).toMatchObject(unseen);
    expect(view.initiative!.order).toEqual([hero, foe, friend]);
  }
  ack(await gm.send({ type: 'move', id: shade, turn: shade, from: { x: 1, y: 4 }, at: { x: 1, y: 3 },
    revision: token(gm, shade).actions?.revision ?? 0, initiativeRevision: gm.view.initiative!.revision }));
  expect(token(gm, shade)).toMatchObject({ x: 1, y: 3, movement: { spent: 5 } });
  ack(await pass());
  for (const { view } of [gm, ...seats]) {
    expect(view).toMatchObject({ turn: foe, initiative: { round: 1 } });
    expect(view.masterTurn).toBeUndefined();
  }
  expect(wire(seats)).not.toContain(shade);
  expect(wire(seats)).not.toContain(name);
  // Ловкость нужна для сортировки только ГМу.
  expect(gm.view.initiative!.dex).toMatchObject({ [hero]: 16, [shade]: 14, [friend]: 10 });
  expect(wire(seats)).not.toContain('"dex":{');
});

it('появление, исчезновение и передача хода между скрытыми не дают телефонам и ТВ ни одного сообщения', async () => {
  const { gm, hero, shade, foe, friend, seats, lurk, pass } = await ambush();
  let before = seats.map(c => c.traffic.length);
  const silent = () => expect(seats.map(c => c.traffic.length)).toEqual(before);
  const second = await lurk('Второй дозорный', { x: 0, y: 4 });
  expect(gm.view.initiative!.order).toEqual([hero, shade, foe, friend, second]);
  silent();
  ack(await gm.send({ type: 'remove', id: second }));
  expect(gm.view.initiative!.order).toEqual([hero, shade, foe, friend]);
  silent();
  ack(await undo(gm));
  expect(gm.view.initiative!.order).toContain(second);
  silent();
  for (const id of [second, shade]) {
    const { initiative } = gm.view;
    ack(await gm.send({ type: 'initiative', revision: initiative!.revision, scores: {},
      order: [id, ...initiative!.order.filter(other => other !== id)] }));
  }
  ack(await gm.send({ type: 'turn', id: shade }));
  expect(gm.view.initiative!.order.slice(0, 2)).toEqual([shade, second]);
  before = seats.map(c => c.traffic.length);
  ack(await pass());
  expect(gm.view.turn).toBe(second);
  silent();
  ack(await undo(gm));
  expect(gm.view.turn).toBe(shade);
  silent();
  for (const secret of [shade, second, name, 'Второй дозорный']) expect(wire(seats)).not.toContain(secret);
});

// PHB 2014 p. 195. Атака выдаёт место скрывшегося, попал он или нет.
it('удар открывает скрытого, а отмена возвращает и хиты, и скрытность', async () => {
  const { gm, player, hero, shade, seats, pass, stab } = await ambush();
  ack(await pass(player));
  random.mockImplementation((min, max) => max === 21 ? 19 : min);
  ack(await stab());
  random.mockReset();
  expect(token(gm, hero).health!.current).toBe(57);
  for (const client of [gm, ...seats]) {
    expect(client.view.outcome).toMatchObject({ actor: shade, results: [{ id: hero, hit: true }] });
    expect(client.view).toMatchObject({ turn: shade, initiative: { round: 1 } });
    expect(client.view.masterTurn).toBeUndefined();
    expect(token(client, shade)).toMatchObject({ name, x: 1, y: 4 });
  }
  expect(token(gm, shade).hidden).toBeFalsy();
  ack(await undo(gm));
  expect(token(gm, hero).health!.current).toBe(60);
  expect(token(gm, shade)).toMatchObject({ hidden: true });
  expect(token(gm, shade).actions?.action).toBeFalsy();
  for (const client of seats) {
    expect(client.view).toMatchObject(unseen);
    expect(token(client, shade)).toBeUndefined();
  }
});

it('промах тоже открывает, а из занятой клетки ударить нельзя', async () => {
  const { gm, player, hero, shade, put, pass, stab } = await ambush();
  // Скрытый слой свой: фигура может стоять под видимым гоблином.
  await put(shade, 3, 4);
  ack(await pass(player));
  expect(await stab()).toMatchObject({ reason: 'occupied' });
  expect(token(gm, shade)).toMatchObject({ hidden: true });
  expect(token(gm, shade).actions?.action).toBeFalsy();
  await put(shade, 1, 4);
  random.mockImplementation(min => min);
  ack(await stab());
  random.mockReset();
  expect(token(gm, hero).health!.current).toBe(60);
  expect(token(gm, shade).hidden).toBeFalsy();
  expect(token(player, shade)).toBeDefined();
});

it('ГМ ставит скрытого первым и передаёт ему ход, у игроков порядок без него', async () => {
  const { gm, hero, foe, friend, shade, seats, reorder, turn } = await ambush();
  ack(await reorder(shade, hero, foe, friend));
  expect(gm.view).toMatchObject({ turn: hero, initiative: { order: [shade, hero, foe, friend] } });
  for (const { view } of seats) expect(view).toMatchObject({ turn: hero, initiative: { order: [hero, foe, friend] } });
  await turn(shade);
  expect(gm.view.turn).toBe(shade);
  for (const { view } of seats) expect(view).toMatchObject(unseen);
  // Повержен в свой ход — ход идёт дальше. Поверженному его не отдать.
  ack(await gm.send({ type: 'defeat', id: shade, defeated: true }));
  for (const { view } of [gm, ...seats]) expect(view).toMatchObject({ turn: hero, initiative: { round: 1 } });
  expect(await gm.send({ type: 'turn', id: shade })).toMatchObject({ reason: 'access' });
  expect(wire(seats)).not.toContain(shade);
});

it('кампания посреди хода скрытого выгружается в ZIP и читается обратно', async () => {
  const { app, gm, key, player, shade, pass } = await ambush();
  ack(await pass(player));
  const { initiative } = gm.view;
  const call = (suffix: string, payload: object | Buffer) => app.inject({
    method: 'POST', url: '/api/table/campaigns' + suffix, payload,
    headers: { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version),
      'content-type': Buffer.isBuffer(payload) ? 'application/zip' : 'application/json' },
  });
  const file = await call('/export', { kind: 'export' });
  expect(file.statusCode).toBe(200);
  expect((await call('/import', file.rawPayload)).statusCode).toBe(204);
  expect((await call('', { kind: 'select', id: gm.view.campaigns!.at(-1)!.id })).statusCode).toBe(204);
  expect(gm.view.turn).toBe(shade);
  expect(gm.view.initiative).toMatchObject({ order: initiative!.order, round: initiative!.round });
  const tv = await connect(app);
  ack(await tv.send({ type: 'login', key: gm.view.displayKey! }));
  ack(await gm.send({ type: 'curtain', closed: false }));
  expect(tv.view).toMatchObject(unseen);
});

it('старое сохранение без скрытых в очереди открывается, и они встают в конец', async () => {
  const path = database();
  const { app, hero, foe, friend, shade } = await ambush(path);
  await app.close();
  const { DatabaseSync } = await import('node:sqlite');
  const db = new DatabaseSync(path);
  const row = db.prepare('SELECT id, snapshot FROM journal ORDER BY id DESC LIMIT 1').get()!;
  const saved = JSON.parse(String(row.snapshot)) as Campaign;
  const scene = saved.scenes.find(s => s.id === saved.activeId)!;
  scene.initiative!.order = [hero, foe, friend];
  db.prepare('UPDATE journal SET snapshot = ? WHERE id = ?').run(JSON.stringify(saved), row.id!);
  db.close();
  const { gm } = await setup(path);
  expect(gm.view).toMatchObject({ turn: hero, initiative: { order: [hero, foe, friend, shade], round: 1 } });
  // ZIP принимает и такую очередь, но не ход того, кого в ней нет.
  const { owners: _, ...portable } = saved;
  for (const binding of Object.values(portable.sheets ?? {})) delete binding.operation;
  expect(parseCampaign(portable).scenes.find(s => s.id === scene.id)!.initiative!.order).toEqual([hero, foe, friend]);
  scene.turn = shade;
  expect(() => parseCampaign(portable)).toThrow(/Неверный текущий участник/);
});
