import { randomInt } from 'node:crypto';
import { expect, it, vi, type Mock } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, type Cell, type Command } from '@vtt/shared/table/protocol.ts';
import { answer, play } from './battle-play.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

// Кому стол задаёт вопрос, что видят остальные и что возвращает отмена. Сами правила умений проверяет Core.
vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
const dice = (...faces: number[]) => { for (const face of faces) random.mockReturnValueOnce(face); };
const skill = (id: string, more: Partial<HeroProfile['abilities'][number]> = {}) =>
  ({ id: id + '#0', key: id, economy: 'passive' as const, perTurn: null, addsAction: false, cost: null, ...more });
const pool = (id: string, max: number) => ({ id, max, used: 0, reset: 'long' as const, unlimited: false });
async function table(options: Parameters<typeof battle>[0] = {}) {
  const game = await battle({ hp: { current: 200, max: 200, temp: 0 }, ...options }), { gm } = game;
  const last = () => gm.view.log!.at(-1)!;
  return { ...game, last,
    next: async () => ack(await gm.send({ type: 'advance', id: gm.view.turn!, revision: gm.view.initiative!.revision })),
    hp: (id = game.hero) => token(gm, id).health!.current,
    undo: async () => ack(await gm.send({ type: 'undo', id: gm.view.undo!.id })) };
}
const asks = (...clients: Client[]) => clients.map(c => c.view.prompts?.length ?? 0);

it('легендарное действие: вопрос только у мастера, отказ бесплатен, отмена возвращает очко', async () => {
  const { gm, tv, player, guest, hero, foe, friend, turn, next, hp, undo } = await table({ kind: 'adult-red-dragon' });
  await turn(hero);
  await next();
  expect(asks(gm, player, guest, tv)).toEqual([1, 0, 0, 0]);
  expect(gm.view.prompts).toMatchObject([{ to: foe }]);
  for (const c of [player, guest, tv]) expect(JSON.stringify(c.view)).not.toMatch(/legendary/);
  const before = hp();
  dice(15, 3, 4);
  ack(await answer(gm, gm.view.prompts![0]!.choices.find(c => /[Хх]вост/.test(c.label ?? ''))!.id));
  while (gm.view.prompts?.length) ack(await answer(gm, gm.view.prompts[0]!.choices.find(c => c.id === hero)?.id ?? gm.view.prompts[0]!.choices[0]!.id));
  expect([hp() < before, gm.view.turn]).toEqual([true, friend]);
  await undo();
  expect([hp(), asks(player, tv)]).toEqual([before, [0, 0]]);
});

it('легендарное сопротивление: мастер решает после провала, телефон узнаёт только исход', async () => {
  const path = database(), { gm, tv, player, hero, foe, turn, flame, app } = await table({ path, kind: 'adult-red-dragon', foe: { at: { x: 5, y: 4 } } });
  await turn(hero);
  dice(1);
  ack(await flame());
  expect(asks(gm, player, tv)).toEqual([1, 0, 0]);
  expect(gm.view.prompts).toMatchObject([{ to: foe }]);
  await app.close();
  const again = await setup(path);
  expect(again.gm.view.prompts).toMatchObject([{ to: foe }]);
  const choice = again.gm.view.prompts![0]!.choices.find(c => !c.pass)!;
  ack(await answer(again.gm, choice.id));
  expect(token(again.gm, foe).health!.current).toBe(token(again.gm, foe).health!.max);
});

it('вдохновение барда: кость предлагают владельцу после броска, тайная проверка себя не выдаёт', async () => {
  const { app, code, gm, player, tv, hero, foe, put, turn } = await table({ kind: 'veteran' });
  const bard = await connect(app), key = 'bardic-inspiration';
  const sender = ack(await bard.send({ type: 'join', code, name: 'Анна', speed: 30, color: colors[2],
    profile: { ...profile, name: 'Анна', characterId: 'bard', resources: [pool(key, 3)],
      abilities: [skill(key + '-d8', { economy: 'bonus', cost: { res: key, n: 1 }, aim: { range: 60, harmful: false } })] } })).id!;
  await put(sender, 4, 5);
  await put(foe, 6, 4);
  const inspire = async () => { await turn(sender); ack(await play(bard, sender, /[Вв]дохновить|Вдохновение/, { targets: [hero] })); await turn(hero); };
  await inspire();
  dice(5);
  ack(await play(player, hero, 'bow', { targets: [foe] }));
  expect(asks(player, bard, tv)).toEqual([1, 0, 0]);
  dice(8, 4);
  ack(await answer(player, player.view.prompts![0]!.choices.find(c => !c.pass)!.id));
  expect(token(player).effects ?? []).toEqual([]);
  await inspire();
  ack(await gm.send({ type: 'askCheck', ids: [hero], skill: 'perception', dc: 30, secret: true }));
  // Тайная проверка не выдаёт себя даже вопросом о кости, и кость остаётся.
  expect(asks(player, bard, tv)).toEqual([0, 0, 0]);
  expect(token(player).effects).toHaveLength(1);
});

