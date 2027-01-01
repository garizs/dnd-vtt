import { afterEach, expect, it, vi, type Mock } from 'vitest';
import { randomInt } from 'node:crypto';
import type { Command, View } from '@vtt/shared/table/protocol.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { rowOf } from './spell-fixture.ts';
import { battlePrompts } from '../src/battle-prompts.ts';
import { play } from './battle-play.ts';
import { ack } from './table-fixture.ts';

/* Что сработало само на смене хода, подписано своим хозяином и своим названием, а не тем, кто закончил ход. */

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
afterEach(() => { random.mockReset(); });

type Prompt = NonNullable<View['prompts']>[number];
/** Ход Лии, потом Ивара, потом врага. */
async function table(kind: string, foe: Parameters<typeof battle>[0] extends infer O ? O extends { foe?: infer F } ? F : never : never = {}, more: Parameters<typeof battle>[0] = {}) {
  const game = await battle({ kind, foe, ...more }), { gm, tv, player, hero, friend } = game, screens = { gm, tv, player };
  const names = new Map([[hero, 'Лия'], [friend, 'Ивар'], [game.foe, 'враг']]);
  const told = (client: Client) => client.traffic.flatMap(m => m.type === 'view' && m.view.outcome?.results.length && !m.view.outcome.waiting ? [m.view.outcome] : [])
    .map(({ actor, label, results }) => [names.get(actor) ?? actor, label, results.map(r => names.get(r.id)).join('+')].join(' · '));
  const logged = () => gm.view.log!.length;
  return {
    ...game, screens, told, logged,
    /** Закончить нынешний ход и вернуть, что после этого сказал каждый экран. */
    next: async (choose?: (q: Prompt) => string) => {
      for (const client of Object.values(screens)) client.traffic.length = 0;
      ack(await gm.send({ type: 'advance', id: gm.view.turn!, revision: gm.view.initiative!.revision }));
      if (choose) ack(await game.answer(choose(gm.view.prompts![0]!)));
      await game.settle();
      return { gm: told(gm), tv: told(tv), player: told(player) };
    },
    until: async (id: string) => { await game.turn(id); await game.settle(); },
    log: (from: number) => gm.view.log!.slice(from).map(e => [e.title, e.outcome?.label, names.get(e.actor!)]),
    hp: (id: string) => token(gm, id).health!.current,
    lay: async (on: string, more: object = {}) => ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [on], what: { condition: 'restrained' },
      until: [{ manual: true }], save: { ability: 'str', dc: 30, at: 'turnEnd' }, ...more } } as unknown as Command)),
  };
}
const all = (line: string) => ({ gm: [line], tv: [line], player: [line] });

it('регенерация после чужого хода: своя плашка и своя строка журнала, а отмена одна на весь ход', async () => {
  const game = await table('troll'), { foe, friend, gm, hp } = game;
  ack(await game.health(foe, { kind: 'damage', amount: 30, damageType: 'slashing' } as never));
  await game.until(friend);
  const from = game.logged(), before = hp(foe);
  expect(await game.next()).toEqual(all('враг · Регенерация · враг'));
  expect(game.log(from)).toEqual([['Переход хода', undefined, 'Ивар'], ['Особенность', 'Регенерация', 'враг']]);
  expect([hp(foe), gm.view.turn]).toEqual([before + 10, foe]);
  // Любая из двух строк возвращает ход целиком.
  const [turned, grown] = gm.view.log!.slice(from);
  for (const id of [gm.view.undo!.id, turned!.id, grown!.id]) {
    for (const client of Object.values(game.screens)) client.traffic.length = 0;
    ack(await gm.send({ type: 'undo', id: gm.view.log!.some(e => e.id === id && e.undone) ? gm.view.undo!.id : id }));
    expect([hp(foe), gm.view.turn]).toEqual([before, friend]);
    expect(gm.view.log!.slice(from, from + 2).map(e => e.undone)).toEqual([true, true]);
    expect(game.told(game.screens.tv)).toEqual(['враг · Регенерация · враг']);
    await game.next();
    expect([hp(foe), gm.view.turn]).toEqual([before + 10, foe]);
  }
});

it('за одну смену хода сработало разное: у каждого своя подпись', async () => {
  const game = await table('troll');
  ack(await game.health(game.foe, { kind: 'damage', amount: 30, damageType: 'slashing' } as never));
  await game.lay(game.friend);
  await game.until(game.friend);
  const lines = ['Ивар · Опутан · Ивар', 'враг · Регенерация · враг'];
  expect(await game.next()).toEqual({ gm: lines, tv: lines, player: lines });
});

it('ничего не случилось — в журнале только сам ход', async () => {
  const game = await table('goblin');
  await game.until(game.friend);
  const from = game.logged();
  expect(await game.next()).toEqual({ gm: [], tv: [], player: [] });
  expect(game.log(from)).toEqual([['Переход хода', undefined, 'Ивар']]);
});

it('горение подписано собой, а не тем, чей ход кончился; врага убрали — имени у наложения нет', async () => {
  const game = await table('fire-elemental'), { gm, hero, foe, friend } = game;
  await game.until(foe);
  random.mockReturnValue(5);
  for (let i = 0; i < 9 && !token(gm, hero).effects?.length; i++) { random.mockReturnValueOnce(19); ack(await play(gm, foe, /Касание/, { targets: [hero] })); await game.settle(); await game.until(foe); }
  expect(token(gm, hero).effects?.map(e => e.name)).toEqual(['Горит']);
  const before = game.hp(hero);
  expect(await game.next()).toEqual(all('Лия · Горит · Лия'));
  expect(game.hp(hero)).toBe(before - 5);
  await game.until(friend);
  ack(await gm.send({ type: 'remove', id: foe }));
  expect(await game.next()).toEqual({ gm: ['Лия · Горит · Лия'], tv: ['Лия · Эффект · Лия'], player: ['Лия · Эффект · Лия'] });
});

