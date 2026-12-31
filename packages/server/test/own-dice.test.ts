import { commandFor, play } from './battle-play.ts';
import type { RollInput } from '@garizs/dnd-core/mechanic';
import { pickFor, type Cast } from './spell-fixture.ts';
import { randomInt } from 'node:crypto';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import { statesOf } from '@vtt/shared/table/effects.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, type Area, type Command } from '@vtt/shared/table/protocol.ts';
import { ack, connect, database, gather, setup } from './table-fixture.ts';
import { battle, profile as base, token, type Client } from './battle-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<(...args: number[]) => number>;
afterEach(() => { random.mockReset(); });
const dice = (...faces: number[]) => { for (const face of faces) random.mockReturnValueOnce(face); };
const refused = (reason: string) => ({ type: 'reject', reason });
const bad = (limits: object) => ({ type: 'reject', reason: 'roll', bad: limits });

const spell = (id: string, level: number, rest: Partial<HeroProfile['spells'][number]> = {}) => ({ ...base.spells[0]!, id, level, save: null, ...rest });
const more: Partial<HeroProfile> = {
  slots: { max: [4, 0, 1, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) },
  attacks: [...base.attacks, { id: 'sword', name: 'Длинный меч', toHit: 9, critFrom: 20, offHand: false, damageType: 'slashing', reach: 5, damage: '1d8+4', magical: false,
    extraDamage: [] }],
  spells: [...base.spells, spell('fireball', 3, { save: { ability: 'dex', dc: 15 } }), spell('cure-wounds', 1, { mod: 4 }), spell('fire-bolt', 0, { attack: 7 })],
};
const hand = (...faces: number[]): RollInput => ({ by: 'hand', faces });
const self = (total: number, natural?: number): RollInput => ({ by: 'self', totals: [total], ...(natural !== undefined && { natural }) });
/** Конус гончей накрывает клетки 2,4 и 1,4. */
const breath: Area = { kind: 'cone', origin: { x: 3, y: 4 }, size: 15, width: 5, angle: 180 };

/** Лия кидает сама, рядом ветеран: КД 17, хитов хватает на любой удар. */
async function table({ kind = 'veteran', path, own = 'hand' as const, ...options }: Parameters<typeof battle>[0] & { own?: 'hand' | 'self' | 'table' } = {}) {
  const game = await battle({ kind, path, more, ...options });
  const { gm, player, hero, foe } = game;
  if (own !== 'table') ack(await player.send({ type: 'habit', id: hero, dice: own }));
  return { ...game,
    ask: () => gm.view.prompts![0]!,
    swing: () => play(player, hero, 'sword', { targets: [foe] }),
    cast: (id: string, rest: Cast & { label?: string }, level = 1) => play(player, hero, id, { ...pickFor(rest), ...(level && { slot: level }) }),
    roll: (roll?: RollInput, by: Client = player, prompt = gm.view.prompts![0]!) =>
      by.send({ type: 'answerPrompt', id: prompt.to, prompt: prompt.id, choice: 'roll', context: gm.view.locationId, ...(roll && { roll }) }),
    bless: async (id = hero) => ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [id], what: { known: 'bless', slot: 1 }, from: hero } })),
    act: (id: string, extra: Cast & {private?: true} = {}) => gm.send({
      ...commandFor(gm, foe, 'mob:' + id, pickFor({ targets: [hero], ...extra })), ...(extra.private && {private: true as const}),
    }),
  };
}

// M-13, dice.md. PHB RU, с. 173 и 196.
it('атака и урон своими кубиками: число вне границ ничего не тратит, прибавку добавляет стол', async () => {
  const { gm, player, tv, guest, turn, swing, ask, roll, hero, foe } = await table();
  await turn(hero);
  random.mockClear();
  ack(await swing());
  const question = ask();
  expect(question).toMatchObject({ kind: 'attack', to: hero, label: 'Длинный меч', target: foe, choices: [{ id: 'roll' }],
    plan: { kind: 'attack', mode: 'normal', groups: [{ flat: 9, dice: [{ d: 20 }] }] } });
  expect(player.view.prompts).toMatchObject([{ id: question.id, plan: question.plan, target: foe }]);
  expect([tv.view.prompts, guest.view.prompts]).toEqual([undefined, undefined]);
  for (const client of [gm, player, guest, tv]) expect(client.view.rolling).toEqual([{ id: hero, label: 'Длинный меч' }]);

  const before = structuredClone(gm.view);
  for (const [input, limits] of [[self(30), { min: 10, max: 29 }], [self(999), { min: 10, max: 29 }], [hand(999), { min: 1, max: 20 }], [hand(0), { min: 1, max: 20 }],
    [hand(), { min: 1, max: 20 }], [hand(14, 3), { min: 10, max: 29 }], [{ by: 'hand', sums: [21] }, { min: 1, max: 20 }]] as const) {
    expect(await roll(input as RollInput)).toEqual(bad(limits));
    expect(await roll(input as RollInput, gm)).toEqual(bad(limits));
  }
  expect([gm.view.prompts, gm.view.tokens]).toEqual([before.prompts, before.tokens]);

  ack(await roll(hand(14)));
  expect(ask()).toMatchObject({ kind: 'damage', plan: { kind: 'damage', groups: [{ type: 'slashing', flat: 4, dice: [{ d: 8 }] }] } });
  expect(gm.view.prompts).toHaveLength(1);
  expect(await roll(self(999))).toEqual(bad({ min: 5, max: 12 }));
  expect(await roll(hand(9))).toEqual(bad({ min: 1, max: 8 }));
  ack(await roll(hand(8)));
  expect(gm.view.prompts).toBeUndefined();
  expect(gm.view.outcome!.results).toMatchObject([{ hit: true, critical: false, amount: 12, attack: { kind: 'digital', by: 'hand', natural: 14, total: 23, formula: '1d20+9' },
    damage: { kind: 'digital', by: 'hand', total: 12, formula: '1d8+4' } }]);
  expect(gm.view.tokens.find(t => t.id === foe)!.health!.current).toBe(46);
  expect(gm.view.log!.at(-1)).toMatchObject({ cause: 'battle', answers: [{ id: hero, byHand: true }, { id: hero, byHand: true }] });
  expect(tv.view.rolling).toBeUndefined();
  // Стол не бросил ни одной кости.
  expect(random).not.toHaveBeenCalled();
});

