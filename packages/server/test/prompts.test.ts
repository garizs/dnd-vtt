import { randomInt } from 'node:crypto';
import { expect, it, vi, type Mock } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { answer as choose, play } from './battle-play.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

// Как стол ведёт вопросы: кого спросил, что при этом видно, кого ждёт и что возвращает отмена. Сами умения проверяет Core.
vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
const dice = (...faces: number[]) => { for (const face of faces) random.mockReturnValueOnce(face); };
const spell = (id: string, level: number, rest: Partial<HeroProfile['spells'][number]> = {}): HeroProfile['spells'][number] =>
  ({ ...profile.spells[0]!, id, level, classId: 'wizard', save: null, ...rest });
const shield = spell('shield', 1, { economy: 'reaction' });

/** Лия, Ивар с листом и враг рядом с Лией. restart выключает стол и возвращает всех на места. */
async function table(options: Parameters<typeof battle>[0] = {}) {
  const path = database(), game = await battle({ path, other: { ...profile, characterId: 'ivar', name: 'Ивар' }, ...options });
  const now = { app: game.app, gm: game.gm, tv: game.tv, player: game.player, guest: game.guest };
  return {
    now, hero: game.hero, friend: game.friend, foe: game.foe, put: game.put,
    turn: async (id: string | null) => ack(await now.gm.send({ type: 'turn', id })),
    strike: (name: string, target = game.hero, foe = game.foe) => play(now.gm, foe, c => c.category === 'creature' && c.name === name, { targets: [target] }),
    async restart() {
      await now.app.close();
      const next = await setup(path), [player, guest] = [await connect(next.app), await connect(next.app)];
      ack(await player.send({ type: 'login', key: game.login.key! }));
      ack(await guest.send({ type: 'login', key: game.guestLogin.key! }));
      Object.assign(now, { app: next.app, gm: next.gm, tv: next.tv, player, guest });
    },
    ask: (n = 0) => now.gm.view.prompts![n]!,
    answer: (client: Client, choice = 'roll', prompt = now.gm.view.prompts![0]!) =>
      client.send({ type: 'answerPrompt', id: prompt.to, prompt: prompt.id, choice, context: now.gm.view.locationId }),
    undo: async () => ack(await now.gm.send({ type: 'undo', id: now.gm.view.undo!.id })),
    hurt: (id: string, amount: number) => now.gm.send({ type: 'health', id, revision: token(now.gm, id).healthRevision ?? 0, change: { kind: 'damage', amount } }),
    hp: (id = game.hero) => token(now.gm, id).health!.current,
    lying: (id = game.hero) => !!token(now.gm, id).actions?.prone,
  };
}

it('пока стол ждёт ответа, бой не уходит вперёд, а мастер отменяет действие целиком', async () => {
  const { now, hero, friend, foe, turn, strike, hurt, undo, hp } = await table({ more: { spells: [shield] } });
  const { gm, player } = now;
  await turn(foe);
  dice(12);
  ack(await strike('Скимитар'));
  expect(player.view.prompts).toMatchObject([{ kind: 'reaction', label: 'Щит' }]);
  const { initiative } = gm.view, wait = { type: 'reject', reason: expect.stringMatching(/^(pending|waiting)$/) };
  for (const command of [{ type: 'advance', id: foe, revision: initiative!.revision }, { type: 'turn', id: null }, { type: 'remove', id: foe }] as const)
    expect(await gm.send(command)).toEqual(wait);
  // Чинить что-то посреди вопроса нельзя: сначала ответ или отмена.
  expect(await hurt(friend, 1)).toEqual(wait);
  expect(gm.view.prompts).toHaveLength(1);
  await undo();
  expect([gm.view.prompts, player.view.prompts, hp(), hp(friend), token(gm, foe).actions!.action]).toEqual([undefined, undefined, 60, 60, null]);
  dice(2);
  ack(await strike('Скимитар'));
  expect(gm.view.outcome!.results).toMatchObject([{ id: hero, hit: false }]);
});

