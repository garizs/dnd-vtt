import { commandFor, play } from './battle-play.ts';
import { condition } from '@garizs/dnd-core/active';
import { randomInt } from 'node:crypto';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid, type EffectChange } from '@vtt/shared/table/protocol.ts';
import { ack, connect, database, lastSave, liveOf, setup } from './table-fixture.ts';
import { battle, copyOf, fromFile, profile as base, token, type Client } from './battle-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<(...range: number[]) => number>;
afterEach(() => { random.mockReset(); });
const dice = (...faces: number[]) => { for (const face of faces) random.mockReturnValueOnce(face); };
const refused = (reason: string) => ({ type: 'reject', reason });

const spell = (id: string, level: number, rest: Partial<HeroProfile['spells'][number]> = {}) =>
  ({ ...base.spells[0]!, id, level, save: null, ...rest });
const more: Partial<HeroProfile> = {
  slots: { max: [4, 0, 1, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) },
  attacks: [...base.attacks, { id: 'sword', name: 'Короткий меч', toHit: 9, critFrom: 20, offHand: false, damageType: 'slashing', reach: 5, damage: '1d8+4', magical: false }],
  spells: [...base.spells, spell('fireball', 3, { save: { ability: 'dex', dc: 15 } }), spell('healing-word', 1, { economy: 'bonus', mod: 4 })],
};
const rage = { key: 'rage', id: 'rage#0', economy: 'bonus' as const, cost: null, grants: 0, addsAction: false, perTurn: null };

/** Лия с луком и мечом, рядом гоблин с 7 хитами, Ивар без листа с 20 хитами. */
async function table(options: Parameters<typeof battle>[0] = {}) {
  const game = await battle({ ...options, more: { ...more, ...options.more } });
  const { gm, player, hero, friend, foe, health } = game;
  ack(await health(friend, { kind: 'set', max: 20, current: 20, temp: 0 }));
  return {
    ...game,
    add: async (what: Extract<EffectChange, { kind: 'add' }>['what'], targets: string[], from?: string) =>
      ack(await gm.send({ type: 'effect', change: { kind: 'add', targets, what, from } })),
    names: (id: string, by: Client = gm) => (token(by, id).effects ?? []).map(e => e.name),
    hit: (by = player) => play(by, hero, 'sword', { targets: [foe] }),
    advance: async () => ack(await gm.send({ type: 'advance', id: gm.view.turn!, revision: gm.view.initiative!.revision })),
    undo: async (id = gm.view.undo!.id) => ack(await gm.send({ type: 'undo', id })),
    aid: (by = player, extra: { id?: string; target?: string; revision?: number } = {}) => {
      const id = extra.id ?? hero;
      const seat = by===game.guest ? player : by;
      const action = seat.view.battle?.some(row=>row.id===id) ? commandFor(seat,id,/Первая помощь/i,{targets:[extra.target ?? friend]}) :
        {type:'battle' as const,id,revision:0,context:seat.view.locationId,initiativeRevision:seat.view.initiative?.revision ?? null,card:'not-issued',pick:{targets:[extra.target ?? friend]}};
      return by.send({ ...action, revision: extra.revision ?? action.revision });
    },
    /** Спасброски от смерти: у Лии в листе, у Ивара на фигуре. */
    saves: (id = hero) => token(gm, id).deathSaves,
  };
}

// PHB RU, с. 198, правило 5.11.
it('гоблин на нуле погибает сам, очередь его пропускает, отмена возвращает всё', async () => {
  const { gm, tv, foe, friend, hero, put, turn, add, names, shoot, advance, undo } = await table();
  await put(foe, 8, 4);
  await add({ condition: 'poisoned' }, [foe]);
  await turn(hero);
  const before = structuredClone(token(gm, foe));
  dice(15, 8);
  ack(await shoot());
  expect(gm.view.outcome!.results).toMatchObject([{ id: foe, hit: true, amount: 12, applied: 7 }]);
  expect(gm.view.prompts, 'выстрел о нокауте не спрашивает').toBeUndefined();
  expect(token(gm, foe)).toMatchObject({ health: { current: 0 }, defeated: true });
  expect([names(foe), token(tv, foe).defeated]).toEqual([[], true]);
  await advance();
  expect(gm.view.turn).toBe(friend);
  await advance();
  expect(gm.view).toMatchObject({ turn: hero, initiative: { round: 2 } });
  await undo(gm.view.combatUndo!);
  expect(token(gm, foe)).toMatchObject({ health: before.health, effects: before.effects });
  expect(token(gm, foe).defeated).toBeFalsy();
  await advance();
  await advance();
  expect(gm.view.turn).toBe(foe);

  // Погиб в свой ход: ход ушёл дальше и вернулся вместе с гоблином.
  ack(await gm.send({ type: 'health', id: foe, revision: token(gm, foe).healthRevision!, change: { kind: 'damage', amount: 7 } }));
  expect(gm.view.turn).toBe(hero);
  await undo();
  expect(gm.view.turn).toBe(foe);
  expect(token(gm, foe).defeated).toBeFalsy();
});

