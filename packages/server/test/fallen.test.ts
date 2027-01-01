import { randomInt } from 'node:crypto';
import { unzipSync } from 'fflate';
import { expect, it, vi, type Mock } from 'vitest';
import type { ActionChange } from '@vtt/shared/table/actions.ts';
import { effectiveSpeed } from '@vtt/shared/table/movement-speed.ts';
import { ack, connect, database, setup } from './table-fixture.ts';
import { battle, token } from './battle-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
const dice = (...faces: number[]) => { for (const face of faces) random.mockReturnValueOnce(face); };
const down = { type: 'reject', reason: 'down' };
const noSave = { type: 'reject', reason: 'deathSave' };

// PHB RU, с. 197 и 290. На нуле хитов герой без сознания: ни действий, ни движения.
it.each([true, false])('герой на нуле не действует и не ходит, лечение возвращает всё, лист %s', async sheet => {
  const { gm, player, hero, health, turn, step, shoot } = await battle({ sheet });
  await turn(hero);
  ack(await health(hero, { kind: 'set', max: 60, current: 0, temp: 0 }));
  const before = structuredClone(token(gm, hero));
  expect(effectiveSpeed(before)).toBe(0);
  const action = (change: ActionChange, by = player) => by.send({ type: 'action', id: hero, change,
    revision: token(gm, hero).actions!.revision, initiativeRevision: gm.view.initiative!.revision });
  for (const kind of ['action', 'bonus', 'reaction', 'dash', 'disengage', 'interact', 'ready', 'prone', 'stand'] as const) {
    expect(await action({ kind }), kind).toEqual(down);
  }
  expect(await step()).toEqual(down);
  // Карточек у лежащего без сознания нет: нажать нечего.
  expect(player.view.battle?.find(row => row.id === hero)?.cards.filter(c => !c.reason) ?? []).toEqual([]);
  expect(token(gm, hero)).toEqual(before);

  // Мастер вправе вмешаться, а сам игрок может закончить ход.
  ack(await action({ kind: 'reaction' }, gm));
  ack(await step(gm, { relocate: true }));
  ack(await player.send({ type: 'advance', id: hero, revision: player.view.initiative!.revision }));
  await turn(null);
  expect(await step(), 'вне боя').toEqual(down);

  await turn(hero);
  ack(await health(hero, { kind: 'heal', amount: 1 }));
  expect(effectiveSpeed(token(player))).toBe(30);
  ack(await step());
  ack(sheet ? await shoot() : await action({ kind: 'action' }));
});

// PHB RU, с. 190, 197 и 290. Пример M-11: лечение возвращает сознание, но не ставит на ноги.
it.each([true, false])('упавший лежит и после лечения, встать — половина скорости, лист %s', async sheet => {
  const { gm, player, hero, foe, health, turn, put, step } = await battle({ sheet });
  const saves = () => sheet ? player.view.sheet!.deathSaves : token(player).deathSaves;
  await put(foe, 9, 4);
  await turn(hero);
  await turn(foe);
  ack(await health(hero, { kind: 'damage', amount: 60 }));
  expect(token(player)).toMatchObject({ health: { current: 0 }, actions: { prone: true } });
  expect(saves()).toEqual({ ok: 0, fail: 0 });
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(token(player).health!.current).toBe(60);
  expect(token(player).actions?.prone).toBeFalsy();

  ack(await health(hero, { kind: 'damage', amount: 60 }));
  ack(await health(hero, { kind: 'heal', amount: 5 }));
  expect(token(player)).toMatchObject({ health: { current: 5 }, actions: { prone: true } });
  expect(saves()).toBeUndefined();
  await turn(hero);
  // Ползком клетка стоит вдвое дороже, скорость прежняя.
  expect(effectiveSpeed(token(player))).toBe(30);
  ack(await step());
  expect(token(player).movement!.spent).toBe(10);
  ack(await player.send({ type: 'action', id: hero, change: { kind: 'stand' },
    revision: token(gm, hero).actions!.revision, initiativeRevision: gm.view.initiative!.revision }));
  expect(token(player)).toMatchObject({ movement: { spent: 25 }, actions: { bonus: false } });
  expect(token(player).actions!.prone).toBeFalsy();
});