it('крит удваивает кости, промах урона не спрашивает, «Кинет стол» есть у каждого броска', async () => {
  const { gm, turn, swing, ask, roll, hero } = await table();
  await turn(hero);
  ack(await swing());
  ack(await roll(hand(20)));
  expect(ask().plan).toMatchObject({ crit: true, groups: [{ flat: 4, dice: [{ d: 8 }, { d: 8 }] }] });
  ack(await roll({ by: 'hand', sums: [11] }));
  expect(gm.view.outcome!.results).toMatchObject([{ critical: true, amount: 15, damage: { kind: 'physical', total: 15 } }]);

  await turn(hero);
  ack(await swing());
  ack(await roll(self(10)));
  expect(gm.view.prompts).toBeUndefined();
  expect(gm.view.outcome!.results).toMatchObject([{ hit: false, attack: { kind: 'physical', total: 10, natural: 1 } }]);

  // Старый телефон отвечает без костей: бросает стол.
  await turn(hero);
  ack(await swing());
  dice(15);
  ack(await roll());
  dice(6);
  ack(await roll());
  expect(gm.view.outcome!.results).toMatchObject([{ hit: true, amount: 10, attack: { natural: 15, total: 24 }, damage: { formula: '1d8+4', total: 10 } }]);
  expect(gm.view.outcome!.results[0]!.attack).not.toHaveProperty('by');
});

// Модель, раздел 5: с добавочной костью в итоге не видно ни 1, ни 20.
it('с «Благословением» итог без отметки грани не принимается', async () => {
  const { gm, turn, swing, roll, bless, hero } = await table({ own: 'self' });
  await bless();
  await turn(hero);
  ack(await swing());
  const answer = await roll(self(25));
  expect(answer).toMatchObject({ reason: 'roll', bad: { faces: [1, 20] } });
  expect(await roll(self(999, 20))).toEqual(bad({ min: 11, max: 33 }));
  expect(await roll(self(25, 20))).toEqual(bad({ min: 30, max: 33 }));
  ack(await roll(self(25, 0)));
  ack(await roll(self(12)));
  expect(gm.view.outcome!.results).toMatchObject([{ hit: true, critical: false, amount: 12, attack: { kind: 'physical', total: 25 } }]);
  expect(gm.view.outcome!.results[0]!.attack).not.toHaveProperty('natural');
});

it('перезапуск между атакой и уроном: атака та же, вопрос тот же, отвечает мастер', async () => {
  const path = database();
  const game = await table({ path });
  await game.turn(game.hero);
  ack(await game.swing());
  ack(await game.roll(hand(14)));
  const question = game.ask();
  await game.app.close();
  const { app, gm } = await setup(path), phone = await connect(app);
  ack(await phone.send({ type: 'login', key: game.login.key! }));
  expect(gm.view.prompts).toEqual([question]);
  expect(phone.view.prompts).toMatchObject([{ id: question.id }]);
  // Сменил режим посреди вопроса: вопрос остаётся, названная грань не бросается заново.
  ack(await phone.send({ type: 'habit', id: game.hero, dice: 'table' }));
  expect([gm.view.prompts, phone.view.rolling]).toEqual([[question], undefined]);
  random.mockClear();
  ack(await game.roll(hand(5), gm, question));
  expect(random).not.toHaveBeenCalled();
  expect(gm.view.outcome!.results).toMatchObject([{ attack: { natural: 14, total: 23 }, amount: 9 }]);
  expect(gm.view.log!.at(-1)).toMatchObject({ by: game.hero, answers: [{ byHand: true }, { byHand: true, byGm: true }] });
});