it('с гоблином кончаются его концентрация и захваты, а отмена раннего из двух ударов оживляет', async () => {
  const { gm, foe, friend, hero, health, turn, add, names, undo } = await table();
  await turn(hero);
  await add({ known: 'bane' }, [hero, friend], foe);
  await add({ condition: 'grappled' }, [friend], foe);
  expect([names(hero), names(friend)]).toEqual([['Порча'], ['Порча', 'Схвачен']]);
  dice(15); // Концентрацию гоблин пока удержал.
  ack(await health(foe, { kind: 'damage', amount: 5 }));
  const first = gm.view.undo!.id;
  ack(await health(foe, { kind: 'damage', amount: 2 }));
  expect([names(hero), names(friend), names(foe)]).toEqual([[], [], []]);
  await undo();
  expect([names(hero), names(friend)]).toEqual([['Порча'], ['Порча', 'Схвачен']]);
  ack(await health(foe, { kind: 'damage', amount: 2 }));
  await undo(first);
  expect(token(gm, foe)).toMatchObject({ health: { current: 5 } });
  expect(token(gm, foe).defeated).toBeFalsy();
});

// Пример M-18. PHB RU, с. 197, правила 5.5 и 5.7: любой урон на нуле — провал, урон не меньше максимума — смерть.
it.each([[60, { ok: 1, fail: 1 }], [27, { ok: 1, fail: 3 }]])('«Огненный шар» по герою на нуле, максимум %i', async (max, expected) => {
  const { gm, player, hero, friend, foe, health, put, saves } = await table();
  await put(friend, 10, 4);
  await put(foe, 0, 0);
  ack(await health(friend, { kind: 'set', max, current: 0, temp: 0 }));
  dice(12);
  ack(await health(friend, { kind: 'deathSave' }));
  expect(saves(friend)).toEqual({ ok: 1, fail: 0 });
  const thrown = random.mock.calls.length;
  dice(4, 4, 4, 4, 3, 3, 3, 3);
  ack(await play(player, hero, 'fireball', { point: { x: 11, y: 5 }, slot: 3 }));
  expect(gm.view.outcome!.results).toMatchObject([{ id: friend, saved: false, amount: 28 }]);
  expect(random.mock.calls.length - thrown, 'спасброска нет').toBe(8);
  expect(saves(friend)).toEqual(expected);
  expect(!!token(gm, friend).defeated).toBe(expected.fail === 3);
});

// PHB RU, с. 197, 279, 285, 290–292. Кость уже дана и не требует действия или реакции лежащего.
it.each(['стол', 'вручную', 'прежний лист'])('Сопротивление перед отметкой смерти · %s', async way => {
  const { hero, friend, foe, player, guest, tv, gm, health, turn, add, answer, saves, names, undo } = await table();
  await turn(hero);
  await add({ known: 'guidance' }, [hero], foe);
  await add({ known: 'resistance' }, [hero], friend);
  ack(await health(hero, { kind: 'damage', amount: 60 }));
  const hand = way === 'вручную';
  if (way !== 'стол') ack(await player.send({ type: 'habit', id: hero, dice: hand ? 'hand' : 'self' }));
  random.mockClear();
  if (way === 'стол') dice(8);
  await turn(hero);
  if (way !== 'стол') {
    const question = player.view.prompts![0]!;
    expect(question).toMatchObject({ kind:'save', label:'Спасбросок от смерти' });
    ack(await player.send({type:'answerPrompt',id:hero,prompt:question.id,context:player.view.locationId,
      choice:'roll', roll:hand ? {by:'hand',faces:[8]} : {by:'self',totals:[8]}}));
  }
  expect(player.view.prompts).toMatchObject([{ label: expect.stringContaining('Сопротивление'), choices: [{ label: expect.stringContaining('к4') }, { pass: true }] }]);
  expect([saves(), tv.view.outcome]).toEqual([{ ok: 0, fail: 0 }, undefined]);
  expect((await health(hero, { kind: 'deathSave' }, player)).type).toBe('reject');
  expect((await answer('0', guest)).type).toBe('reject');
  if (!hand) dice(2);
  ack(await answer('0'));
  if (way !== 'стол') {
    const q = player.view.prompts![0]!;
    expect(q).toMatchObject({ kind: 'check', plan: { groups: [{ dice: [{ d: 4 }] }] } });
    expect([guest.view.prompts, guest.view.rolling, tv.view.prompts, tv.view.rolling]).toEqual(Array(4).fill(undefined));
    const die = (face: number) => player.send({ type: 'answerPrompt', id: hero, context: player.view.locationId, prompt: q.id, choice: 'roll', roll: { by: 'hand', faces: [face] } });
    expect(await die(5)).toMatchObject({ type: 'reject', reason: 'roll' });
    if (hand) ack(await die(2));
    else ack(await answer('roll'));
    expect((await die(2)).type).toBe('reject');
  }
  expect(random.mock.calls.length).toBe(way === 'стол' ? 2 : hand ? 0 : 1);
  expect(tv.view.outcome?.results).toMatchObject([{ saved: true, save: { natural: 8, total: 10 } }]);
  expect(saves()).toEqual({ ok: 1, fail: 0 });
  expect(names(hero)).not.toContain('Сопротивление');
  expect(names(hero)).toContain('Указание');
  expect(token(player).actions?.reaction).toBeFalsy();
  await undo();
  expect(saves()).toEqual({ ok: 0, fail: 0 });
  expect(names(hero)).toContain('Сопротивление');
});

