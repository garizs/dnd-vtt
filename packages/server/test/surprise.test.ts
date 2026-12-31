import { randomInt } from 'node:crypto';
import { expect, it, vi, type Mock } from 'vitest';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, gather, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
const dice = (...faces: number[]) => { for (const face of faces) random.mockReturnValueOnce(face); };

const refused = { type: 'reject', reason: 'surprised' };
const shield = { ...profile.spells[0]!, id: 'shield', level: 1, economy: 'reaction' as const, save: null };
const more = { spells: [...profile.spells, shield] };
type Who = 'mira' | 'ivar' | 'goblin';

const finish = (gm: Client) => gm.send({ type: 'finishInitiative', context: gm.view.locationId!, start: true,
  call: gm.view.initiativeCall!.id, revision: gm.view.initiativeCall!.revision });
const mark = (gm: Client, ids: string[]) => gm.send({ type: 'surprise', context: gm.view.locationId!, call: gm.view.initiativeCall!.id, ids });
/** Броски за всех по порядку: первый выбросил больше всех. */
async function rolls(gm: Client, order: string[]) {
  for (const [i, id] of order.entries()) ack(await gm.send({ type: 'initiativeRoll', context: gm.view.locationId!, id,
    call: gm.view.initiativeCall!.id, previous: gm.view.initiativeCall!.entries[id]?.id ?? null, roll: { kind: 'physical', total: 20 - i } }));
}
const pass = (gm: Client, by = gm) => by.send({ type: 'advance', id: gm.view.turn!, revision: by.view.initiative!.revision });
const act = (gm: Client, id: string, kind: 'action' | 'bonus' | 'reaction' | 'dash' | 'disengage' | 'ready' | 'interact' | 'prone' | 'stand' | 'restoreAction', by = gm) =>
  by.send({ type: 'action', id, change: { kind }, revision: token(gm, id).actions?.revision ?? 0, initiativeRevision: gm.view.initiative!.revision });
const go = (gm: Client, id: string, x: number, y: number, extra: object = {}) => {
  const { x: fromX, y: fromY, actions } = token(gm, id);
  return gm.send({ type: 'move', id, turn: gm.view.turn, from: { x: fromX, y: fromY }, at: { x, y },
    revision: actions?.revision ?? 0, initiativeRevision: gm.view.initiative!.revision, ...extra });
};
/** Чем фигура может действовать сейчас. */
const able = (gm: Client, id: string) => gm.view.battle?.find(r => r.id === id)?.cards.filter(c => !c.reason) ?? [];
const effects = (gm: Client, id: string) => token(gm, id).effects?.map(e => e.key);

/** Мира с листом, Ивар без, гоблин рядом с Мирой. Ходят в порядке order, застигнуты marked. */
async function ambush(order: Who[], marked: Who[], path?: string) {
  const game = await battle({ path, more });
  const { gm, hero, friend, foe } = game;
  const who: Record<Who, string> = { mira: hero, ivar: friend, goblin: foe };
  await gather(gm);
  await rolls(gm, order.map(name => who[name]));
  ack(await mark(gm, marked.map(name => who[name])));
  return { ...game, mira: hero, ivar: friend, begin: async () => {
    ack(await finish(gm));
    expect(gm.view.initiative!.order).toEqual(order.map(name => who[name]));
  } };
}

it('К-3. Бдительный в сознании сохраняет первый ход, у его соседа остаётся Врасплох (8.5)', async () => {
  const { gm, hero, friend, foe, player, step } = await battle({ more: { abilities: [
    { id: 'feat:alert#0', economy: 'passive', perTurn: null, addsAction: false, cost: null }] } });
  await gather(gm);
  await rolls(gm, [hero, friend, foe]);
  ack(await mark(gm, [hero, foe]));
  expect(gm.view.initiativeCall!.surprised).toEqual([foe]);
  ack(await finish(gm));
  expect(effects(gm, foe)).toEqual(['surprised']);
  expect(effects(gm, hero) ?? []).toEqual([]);
  expect(player.view.turn).toBe(hero);
  ack(await step());
});