it('дыхание по двоим: один назвал грань, за второго бросил стол, событие одно', async () => {
  const { gm, player, guest, put, turn, act, roll, hero, friend, foe } = await table({ kind: 'hell-hound', hp: { current: 100, max: 100, temp: 0 } });
  await put(friend, 1, 4);
  await turn(foe);
  dice(...Array(6).fill(3));
  ack(await act('fire-breath', { targets: [], area: breath }));
  // У гостя нет листа: его спасбросок решает мастер. Спрашивают одну Лию.
  const [question, manual] = gm.view.prompts!;
  expect(manual).toMatchObject({kind:'choose', to:'gm', label:expect.stringContaining('Сл 12')});
  expect(guest.view.prompts).toBeUndefined();
  expect(player.view.prompts).toEqual([expect.objectContaining({id:question!.id})]);
  expect(JSON.stringify([player.view,guest.view])).not.toContain('Сл 12');
  const judge = (client:Client) => client.send({type:'answerPrompt',id:'gm',prompt:manual!.id,
    context:gm.view.locationId,choice:manual!.choices.find(c => c.label === 'Провал')!.id});
  expect(await judge(guest)).toEqual(refused('access'));
  expect(player.view.rolling).toEqual([{ id: hero, label: 'Спасбросок' }]);
  expect(guest.view.rolling).toEqual([{ id: hero, label: 'Спасбросок' }]);
  expect(JSON.stringify(player.view.prompts)).not.toContain('"dc"');
  expect(await roll(self(999))).toEqual(bad({ min: 4, max: 23 }));
  expect(gm.view.prompts).toEqual([question,manual]);
  ack(await roll(hand(17)));
  ack(await judge(gm));
  expect(gm.view.outcome).toMatchObject({ shared: { total: 18 }, results: [{ id: hero, saved: true, amount: 9, save: { by: 'hand', total: 20 } }, { id: friend }] });
});

// PHB RU, с. 196 и 216. Сервер сверяет число снарядов с записью и кругом, а не с присланной подписью.
it('7.4. Повтор цели только у снарядов, одна грань для всех, повторный вход и отмена с ячейкой', async () => {
  const path = database(), game = await table({ path, more: { ...more, spells: [...more.spells!, spell('magic-missile', 1)] } });
  const { gm, player, tv, turn, hero, friend, foe, cast, ask, roll } = game;
  ack(await gm.send({ type: 'health', id: friend, revision: 0, change: { kind: 'set', max: 30, current: 30, temp: 0 } }));
  await turn(hero);
  const before = structuredClone(token(player)), targets = [foe, friend, foe];
  expect(await cast('cure-wounds', { label: 'Волшебная стрела', targets: [hero, hero] })).toEqual(refused('invalid'));
  expect(await cast('magic-missile', { targets: [...targets, foe] })).toEqual(refused('invalid'));
  expect(token(player)).toEqual(before);
  ack(await cast('magic-missile', { targets }));
  const question = ask();
  expect(question).toMatchObject({ to: hero, plan: { kind: 'damage', groups: [{ flat: 1, dice: [{ d: 4 }] }] } });
  expect(tv.view.prompts).toBeUndefined();
  expect(await roll(hand(5))).toEqual(bad({ min: 1, max: 4 }));
  expect(await roll(self(6))).toEqual(bad({ min: 2, max: 5 }));
  expect(ask()).toEqual(question);
  await game.app.close();
  const { app, gm: again } = await setup(path), phone = await connect(app);
  ack(await phone.send({ type: 'login', key: game.login.key! }));
  expect(again.view.prompts).toEqual([question]);
  ack(await roll(hand(3), phone, question));
  expect(again.view.outcome).toMatchObject({ shared: { total: 4 }, results: [{ id: foe, amount: 8 }, { id: friend, amount: 4 }] });
  expect(token(again, foe).health!.current).toBe(50);
  expect(token(again, friend).health!.current).toBe(26);
  expect(token(again, hero).slots!.levels[0]!.current).toBe(3);
  ack(await again.send({ type: 'undo', id: again.view.log!.findLast(entry => !entry.undone)!.id }));
  expect(token(again, foe).health!.current).toBe(58);
  expect(token(again, friend).health!.current).toBe(30);
  expect(token(again, hero).slots!.levels).toEqual(before.slots!.levels);
});

it('область и лечение героя — по одному вопросу, прибавки и половину считает стол', async () => {
  const { gm, turn, cast, roll, ask, hero, friend, foe, health } = await table();
  ack(await gm.send({ type: 'health', id: friend, revision: 0, change: { kind: 'set', max: 30, current: 5, temp: 0 } }));
  await turn(hero);
  ack(await cast('fireball', { label: 'Огненный шар', area: { kind: 'sphere', origin: { x: 10, y: 4 }, size: 20, width: 20, angle: 0 } }, 3));
  expect(gm.view.prompts).toHaveLength(1);
  expect(ask()).toMatchObject({ kind: 'damage', label: 'Огненный шар', plan: { kind: 'damage', groups: [{ type: 'fire', flat: 0, dice: Array(8).fill({ d: 6 }) }] } });
  expect(await roll(self(999))).toEqual(bad({ min: 8, max: 48 }));
  ack(await roll({ by: 'hand', sums: [30] }));
  expect(gm.view.outcome).toMatchObject({ shared: { kind: 'physical', total: 30 }, results: [] });

  await turn(hero);
  ack(await health(hero, { kind: 'damage', amount: 20 }));
  ack(await cast('cure-wounds', { label: 'Лечение ран', targets: [hero] }));
  expect(ask()).toMatchObject({ label: 'Лечение ран', target: hero, plan: { kind: 'damage', groups: [{ flat: 4, dice: [{ d: 8 }] }] } });
  expect(ask().plan!.groups[0]).not.toHaveProperty('type');
  expect(await roll(self(999))).toEqual(bad({ min: 5, max: 12 }));
  ack(await roll(hand(6)));
  expect(gm.view.outcome!.results).toMatchObject([{ id: hero, healing: { by: 'hand', total: 10 }, amount: 10 }]);
  expect(token(gm, hero).health!.current).toBe(50);
  expect(token(gm, foe).health!.current).toBe(58);
});