// PHB RU, с. 197, 212 и 291, правило 5.2. Спасбросок от смерти — тоже спасбросок.
it('спасбросок от смерти считает «Благословение» и истощение, а 1 и 20 решает сама грань', async () => {
  const { gm, player, hero, friend, health, turn, add, saves } = await table();
  await turn(hero);
  ack(await health(hero, { kind: 'set', max: 60, current: 0, temp: 0 }));
  await add({ known: 'bless' }, [hero], friend);
  const roll = async (...faces: number[]) => {
    dice(...faces);
    await turn(hero);
    expect((await health(hero, { kind:'deathSave' }, player)).type).toBe('reject');
    return [saves(), token(player).deathRoll, token(player).deathTotal];
  };
  expect(await roll(8, 2)).toEqual([{ ok: 1, fail: 0 }, 8, 10]);
  expect(await roll(7, 2)).toEqual([{ ok: 1, fail: 1 }, 7, 9]);
  await add({ exhaustion: 3 }, [hero]);
  // Помеха: из 15 и 6 остаётся 6, с костью «Благословения» 9.
  expect(await roll(15, 6, 3)).toEqual([{ ok: 1, fail: 2 }, 6, 9]);
  await add({ exhaustion: 0 }, [hero]);
  expect(await roll(20, 1)).toEqual([undefined, 20, 21]);
  expect(token(gm, hero).health!.current).toBe(1);
});

// PHB RU, с. 197: порог 10 проверяет итог, а 1 и 20 решает грань.
it.each([
  [1, 9, 10, { ok: 1, fail: 0 }], [1, 1, 2, { ok: 0, fail: 2 }], [1, 20, 21, undefined], [0, 9, undefined, { ok: 0, fail: 1 }],
])('спасбросок от смерти с прибавкой %i: грань %i, итог %s', async (deathSave, face, total, marks) => {
  const { gm, player, guest, tv, hero, health, turn, undo } = await table({ more: { deathSave } });
  await turn(hero);
  ack(await health(hero, { kind: 'set', max: 60, current: 0, temp: 0 }));
  dice(face);
  await turn(hero);
  expect((await health(hero, { kind:'deathSave' }, player)).type).toBe('reject');
  expect(player.view.sheet!.deathSaves).toEqual(marks);
  for (const client of [gm, player]) expect([token(client, hero).deathRoll, token(client, hero).deathTotal]).toEqual([face, total]);
  for (const client of [guest, tv]) expect(JSON.stringify(client.view)).not.toMatch(/deathRoll|deathTotal/);
  await undo();
  expect([token(player).deathRoll, token(player).deathTotal]).toEqual([undefined, undefined]);
});

// Решение владельца: видны все броски, у героя на ТВ видно всё. Хитов ТВ не знает, а чужому телефону хватает фигуры.
it.each([true, false])('спасбросок от смерти на ТВ: кость, исход и отметки в свой ход, отмена и новый ТВ. Лист: %s', async sheet => {
  const { app, gm, player, guest, tv, hero, friend, foe, health, turn, undo } = await table({ sheet });
  // Сосед без сознания бросает в свой ход тоже: здесь он держится, погибший уже никого не видит.
  random.mockImplementation((...range: number[]) => Math.min(10, range.at(-1)! - 1));
  const own = () => player.view.sheet?.deathSaves ?? token(player).deathSaves;
  const quiet = () => {
    for (const { traffic } of [player, guest]) expect(JSON.stringify(traffic)).not.toContain('"marks":{"ok"');
    for (const [by, id] of [[guest, hero], [tv, friend], [tv, foe]] as const) if (id !== tv.view.turn) expect(token(by, id).deathSaves).toBeUndefined();
    expect(Object.entries(token(tv, hero)).filter(([key, value]) => value !== undefined && /^(health|deathRoll|deathTotal|deathWait)/.test(key))).toEqual([]);
  };
  ack(await health(friend, { kind: 'set', max: 20, current: 0, temp: 0 }));
  await turn(friend);
  expect(token(tv, hero).deathSaves, 'не свой ход').toBeUndefined();
  await turn(hero);
  ack(await health(hero, { kind: 'set', max: 60, current: 0, temp: 0 }));
  expect(token(tv, hero).deathSaves).toEqual({ ok: 0, fail: 0 });
  const thrown = async (face: number) => {
    dice(face);
    await turn(hero);
    quiet();
    for (const client of [gm, player, guest]) expect(client.view.outcome).toBeUndefined();
    expect(gm.view.preview).toEqual(tv.view);
    return tv.view.outcome!;
  };
  expect(await thrown(12)).toMatchObject({ actor: hero, label: 'Спасбросок от смерти',
    results: [{ id: hero, save: { natural: 12, total: 12 }, saved: true, marks: { ok: 1, fail: 0 } }] });
  expect(token(tv, hero).deathSaves).toEqual({ ok: 1, fail: 0 });
  const { id } = await thrown(1);
  expect(tv.view.outcome!.results).toMatchObject([{ saved: false, marks: { ok: 0, fail: 2 } }]);
  expect(token(tv, hero).deathSaves).toEqual({ ok: 1, fail: 2 });

  // Открытый заново ТВ старого броска не повторяет, а отметки знает.
  const late = await connect(app);
  ack(await late.send({ type: 'login', key: gm.view.displayKey! }));
  expect([late.view.outcome, token(late, hero).deathSaves]).toEqual([undefined, { ok: 1, fail: 2 }]);
  await undo();
  expect(tv.view.outcome).toMatchObject({ id, undone: true });
  expect([late, player, guest].map(client => client.view.outcome)).toEqual([undefined, undefined, undefined]);
  expect([own(), token(tv, hero).deathSaves, token(late, hero).deathSaves]).toEqual(Array(3).fill({ ok: 1, fail: 0 }));

  await thrown(11);
  expect((await thrown(10)).results).toMatchObject([{ saved: true, marks: { ok: 1, fail: 0, end: 'stable' } }]);
  expect(gm.view.log!.at(-1)!.death).toEqual({ roll: 10, ok: 1, fail: 0, end: 'stable' });
  await undo();
  expect((await thrown(20)).results).toMatchObject([{ saved: true, marks: { ok: 0, fail: 0, end: 'up' } }]);
  expect(token(tv, hero).deathSaves, 'на ногах').toBeUndefined();
  await undo();
  await thrown(1);
  expect((await thrown(3)).results).toMatchObject([{ saved: false, marks: { ok: 0, fail: 1, end: 'dead' } }]);
  expect(token(tv, hero)).toMatchObject({ defeated: true });
  quiet();
});

