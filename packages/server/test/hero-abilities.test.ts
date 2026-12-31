import { disengaged } from '@vtt/shared/table/actions.ts';
import { effectiveSpeed } from '@vtt/shared/table/movement-speed.ts';
import { scene as example } from '@garizs/dnd-core/data/examples';
import { randomInt } from 'node:crypto';
import { expect, it, vi, type Mock } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors } from '@vtt/shared/table/protocol.ts';
import { answer, commandFor, play } from './battle-play.ts';
import { ack, database, edit, setup } from './table-fixture.ts';
import { battle, profile, token } from './battle-fixture.ts';

type Card = HeroProfile['abilities'][number];
const card = (key: string, name: string, more: Partial<Card> = {}): Card =>
  ({ id: key + '#0', key, name, economy: 'none', cost: null, perTurn: null, addsAction: false, grants: 0, ...more });
const ki = { res: 'ki', n: 1 };
/** Монах 5 уровня: карточки такие же, какие присылает его лист. */
const monk: Partial<HeroProfile> = {
  resources: [{ id: 'ki', max: 5, used: 2, reset: 'short', unlimited: false }],
  abilities: [
    card('stunning-strike', 'Ошеломляющий удар', { cost: ki }),
    card('step-of-the-wind', 'Поступь ветра', { economy: 'bonus', cost: ki }),
    card('patient-defense', 'Терпеливая оборона', { economy: 'bonus', cost: ki, does: 'base:dodge' }),
    card('flurry-of-blows', 'Шквал ударов', { economy: 'bonus', cost: ki, grants: 2 }),
    card('divine-smite', 'Божественная кара', { cost: { slot: 1 } }),
    card('base:dodge', 'Уклонение', { economy: 'action' }),
    card('base:dash', 'Рывок', { economy: 'action' }),
    card('base:disengage', 'Отход', { economy: 'action' }),
  ],
};