// SRD 5.1, с. 17: «Последователь жизни» и «Благословенный целитель». В бою и без боя, раненый союзник, отмена и перезапуск.
it('жрец жизни лечит без мастера: союзнику бросок с прибавкой домена, себе 2 + круг', async () => {
  const path = database(), healing = [{ level: 1, plus: 3, self: 3 }], first = await table({ path, more: { ...more,
    spells: [...more.spells!, spell('healing-word', 1, { economy: 'bonus', mod: 4, healing })] } });
  const { app, gm, tv, turn, cast, roll, ask, health, hero, friend } = first;
  const hp = (client = gm) => [hero, friend].map(id => token(client, id).health!.current);
  ack(await gm.send({ type: 'health', id: friend, revision: 0, change: { kind: 'set', max: 30, current: 5, temp: 0 } }));
  ack(await health(hero, { kind: 'damage', amount: 20 }));
  const word = () => cast('healing-word', { label: 'Лечащее слово', targets: [friend] });

  ack(await word());
  expect(ask()).toMatchObject({ to: hero, target: friend, plan: { groups: [{ flat: 7, dice: [{ d: 4 }] }] } });
  expect(await roll(self(12))).toEqual(bad({ min: 8, max: 11 }));
  expect(hp()).toEqual([40, 5]);
  ack(await roll(hand(2)));
  expect(hp()).toEqual([43, 14]);
  expect(gm.view.outcome!.results).toMatchObject([{ id: friend, amount: 9, applied: 9 }, { id: hero, amount: 3, applied: 3 }]);
  expect(tv.view.outcome!.results.map(({ id, amount }) => [id, amount])).toEqual([[friend, 9], [hero, 3]]);

  await turn(hero);
  ack(await word());
  ack(await roll(hand(4)));
  expect(hp()).toEqual([46, 25]);
  await app.close();
  const { gm: again } = await setup(path);
  expect(hp(again)).toEqual([46, 25]);
  // Одна отмена возвращает хиты обоим.
  ack(await again.send({ type: 'undo', id: again.view.log!.findLast(entry => !entry.undone)!.id }));
  expect(hp(again)).toEqual([43, 14]);
});

// SRD 5.1, с. 17, 97 и 132. Лечить можно и до полных хитов, и с нуля: лишнее пропадает, упавший встаёт, отмена возвращает как было.
it('«Лечение ран» жреца жизни: полные хиты, почти полные и 0 хитов', async () => {
  const healing = [{ level: 1, plus: 3, self: 3 }], { gm, turn, cast, health, put, hero, friend } = await table({ own: 'table', more: { ...more,
    spells: [...more.spells!.filter(s => s.id !== 'cure-wounds'), spell('cure-wounds', 1, { mod: 4, healing })] } });
  ack(await health(hero, { kind: 'damage', amount: 20 }));
  await put(friend, 1, 3);
  const hp = () => [hero, friend].map(id => token(gm, id).health!.current);
  const undo = async () => ack(await gm.send({ type: 'undo', id: gm.view.log!.findLast(entry => !entry.undone)!.id }));
  for (const [current, after, applied] of [[30, 30, 0], [27, 30, 3], [0, 13, 13]] as const) {
    ack(await gm.send({ type: 'health', id: friend, revision: token(gm, friend).healthRevision ?? 0, change: { kind: 'set', max: 30, current, temp: 0 } }));
    await turn(hero);
    const before = structuredClone(token(gm, friend));
    dice(6);
    ack(await cast('cure-wounds', { label: 'Лечение ран', targets: [friend] }));
    expect(gm.view.outcome!.results).toMatchObject([{ id: friend, healing: { formula: '1d8+7', total: 13 }, amount: 13, applied }, { id: hero, amount: 3, applied: 3 }]);
    expect(hp()).toEqual([43, after]);
    expect(statesOf(token(gm, friend))).not.toContain('unconscious');
    await undo();
    expect(hp()).toEqual([40, current]);
    expect(statesOf(token(gm, friend))).toEqual(statesOf(before));
  }
  expect(statesOf(token(gm, friend))).toContain('unconscious');
});