// PHB RU, с. 197: спасбросок от смерти в начале хода. Двое подряд гибнут на нём, и ход уходит дальше, а не остаётся у мёртвого.
it('двое погибают один за другим в начале своих ходов, ходит следующий живой', async () => {
  const { gm, hero, friend, foe, turn, health, advance } = await table({ sheet: false });
  await turn(foe);
  for (const id of [hero, friend]) ack(await health(id, { kind: 'set', max: 20, current: 0, temp: 0 }));
  const order = gm.view.initiative!.order, last = order[(order.indexOf(foe) + 1) % 3]!, next = order[(order.indexOf(foe) + 2) % 3]!;
  dice(1);
  await turn(last);
  dice(1);
  await turn(next);
  await turn(foe);
  expect([last, next].map(id => token(gm, id).deathSaves?.fail)).toEqual([2, 2]);
  dice(3, 3);
  await advance();
  expect([last, next].map(id => token(gm, id).defeated)).toEqual([true, true]);
  expect(gm.view.turn).toBe(foe);
});

it('спасбросок от смерти за занавесом ТВ не узнаёт, а моб на нуле себя не выдаёт', async () => {
  const { gm, tv, hero, foe, health, turn } = await table();
  await turn(foe);
  ack(await health(hero, { kind: 'set', max: 60, current: 0, temp: 0 }));
  ack(await gm.send({ type: 'curtain', closed: true }));
  dice(12);
  await turn(hero);
  ack(await gm.send({ type: 'curtain', closed: false }));
  expect([tv.view.outcome, token(tv, hero).deathSaves]).toEqual([undefined, { ok: 1, fail: 0 }]);
  await turn(foe);
  ack(await health(foe, { kind: 'set', max: 7, current: 0, temp: 0 }));
  expect(await health(foe, { kind: 'deathSave' })).toEqual(refused('invalid'));
  expect(token(tv, foe).defeated).toBe(true);
  expect(token(tv, foe).deathSaves).toBeUndefined();
});

it('спасбросок героя в тумане не знают ни ТВ, ни окошко ТВ у мастера, ни чужой телефон, и отмена его не выдаёт', async () => {
  const { gm, guest, tv, hero, health, turn, undo } = await table();
  await turn(hero);
  ack(await health(hero, { kind:'set', max:60, current:0, temp:0 }));
  const grid = gm.view.grid ?? defaultGrid, { x, y } = token(gm, hero), open = fillFog(grid, true);
  const fog = async (mask: string) => ack(await gm.send({ type: 'fog', context: gm.view.locationId, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!, mask }));
  await fog(paintFog(open, grid, { kind: 'rect', points: [{ x, y }, { x, y }], radius: 0 }, false));
  const from = [guest, tv].map(client => client.traffic.length);
  const quiet = () => {
    for (const [i, { traffic }] of [guest, tv].entries()) expect(JSON.stringify(traffic.slice(from[i]))).not.toMatch(/deathSaves|Спасбросок от смерти/);
    expect(JSON.stringify(gm.view.preview)).not.toMatch(/deathSaves|Спасбросок от смерти/);
  };
  dice(12);
  await turn(hero);
  expect(token(gm, hero).deathSaves).toEqual({ ok: 1, fail: 0 });
  quiet();
  await undo();
  quiet();
  // Туман ушёл: счёт виден, старый бросок не повторяется. Бросает мастер, на ТВ это бросок героя.
  await fog(open);
  expect([tv.view.outcome, token(tv, hero).deathSaves]).toEqual([undefined, { ok: 0, fail: 0 }]);
  dice(5);
  await turn(hero);
  expect(tv.view.outcome).toMatchObject({ actor: hero, results: [{ id: hero, saved: false, marks: { ok: 0, fail: 1 } }] });
  // Лечение убирает отметки, его отмена возвращает.
  ack(await health(hero, { kind: 'heal', amount: 3 }));
  expect(token(tv, hero).deathSaves).toBeUndefined();
  await undo();
  expect(token(tv, hero).deathSaves).toEqual({ ok: 0, fail: 1 });
});