it('правка мастера тоже роняет героя, без листа тоже, а моб на нуле не падает', async () => {
  const { gm, hero, friend, foe, health, turn } = await battle();
  await turn(foe);
  ack(await health(hero, { kind: 'set', max: 60, current: 0, temp: 0 }));
  expect(token(gm, hero).actions!.prone).toBe(true);
  ack(await health(hero, { kind: 'heal', amount: 5 }));
  ack(await health(hero, { kind: 'damage', amount: 5 }));
  expect(token(gm, hero).actions, 'уже лежит').toMatchObject({ prone: true });
  ack(await health(friend, { kind: 'set', max: 20, current: 0, temp: 0 }));
  // Без сознания — лежит, есть у него лист или нет (PHB RU, с. 292).
  expect(token(gm, friend).actions?.prone).toBe(true);
  ack(await health(foe, { kind: 'set', max: 60, current: 60, temp: 0 }));
  ack(await health(foe, { kind: 'damage', amount: 60 }));
  expect(token(gm, foe).health!.current).toBe(0);
  expect(token(gm, foe).actions?.prone).toBeFalsy();
});

// Вставать можно только в свой ход, поэтому вне боя «Лёжа» снять было бы некому.
it.each([true, false])('вне боя герой не остаётся лежать, а очнувшийся в бою лежит, лист %s', async sheet => {
  const { gm, hero, health, turn } = await battle({ sheet });
  ack(await health(hero, { kind: 'damage', amount: 60 }));
  ack(await health(hero, { kind: 'heal', amount: 5 }));
  expect(token(gm, hero)).toMatchObject({ health: { current: 5 } });
  expect(token(gm, hero).actions?.prone).toBeFalsy();
  ack(await health(hero, { kind: 'damage', amount: 5 }));
  // Двадцатка спасброска от смерти подняла бы его сама.
  dice(12);
  await turn(hero);
  ack(await health(hero, { kind: 'heal', amount: 5 }));
  expect(token(gm, hero)).toMatchObject({ health: { current: 5 }, actions: { prone: true } });
});

// PHB RU, с. 197. Один спасбросок, в начале своего хода, стол зовёт на него сам. Счёт и грани: death.test.ts.
it.each([true, false])('спасбросок от смерти один за ход и только в начале своего хода, лист %s', async sheet => {
  const { gm, player, hero, foe, health, turn, put, step, guest, tv } = await battle({ sheet });
  const saves = () => sheet ? player.view.sheet!.deathSaves : token(player).deathSaves;
  const save = (by = player) => health(hero, { kind: 'deathSave' }, by);
  await turn(foe);
  ack(await health(hero, { kind: 'damage', amount: 60 }));
  for (const by of [player, gm]) expect(await save(by), 'чужой ход').toEqual(noSave);
  dice(12);
  await turn(hero);
  expect(saves()).toEqual({ ok: 1, fail: 0 });
  for (const by of [player, gm]) expect(await save(by), 'второй раз').toEqual(noSave);
  // Урон посреди хода не даёт бросить ещё раз.
  ack(await health(hero, { kind: 'damage', amount: 1 }));
  expect(saves()).toEqual({ ok: 1, fail: 1 });
  expect(await save(), 'после урона').toEqual(noSave);
  expect(JSON.stringify([guest.traffic, tv.traffic])).not.toContain('deathWait');
  // Правило 5.9. Три провала — смерть: ход ушёл дальше, лечение не помогает, возвращает правка мастера.
  await turn(foe);
  dice(1);
  await turn(hero);
  expect(token(gm, hero).defeated).toBe(true);
  expect(gm.view.turn).not.toBe(hero);
  expect(await health(hero, { kind: 'heal', amount: 5 })).toEqual({ type: 'reject', reason: 'dead' });
  ack(await health(hero, { kind: 'set', max: 60, current: 5, temp: 0 }));
  expect(token(gm, hero).defeated).toBeFalsy();
  // Упал посреди своего хода: бросок будет в начале следующего.
  await turn(hero);
  ack(await health(hero, { kind: 'damage', amount: 5 }));
  expect(await save(), 'упал в свой ход').toEqual(noSave);
  await turn(foe);
  dice(20);
  await turn(hero);
  expect(token(player)).toMatchObject({ health: { current: 1 }, actions: { prone: true } });
  expect(saves()).toBeUndefined();
  // Пример M-19: на двадцати герой приходит в себя в начале хода, и ход продолжается.
  expect(gm.view.turn).toBe(hero);
  await put(foe, 9, 4);
  ack(await step());
  expect(token(player).movement!.spent).toBe(10);
  // Вне боя ходов нет, темп держит мастер.
  await turn(null);
  ack(await health(hero, { kind: 'damage', amount: 1 }));
  for (const face of [11, 12]) { dice(face); ack(await save()); }
  expect(saves()).toEqual({ ok: 2, fail: 0 });
});