// «Секреты врага»: прибавка жреца себе не говорит о том, кого лечат в темноте. Телефон, ТВ, отмена и новое подключение.
it('лечение того, кого экран не видит, не доходит до него и строкой жреца', async () => {
  const healing = [{ level: 1, plus: 3, self: 3 }];
  const { app, code, gm, player, guest, tv, turn, cast, roll, put, hero, friend, foe, health } = await table({ kind: 'wolf', more: { ...more,
    spells: [...more.spells!.filter(s => s.id !== 'cure-wounds'), spell('cure-wounds', 1, { mod: 4, healing })] } });
  ack(await health(hero, { kind: 'damage', amount: 20 }));
  const late = await connect(app), third = ack(await late.send({ type: 'join', code, name: 'Гость', speed: 30, color: colors[2] }));
  await put(friend, 3, 6);
  await put(third.id!, 4, 6);
  await put(foe, 1, 3);
  // Свет стоит у гостя. Волк за спиной жреца, видит его один жрец.
  ack(await gm.send({ type: 'lighting', context: gm.view.locationId, revision: gm.view.lightingRevision!,
    lighting: { ambient: 'dark', sources: [{ at: { x: 3, y: 6 }, bright: 10, dim: 10 }], darkvision: { [hero]: 60 } } }));
  await turn(hero);
  const sees = (client: Client, id: string) => client.view.tokens.some(t => t.id === id);
  expect([player, guest].map(client => [sees(client, hero), sees(client, foe)])).toEqual([[true, true], [true, false]]);
  const rows = (client: Client) => client.view.outcome?.results.map(({ id, amount }) => [id, amount]);
  const both = [[foe, 10], [hero, 3]];

  ack(await cast('cure-wounds', { targets: [foe] }));
  ack(await roll(hand(3)));
  // Общий экран видит то же, что вся группа, а с ней и жрец.
  expect([gm, player, tv].map(rows)).toEqual([both, both, both]);
  for (const client of [guest, late]) for (const none of ['outcome', 'log', 'casts']) expect(client.view).not.toHaveProperty(none);
  // Хиты жреца на чужой экран не уходят вовсе, и по ним ничего не понять.
  expect([token(gm, hero).health!.current, token(player).health!.current]).toEqual([43, 43]);
  for (const client of [guest, late, tv]) expect(token(client, hero)).not.toHaveProperty('health');
  // Ни в одном сообщении с начала боя, а не только в последнем.
  expect(guest.traffic.some(message => message.type === 'view' && message.view.outcome)).toBe(false);
  await late.close();
  const again = await connect(app);
  ack(await again.send({ type: 'login', key: third.key! }));
  expect(again.view).not.toHaveProperty('outcome');
  expect(JSON.stringify(again.view)).not.toContain(foe);

  ack(await gm.send({ type: 'undo', id: gm.view.log!.findLast(entry => !entry.undone)!.id }));
  expect(player.view.outcome).toMatchObject({ undone: true });
  for (const client of [guest, again]) expect(client.view).not.toHaveProperty('outcome');
});

it('мастер кидает за мобов: вопрос видит он один, скрытого моба не выдаёт ничто', async () => {
  const { gm, player, guest, tv, turn, act, roll, ask, swing, hero, foe } = await table({ kind: 'wolf', own: 'table' });
  expect((await player.send({ type: 'mobDice', dice: 'hand' })).type).toBe('reject');
  ack(await gm.send({ type: 'mobDice', dice: 'hand' }));
  expect([gm.view.mobDice, player.view.mobDice, tv.view.mobDice]).toEqual(['hand', undefined, undefined]);
  ack(await player.send({type:'habit',id:hero,dice:'hand'}));
  await turn(foe);
  random.mockClear();
  ack(await act('bite'));
  expect(ask()).toMatchObject({ kind: 'attack', to: foe, secret: true, plan: { kind: 'attack' } });
  for (const client of [player, guest, tv]) {
    expect(client.view.prompts).toBeUndefined();
    expect(JSON.stringify(client.view)).not.toMatch(/"plan"|"mobDice"|"dc"/);
  }
  const question = ask();
  expect(await roll(hand(12), player, { ...question, to: hero })).toEqual(refused('access'));
  expect(await roll(self(999), gm)).toMatchObject({ reason: 'roll' });
  ack(await roll(hand(15), gm));
  ack(await roll({ by: 'hand', sums: [5] }, gm));
  // Спасбросок волчьей жертвы бросает её игрок, по-прежнему одной кнопкой.
  expect(ask()).toMatchObject({ kind: 'save', to: hero });
  expect(random).not.toHaveBeenCalled();
  dice(12);
  ack(await roll());
  const row = player.view.outcome!.results[0]!;
  expect(row).toMatchObject({ hit: true, amount: 7, attack: { kind: 'sum' } });
  expect(JSON.stringify([player.view.outcome, tv.view.outcome])).not.toMatch(/"by":"hand"|"physical"/);

  ack(await player.send({type:'habit',id:hero,dice:'table'}));
  // Кто бросает, видно всем. Тайный удар скрытого моба не выдаёт ничего.
  await turn(foe);
  ack(await act('bite'));
  for (const client of [gm, player, guest, tv]) expect(client.view.rolling).toEqual([{ id: foe, label: 'Укус' }]);
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  ack(await gm.send({ type: 'hide', id: foe, hidden: true }));
  await turn(foe);
  ack(await act('bite', { private: true }));
  expect(gm.view.rolling).toEqual([{ id: foe, label: 'Укус' }]);
  for (const client of [player, guest, tv]) expect(client.view.rolling).toBeUndefined();
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  ack(await gm.send({ type: 'hide', id: foe, hidden: false }));
  await turn(hero);
  dice(2);
  ack(await swing());
  expect(gm.view.prompts).toBeUndefined();
});

it('концентрация: герой называет свою грань, за моба ждут мастера', async () => {
  const { gm, player, hero, foe, health, roll, ask, bless } = await table();
  await bless(foe);
  ack(await health(hero, { kind: 'damage', amount: 10 }));
  expect(ask()).toMatchObject({ kind: 'save', to: hero, dc: 10, plan: { groups: [{ flat: 1 }] } });
  expect(await roll(self(999))).toEqual(bad({ min: 2, max: 21 }));
  ack(await roll(hand(3)));
  expect(token(gm, foe).effects?.some(e => e.key === 'bless') ?? false).toBe(false);
  expect(gm.view.log!.flatMap(entry => entry.notes ?? []).at(-1)).toContain('4 против 10 вручную');
  expect(player.view.prompts).toBeUndefined();

  // «Удержание личности» держит моб: спасбросок бросает мастер.
  ack(await gm.send({ type: 'mobDice', dice: 'self' }));
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], what: { known: 'bless', slot: 1 }, from: foe } }));
  random.mockClear();
  ack(await health(foe, { kind: 'damage', amount: 12 }));
  expect(ask()).toMatchObject({ kind: 'save', to: foe, secret: true });
  expect(player.view.prompts).toBeUndefined();
  expect(player.view.rolling).toBeUndefined();
  // Стол снова бросает за мобов, но этот вопрос уже задан.
  ack(await gm.send({ type: 'mobDice', dice: 'table' }));
  expect([gm.view.prompts, random.mock.calls]).toMatchObject([[{ to: foe }], []]);
  expect(await roll(self(999), gm)).toMatchObject({ reason: 'roll' });
  dice(18);
  ack(await roll(undefined, gm));
  expect(token(gm, hero).effects?.some(e => e.key === 'bless')).toBe(true);
});