vi.mock('node:crypto', async original => {
  const crypto = await original<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const die = randomInt as unknown as Mock<(min:number,max:number)=>number>;

async function fight(more: Partial<HeroProfile> = monk) {
  const { range, ...weapon } = profile.attacks[0]!;
  const game = await battle({ more: { attacks: [{ ...weapon, reach: 5 }], ...more }, kind: 'veteran', foe: { name: 'Гончая', hp: 80, ac: 15 } });
  const { gm, player, hero } = game;
  await game.turn(hero);
  const last = () => gm.view.log!.at(-1)!;
  return {
    ...game, last,
    undo: async () => ack(await gm.send({ type: 'undo', id: last().id })),
    used: () => player.view.sheet!.resources[0]!.used,
    act: (name: string | RegExp, targets?: string[]) => play(player, hero, name, { targets }),
  };
}

const alone = (key: string) => fight({ ...monk, abilities: monk.abilities!.filter(c => c.key === key) });

it('После попадания хозяин видит приём, ГМ — источник и поражённую цель, остальные не видят спасброска', async () => {
  const { gm, player, tv, guest, foe, hero, shoot, used, last, undo } = await alone('stunning-strike');
  die.mockReturnValueOnce(16).mockReturnValueOnce(5);
  ack(await shoot());
  expect(used()).toBe(2);
  die.mockReturnValueOnce(1);
  ack(await answer(player, /Ошелом/));
  expect(used()).toBe(3);
  expect(token(gm, foe).effects).toEqual(expect.arrayContaining([expect.objectContaining({ on: foe, from: hero, conditions: ['stunned', 'incapacitated'] })]));
  expect(last().actor).toBe(hero);
  expect(last().outcome!.results).toContainEqual(expect.objectContaining({ id: foe, saved: false, dc: 15 }));
  for (const client of [guest, tv]) {
    expect(client.view.prompts?.length ?? 0).toBe(0);
    expect(JSON.stringify(client.view.outcome ?? {})).not.toMatch(/спасбросок|stunning-strike|сложность/i);
  }
  await undo();
  expect([used(), token(gm, foe).effects ?? [], token(gm, foe).health!.current]).toEqual([2, [], 80]);
});

it('«Поступь ветра» даёт выбрать Отход. Отмена возвращает бонус и ци', async () => {
  const { gm, player, hero, act, used, undo } = await fight();
  ack(await act('step-of-the-wind'));
  ack(await answer(player, /Отход/));
  expect([used(), disengaged(token(player)), token(player).actions?.bonus]).toEqual([3, true, true]);
  expect(token(gm, hero).effects?.some(e => e.key === 'step-of-the-wind')).toBe(true);
  await undo();
  expect([used(), disengaged(token(player)), !!token(player).actions?.bonus]).toEqual([2, false, false]);
});

for (const later of [false,true]) it('Ячейка кары расходуется после попадания. Отмена ' +
  (later ? 'после следующего события' : 'сразу') + ' не выдаёт цели посторонним', async () => {
  const { gm, hero, player, guest, tv, last, shoot, act } = await fight({ ...monk,
    abilities: monk.abilities!.filter(c => ['divine-smite', 'patient-defense'].includes(c.key ?? '')) });
  const slots = () => token(gm, hero).slots!.levels[0]!.current;
  die.mockReturnValueOnce(16).mockReturnValueOnce(4);
  ack(await shoot());
  expect(slots()).toBe(4);
  ack(await answer(player, /кара/i));
  expect(slots()).toBe(3);
  const { id } = last();
  if (later) {
    ack(await act('patient-defense'));
    expect(last().id).not.toBe(id);
  }
  ack(await gm.send({ type: 'undo', id }));
  // Спека 02, § 6. После другого действия оплаченная атака не возвращает цену.
  expect(slots()).toBe(later ? 3 : 4);
  expect(!!token(gm,hero).actions?.bonus).toBe(later);
  expect(player.view.sheet!.resources[0]!.used).toBe(later ? 3 : 2);
  if (later) {
    expect(player.view.outcome).toMatchObject({ results: [], undone: true });
    for (const client of [guest, tv]) expect(client.view.outcome ?? {}).not.toHaveProperty('undone');
  } else for (const client of [player,guest,tv]) expect(client.view.outcome).toMatchObject({id,undone:true});
});

it.each(['Рывок', 'Отход', 'Уклонение', 'Ярость'])('%s стол выполняет сам, в журнале имя', async name => {
  const { gm, hero, act, last } = await fight({
    abilities: [card('rage', 'Ярость', { economy: 'bonus' })],
    resources: [{ id: 'rage', max: 2, used: 0, reset: 'long', unlimited: false }],
  });
  ack(await act(name));
  expect(gm.view.prompts ?? []).toEqual([]);
  expect(last()).toMatchObject({ about: name, actor: hero });
});

// PHB 2014, с. 53. Старая карточка без made, номер хранит размер кости.
const song = 'bardic-inspiration-d8', reserve = 'bardic-inspiration';
const bard = (changed: Partial<Card> = {}) => fight({
  abilities: [card(song, 'Вдохновить', { economy: 'bonus', cost: { res: reserve, n: 1 }, ...changed })],
  resources: [{ id: reserve, max: 3, used: 0, reset: 'short', unlimited: false }],
});

it('Пустая цель вдохновения не оплачивается. Слух и 60 футов проверяет стол', async () => {
  const { gm, player, friend, hero, put, act, used, undo } = await bard();
  const state = () => [used(), !!token(player).actions?.bonus, gm.view.prompts ?? []];
  const give = () => act(/Вдохнов/, [friend]);
  expect(await act(/Вдохнов/, [])).toMatchObject({ type: 'reject' });
  expect(state()).toEqual([0, false, []]);
  await put(friend, 15, 4);
  expect(await give()).toMatchObject({ type: 'reject' });
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [friend], what: { condition: 'deafened' } } }));
  expect(await give()).toMatchObject({ type: 'reject' });
  await put(friend, 14, 4);
  expect(await give()).toMatchObject({ type: 'reject' });
  expect(state()).toEqual([0, false, []]);
  const uid = token(gm, friend).effects!.find(e => e.conditions.includes('deafened'))!.uid;
  ack(await gm.send({ type: 'effect', change: { kind: 'end', uids: [uid] } }));
  ack(await give());
  expect(state()).toEqual([1, true, []]);
  expect(token(gm, friend).effects).toMatchObject([{ key: reserve, from: hero, on: friend }]);
  await undo();
  expect(state()).toEqual([0, false, []]);
  expect(token(gm, friend).effects ?? []).toEqual([]);
});