// PHB RU, с. 189, правило 8.5.
it('застигнутый на первом ходу не ходит и не действует, а его товарищ — как обычно', async () => {
  const { gm, player, guest, mira, ivar, begin, step } = await ambush(['mira', 'ivar', 'goblin'], ['mira']);
  await begin();
  expect([gm.view.turn, effects(gm, mira), effects(gm, ivar)]).toEqual([mira, ['surprised'], undefined]);
  const before = structuredClone([token(gm, mira), player.view.sheet, gm.view.log!.length]);
  expect(await step()).toEqual(refused);
  expect([able(player, mira), able(gm, mira)]).toEqual([[], []]);
  for (const kind of ['action', 'ready', 'dash', 'disengage', 'interact', 'bonus', 'reaction'] as const) {
    expect(await act(gm, mira, kind, player), kind).toEqual(refused);
  }
  expect([token(gm, mira), player.view.sheet, gm.view.log!.length]).toEqual(before);
  // Лечь ничего не стоит, встать стоит половины скорости.
  ack(await act(gm, mira, 'prone', player));
  expect(await act(gm, mira, 'stand', player)).toEqual(refused);

  ack(await pass(gm, player));
  expect([gm.view.turn, effects(gm, mira)]).toEqual([ivar, ['prone']]);
  const { x, y, actions } = token(gm, ivar);
  ack(await guest.send({ type: 'move', id: ivar, turn: ivar, from: { x, y }, at: { x, y: y + 1 },
    revision: actions!.revision, initiativeRevision: guest.view.initiative!.revision }));
  ack(await act(gm, ivar, 'dash', guest));
  // Первый ход кончился: реакция уже есть.
  ack(await act(gm, mira, 'reaction', player));
});

it('на втором раунде ходит и бьёт', async () => {
  const { gm, player, mira, begin, shoot, step } = await ambush(['mira', 'ivar', 'goblin'], ['mira']);
  await begin();
  for (const by of [player, gm, gm]) ack(await pass(gm, by));
  expect(gm.view).toMatchObject({ turn: mira, initiative: { round: 2 } });
  dice(2, 3);
  ack(await shoot());
  ack(await step());
});

it('до конца первого хода не отвечает на удар, после — отвечает', async () => {
  const { gm, mira, begin, strike, answer } = await ambush(['goblin', 'mira', 'ivar'], ['mira']);
  await begin();
  dice(12, 3);
  ack(await strike());
  expect(gm.view.prompts).toBeUndefined();
  expect(gm.view.outcome!.results).toMatchObject([{ id: mira, hit: true, amount: 5 }]);
  for (const _ of ['гоблин', 'Мира', 'Ивар']) ack(await pass(gm));
  dice(12);
  ack(await strike());
  expect(gm.view.prompts).toMatchObject([{ to: mira, label: expect.stringContaining('Щит') }]);
  ack(await answer(gm.view.prompts![0]!.choices.find(c => !c.pass)!.id));
  expect(gm.view.outcome!.results).toMatchObject([{ id: mira, hit: false }]);
});

it('от застигнутого гоблина уходят без удара вслед, пока он не сходил', async () => {
  const { gm, mira, foe, begin, step, put } = await ambush(['mira', 'goblin', 'ivar'], ['goblin']);
  ack(await gm.send({ type: 'opportunities', enabled: true, by: 'gm' }));
  await begin();
  ack(await step());
  expect(gm.view.prompts).toBeUndefined();
  expect(token(gm, mira)).toMatchObject({ x: 1, movement: { spent: 5 } });
  expect(token(gm, foe).actions?.reaction).toBeFalsy();

  for (const _ of ['Мира', 'гоблин', 'Ивар']) ack(await pass(gm));
  await put(mira, 2, 4);
  ack(await step());
  expect(gm.view.prompts).toMatchObject([{ id: expect.any(String), choices: expect.arrayContaining([expect.objectContaining({ at: foe })]) }]);
});

it('застигнутым мобом ГМ не действует, а поправить его может', async () => {
  const { gm, mira, foe, begin } = await ambush(['goblin', 'mira', 'ivar'], ['goblin']);
  await begin();
  expect(able(gm, foe)).toEqual([]);
  expect(await go(gm, foe, 4, 4)).toEqual(refused);
  expect(await act(gm, foe, 'dash')).toEqual(refused);
  ack(await go(gm, foe, 4, 4, { relocate: true }));
  ack(await go(gm, foe, 5, 4, { override: true }));
  expect(token(gm, foe)).toMatchObject({ x: 5, y: 4 });
  ack(await pass(gm));
  expect([gm.view.turn, effects(gm, foe)]).toEqual([mira, undefined]);
});

it('снятая до начала отметка ничего не оставляет', async () => {
  const { gm, foe, begin, step } = await ambush(['mira', 'goblin', 'ivar'], ['mira', 'goblin']);
  ack(await mark(gm, []));
  ack(await gm.send({ type: 'opportunities', enabled: true, by: 'gm' }));
  await begin();
  expect(gm.view.tokens.filter(t => t.effects)).toEqual([]);
  ack(await step());
  expect(gm.view.prompts).toMatchObject([{ choices: expect.arrayContaining([expect.objectContaining({ at: foe })]) }]);
});