it.each([['игрок', false], ['мастер за игрока', true]])('урон, затем спасбросок: сложности игрок не видит, отвечает %s, перезапуск ничего не бросает заново', async (_, byGm) => {
  const game = await table({ kind: 'wolf' }), { now, foe, hero } = game;
  await game.turn(foe);
  ack(await now.player.send({ type: 'habit', id: hero, dice: 'hand' }));
  dice(15, 2, 3);
  ack(await game.strike('Укус'));
  const prompt = game.ask();
  expect(prompt).toMatchObject({ kind: 'save', to: hero, ability: 'str', dc: 11 });
  expect(now.player.view.prompts).toMatchObject([{ id: prompt.id, plan: prompt.plan }]);
  expect(now.player.view.prompts![0]).not.toHaveProperty('dc');
  expect(now.guest.view.prompts).toBeUndefined();
  await game.restart();
  expect(game.ask()).toEqual(prompt);
  dice(9);
  ack(await game.answer(byGm ? now.gm : now.player));
  expect([game.hp(), game.lying(), now.gm.view.prompts]).toEqual([53, true, undefined]);
  await game.restart();
  expect([game.hp(), game.lying()]).toEqual([53, true]);
  await game.undo();
  expect([game.hp(), game.lying()]).toEqual([60, false]);
});

it('область спрашивает всех героев сразу, каждого только о себе, и кладёт урон один раз, когда ответили все', async () => {
  const ball = spell('fireball', 3, { save: { ability: 'dex', dc: 15 } });
  const game = await table({ more: { spells: [ball], slots: { max: [4, 2, 1, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) } } }), { now, hero, friend, foe } = game;
  await game.put(friend, 3, 5);
  await game.turn(hero);
  for (const [client, id] of [[now.player, hero], [now.guest, friend]] as const) ack(await client.send({ type: 'habit', id, dice: 'hand' }));
  dice(15);
  ack(await play(now.player, hero, 'fireball', { slot: 3, area: { kind: 'sphere', origin: { x: 4, y: 5 }, size: 20, width: 20, angle: 0 } }));
  const roll = (client: Client, ...faces: number[]) => {
    const q = client.view.prompts!.find(p => p.to === client.view.self)!;
    return client.send({ type: 'answerPrompt', id: q.to, prompt: q.id, choice: 'roll', context: now.gm.view.locationId, roll: { by: 'hand', faces } });
  };
  const saves = () => now.gm.view.prompts?.filter(p => p.kind === 'save').map(p => p.to);
  if (now.player.view.prompts?.[0]?.kind === 'damage') ack(await roll(now.player, ...Array(8).fill(3)));
  expect(saves()!.sort()).toEqual([hero, friend].sort());
  expect([now.player.view.prompts!.map(p => p.to), now.guest.view.prompts!.map(p => p.to)]).toEqual([[hero], [friend]]);
  ack(await roll(now.guest, 14));
  expect([saves(), game.hp(friend)]).toEqual([[hero], 60]);
  await game.restart();
  ack(await roll(now.player, 4));
  if (now.gm.view.prompts) ack(await roll(now.player, ...Array(8).fill(3)));
  expect([game.hp(hero), game.hp(friend), game.hp(foe), token(now.gm, hero).slots!.levels[2]!.current]).toEqual([36, 48, 0, 0]);
  await game.undo();
  expect([game.hp(hero), game.hp(friend), game.hp(foe), token(now.gm, hero).slots!.levels[2]!.current]).toEqual([60, 60, 7, 1]);
});

it('нечем заплатить — не спрашивает; кого не видно, того вопрос не называет', async () => {
  const poor = await table({ more: { spells: [shield], slots: { max: [2, 0, 0, 0, 0, 0, 0, 0, 0], used: [2, 0, 0, 0, 0, 0, 0, 0, 0] } } });
  await poor.turn(poor.foe);
  dice(12, 3);
  ack(await poor.strike('Скимитар'));
  expect([poor.now.gm.view.prompts, poor.hp()]).toEqual([undefined, 55]);

  const dark = await table({ more: { spells: [shield] } }), { gm, player } = dark.now;
  await dark.put(dark.foe, 9, 4);
  ack(await gm.send({ type: 'lighting', context: gm.view.locationId!, revision: gm.view.lightingRevision!,
    lighting: { ambient: 'dark', sources: [], darkvision: { [dark.hero]: 0, [dark.friend]: 0 } } }));
  await dark.turn(dark.foe);
  dice(12, 12);
  ack(await dark.strike('Короткий лук'));
  expect([player.view.tokens.some(t => t.id === dark.foe), player.view.prompts?.length]).toEqual([false, 1]);
  expect(JSON.stringify(player.view)).not.toContain(dark.foe);
});