it.each([{ economy: 'free' as const }, { cost: null }, { cost: { res: reserve, n: 2 } },
  { cost: { res: reserve, n: 1, most: 2 } }])('Цена из книги важнее подменённой в присланной карточке %o', async changed => {
  const { gm, player, friend, hero, act, used } = await bard(changed);
  for (const targets of [undefined, [friend]]) {
    const original = commandFor(player, hero, /Вдохнов/, { targets });
    const forged = { ...original, pick: { ...original.pick, n: 2 } };
    expect(await player.send(forged)).toMatchObject({ type: 'reject' });
    expect([used(), !!token(player).actions?.bonus, token(gm, friend).effects ?? []]).toEqual([0, false, []]);
  }
  ack(await act(/Вдохнов/, [friend]));
  expect([used(), token(player).actions?.bonus]).toEqual([1, true]);
});

// PHB 2014, с. 78, XGE RU, с. 42.
it.each([false, true])('Два дополнительных удара, ци, Отход, скорость, отмена. Техника пьяницы %s', async drunk => {
  const skills = monk.abilities!.filter(c => c.key === 'flurry-of-blows');
  if (drunk) skills.push(card('drunken-master-drunken-technique', 'Техника пьяницы', { economy: 'passive' }));
  const { gm, hero, player, foe, used, shoot, turn, undo } = await fight({ ...monk, abilities: skills });
  const speed = effectiveSpeed(token(player));
  const blows = async (strike: boolean) => {
    const previous = die.getMockImplementation()!;
    die.mockImplementation((_min, max) => max === 21 ? 18 : 2);
    const rolls = die.mock.calls.length;
    try {
      if (strike) ack(await shoot());
      ack(await play(player, hero, 'flurry-of-blows'));
      for (let i = 0; i < 4 && player.view.prompts?.length; ++i) {
        const q = player.view.prompts[0]!;
        const pick = q.choices.find(c => c.at === foe) ?? q.choices.find(c => !c.pass);
        expect(pick, JSON.stringify(q)).toBeDefined();
        ack(await answer(player, pick!.id));
      }
    } finally { die.mockImplementation(previous); }
    expect(gm.view.prompts ?? []).toEqual([]);
    expect(die.mock.calls.slice(rolls).filter(([, max]) => max === 21)).toHaveLength(strike ? 3 : 2);
    expect([used(), token(player).actions?.bonus]).toEqual([3, true]);
    for (const t of [token(gm, hero), token(player)]) {
      expect([effectiveSpeed(t), disengaged(t)]).toEqual([speed + (drunk ? 10 : 0), drunk]);
      expect(t.effects?.filter(e => e.key === 'drunken-technique').length ?? 0).toBe(drunk ? 1 : 0);
    }
  };
  await blows(true);
  expect(await shoot()).toMatchObject({ type: 'reject' });
  await undo();
  expect([used(), effectiveSpeed(token(player)), disengaged(token(player))]).toEqual([2, speed, false]);
  await blows(false);
  await turn(foe);
  await turn(hero);
  expect([used(), effectiveSpeed(token(player)), disengaged(token(player))]).toEqual([3, speed, false]);
});

it('«Терпеливая оборона» накладывает «Уклонение» за бонусное действие и ци', async () => {
  const { gm, player, hero, act, last, used } = await fight();
  ack(await act('patient-defense'));
  expect(token(gm, hero).effects).toMatchObject([{ key: 'dodge', on: hero, from: hero }]);
  expect(token(player).actions).toMatchObject({ action: null, bonus: true });
  expect([used(), gm.view.prompts ?? [], last().about]).toEqual([3, [], 'Терпеливая оборона: Уклонение']);
});