it('перестановка в очереди первого хода не заканчивает, а передача, «Новый ход» и конец боя — заканчивают', async () => {
  const { gm, mira, ivar, foe, begin, turn } = await ambush(['mira', 'ivar', 'goblin'], ['mira', 'ivar', 'goblin']);
  await begin();
  ack(await gm.send({ type: 'initiative', order: [ivar, mira, foe], scores: gm.view.initiative!.scores!, revision: gm.view.initiative!.revision }));
  expect([gm.view.turn, effects(gm, mira)]).toEqual([mira, ['surprised']]);
  ack(await pass(gm));
  expect([gm.view.turn, effects(gm, mira)]).toEqual([foe, undefined]);
  expect(effects(gm, foe)).toEqual(['surprised']);
  // Новый ход того же участника — конец прежнего и начало следующего.
  await turn(foe);
  expect(effects(gm, foe)).toBeUndefined();
  await turn(ivar);
  expect(effects(gm, ivar)).toEqual(['surprised']);
  await turn(null);
  expect(gm.view.tokens.filter(t => t.effects)).toEqual([]);
});

it('запрет переживает перезапуск и ZIP, а отмена старта возвращает отметку в расстановку', async () => {
  const path = database();
  const { app, login, hero, friend, ...game } = await battle({ path, more });
  await game.gm.send({ type: 'startScene', id: game.gm.view.locationId! }).then(ack);
  const foe = game.gm.view.tokens.find(t => t.kind === 'mob')!.id;
  await rolls(game.gm, [hero, foe, friend]);
  ack(await mark(game.gm, [hero, foe]));
  ack(await finish(game.gm));
  const banned = async (gm: Client, player?: Client) => {
    expect([hero, foe, friend].map(id => effects(gm, id))).toEqual([['surprised'], ['surprised'], undefined]);
    expect(gm.view).toMatchObject({ turn: hero, initiative: { round: 1 } });
    expect(await go(gm, hero, 1, 4)).toEqual(refused);
    if (player) expect(await act(gm, hero, 'dash', player)).toEqual(refused);
  };
  await banned(game.gm, game.player);
  await app.close();

  const { app: again, gm, key, player } = await setup(path);
  ack(await player.send({ type: 'login', key: login.key! }));
  await banned(gm, player);
  const call = async (suffix: string, payload: object | Buffer, status: number) => {
    const response = await again.inject({ method: 'POST', url: '/api/table/campaigns' + suffix, payload,
      headers: { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version),
        'content-type': Buffer.isBuffer(payload) ? 'application/zip' : 'application/json' } });
    expect(response.statusCode).toBe(status);
    return response.rawPayload;
  };
  const original = gm.view.campaign!.id, known = new Set(gm.view.campaigns!.map(c => c.id));
  await call('/import', await call('/export', { kind: 'export' }, 200), 204);
  await call('', { kind: 'select', id: gm.view.campaigns!.find(c => !known.has(c.id))!.id }, 204);
  ack(await gm.send({ type: 'curtain', closed: false }));
  await banned(gm);
  await call('', { kind: 'select', id: original }, 204);
  ack(await gm.send({ type: 'curtain', closed: false }));

  ack(await gm.send({ type: 'undo', id: gm.view.log!.findLast(e => e.cause === 'finishInitiative')!.id }));
  expect(gm.view.initiative).toBeUndefined();
  expect(gm.view.initiativeCall).toMatchObject({ surprised: [hero, foe], waiting: [] });
  expect(gm.view.tokens.filter(t => t.effects)).toEqual([]);
  ack(await finish(gm));
  await banned(gm);
});

it('свою отметку видит хозяин героя, о чужих телефоны и ТВ не узнают', async () => {
  const { app, gm, player, guest, tv, login, begin, foe, mira } = await ambush(['mira', 'goblin', 'ivar'], ['mira', 'goblin']);
  await begin();
  const again = await connect(app);
  ack(await again.send({ type: 'login', key: login.key! }));
  for (const client of [player, again]) expect(effects(client, mira)).toEqual(['surprised']);
  ack(await pass(gm, player));
  expect(able(gm, foe)).toEqual([]);
  ack(await pass(gm));
  expect(JSON.stringify(gm.traffic)).toContain('"key":"surprised"');
  for (const client of [player, again, guest, tv]) {
    expect(client.view.initiative!.round).toBe(1);
    const others = client.traffic.flatMap(m => m.type === 'view' ? m.view.tokens.filter(t => t.id !== client.view.self) : []);
    expect(others.filter(t => t.effects)).toEqual([]);
  }
  for (const client of [guest, tv]) expect(JSON.stringify(client.traffic)).not.toMatch(/surprised|Врасплох/);
});