// PHB RU, с. 197, правило 5.9.
it('мёртвого не поднимает ни лечение мастера, ни заклинание, ни лист, а только правка мастера', async () => {
  const { gm, player, guest, hero, friend, foe, health, turn, saves } = await table();
  await turn(friend);
  ack(await health(friend, { kind: 'damage', amount: 40 }));
  expect(token(gm, friend)).toMatchObject({ defeated: true, deathSaves: { ok: 0, fail: 3 } });
  expect(gm.view.turn, 'ход мёртвого пропущен').toBe(foe);
  await turn(hero);
  const word = () => play(player, hero, 'healing-word', { targets: [friend], slot: 1 });
  expect(await health(friend, { kind: 'heal', amount: 5 })).toEqual(refused('dead'));
  expect(await word()).toEqual(refused('dead'));
  expect(token(player).slots!.levels[0]!.current, 'ячейка на месте').toBe(4);
  for (const change of [{ kind: 'set', max: 20, current: 5, temp: 0 }, { kind: 'clear' }] as const) {
    expect(await health(friend, change, guest)).toEqual(refused('dead'));
  }
  ack(await health(friend, { kind: 'set', max: 20, current: 5, temp: 0 }));
  expect(token(gm, friend)).toMatchObject({ health: { current: 5 } });
  expect([token(gm, friend).defeated, saves(friend)]).toEqual([undefined, undefined]);
  dice(3);
  ack(await word());
  expect(token(gm, friend).health!.current).toBe(12);

  // Моб: снятая отметка мёртвого не оживляет, хиты от мастера возвращают его в очередь.
  ack(await health(foe, { kind: 'damage', amount: 7 }));
  expect(await health(foe, { kind: 'heal', amount: 5 })).toEqual(refused('dead'));
  ack(await gm.send({ type: 'defeat', id: foe, defeated: false }));
  expect(await health(foe, { kind: 'heal', amount: 5 })).toEqual(refused('dead'));
  ack(await gm.send({ type: 'defeat', id: foe, defeated: true }));
  ack(await health(foe, { kind: 'set', max: 7, current: 3, temp: 0 }));
  expect(token(gm, foe).defeated).toBeFalsy();
});

it('погибший вчера и поднятый дома возвращается живым', async () => {
  const path = database(), table = await setup(path), { gm, player, code } = table;
  const profile: HeroProfile = { ...base, inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, xp: 0, transferId: 'evening-1' };
  const id = ack(await player.send({ type: 'join', code, name: base.name, speed: base.speed, color: colors[0], profile, source: copyOf(profile, 'Сова') })).id!;
  ack(await gm.send({ type: 'createScene', name: 'Склеп', music: null }));
  ack(await gm.send({ type: 'selectScene', id: gm.view.activeId! }));
  ack(await gm.send({ type: 'health', id, revision: 0, change: { kind: 'damage', amount: 120 } }));
  expect(token(gm, id).defeated).toBe(true);
  expect((await liveOf(table, id))!.hp).toMatchObject({ current: 0, max: 60 });
  ack(await player.send(fromFile(id, { ...profile, transferId: 'evening-2' })));
  const campaign = lastSave(path);
  expect(campaign.scenes).toHaveLength(2);
  for (const { tokens } of campaign.scenes) {
    const hero = tokens.find(t => t.id === id)!;
    expect(hero).toMatchObject({ health: { current: 60 } });
    expect(hero.defeated).toBeFalsy();
  }
});

// PHB RU, с. 197, правило 5.10. Медицина Лии +4, Мудрость гоблина −1.
it('первая помощь: Сл 10, действие уходит при любом исходе, бросок героя виден всем, моба — только исход', async () => {
  const { gm, player, guest, tv, hero, friend, foe, health, put, turn, aid, names, saves, undo } = await table();
  await put(friend, 2, 5);
  await turn(hero);
  ack(await health(friend, { kind: 'damage', amount: 20 }));
  dice(5);
  ack(await aid());
  const failed = { actor: hero, label: 'Первая помощь', results: [{ id: friend, stable: false, check: { natural: 5, total: 9 } }] };
  for (const client of [gm, player, guest, tv]) expect(client.view.outcome).toMatchObject(failed);
  expect(token(gm, hero).actions!.action).toBe('used');
  expect(saves(friend)).toEqual({ ok: 0, fail: 0 });
  expect(await aid(), 'действие потрачено').toEqual(refused('access'));

  await turn(hero);
  dice(6, 2);
  ack(await aid());
  expect(tv.view.outcome!.results).toMatchObject([{ stable: true, check: { total: 10 } }]);
  expect([saves(friend), names(friend)]).toEqual([{ ok: 0, fail: 0, stable: true }, ['Стабилен','Без сознания','Сбит с ног']]);
  expect(token(gm, friend).health!.current).toBe(0);
  expect(await aid(), 'второй раз').toEqual(refused('access'));
  // Стабильный не бросает, а отмена возвращает и счёт, и действие.
  await undo();
  expect([saves(friend), names(friend), token(gm, hero).actions!.action]).toEqual([{ ok: 0, fail: 0 }, ['Без сознания','Сбит с ног'], null]);

  await put(foe, 3, 5);
  await turn(foe);
  dice(11, 1);
  ack(await aid(gm, { id: foe }));
  expect(gm.view.outcome!.results).toMatchObject([{ stable: true, check: { total: 10 } }]);
  for (const client of [player, guest, tv]) expect(client.view.outcome!.results).toEqual([{ id: friend, stable: true }]);
});