it('концентрация: спрашивает хозяина о каждом уроне, чужим и ТВ не говорит, отмена возвращает и её, за врага бросает стол', async () => {
  const ward = spell('shield-of-faith', 1, { classId: 'cleric', economy: 'bonus', concentration: true });
  const game = await table({ more: { spells: [ward], saves: { ...profile.saves, con: 1 } } }), { now, hero, friend, foe } = game;
  await game.turn(hero);
  ack(await play(now.player, hero, 'shield-of-faith', { slot: 1, targets: [friend] }));
  ack(await now.player.send({ type: 'habit', id: hero, dice: 'hand' }));
  const kept = { id: 'shield-of-faith', slot: 1 }, held = () => [now.player.view.sheet!.concentration, token(now.gm, friend).effects?.length ?? 0];
  expect(held()).toEqual([kept, 1]);
  await game.turn(foe);
  dice(15, 6);
  ack(await game.strike('Скимитар'));
  expect(now.player.view.prompts).toMatchObject([{ kind: 'save', label: 'Щит веры', to: hero }]);
  expect([now.guest.view.prompts, now.tv.view.prompts]).toEqual([undefined, undefined]);
  await game.restart();
  dice(1);
  ack(await game.answer(now.gm));
  expect(held()).toEqual([null, 0]);
  await game.undo();
  expect([held(), game.hp()]).toEqual([[kept, 1], 60]);
  ack(await game.hurt(hero, 60));
  expect([held(), now.gm.view.prompts]).toEqual([[null, 0], undefined]);
});

it('скрытый мастером моб ничего не выдаёт: ни ауры, ни вопроса', async () => {
  const { now, hero, foe, turn } = await table({ kind: 'ghast' });
  ack(await now.gm.send({ type: 'hide', id: foe, hidden: true }));
  await turn(hero);
  expect([now.gm.view.prompts, token(now.gm, hero).effects]).toEqual([undefined, undefined]);
});

it('подготовка: вопрос приходит на первом подходе, переживает перезапуск, удар один', async () => {
  const sword = { ...profile.attacks[0]!, id: 'sword', name: 'Меч', damage: '1d8+4', reach: 5 };
  delete (sword as { range?: unknown }).range;
  const game = await table({ more: { attacks: [sword] } }), { now, hero, foe } = game;
  await game.put(foe, 7, 4);
  await game.turn(hero);
  ack(await play(now.player, hero, /подготов/i));
  for (const label of ['Меч', 'Двинется', 'Гоблин']) ack(await choose(now.player, label));
  expect([token(now.player).actions!.action, now.gm.view.prompts]).toEqual(['used', undefined]);
  // Что приготовлено, знают хозяин и мастер.
  for (const client of [now.guest, now.tv]) expect(token(client, hero).effects).toBeUndefined();
  await game.turn(foe);
  const step = (x: number) => { const { x: from } = token(now.gm, foe); return now.gm.send({ type: 'move', id: foe, turn: foe, from: { x: from, y: 4 }, at: { x, y: 4 },
    revision: token(now.gm, foe).actions?.revision ?? 0, initiativeRevision: now.gm.view.initiative!.revision }); };
  ack(await step(3));
  const q = now.player.view.prompts![0]!;
  expect(q).toMatchObject({ kind: 'reaction', label: 'Меч', by: foe });
  expect(now.guest.view.prompts).toBeUndefined();
  await game.restart();
  expect(now.player.view.prompts).toEqual([q]);
  dice(15, 1);
  ack(await game.answer(now.player, 'release'));
  expect([game.hp(foe), token(now.gm, foe).x, token(now.player).actions!.reaction, now.gm.view.prompts, token(now.player).effects]).toEqual([2, 3, true, undefined, undefined]);
  await game.undo();
  expect([game.hp(foe), token(now.player).actions!.reaction, token(now.player).effects?.length]).toEqual([7, false, 1]);
});