it('скрытый враг и скрытое наложение себя не выдают', async () => {
  const game = await table('troll', { hidden: true }), { foe, friend, screens } = game;
  ack(await game.health(foe, { kind: 'damage', amount: 30, damageType: 'slashing' } as never));
  await game.until(friend);
  expect(await game.next()).toEqual({ gm: ['враг · Регенерация · враг'], tv: [], player: [] });
  for (const client of [screens.tv, screens.player]) expect(JSON.stringify(client.traffic)).not.toMatch(/Регенерация|Особенность/);
  await game.lay(friend, { hidden: true });
  await game.until(friend);
  const shown = await game.next();
  expect(shown.gm[0]).toBe('Ивар · Опутан · Ивар');
  for (const client of [screens.tv, screens.player]) expect(JSON.stringify(client.traffic)).not.toMatch(/Опутан|restrained/);
});

// «В ужасе от карги»: само слово говорит, кто такой Лесник.
it('моб под чужим именем: название, которое выдаёт вид, видит только мастер, и в вопросе игроку тоже', async () => {
  const game = await table('sea-hag', { name: 'Лесник' }), { gm, tv, player, hero } = game, asked = () => player.view.prompts?.map(q => q.label);
  random.mockReturnValue(2);
  await game.until(game.friend);
  await game.next();
  const seen = [asked()];
  expect((await game.next()).tv).toEqual(['враг · Ужасная внешность · Лия']);
  expect(token(gm, hero).effects?.map(e => e.name)).toContain('В ужасе от карги');
  const again = (q: Prompt) => { seen.push(asked()); return q.choices.find(c => !c.pass)!.id; };
  expect(await game.next(again)).toEqual({ gm: ['Лия · В ужасе от карги · Лия'], tv: ['Лия · ??? · Лия'], player: ['Лия · ??? · Лия'] });
  expect(seen).toEqual([undefined, ['???']]);
  for (const client of [tv, player]) expect(/.{0,200}(?:карг|hag|horrific).{0,100}/i.exec(JSON.stringify(client.traffic))?.[0]).toBeUndefined();
});

it('приём моба под чужим именем не называет его вида ни в плашке, ни местом на карте', async () => {
  const game = await table('giant-spider', { name: 'Лесник' }), { gm, tv, player, foe, hero } = game;
  await game.until(foe);
  random.mockReturnValue(15);
  for (const client of [tv, player]) client.traffic.length = 0;
  ack(await play(gm, foe, 'Паутина', { targets: [hero] }));
  await game.settle();
  expect([game.told(gm), game.told(tv), game.told(player)]).toEqual([['враг · Паутина · Лия'], ['враг · ??? · Лия'], ['враг · ??? · Лия']]);
  for (const client of [tv, player]) expect(/.{0,200}(?:паук|паут|spider).{0,100}/i.exec(JSON.stringify(client.traffic))?.[0]).toBeUndefined();
});

it('неопознанный в списке целей остаётся «???»: имя фигуры из вопроса игроку не уходит', () => {
  const question = { key: '1', who: 'hero', title: 'Кого не задеть', kind: 'target' as const, min: 0, max: 2, options: [{ id: 'mob', name: 'Граф' }, { id: 'friend', name: 'Ивар' }] };
  const open = { id: 'open', by: 'hero', command: { type: 'next' as const, actor: 'hero' }, sequence: 0, answers: {}, answered: [], asked: [{ id: 'q', at: 0, question }] };
  const seat = { by: 'hero', controls: (id: string) => id === 'hero', digital: () => true, visible: () => true, name: (id: string) => id === 'mob' ? '???' : undefined };
  expect(battlePrompts(open, seat)[0]!.choices.map(c => c.label)).toEqual(['???', 'Ивар', undefined]);
});

it('вопрос «куда вытеснить» зовёт фигуру так же, как её видит игрок', async () => {
  const slots = { max: [4, 3, 3, 3, 2, 0, 0, 0, 0], used: Array(9).fill(0) };
  const asked = async (name: string, hidden: boolean) => {
    const { gm, player, hero, foe, put, until } = await table('goblin', { name, reveal: { name: !hidden } }, { more: { level: 9, slots, spells: [...profile.spells, rowOf('wall-of-force')] } });
    await put(foe, 6, 4);
    await until(hero);
    for (const client of [gm, player]) client.traffic.length = 0;
    ack(await play(player, hero, c => c.art === 'wall-of-force' && c.aim.shape?.s === 'wall', { point: { x: 6, y: 4 }, direction: { x: 6, y: 8 } }));
    return [gm.view.prompts?.[0]?.label, player.view.prompts?.[0]?.label, JSON.stringify(player.traffic).includes(name)];
  };
  expect(await asked('Граф', true)).toEqual(['Силовая стена · Граф', 'Силовая стена · ???', false]);
  expect(await asked('Лесник', false)).toEqual(['Силовая стена · Лесник', 'Силовая стена · Лесник', true]);
});