it('ответ в конце чужого хода с шагом: спрашивают игрока, шаг не тратит его ход, отмена возвращает место', async () => {
  const { gm, tv, player, hero, foe, turn, next, undo } = await table({ kind: 'goblin', more: { abilities: [...profile.abilities, skill('scout-skirmisher', { economy: 'reaction' })] } });
  await turn(foe);
  await next();
  expect([asks(player, tv), gm.view.prompts]).toMatchObject([[1, 0], [{ to: hero }]]);
  ack(await answer(player, player.view.prompts![0]!.choices.find(c => !c.pass)!.id));
  const q = player.view.prompts![0]!;
  ack(await answer(player, 'point', { prompt: q.id, point: { x: 1, y: 4 } }));
  expect([gm.view.turn, token(gm, hero).x, token(gm, hero).movement?.spent ?? 0]).toEqual([hero, 1, 0]);
  await undo();
  expect(token(gm, hero).x).toBe(2);
});

it('засада: на открытом месте не спрятаться, кто не заметил — тайна мастера, выстрел раскрывает', async () => {
  const { gm, tv, player, guest, hero, foe, turn, undo } = await table({ kind: 'veteran', foe: { at: { x: 7, y: 4 }, hp: 200 } });
  await turn(hero);
  const hiding = () => player.view.battle!.find(r => r.id === hero)!.cards.find(c => c.name === 'Засада')!;
  expect(hiding().reason).toBeTruthy();
  const points: [Cell, Cell] = [{ x: 2, y: 4 }, { x: 2, y: 4 }];
  ack(await gm.send({ type: 'zone', layer: 'cover', on: true, context: gm.view.locationId, mapRevision: gm.view.mapRevision!, shape: { kind: 'rect', points, radius: 0 } } as Command));
  expect(hiding().reason).toBeUndefined();
  dice(15);
  ack(await play(player, hero, 'Засада'));
  const states = (c: Client) => token(c, hero)?.effects?.map(e => e.name) ?? [];
  expect(states(gm)).toEqual(['Спрятался']);
  for (const c of [player, guest, tv]) expect(JSON.stringify(c.traffic)).not.toMatch(/заметил|"passive"|"dc":12/);
  await turn(hero);
  dice(3, 15, 4);
  ack(await play(player, hero, 'bow', { targets: [foe] }));
  expect([gm.view.outcome!.results[0]!.hit, states(gm)]).toEqual([true, []]);
  await undo();
  expect(states(gm)).toEqual(['Спрятался']);
});

it('захват: навык защиты выбирает владелец цели, число соперника игроку не называют', async () => {
  const { gm, tv, player, hero, foe, turn } = await table({ kind: 'goblin' });
  await turn(hero);
  // Первым бросает защитник.
  dice(2, 18);
  ack(await play(player, hero, 'Захват', { targets: [foe] }));
  for (let i = 0; i < 6 && gm.view.prompts?.length; i++) {
    const q = gm.view.prompts[0]!;
    if (q.to === foe) expect(asks(player, tv)).toEqual([0, 0]);
    ack(await answer(q.to === hero ? player : gm, q.choices[0]!.id));
  }
  expect(token(gm, foe).effects?.some(e => e.conditions?.includes('grappled'))).toBe(true);
  // Замах зверя с другой стороны: выбор у героя.
  await turn(foe);
  ack(await play(gm, foe, 'Захват', { targets: [hero] }));
  expect(player.view.prompts).toMatchObject([{ to: hero, choices: [{}, {}] }]);
  expect(JSON.stringify(player.view.prompts)).not.toMatch(/"dc"/);
});