// PHB 2014, с. 53, 84 и XGE RU, с. 163.
it.each(['phone', 'gm'])('Вдохновлять себя нельзя, исцелять можно, «Раскат грома» обходит источник. %s', async who => {
  const gift = 'bardic-inspiration-d6', hands = 'lay-on-hands';
  const thunder = { ...profile.spells[0]!, id: 'thunderclap', level: 0 };
  const { gm, player, hero, friend, foe, turn } = await battle({ hp: { current: 50, max: 60, temp: 0 }, more: {
    resources: [reserve, hands].map(id => ({ id, max: 3, used: 0, reset: 'long' as const, unlimited: false })),
    abilities: [card(gift, 'Вдохновить', { economy: 'bonus', cost: { res: reserve, n: 1 } }), card(hands, 'Наложение рук', { economy: 'action' })],
    spells: [thunder] } });
  await turn(hero);
  const by = who === 'gm' ? gm : player;
  const used = () => player.view.sheet!.resources[0]!.used;
  for (const targets of [[hero], [friend, hero]]) expect(await play(by, hero, gift, { targets })).toMatchObject({ type: 'reject' });
  expect([used(), !!token(player).actions?.bonus, gm.view.prompts ?? []]).toEqual([0, false, []]);
  ack(await play(by, hero, gift, { targets: [friend] }));
  expect(used()).toBe(1);
  expect(token(gm, friend).effects).toMatchObject([{ key: reserve, on: friend, from: hero }]);
  expect(gm.view.prompts ?? []).toEqual([]);
  ack(await play(by, hero, c => c.art === hands && c.part === 'Исцелить', { targets: [hero] }));
  ack(await answer(by, '0'));
  expect(token(gm, hero).health!.current).toBe(51);
  expect(token(gm, friend).effects).toMatchObject([{ key: reserve }]);
  ack(await gm.send({ type: 'undo', id: gm.view.log!.at(-1)!.id }));
  expect(await play(by, hero, 'thunderclap', { targets: [hero] })).toMatchObject({ type: 'reject' });
  ack(await play(by, hero, 'thunderclap'));
  const inside = gm.view.outcome!.results.map(t => t.id);
  expect(inside).toContain(foe);
  expect(inside).not.toContain(hero);
});

it('C-5. Последнее применение и отказ с актуальной ревизией, отмена возвращает запас', async () => {
  const { given, after } = example('C-5');
  const { act, used, last, undo } = await fight({
    resources: [{ id: 'ki', max: given.max!, used: given.used!, reset: 'long', unlimited: false }],
    abilities: [card('patient-defense', 'Терпеливая оборона', { economy: 'bonus', cost: { res: 'ki', n: given.cost! } })],
  });
  ack(await act('patient-defense'));
  expect(used()).toBe(after.used);
  const id = last().id;
  expect(await act('patient-defense')).toMatchObject({ type: 'reject' });
  expect([used(), last().id]).toEqual([after.used, id]);
  await undo();
  expect(used()).toBe(given.used);
});

it('После обновления программы новое умение у героя есть сразу, а потраченное и ход прежние', async () => {
  const path = database(), first = await setup(path), id = 'ranger';
  const own: HeroProfile = { ...profile, characterId: id, level: 10, hp: { current: 41, max: 60, temp: 0 }, inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, xp: 0,
    slots: { max: [4, 3, 2, 0, 0, 0, 0, 0, 0], used: [1, 0, 0, 0, 0, 0, 0, 0, 0] }, resources: [], abilities: [], attacks: [], spells: [] };
  // TCE 56: «Неутомимый» следопыта 10 уровня.
  const character = JSON.stringify({ v: 1, id, name: own.name, classes: [{ classId: 'ranger', level: 10 }], choices: { 'optional:ranger': ['deft-explorer'] },
    base: { str: 10, dex: 16, con: 12, int: 10, wis: 14, cha: 8 } });
  const login = ack(await first.player.send({ type: 'join', code: first.code, name: own.name, speed: 30, color: colors[0], profile: own, source: { nickname: 'Лист', exportedAt: 1, character } }));
  const hero = login.id!;
  ack(await first.gm.send({ type: 'turn', id: hero }));
  ack(await play(first.player, hero, /Рывок/));
  await first.app.close();
  // Прежняя программа этого умения не знала: в сохранённом бою его нет среди выбранных.
  edit(path, campaign => {
    const { build } = campaign.scenes.find(s => s.id === campaign.activeId)!.engine!.actors[hero]!;
    expect(build!.selected).toContain('deft-explorer-tireless');
    build!.selected = build!.selected!.filter(k => k !== 'deft-explorer-tireless');
  });
  const { gm, player } = await setup(path);
  ack(await player.send({ type: 'login', key: login.key! }));
  expect(token(player).health).toEqual({ current: 41, max: token(player).health!.max, temp: 0 });
  expect(token(player).actions).toMatchObject({ action: 'dash' });
  expect(token(player).slots!.levels[0]).toMatchObject({ current: 3, max: 4 });
  ack(await gm.send({ type: 'turn', id: null }));
  ack(await gm.send({ type: 'turn', id: hero }));
  ack(await play(player, hero, /Временные хиты/));
  expect(token(player).health!.temp).toBeGreaterThan(0);
});