it('первую помощь не оказать издали, не в свой ход, стоящему и мёртвому, и ничего не потрачено', async () => {
  const { gm, player, hero, friend, foe, guest, health, put, turn, aid } = await table();
  await turn(hero);
  await put(friend, 2, 5);
  const before = () => structuredClone([token(gm, hero), token(gm, friend)]);
  let old = before();
  expect(await aid(), 'на ногах').toEqual(refused('invalid'));
  expect(await aid(undefined, { target: foe }), 'моб').toEqual(refused('invalid'));
  expect(before()).toEqual(old);
  ack(await health(friend, { kind: 'damage', amount: 20 }));
  await put(friend, 2, 6);
  old = before();
  expect(await aid(), '10 футов').toEqual(refused('range'));
  expect(await aid(undefined, { revision: 99 })).toEqual(refused('stale'));
  expect(await aid(guest), 'чужой герой').toEqual(refused('access'));
  expect(before()).toEqual(old);
  await put(friend, 2, 5);
  await turn(foe);
  old = before();
  expect(player.view.battle?.some(r=>r.id===hero)).not.toBe(true);
  expect(await aid(), 'чужой ход, карточки с прошлого хода нет').toEqual(refused('stale'));
  expect(guest.view.battle?.some(r=>r.id===hero)).not.toBe(true);
  expect(before()).toEqual(old);
  await turn(hero);
  ack(await health(friend, { kind: 'damage', amount: 20 }));
  expect(await aid(), 'мёртвый').toEqual(refused('dead'));
});

// PHB RU, с. 197. Что герой больше не умирает, видят все, кто видит его фигуру. Счёт спасбросков знают он сам и ГМ.
it('стабильного видят ТВ и чужие телефоны, а счёт спасбросков и фигура в тумане остаются тайной', async () => {
  const { gm, player, guest, tv, hero, friend, health, put, turn, aid, undo } = await table();
  await put(friend, 2, 5);
  await turn(hero);
  const seen = (id: string, by: Client[]) => by.map(client => token(client, id).stable);
  const secret = (id: string, by: Client[]) => {
    for (const client of by) expect(Object.entries(token(client, id)).filter(([key, value]) => value !== undefined && /^(death|health)/.test(key))).toEqual([]);
  };
  ack(await health(friend, { kind: 'damage', amount: 20 }));
  dice(12);
  await turn(friend);
  expect(seen(friend, [player, tv])).toEqual([undefined, undefined]);
  await turn(hero);
  dice(6, 2);
  ack(await aid());
  expect(seen(friend, [player, tv])).toEqual([true, true]);
  expect([guest, gm].map(client => token(client, friend).deathSaves)).toEqual([{ ok: 0, fail: 0, stable: true }, { ok: 0, fail: 0, stable: true }]);
  secret(friend, [player, tv]);
  // Отмена, урон и лечение возвращают верный знак.
  await undo();
  expect(seen(friend, [player, tv])).toEqual([undefined, undefined]);
  dice(6, 2);
  ack(await aid());
  await turn(null);
  expect(seen(friend, [player, tv]), 'после боя').toEqual([true, true]);
  ack(await health(friend, { kind: 'damage', amount: 1 }));
  expect(seen(friend, [player, tv])).toEqual([undefined, undefined]);
  secret(friend, [player, tv]);
  dice(6, 2);
  ack(await aid());
  ack(await health(friend, { kind: 'heal', amount: 4 }));
  expect([seen(friend, [player, tv]), token(tv, friend).states]).toEqual([[undefined, undefined], undefined]);

  // У героя с листом счёт лежит в листе. Три успеха стабилизируют так же.
  ack(await health(hero, { kind: 'damage', amount: 60 }));
  for (const face of [12, 12]) { dice(face); ack(await health(hero, { kind: 'deathSave' })); }
  expect(seen(hero, [guest, tv])).toEqual([undefined, undefined]);
  dice(12, 3);
  ack(await health(hero, { kind: 'deathSave' }));
  expect(seen(hero, [guest, tv])).toEqual([true, true]);
  secret(hero, [guest, tv]);

  // Туман над упавшим: сосед под рукой знает только, где он.
  ack(await health(hero, { kind: 'heal', amount: 9 }));
  ack(await health(friend, { kind: 'damage', amount: 4 }));
  for (const face of [12, 12, 12, 3]) dice(face);
  for (let i = 0; i < 3; i++) ack(await health(friend, { kind: 'deathSave' }));
  expect(seen(friend, [player, tv])).toEqual([true, true]);
  ack(await gm.send({ type: 'place', context: gm.view.locationId, revision: gm.view.fieldRevision!, change: { kind: 'put',
    cells: [2, 3].flatMap(x => [3, 4, 5].map(y => ({ x, y }))), what: { custom: { name: 'Туман', art: 'spell:fog-cloud', heavy: true } } } }));
  await turn(hero);
  expect(player.view.tokens.map(t => t.id)).not.toContain(friend);
  expect(player.view.atHand).toEqual([{ id: friend, name: 'Ивар', x: 2, y: 5 }]);
});

// PHB RU, с. 197–198, правило 5.6.
it('стабильный через к4 часа приходит в себя с 1 хитом, а урон снимает стабильность', async () => {
  const { gm, hero, friend, health, put, aid, names, saves } = await table();
  const wait = async (minutes: number) => ack(await gm.send({ type: 'time', minutes }));
  await put(friend, 2, 5);
  ack(await health(friend, { kind: 'damage', amount: 20 }));
  dice(6, 2);
  ack(await aid());
  expect(token(gm, hero).actions?.action, 'вне боя действий нет').toBeUndefined();
  expect(token(gm, friend).effects).toMatchObject([{ name:'Стабилен',until:[{minutes:120}] },
    { name:'Без сознания' }, { name:'Сбит с ног' }]);
  await wait(60);
  expect(token(gm, friend).health!.current).toBe(0);
  await wait(60);
  expect(token(gm, friend).health!.current).toBe(1);
  // Вне боя очнувшийся поднимается сам: хода, чтобы встать, у него нет.
  expect([saves(friend), names(friend)]).toEqual([undefined, []]);

  ack(await health(friend, { kind: 'damage', amount: 1 }));
  dice(20, 4);
  ack(await aid());
  expect(await health(friend, { kind: 'deathSave' }), 'стабильный не бросает').toEqual(refused('invalid'));
  ack(await health(friend, { kind: 'damage', amount: 1 }));
  expect([saves(friend), names(friend).sort()]).toEqual([{ ok: 0, fail: 1 }, ['Без сознания','Сбит с ног']]);
  // Три успеха стабилизируют так же, лечение снимает отметку без лишнего хита.
  for (const face of [12, 12, 12, 3]) dice(face);
  for (let i = 0; i < 3; i++) ack(await health(friend, { kind: 'deathSave' }));
  expect([saves(friend), names(friend).sort()]).toEqual([{ ok: 0, fail: 0, stable: true }, ['Стабилен','Без сознания','Сбит с ног'].sort()]);
  ack(await health(friend, { kind: 'heal', amount: 4 }));
  expect([token(gm, friend).health!.current, names(friend)]).toEqual([4, []]);
});