it('настройка кубиков: только своя, живёт в сцене и чужим не видна', async () => {
  const { gm, player, guest, tv, hero, friend, foe } = await table({ own: 'table' });
  const entries = gm.view.log!.length;
  expect(await guest.send({ type: 'habit', id: hero, dice: 'hand' })).toEqual(refused('access'));
  expect(await gm.send({ type: 'habit', id: foe, dice: 'hand' })).toEqual(refused('access'));
  ack(await player.send({ type: 'habit', id: hero, dice: 'self', chase: 'ask' }));
  expect(token(player)).toMatchObject({ dice: 'self', chase: 'ask' });
  expect(token(gm, hero)).toMatchObject({ dice: 'self', chase: 'ask' });
  for (const client of [guest, tv]) expect(JSON.stringify(client.view.tokens.filter(t => t.id !== client.view.self))).not.toMatch(/"dice"|"chase"/);
  expect(gm.view.log).toHaveLength(entries);
  expect(token(gm, friend).dice).toBeUndefined();
});

// PHB RU, с. 197. Один план на три способа: телефон стола, лист и стол.
it('спасбросок от смерти своими кубиками: план хозяину в свой ход, 999 не проходит', async () => {
  const { gm, player, guest, tv, turn, health, hero, foe, roll:save } = await table({ more: { ...more, deathSave: 1 } });
  await turn(foe);
  ack(await health(hero, { kind: 'damage', amount: 60 }));
  expect(player.view.prompts).toBeUndefined();
  await turn(hero);
  expect(player.view.prompts).toMatchObject([{ kind:'save', label:'Спасбросок от смерти', plan:{ groups:[{ flat:1,dice:[{d:20}] }] } }]);
  expect(gm.view.prompts?.[0]?.id).toBe(player.view.prompts?.[0]?.id);
  for (const client of [guest,tv]) expect(client.view.prompts).toBeUndefined();
  for (const [input, limits] of [[self(999), { min: 2, max: 21 }], [hand(999), { min: 1, max: 20 }], [{ by: 'hand', sums: [999] }, { min: 1, max: 20 }]] as const) {
    expect(await save(input as RollInput)).toEqual(bad(limits));
  }
  expect(await health(hero, { kind: 'deathSave', face: 9, total: 30 }, player)).toMatchObject({ type:'reject', reason:'waiting' });
  expect(player.view.sheet!.deathSaves).toEqual({ ok: 0, fail: 0 });
  random.mockClear();
  ack(await save(hand(9)));
  expect(random).not.toHaveBeenCalled();
  expect(player.view.sheet!.deathSaves).toEqual({ ok: 1, fail: 0 });
  expect([token(player).deathRoll, token(player).deathTotal, player.view.prompts]).toEqual([9, 10, undefined]);
  expect(gm.view.log!.at(-1)!.notes).toEqual(['Лия: спасбросок от смерти, 10 вручную']);
  await turn(foe);
  await turn(hero);
  ack(await save(self(21)));
  expect(token(player)).toMatchObject({ health: { current: 1 }, deathRoll: 20 });
});

// PHB RU, с. 173 и 189.
it('инициатива: прибавку знает лист, гость называет свою, ГМ вписывает любое число', async () => {
  const { gm, player, guest, hero, friend, foe } = await table();
  await gather(gm);
  type Roll = Extract<Command, { type: 'initiativeRoll' }>['roll'];
  const enter = (by: Client, id: string, roll: Roll) => by.send({ type: 'initiativeRoll', context: by.view.locationId!, call: by.view.initiativeCall!.id,
    id, previous: gm.view.initiativeCall!.entries[id]?.id ?? null, roll });
  for (const [roll, limits] of [[{ kind: 'physical', total: 999 }, { min: 4, max: 23 }], [{ kind: 'physical', total: 3 }, { min: 4, max: 23 }],
    [{ kind: 'hand', input: self(999) }, { min: 4, max: 23 }], [{ kind: 'hand', input: hand(999) }, { min: 1, max: 20 }],
    [{ kind: 'hand', mode: 'advantage', input: hand(5) }, { min: 1, max: 20 }]] as const) {
    expect(await enter(player, hero, roll as Roll)).toEqual(bad(limits));
  }
  expect(await enter(player, hero, { kind: 'hand', input: hand(5), bonus: 9 })).toEqual(refused('access'));
  expect(Object.keys(gm.view.initiativeCall!.entries)).toEqual([foe]);
  random.mockClear();
  ack(await enter(player, hero, { kind: 'hand', mode: 'advantage', input: hand(5, 16) }));
  expect(random).not.toHaveBeenCalled();
  expect(gm.view.initiativeCall!.entries[hero]).toMatchObject({ kind: 'digital', by: 'hand', faces: [5, 16], bonus: 3, total: 19 });

  for (const roll of [{ kind: 'physical', total: 999 }, { kind: 'physical', total: -15 }, { kind: 'digital', mode: 'normal', bonus: 999 }, { kind: 'hand', bonus: 40, input: hand(5) }] as Roll[]) {
    expect(await enter(guest, friend, roll)).toEqual(bad({ min: -14, max: 35 }));
  }
  ack(await enter(guest, friend, { kind: 'hand', bonus: 2, input: self(14) }));
  expect(gm.view.initiativeCall!.entries[friend]).toMatchObject({ kind: 'physical', total: 14 });
  ack(await enter(gm, foe, { kind: 'physical', total: 999 }));
});