// PHB RU, с. 290 и 292. Правило 3.21: любое попадание вплотную критическое, издали преимущество гасится помехой.
it('удар вплотную по герою на нуле — крит и два провала, выстрел издали обычный', async () => {
  const { gm, hero, foe, health, turn, put, strike, player } = await battle();
  ack(await health(hero, { kind: 'set', max: 60, current: 0, temp: 0 }));
  await turn(foe);
  dice(3, 11, 2, 2);
  ack(await strike());
  expect(gm.view.outcome!.results[0]).toMatchObject({ hit: true, critical: true, attack: { mode: 'advantage', natural: 11 },
    damage: { formula: '2d6+2' } });
  expect(player.view.sheet!.deathSaves).toEqual({ ok: 0, fail: 2 });
  ack(await gm.send({ type: 'undo', id: gm.view.outcome!.id }));
  expect(player.view.sheet!.deathSaves).toEqual({ ok: 0, fail: 0 });
  await put(foe, 9, 4);
  await turn(foe);
  dice(11, 3);
  ack(await strike(1));
  expect(gm.view.outcome!.results[0]).toMatchObject({ hit: true, critical: false, attack: { mode: 'normal' } });
  expect(player.view.sheet!.deathSaves).toEqual({ ok: 0, fail: 1 });
});

// Кампания выгружается в любой момент боя, с листом и без.
it.each([true, false])('ZIP с героем на нуле открывается без потерь, лист %s', async sheet => {
  const { app, key, login, gm, player, hero, foe, health, turn } = await battle({ sheet, path: database() });
  const call = (payload: object | Buffer, suffix = '') => app.inject({ method: 'POST', url: '/api/table/campaigns' + suffix, payload,
    headers: { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version),
      'content-type': Buffer.isBuffer(payload) ? 'application/zip' : 'application/json' } });
  async function archive() {
    const reply = await call({ kind: 'export' }, '/export');
    expect(reply.statusCode, reply.body.slice(0, 200)).toBe(200);
    const { name, ...campaign } = JSON.parse(Buffer.from(unzipSync(reply.rawPayload)['campaign.json']!).toString()).campaign;
    return { data: reply.rawPayload, campaign };
  }
  // Вторая сцена: у героя там те же хиты и спасброски.
  const scene = gm.view.locationId!;
  ack(await gm.send({ type: 'createScene', name: 'Склеп', music: null }));
  ack(await gm.send({ type: 'selectScene', id: scene }));
  const save = async (face: number) => { await turn(foe); dice(face); await turn(hero); };
  const states: [string, () => Promise<unknown>][] = [
    ['упал', async () => { await turn(foe); ack(await health(hero, { kind: 'damage', amount: 60 })); }],
    ['успех', () => save(12)], ['два провала', () => save(1)], ['стабилен', async () => { await save(13); await save(14); }],
    ['ударили стабильного', async () => ack(await health(hero, { kind: 'damage', amount: 1 }))],
    ['поднялся на двадцати', () => save(20)],
    ['погиб сразу', async () => ack(await health(hero, { kind: 'damage', amount: 121 }))],
  ];
  for (const [title, reach] of states) {
    await reach();
    const original = await archive(), home = gm.view.campaign!.id, tokens = structuredClone(gm.view.tokens);
    expect((await call(original.data, '/import')).statusCode, title).toBe(204);
    expect((await call({ kind: 'select', id: gm.view.campaigns!.at(-1)!.id })).statusCode).toBe(204);
    expect(gm.view.tokens, title).toEqual(tokens);
    expect((await archive()).campaign, title).toEqual(original.campaign);
    expect((await call({ kind: 'select', id: home })).statusCode).toBe(204);
    // Телефон вернулся за стол сам.
    expect(player.view.self, title).toBe(login.id);
  }
});

it('использованный спасбросок переживает перезапуск сервера', async () => {
  const path = database();
  const { app, login, hero, health, turn } = await battle({ path });
  ack(await health(hero, { kind: 'set', max: 60, current: 0, temp: 0 }));
  dice(12);
  await turn(hero);
  await app.close();
  const next = await setup(path);
  const phone = await connect(next.app);
  ack(await phone.send({ type: 'login', key: login.key! }));
  expect(token(phone)).toMatchObject({ deathWait: true, deathRoll: 12 });
  expect(await phone.send({ type: 'health', id: hero, revision: token(phone).healthRevision!, change: { kind: 'deathSave' } })).toEqual(noSave);
});