it('PHB RU, с. 198, 227. Защита от смерти оставит хит, у мечника не спрашивают об оглушении', async () => {
  const g = await table();
  await g.turn(g.hero);
  await g.add({ known: 'death-ward' }, [g.foe], g.hero);
  dice(15, 8);
  ack(await g.hit());
  expect(g.gm.view.prompts).toBeUndefined();
  expect(token(g.gm, g.foe).health?.current).toBe(1);
  expect(token(g.gm, g.foe).effects?.some(e => e.key === 'death-ward')).toBeFalsy();
  ack(await g.gm.send({ type: 'undo', id: g.gm.view.outcome!.id }));
  expect(token(g.gm, g.foe).health?.current).toBe(7);
  expect(token(g.gm, g.foe).effects?.some(e => e.key === 'death-ward')).toBe(true);
});

// PHB RU, с. 198, правило 5.12.
it('добивая мечом, герой решает, убить или оглушить, вопрос переживает перезапуск', async () => {
  const path = database(), game = await table({ path });
  const { foe, hero, login } = game;
  await game.turn(hero);
  dice(15, 8);
  ack(await game.hit());
  const [prompt] = game.gm.view.prompts!;
  expect(prompt).toMatchObject({ kind: 'knockout', to: hero, label: token(game.player, foe).name,
    choices: [{ id: 'kill', label: 'Добить' }, { id: 'spare', label: 'Оглушить' }] });
  // The blow itself is already shown, and the question names it.
  expect(game.player.view.prompts).toMatchObject([{ id: prompt!.id, event: game.player.view.outcome!.id }]);
  for (const client of [game.guest, game.tv]) expect(client.view.prompts).toBeUndefined();
  expect(token(game.gm, foe).health!.current, 'урон ещё не нанесён').toBe(7);
  await game.app.close();

  const { app, gm, tv } = await setup(path), player = await connect(app);
  ack(await player.send({ type: 'login', key: login.key! }));
  expect(gm.view.prompts).toEqual([prompt]);
  dice(2);
  ack(await player.send({ type: 'answerPrompt', id: hero, prompt: prompt!.id, choice: 'spare', context: gm.view.locationId }));
  for (const client of [gm, player, tv]) expect(client.view.outcome!.results).toMatchObject([{ id: foe, hit: true, amount: 12, spared: true }]);
  expect(token(gm, foe)).toMatchObject({ health: { current: 0 } });
  expect(token(gm, foe).defeated).toBeFalsy();
  expect(token(gm, foe).effects!.map(e => e.name)).toEqual(['Стабилен', 'Без сознания', 'Сбит с ног']);
  expect(token(tv, foe).states?.slice().sort()).toEqual(['prone', 'unconscious']);

  // Следующий удар добивает и больше не спрашивает.
  ack(await gm.send({ type: 'turn', id: hero }));
  dice(15, 14, 1, 1);
  ack(await game.hit(player));
  expect(gm.view.prompts).toBeUndefined();
  expect(token(gm, foe)).toMatchObject({ defeated: true, health: { current: 0 } });
  expect(token(gm, foe).effects).toBeUndefined();
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(token(gm, foe).effects).toHaveLength(3);
  expect(token(gm, foe).defeated).toBeFalsy();
  // Лечение будит оглушённого: он жив, хотя хитов нет.
  ack(await gm.send({ type: 'health', id: foe, revision: token(gm, foe).healthRevision!, change: { kind: 'heal', amount: 3 } }));
  expect(token(gm, foe)).toMatchObject({ health: { current: 3 }, effects: [{ name: 'Сбит с ног' }] });
});

it('«Добить» убивает, а скрытое имя цели не уходит и в вопросе', async () => {
  const { gm, player, tv, guest, foe, hero, turn, hit, answer } = await table({ foe: { name: 'Гракк', reveal: { name: false } } });
  await turn(hero);
  dice(15, 8);
  ack(await hit());
  expect(player.view.prompts).toMatchObject([{ kind: 'knockout', label: '???' }]);
  // Удар виден всем сразу, решают только судьбу павшего.
  const blow = { id: foe, hit: true, critical: false, amount: 12, types: [{ type: 'slashing', amount: 12 }], attack: expect.objectContaining({ natural: 15, total: 24 }), damage: expect.objectContaining({ total: 12 }) };
  for (const { view } of [player, guest, tv]) expect(view.outcome).toEqual({ id: expect.any(String), actor: hero, label: 'Короткий меч', waiting: true, results: [blow] });
  expect(gm.view.outcome).toMatchObject({ waiting: true, results: [{ id: foe, hit: true, amount: 12 }] });
  const { id } = tv.view.outcome!;
  ack(await answer('kill'));
  expect(tv.view.outcome).toEqual({ id, actor: hero, label: 'Короткий меч', results: [blow] });
  expect(token(gm, foe)).toMatchObject({ defeated: true, health: { current: 0 } });
  expect(gm.view.outcome!.results[0]).not.toHaveProperty('spared');
  expect(JSON.stringify([player, guest, tv].map(c => c.traffic))).not.toContain('Гракк');
});