// around-combat.md. Сложность и ответы знает только ГМ, бой просьбы не ждёт.
it('ГМ просит проверку: каждый бросает сам, чужих итогов и сложности не видит никто', async () => {
  const { gm, player, guest, tv, turn, roll, hero, friend, foe, act } = await table();
  await turn(foe);
  const request = (rest: object = {}) => ({ type: 'askCheck', ids: [hero, friend], skill: 'perception', dc: 37, secret: false, ...rest }) as Extract<Command, { type: 'askCheck' }>;
  expect(await player.send(request())).toEqual(refused('access'));
  expect(await gm.send(request({ ids: [hero, foe] }))).toEqual(refused('access'));
  ack(await gm.send(request()));
  const [mine, other] = gm.view.prompts!;
  expect([mine, other]).toMatchObject([{ kind: 'check', asked: true, to: hero, dc: 37, label: 'Внимательность', plan: { kind: 'check', groups: [{ flat: 4, dice: [{ d: 20 }] }] } },
    { kind: 'check', to: friend, dc: 37, plan: { groups: [{ flat: 0, dice: [{ d: 20 }] }] } }]);
  expect([player.view.prompts!.map(p => p.to), guest.view.prompts!.map(p => p.to)]).toEqual([[hero], [friend]]);
  expect([player.view.rolling, guest.view.rolling, tv.view.rolling]).toEqual([[{ id: hero, label: 'Внимательность' }], undefined, undefined]);
  // Бой идёт дальше.
  dice(2);
  ack(await act('longsword'));
  await turn(hero);
  expect(gm.view.prompts).toHaveLength(2);

  expect(await roll(self(999), player, mine)).toEqual(bad({ min: 5, max: 24 }));
  expect(await roll(hand(14), guest, mine)).toEqual(refused('access'));
  ack(await roll(hand(14), player, mine));
  expect(player.view.outcome).toMatchObject({ actor: hero, label: 'Внимательность', results: [{ id: hero, check: { by: 'hand', natural: 14, total: 18 } }] });
  expect(gm.view.outcome!.results).toMatchObject([{ dc: 37, passed: false, check: { total: 18 } }]);
  const { request: number } = gm.view.outcome!;
  expect(gm.view.log!.at(-1)!.notes).toEqual(['Лия: Внимательность, 18 против 37 вручную, провал']);
  // За второго отвечает мастер, и бросает стол.
  dice(17);
  ack(await roll(undefined, gm, other));
  expect(gm.view.outcome).toMatchObject({ request: number, results: [{ id: friend, dc: 37, passed: false, check: { total: 17 } }] });
  expect(gm.view.prompts).toBeUndefined();
  expect(guest.view.outcome!.results).toMatchObject([{ id: friend, check: { total: 17 } }]);
  for (const client of [player, guest, tv]) {
    // Сложность собственных заклинаний на карточках игрок знает и сам.
    const text = JSON.stringify(client.traffic, (key, value) => key === 'battle' ? undefined : value);
    for (const field of ['"dc"', '"passed"', '"request"']) expect(text, field).not.toContain(field);
    expect(text).not.toMatch(/[:,[]37[,}\]]/);
  }
  expect(JSON.stringify([guest.traffic, tv.traffic])).not.toMatch(/Внимательность.*"total":18|"total":18.*Внимательность/);
  expect(JSON.stringify([player.traffic, tv.traffic])).not.toContain('"total":17');

  // Тайная: игрок бросает, итог узнаёт один мастер. Отмена просьбы забирает и вопросы.
  ack(await gm.send(request({ ids: [hero], dc: null, secret: true })));
  expect(player.view.prompts).toMatchObject([{ kind: 'check', quiet: true }]);
  const seen = player.traffic.length;
  ack(await roll(self(21), player));
  expect(gm.view.outcome).toMatchObject({ secret: true, results: [{ check: { kind: 'physical', total: 21, natural: 17 } }] });
  expect(gm.view.outcome!.results[0]).not.toHaveProperty('passed');
  expect(JSON.stringify(player.traffic.slice(seen))).not.toContain('"outcome"');
  ack(await gm.send(request()));
  ack(await gm.send({ type: 'undo', id: gm.view.log!.at(-1)!.id }));
  expect([gm.view.prompts, player.view.prompts]).toEqual([undefined, undefined]);
});

// PHB RU, с. 173–179, 291 и 292.
it('проверка вне боя: бонус из листа, помеха отравленного, итог себе и мастеру, в бою нельзя', async () => {
  const { gm, player, guest, tv, turn, hero, friend, foe, roll, health } = await table({ own: 'table' });
  expect(gm.view.turn).toBeNull();
  const check = (skill: string, by = player, id = hero) => by.send({ type: 'check', id, skill } as Command);
  dice(11);
  random.mockClear();
  ack(await check('survival'));
  expect(random).toHaveBeenCalledTimes(1);
  expect(player.view.outcome).toMatchObject({ label: 'Выживание', results: [{ id: hero, check: { formula: '1d20+4', total: 15 } }] });
  expect(gm.view.outcome!.results[0]).not.toHaveProperty('passed');
  for (const client of [guest, tv]) expect(client.view.outcome).toBeUndefined();
  expect(await check('survival', guest)).toEqual(refused('access'));

  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], what: { condition: 'poisoned' }, from: hero } } as Command));
  ack(await player.send({ type: 'habit', id: hero, dice: 'hand' }));
  ack(await check('stealth'));
  // Передумал: новый навык занимает место прежнего.
  ack(await check('athletics'));
  expect(gm.view.prompts).toMatchObject([{ label: 'Атлетика', plan: { mode: 'disadvantage', groups: [{ flat: 1, dice: [{ d: 20 }, { d: 20 }] }] } }]);
  expect(await roll(hand(12))).toEqual(bad({ min: 1, max: 20 }));
  ack(await roll(hand(12, 5)));
  expect(gm.view.outcome!.results).toMatchObject([{ check: { mode: 'disadvantage', natural: 5, total: 6, by: 'hand' }, why: ['Помеха: Отравлен'] }]);
  expect(player.view.outcome!.results[0]).not.toHaveProperty('why');

  ack(await check('stealth'));
  await turn(foe);
  expect(await check('stealth')).toEqual(refused('access'));
  await turn(null);
  ack(await health(friend, { kind: 'set', max: 20, current: 0, temp: 0 }));
  expect(await check('stealth', guest, friend)).toEqual(refused('down'));
});

// PHB RU, с. 197.
it('первая помощь своими кубиками: действие потрачено, бой ждёт числа помощника', async () => {
  const { gm, player, turn, hero, friend, foe, health, put, roll, ask } = await table();
  await put(friend, 2, 5);
  ack(await health(friend, { kind: 'set', max: 20, current: 0, temp: 0 }));
  await turn(hero);
  random.mockClear();
  ack(await play(player, hero, 'first-aid', { targets: [friend] }));
  expect(ask()).toMatchObject({ kind: 'check', to: hero, dc:10, label:'Первая помощь', plan: { groups: [{ flat: 4 }] } });
  expect(token(gm, hero).actions!.action).toBeNull();
  expect(await gm.send({ type: 'advance', id: hero, revision: gm.view.initiative!.revision })).toEqual(refused('waiting'));
  expect(await roll(self(999))).toEqual(bad({ min: 5, max: 24 }));
  ack(await roll(hand(6)));
  expect(gm.view.outcome).toMatchObject({ actor: hero, results: [{ id: friend, stable: true, check: { total: 10, by: 'hand' } }] });
  expect(token(gm, hero).actions!.action).toBe('used');
  expect(token(gm, friend).deathSaves).toMatchObject({ stable: true });
  // Стол бросил только срок, через который стабильный очнётся: 1к4 часа.
  expect(random).toHaveBeenCalledTimes(1);
  await turn(foe);
});

it('6.6. Встряску задаёт только ГМ по текущей концентрации. Урон и ход не нужны', async () => {
  const { gm, player, hero, foe, guest, tv, ask, roll, bless, turn } = await table();
  await turn(foe);
  await bless(foe);
  const held = token(gm, hero).effects!.find(e => e.concentration === e.uid)!;
  const target = token(gm, foe).effects!.find(e => e.concentration === held.uid)!;
  const shake = (uid = held.uid, by = gm) => by.send({ type: 'effect', change: { kind: 'shake', uid } });
  const before = token(gm, hero).health;
  expect(await shake(held.uid, player)).toMatchObject({ type: 'reject' });
  expect(await shake(target.uid)).toEqual(refused('stale'));
  ack(await shake());
  expect(ask()).toMatchObject({ kind: 'save', to: hero, ability: 'con', dc: 10, plan: { groups: [{ flat: 1 }] } });
  expect(await shake()).toMatchObject({ type: 'reject' });
  expect(gm.view.prompts).toHaveLength(1);
  expect(await roll(hand(21))).toMatchObject({ reason: 'roll' });
  ack(await roll(hand(9)));
  expect(token(gm, hero).effects).toContainEqual(held);
  ack(await shake());
  ack(await roll(hand(8)));
  expect(token(gm, hero).health).toEqual(before);
  expect(token(gm, foe).effects ?? []).not.toContainEqual(target);
  expect(await shake()).toEqual(refused('stale'));
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(token(gm, hero).effects).toContainEqual(held);
  expect(token(gm, foe).effects).toContainEqual(target);
  // 6.5. Даже в чужой ход можно прекратить концентрацию вместо броска.
  ack(await player.send({ type: 'adjust', id: hero, revision: player.view.sheet!.revision,
    context: player.view.locationId, change: { kind: 'endConcentration' } }));
  expect(gm.view.prompts).toBeUndefined();
  expect(token(gm, foe).effects ?? []).not.toContainEqual(target);
  ack(await gm.send({ type: 'mobDice', dice: 'self' }));
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], what: { known: 'bless', slot: 1 }, from: foe } }));
  ack(await shake(token(gm, foe).effects!.find(e => e.concentration === e.uid)!.uid));
  expect(ask()).toMatchObject({ to: foe, kind: 'save', secret: true });
  for (const client of [player, guest, tv]) expect(client.view.prompts).toBeUndefined();
});