it('отмена, пока герой решает, забирает показанный удар со всех экранов', async () => {
  const { gm, player, tv, foe, hero, turn, hit, undo } = await table();
  await turn(hero);
  dice(15, 8);
  ack(await hit());
  const { id } = tv.view.outcome!;
  await undo();
  for (const { view } of [gm, player, tv]) expect(view.outcome).toMatchObject({ id, undone: true, results: [{ id: foe, amount: 12 }] });
  expect(gm.view.prompts).toBeUndefined();
  expect(token(gm, foe).health!.current).toBe(7);
  expect(token(gm, hero).actions!.action, 'действие вернулось').toBeNull();
});

it('погибший от огня в начале своего хода его не получает', async () => {
  const { gm, hero, foe, friend, advance, turn, health } = await table();
  ack(await health(foe,{ kind:'set',max:7,current:3,temp:0 }));
  await turn(hero);
  ack(await gm.send({type:'initiative', order:[hero,foe,friend], scores:{}, revision:gm.view.initiative!.revision}));
  ack(await gm.send({type:'place', context:gm.view.locationId, revision:gm.view.fieldRevision!, change:{
    kind:'put', cells:[{x:3,y:4}], what:{custom:{name:'Огонь', art:'damage:fire',damage:{dice:'1d6',type:'fire'}}}
  }}));
  dice(5);
  await advance();
  expect(token(gm,foe)).toMatchObject({defeated:true,health:{current:0}});
  expect(token(gm,foe).effects).toBeUndefined();
  expect(gm.view.turn).toBe(friend);
  expect(gm.view.outcome?.results).toMatchObject([{id:foe,amount:5}]);
  await advance();
  expect(gm.view.turn).toBe(hero);
});

// XGE RU, с. 16. «Ярость превыше смерти» даётся фанатику на 14-м уровне.
// Сохранённый герой с этим умением за стол действующей кампании не садится.
it('не принимает фанатика с яростью превыше смерти выше потолка кампании', async () => {
  const { gm, player, code } = await setup();
  const prior=structuredClone(gm.view.tokens);
  const profile:HeroProfile = { ...base, level:14, abilities:[rage], deathless:'rage' };
  expect(await player.send({type:'join',code,name:profile.name,profile,color:colors[0],speed:profile.speed})).toEqual(refused('level'));
  expect(gm.view.tokens).toEqual(prior);
});

// PHB RU, с. 48, 197. На доступном уровне потеря сознания прекращает ярость.
// В том числе проверяем ошибочную отметку в старой копии героя пятого уровня.
it('варвар пятого уровня падает на нуле, теряет ярость и спасается от смерти', async () => {
  const { gm, hero, player, tv, turn, health, foe, put, step, shoot, saves, names, undo } =
    await table({more:{ abilities:[rage], deathless:'rage',resources:[{id:'rage',max:3,reset:'long',used:0,unlimited:false}] }});
  await put(foe, 8, 4);
  const act = () => play(player,hero,'rage');
  const calm = () => play(player,hero,c=>c.category==='effect' && !!c.part?.includes('Закончить'));
  await turn(hero);
  ack(await act());
  expect(names(hero)).toContain('Ярость');
  expect(token(gm,hero).actions!.bonus).toBeTruthy();
  expect((await calm()).type).toBe('reject');
  ack(await step());
  dice(2);
  ack(await shoot());
  await turn(foe);
  await turn(hero);
  ack(await calm());
  expect(names(hero)).not.toContain('Ярость');
  await undo();
  expect(names(hero)).toContain('Ярость');
  const scene=gm.view.locationId!;
  ack(await gm.send({type:'copyScene',id:scene}));
  expect(names(hero)).not.toContain('Ярость');
  ack(await gm.send({type:'selectScene',id:scene}));
  expect(names(hero)).toContain('Ярость');
  ack(await health(hero,{kind:'damage',amount:60}));
  expect([saves(),token(gm,hero).health!.current,names(hero).includes('Ярость')]).toEqual([{ok:0,fail:0},0,false]);
  expect(token(tv,hero).states?.slice().sort()).toEqual(['prone','unconscious']);
  expect((await step()).type).toBe('reject');
  ack(await health(hero,{kind:'damage',amount:1}));
  expect(saves()).toEqual({ok:0,fail:1});
  ack(await health(hero,{kind:'heal',amount:5}));
  expect([token(gm,hero).health!.current,saves()]).toEqual([5,undefined]);
  await turn(hero);
  ack(await act());
  ack(await health(hero,{kind:'damage',amount:65}));
  expect(token(gm,hero).defeated).toBe(true);
  expect(gm.view.turn).not.toBe(hero);
  await undo();
  expect(token(gm,hero).defeated).toBeFalsy();
  expect(gm.view.turn).toBe(hero);
  expect(names(hero)).toContain('Ярость');
  await turn(null);
  expect(names(hero)).not.toContain('Ярость');
});
