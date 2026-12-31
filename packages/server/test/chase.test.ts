import { randomInt } from 'node:crypto';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import type { Creature } from '@vtt/shared/table/bestiary.ts';
import { movementBudget } from '@vtt/shared/table/actions.ts';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import type { Lighting } from '@vtt/shared/table/lighting.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, coord, defaultGrid, type Command } from '@vtt/shared/table/protocol.ts';
import { play, answer as choose } from './battle-play.ts';
import { handlers, type Ctx } from '../src/modules.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { surprise } from '../src/battle-queue.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
const dice = (...faces: number[]) => { for (const face of faces) random.mockReturnValueOnce(face); };
const setupEntry = handlers.habit!;
afterEach(() => { handlers.habit = setupEntry; random.mockReset(); });

const weapon = (id: string, name: string, damage: string, rest: Partial<HeroProfile['attacks'][number]> = {}): HeroProfile['attacks'][number] =>
  ({ id, name, toHit: 9, critFrom: 20, offHand: false, damageType: 'slashing', reach: 5, damage, magical: true, ...rest });
const armed = { attacks: [...profile.attacks, weapon('dagger', 'Кинжал', '1d4+3'), weapon('sword', 'Длинный меч', '1d8+4'), weapon('second', 'Топор', '1d6+4', { offHand: true })] };
const wizard = { ...armed, spells: [...profile.spells, { ...profile.spells[0]!, id: 'shield', level: 1, economy: 'reaction' as const, save: null }] };
const spent = { slots: { max: [4, 0, 0, 0, 0, 0, 0, 0, 0], used: [4, 0, 0, 0, 0, 0, 0, 0, 0] } };

/** Лия в (2, 4), КД 12, Ивар в (2, 6), гоблин в (3, 4). */
async function table(options: Parameters<typeof battle>[0] = {}) {
  const game = await battle(options), { gm } = game;
  const log = () => gm.view.log!, from = log().length;
  return {
    ...game,
    /** Записи журнала с начала проверки. */
    told: () => log().slice(from).filter(e => ['walk', 'chase', 'place', 'move'].includes(e.cause)).map(e => e.title),
    notes: () => log().slice(from).flatMap(e => e.notes ?? []),
    strikes: () => log().filter(e => e.cause === 'chase' && !e.undone).map(e => [e.actor, e.outcome!.label]),
    at: (id: string, client: Client = gm) => { const { x, y } = token(client, id); return [x, y]; },
    hp: (id: string) => token(gm, id).health!.current,
    reacted: (id: string) => !!token(gm, id).actions?.reaction,
    add: async (kind: string, x: number, y: number) => ack(await gm.send({ ...monsterDetails(kind)!.mob, type: 'add', hidden: false, at: { x, y } })).id!,
    act: async (id: string, kind: 'reaction' | 'disengage') => ack(await gm.send({ type: 'action', id, change: { kind }, revision: token(gm, id).actions?.revision ?? 0,
      initiativeRevision: gm.view.initiative!.revision })),
    use: async (key: string, does = 'base:disengage') => {
      const { player, hero } = game;
      const first = await play(player,hero,key);
      if (first.type !== 'ack') return first;
      const which = new Map([['base:disengage','Отход'],['base:dash','Рывок'],['base:hide','Спрятаться']]).get(does);
      if (which) return choose(player,which);
      const q = player.view.prompts![0]!;
      return player.send({ type:'answerPrompt', id:hero, prompt:q.id, choice:does, context:player.view.locationId });
    },
    nimble: async () => {
      const done = await play(gm,game.foe,'Ловкий побег');
      // Прятаться на виду нельзя: остаётся один «Отход», и стол о нём не спрашивает.
      return gm.view.prompts?.length ? choose(gm,'Отход') : done;
    },
    quickly: (id: string, by: Client = gm) => by.send({ type: 'action', id, change: { kind: 'bonus', does: 'disengage' }, revision: token(gm, id).actions?.revision ?? 0,
      initiativeRevision: gm.view.initiative!.revision }),
    walk: (id: string, x: number, y: number, by: Client = gm, extra: object = {}) => {
      const { x: fromX, y: fromY, actions } = token(by, id), { turn, initiative } = by.view;
      return by.send({ type: 'move', id, turn, from: { x: fromX, y: fromY }, at: { x, y }, context: by.view.locationId, revision: actions?.revision ?? 0,
        initiativeRevision: initiative!.revision, ...extra } as Command);
    },
    run: async (work: (ctx: Ctx) => void) => {
      handlers.habit = (_cmd, ctx) => { work(ctx); };
      ack(await gm.send({ type: 'habit', id: game.hero, chase: 'auto' }));
      handlers.habit = setupEntry;
    },
  };
}

// PHB RU, с. 190 и 195: удар прямо перед выходом, реакцией, одной рукопашной атакой.
it('моб бьёт сам до шага и тратит реакцию, второй раз за ход уже не бьёт', async () => {
  const { gm, player, tv, hero, foe, turn, walk, at, hp, reacted, told, strikes } = await table();
  await turn(hero);
  dice(15, 4);
  ack(await walk(hero, 1, 4, player));
  expect([at(hero), hp(hero), reacted(foe), gm.view.pendingMove]).toEqual([[1, 4], 54, true, undefined]);
  expect([told(), strikes()]).toEqual([['Удар вслед', 'Перемещение'], [[foe, 'Скимитар']]]);
  expect(token(gm, hero).movement!.spent).toBe(5);
  for (const client of [player, tv]) expect(client.view.outcome ?? client.traffic.flatMap(m => m.type === 'view' && m.view.outcome ? [m.view.outcome] : []).at(-1))
    .toMatchObject({ actor: foe, cause: 'chase', results: [{ id: hero, hit: true, amount: 6 }] });
  ack(await walk(hero, 2, 4, player));
  ack(await walk(hero, 1, 4, player));
  expect(strikes()).toHaveLength(1);
});

it('упала от удара: стоит на месте, движение цело, ход её', async () => {
  const { gm, player, hero, turn, walk, at, notes } = await table({ hp: { current: 3, max: 60, temp: 0 } });
  await turn(hero);
  dice(15, 4);
  ack(await walk(hero, 0, 4, player));
  expect([at(hero), token(gm, hero).movement!.spent, gm.view.turn, token(gm, hero).health!.current]).toEqual([[2, 4], 0, hero, 0]);
  expect(notes()).toContain('Движение прервано');
});

it('двое бьют по очереди инициативы, третий реакцию уже потратил. Кто сбит с ног, ни от кого не ушёл', async () => {
  const { gm, player, hero, foe, turn, walk, at, act, add, strikes, reacted, answer } = await table({ kind: 'wolf' });
  const pack = [foe, await add('wolf', 3, 3), await add('wolf', 3, 5)];
  await turn(hero);
  const { order } = gm.view.initiative!, [late, ...others] = [...pack].sort((a, b) => order.indexOf(a) - order.indexOf(b));
  await act(late!, 'reaction');
  // «Тактика стаи»: два кубика на удар.
  dice(2, 2, 2, 2);
  ack(await walk(hero, 1, 4, player));
  expect([at(hero), strikes().map(([id]) => id)]).toEqual([[1, 4], others]);

  await turn(foe);
  for (const id of pack) await turn(id);
  ack(await gm.send({ type: 'move', id: hero, turn: gm.view.turn, from: { x: 1, y: 4 }, at: { x: 2, y: 4 }, relocate: true }));
  await turn(hero);
  dice(15, 15, 1, 1, 1);
  ack(await walk(hero, 1, 4, player));
  expect([at(hero), strikes().length, pack.filter(reacted).length]).toEqual([[2, 4], 3, 1]);
});

it('герой бьёт сам оружием с большим средним уроном', async () => {
  const { player, hero, foe, turn, walk, at, hp, strikes, reacted } = await table({ foe: { hp: 50 }, more: armed });
  expect(token(player).chase).toBe('auto');
  await turn(foe);
  dice(15, 5);
  ack(await walk(foe, 4, 4));
  expect([at(foe), hp(foe), strikes(), reacted(hero)]).toEqual([[4, 4], 41, [[hero, 'Длинный меч']], true]);
});

it('укус на 10 и когти на 5: удар один, укусом, при выходе за 10. Топот слона только для лежащего', async () => {
  const { gm, player, hero, foe, turn, walk, strikes } = await table({ kind: 'young-red-dragon' });
  await turn(hero);
  dice(2);
  ack(await walk(hero, 0, 4, player));
  expect(strikes()).toEqual([[foe, 'Укус']]);
  expect(gm.view.trail).toBeUndefined();
  expect(token(gm, hero).movement!.spent).toBe(10);
  const other = await table({ kind: 'elephant' });
  // Независимая проверка обоих вариантов из записи слона на столе.
  const stomp = await table({ kind:'elephant' });
  await stomp.turn(stomp.hero);
  ack(await stomp.gm.send({ type:'action', id:stomp.hero, change:{kind:'prone'}, revision:token(stomp.gm,stomp.hero).actions?.revision ?? 0,
    initiativeRevision:stomp.gm.view.initiative!.revision }));
  dice(2,2);
  ack(await stomp.walk(stomp.hero,1,4,stomp.player));
  expect(stomp.strikes()).toEqual([[stomp.foe,'Топот']]);
  await other.turn(other.hero);
  dice(2);
  ack(await other.walk(other.hero, 1, 4, other.player));
  expect(other.strikes()).toEqual([[other.foe, 'Удар бивнями']]);
});

it('со «Щитом» и ячейкой герой решает сам: путь ждёт, «Не бить» реакции не тратит', async () => {
  const { gm, player, guest, tv, hero, foe, turn, walk, at, strikes, reacted, answer } = await table({ more: wizard });
  await turn(foe);
  ack(await walk(foe, 5, 4));
  expect(at(foe)).toEqual([3, 4]);
  expect(player.view.prompts).toMatchObject([{ kind: 'reaction', to: hero, by: foe, label: 'Длинный меч', choices: [{ id: 'strike', label: 'Ударить' }, { id: 'pass', pass: true }] }]);
  for (const client of [guest, tv]) expect([client.view.prompts, JSON.stringify(client.traffic).includes('Ударить')]).toEqual([undefined, false]);
  expect(await gm.send({ type: 'opportunities', enabled: true, by: 'gm' })).toMatchObject({ reason: 'waiting' });
  expect(await gm.send({ type: 'turn', id: hero })).toMatchObject({ reason: 'waiting' });
  ack(await answer('pass'));
  expect([at(foe), strikes(), reacted(hero), gm.view.prompts]).toEqual([[5, 4], [], false, undefined]);
});

it('ответ «Ударить» после перезапуска: вопрос на месте, удар один', async () => {
  const path = database(), { app, login, hero, foe, turn, walk } = await table({ path, foe: { hp: 50 }, more: wizard });
  await turn(foe);
  ack(await walk(foe, 5, 4));
  await app.close();
  const { app: again, gm } = await setup(path), phone = await connect(again);
  ack(await phone.send({ type: 'login', key: login.key! }));
  const { id } = phone.view.prompts![0]!;
  dice(15, 5);
  ack(await phone.send({ type: 'answerPrompt', id: hero, prompt: id, choice: 'strike', context: gm.view.locationId }));
  expect(token(gm, foe)).toMatchObject({ x: 5, y: 4, health: { current: 41 } });
  expect(gm.view.log!.filter(e => e.cause === 'chase')).toHaveLength(1);
  expect(token(gm, hero).actions?.reaction).toBe(true);
  expect(await phone.send({ type: 'answerPrompt', id: hero, prompt: id, choice: 'strike', context: gm.view.locationId })).toMatchObject({ reason: 'stale' });
});

it('пока вопрос открыт, гоблина не переставить: отмена шага снимает и вопрос, реакция цела', async () => {
  const { gm, hero, foe, turn, put, walk, at, strikes, reacted } = await table({ more: wizard });
  await turn(foe);
  ack(await walk(foe, 5, 4));
  // Чужой ход стоит на вопросе: сначала снять шаг, потом двигать фигуру.
  expect(await gm.send({ type: 'move', id: foe, turn: foe, relocate: true, from: { x: 3, y: 4 }, at: { x: 10, y: 4 } })).toMatchObject({ reason: 'waiting' });
  ack(await gm.send({ type: 'undo', id: gm.view.combatUndo! }));
  await put(foe, 10, 4);
  expect([at(foe), strikes(), reacted(hero), gm.view.prompts]).toEqual([[10, 4], [], false, undefined]);

  await put(foe, 3, 4);
  ack(await walk(foe, 5, 4));
  expect(gm.view.prompts).toHaveLength(1);
  ack(await gm.send({ type: 'undo', id: gm.view.combatUndo! }));
  expect([at(foe), gm.view.prompts]).toEqual([[3, 4], undefined]);
  await turn(hero);
});

it('двое героев: кто ответил позже, всё равно бьёт в свою очередь. Кости игрок кидает сам, за молчащего отвечает ГМ', async () => {
  const { app, gm, player, code, hero, foe, turn, put, walk, at, strikes } = await table({ foe: { hp: 90 }, more: wizard });
  const phone = await connect(app);
  const kai = ack(await phone.send({ type: 'join', code, name: 'Кай', speed: 30, color: colors[2], profile: { ...profile, ...wizard, characterId: 'kai', name: 'Кай' } })).id!;
  await put(kai, 2, 5);
  ack(await phone.send({ type: 'habit', id: kai, dice: 'hand' }));
  await turn(foe);
  ack(await walk(foe, 5, 4));
  const asked = gm.view.prompts!.map(p => p.to), last = asked[1]!;
  expect(asked.toSorted()).toEqual([hero, kai].toSorted());
  const reply = (id: string) => gm.send({ type: 'answerPrompt', id, prompt: gm.view.prompts!.find(p => p.to === id)!.id, choice: 'strike', context: gm.view.locationId });
  ack(await reply(last));
  expect([at(foe), gm.view.prompts!.map(p => p.to)]).toEqual([[3, 4], [asked[0]]]);
  ack(await reply(asked[0]!));
  // Свои кости у Кая: атака и урон.
  while (gm.view.prompts) ack(await gm.send({ type: 'answerPrompt', id: kai, prompt: phone.view.prompts![0]!.id, choice: 'roll', context: gm.view.locationId,
    roll: { by: 'hand', faces: [phone.view.prompts![0]!.plan!.kind === 'attack' ? 15 : 8] } }));
  expect([at(foe), strikes().map(([id]) => id), player.view.prompts]).toEqual([[5, 4], asked, undefined]);
});

// SRD 5.1, с. 372, 377, 385: Flyby. По земле сова уходит, как все.
it('«Облёт»: улетающую сову не бьют и героя не спрашивают, уходящую пешком бьют', async () => {
  const aloft = (game: Awaited<ReturnType<typeof table>>) => game.gm.send({ type: 'action', id: game.foe, change: { kind: 'mode', mode: 'fly' },
    revision: token(game.gm, game.foe).actions?.revision ?? 0, initiativeRevision: game.gm.view.initiative!.revision });
  for (const kind of ['giant-owl', 'owl', 'flying-snake']) for (const more of [armed, wizard]) {
    const game = await table({ kind, foe: { hp: 50 }, more }), { gm, player, tv, hero, foe, turn, walk, at, strikes, reacted } = game;
    await turn(foe);
    const seen = () => token(player, foe);
    expect(seen().aloft).toBeUndefined();
    ack(await aloft(game));
    expect([token(gm, foe).aloft, seen().aloft, token(tv, foe).aloft]).toEqual([true, true, undefined]);
    for (const key of ['stats', 'movement', 'effects', 'health']) expect(seen()).not.toHaveProperty(key);
    ack(await walk(foe, 7, 4));
    expect([at(foe), strikes(), reacted(hero), player.view.prompts], kind).toEqual([[7, 4], [], false, undefined]);
    expect([gm, player, tv].map(({ view }) => view.flyby)).toEqual([[foe], undefined, undefined]);
  }
  const game = await table({ kind: 'giant-owl', foe: { hp: 50 }, more: armed }), { gm, hero, foe, turn, walk, at, strikes, reacted } = game;
  // Сова большая: её левый край выходит из досягаемости Лии на первом же шаге, на него хватает и 5 футов.
  await turn(foe);
  dice(2);
  ack(await walk(foe, 4, 4));
  expect([at(foe), strikes(), reacted(hero)]).toEqual([[4, 4], [[hero, 'Длинный меч']], true]);
  // «Решаю я»: улетающую сову ГМу решать нечего.
  ack(await gm.send({ type: 'opportunities', enabled: true, by: 'gm' }));
  await game.put(foe, 3, 4);
  await turn(hero);
  await turn(foe);
  ack(await aloft(game));
  ack(await walk(foe, 7, 4));
  expect([at(foe), gm.view.pendingMove]).toEqual([[7, 4], undefined]);
});

// Полёт есть у многих, «Облёт» у троих.
it('летящего без «Облёта» бьют', async () => {
  const { gm, hero, foe, turn, walk, strikes } = await table({ kind: 'eagle', foe: { hp: 50 }, more: armed });
  await turn(foe);
  ack(await gm.send({ type: 'action', id: foe, change: { kind: 'mode', mode: 'fly' }, revision: token(gm, foe).actions?.revision ?? 0,
    initiativeRevision: gm.view.initiative!.revision }));
  dice(2);
  ack(await walk(foe, 7, 4));
  expect([strikes(), gm.view.flyby]).toEqual([[[hero, 'Длинный меч']], []]);
});

// PHB RU, с. 189, 192, 195.
it('«Отход», толчок, перенос, шаг внутри досягаемости и «Врасплох» — ударов нет', async () => {
  const { gm, hero, foe, turn, walk, put, act, run, at, strikes, reacted } = await table();
  await turn(hero);
  ack(await walk(hero, 2, 3));
  expect(at(hero)).toEqual([2, 3]);
  ack(await walk(hero, 2, 4));
  ack(await gm.send({ type: 'push', id: hero, at: { x: 0, y: 4 }, context: gm.view.locationId }));
  expect(at(hero)).toEqual([0, 4]);
  await put(hero, 2, 4);
  await put(hero, 1, 4);
  await put(hero, 2, 4);
  await act(hero, 'disengage');
  ack(await walk(hero, 1, 4));
  await put(hero, 2, 4);
  await turn(hero);
  await run(({ campaign, scene }) => surprise(campaign, scene, [foe]));
  ack(await walk(hero, 1, 4));
  expect([at(hero), strikes(), reacted(foe)]).toEqual([[1, 4], [], false]);
});

type Card = HeroProfile['abilities'][number];
const quick = (key: string, does?: Card['does']): Card => ({ id: key + '#0', key, name: 'Хитрое действие', economy: 'bonus', addsAction: false, perTurn: null, cost: null, ...(does && { does }) });
const cunning = (does?: Card['does']) => ({ more: { ...armed, abilities: [...profile.abilities, quick('cunning-action', does)] } });
const ways = ['base:dash', 'base:disengage', 'base:hide'];

// PHB 2014, с. 78, 96; PHB RU, с. 192: «Отход» действует до конца хода, чем бы за него ни заплатили.
it('«Отход» бонусным действием: никто не бьёт до конца хода, основное действие цело', async () => {
  const { gm, player, hero, foe, turn, walk, put, use, strikes, reacted } = await table(cunning('base:disengage'));
  await turn(hero);
  expect(player.view.riskyCells).toContain(coord({ x: 1, y: 4 }));
  ack(await use('cunning-action'));
  expect([token(player).actions, player.view.riskyCells, gm.view.prompts]).toMatchObject([{ action: null, bonus: true, disengaged: true }, undefined, undefined]);
  ack(await walk(hero, 1, 4, player));
  expect([strikes(), reacted(foe)]).toEqual([[], false]);
  await put(hero, 2, 4);
  await turn(hero);
  dice(2);
  ack(await walk(hero, 1, 4, player));
  expect([token(player).actions!.disengaged, strikes()]).toEqual([undefined, [[foe, 'Скимитар']]]);
});

it('«Хитрое действие»: выбран «Отход» — не бьют, «Рывок» — лишнее движение и удар, чего на карточке нет — отказ', async () => {
  const { gm, player, hero, foe, turn, walk, put, use, strikes } = await table(cunning(ways));
  await turn(hero);
  expect(await use('cunning-action', 'base:dodge')).toMatchObject({ reason: 'answer' });
  expect(token(player).actions?.bonus ?? false).toBe(false);
  ack(await choose(player,'Отход'));
  expect(gm.view.log!.at(-1)).toMatchObject({ about: 'Хитрое действие: Отход' });
  ack(await walk(hero, 1, 4, player));
  expect(strikes()).toEqual([]);
  await put(hero, 2, 4);
  await turn(hero);
  ack(await use('cunning-action', 'base:dash'));
  expect([movementBudget(token(player)), token(player).actions]).toMatchObject([2 * profile.speed, { action: null, dashed: 1 }]);
  dice(2);
  ack(await walk(hero, 1, 4, player));
  expect([strikes(), gm.view.prompts]).toEqual([[[foe, 'Скимитар']], undefined]);
  // Прятаться можно только в укрытии, и выбор засады ведёт к обычному броску Скрытности.
  await turn(hero);
  ack(await gm.send({ type: 'zone', layer: 'cover', on: true, context: gm.view.locationId!, mapRevision: gm.view.mapRevision!,
    shape: { kind: 'rect', points: [{ x: 1, y: 4 }, { x: 1, y: 4 }], radius: 0 } }));
  ack(await use('cunning-action', 'base:hide'));
  expect(gm.view.log!.at(-1)?.about ?? gm.view.prompts?.[0]?.label).toMatch(/Засада|Скрытность/);
  expect(token(player).actions!.bonus).toBe(true);
});

// SRD 5.1, с. 315: «Ловкий побег».
it('гоблин ударил и отошёл «Ловким побегом»: герой не бьёт. Отмена возвращает и бонусное, и удар', async () => {
  const { gm, hero, foe, turn, strike, walk, nimble, put, strikes, reacted } = await table({ more: armed, foe: { hp: 50 } });
  await turn(foe);
  dice(2);
  ack(await strike());
  ack(await nimble());
  expect(token(gm, foe).actions).toMatchObject({ action: 'used', bonus: true, disengaged: true });
  const entry = gm.view.log!.at(-1)!.id;
  ack(await walk(foe, 4, 4));
  expect([strikes(), reacted(hero)]).toEqual([[], false]);
  await put(foe, 3, 4);
  ack(await gm.send({ type: 'undo', id: entry }));
  expect(token(gm, foe).actions).toMatchObject({ action: 'used', bonus: false });
  expect(token(gm, foe).actions!.disengaged).toBeUndefined();
  dice(2);
  ack(await walk(foe, 4, 4));
  expect([strikes(), reacted(hero)]).toEqual([[[hero, 'Длинный меч']], true]);
});

it('ГМ отмечает «Отход» бонусным за героя, игрок сам себе — нет. Отметка переживает перезапуск, возврат бонусного её снимает', async () => {
  const path = database(), { app, gm, player, hero, turn, quickly, walk } = await table({ path });
  await turn(hero);
  expect(await quickly(hero, player)).toMatchObject({ reason: 'access' });
  ack(await quickly(hero));
  await app.close();
  const { gm: after } = await setup(path);
  expect(token(after, hero).actions).toMatchObject({ action: null, bonus: true, disengaged: true });
  ack(await after.send({ type: 'move', id: hero, turn: hero, from: { x: 2, y: 4 }, at: { x: 1, y: 4 }, context: after.view.locationId,
    revision: token(after, hero).actions!.revision, initiativeRevision: after.view.initiative!.revision }));
  expect(after.view.log!.some(e => e.cause === 'chase')).toBe(false);
  ack(await after.send({ type: 'action', id: hero, change: { kind: 'restoreBonus' }, revision: token(after, hero).actions!.revision, initiativeRevision: after.view.initiative!.revision }));
  expect(token(after, hero).actions!.disengaged).toBeUndefined();
});

it('скрытый моб не бьёт и себя не выдаёт, невидимого герою решает мастер', async () => {
  const { gm, player, tv, hero, foe, turn, walk, at, strikes, notes, reacted } = await table({ foe: { hidden: true } });
  await turn(hero);
  expect(player.view.riskyCells).toEqual([]);
  ack(await walk(hero, 1, 4, player));
  expect([at(hero), strikes(), notes(), reacted(foe)]).toEqual([[1, 4], [], [], false]);
  for (const client of [player, tv]) expect(JSON.stringify(client.traffic)).not.toContain(foe);

  const dim = await table(), closed = { x: 3, y: 4 };
  ack(await dim.gm.send({ type: 'fog', mask: paintFog(fillFog(defaultGrid, true), defaultGrid, { kind: 'brush', points: [closed], radius: 0 }, false),
    context: dim.gm.view.locationId, revision: dim.gm.view.fogRevision!, mapRevision: dim.gm.view.mapRevision! }));
  await dim.turn(dim.hero);
  expect(dim.player.view.riskyCells).not.toContain(coord({ x: 1, y: 4 }));
  ack(await dim.walk(dim.hero, 1, 4, dim.player));
  expect([dim.at(dim.hero), dim.strikes(), dim.reacted(dim.foe)]).toEqual([[1, 4], [], false]);
  expect(dim.notes()).toEqual(['Лия · гоблин: удар вслед вручную']);
  expect(dim.gm.view.pendingMove).toBeUndefined();
});

// PHB RU, с. 183 и 195.
it('в тёмном подземелье моб бьёт вслед того, кто у факела, и того, кого видит тёмным зрением', async () => {
  const dark = (gm: Client, sources: Lighting['sources'] = []) => gm.send({ type: 'lighting', context: gm.view.locationId, revision: gm.view.lightingRevision!,
    lighting: { ambient: 'dark', sources, darkvision: {} } });
  const torch = [{ at: { x: 2, y: 4 }, bright: 20, dim: 40 }], keen = { more: { ...armed, darkvision: 60 } };
  // У волка тёмного зрения нет: без факела он уходящего не видит.
  for (const [options, sources, blow] of [[{}, torch, 'Скимитар'], [keen, [], 'Скимитар'], [{ ...keen, kind: 'wolf' }, torch, 'Укус'], [{ ...keen, kind: 'wolf' }, [], undefined]] as const) {
    const { gm, player, hero, foe, turn, walk, at, strikes, reacted } = await table(options);
    ack(await dark(gm, [...sources]));
    await turn(hero);
    dice(2);
    ack(await walk(hero, 1, 4, player));
    expect([at(hero), strikes(), reacted(foe)]).toEqual([[1, 4], blow ? [[foe, blow]] : [], !!blow]);
    random.mockReset();
  }
});

it('нечем бить по карточке: путь идёт, реакция цела, мастеру строка', async () => {
  const { gm, player, hero, foe, turn, walk, at, put, strikes, notes, reacted } = await table();
  await put(foe, 12, 4);
  const { mob } = monsterDetails('goblin')!;
  const own = async (name: string, y: number, attacks?: Creature['attacks']) => ack(await gm.send({ ...mob, type: 'add', name, hidden: false, at: { x: 3, y },
    creature: attacks && { ...mob.creature!, srd: undefined, attacks } })).id!;
  const bare = await own('Страж', 4), homemade = await own('Рубака', 5, [{ name: 'Клинок', hit: 4, damage: '1d6+2', reach: 5 }]);
  await turn(hero);
  dice(2);
  ack(await walk(hero, 1, 4, player));
  // Вида урона в записи нет: его называет мастер, и путь продолжается.
  expect(gm.view.prompts).toMatchObject([{ to: homemade, kind: 'choose', label: 'Клинок' }]);
  expect(player.view.prompts).toBeUndefined();
  ack(await choose(gm, 'рубящий'));
  expect([at(hero), strikes(), [bare, homemade].map(reacted)]).toEqual([[1, 4], [[homemade, 'Клинок']], [false, true]]);
  expect(notes()).toEqual(['Лия · страж: удар вслед вручную']);
});

it('сначала удар, потом лава. Отмена удара возвращает хиты и реакцию, фигура на месте', async () => {
  const { gm, player, hero, foe, turn, walk, at, hp, told, reacted } = await table();
  ack(await gm.send({ type: 'place', context: gm.view.locationId, revision: gm.view.fieldRevision!, change: { kind: 'put', cells: [{ x: 1, y: 4 }],
    what: { custom: { name: 'Огонь', art: 'damage:fire', damage: { dice: '1d10', type: 'fire' } } } } }));
  await turn(hero);
  dice(15, 4, 7);
  ack(await walk(hero, 0, 4, player, { waypoints: [{ x: 1, y: 4 }] }));
  expect(told().slice(-4)).toEqual(['Удар вслед', 'Перемещение', 'Место на поле', 'Перемещение']);
  expect([at(hero), hp(hero)]).toEqual([[0, 4], 47]);
  ack(await gm.send({ type: 'undo', id: gm.view.log!.findLast(e => e.cause === 'chase')!.id }));
  expect([at(hero), hp(hero), reacted(foe)]).toEqual([[0, 4], 53, false]);
});

it('прежний порядок одной настройкой: ГМ решает о каждом выходе, без ударов совсем — третьей', async () => {
  const { gm, hero, foe, player, turn, walk, at, strikes } = await table({ more: armed });
  ack(await gm.send({ type: 'opportunities', enabled: true, by: 'gm' }));
  expect([gm.view.chaseBy, player.view.chaseBy]).toEqual(['gm', undefined]);
  await turn(foe);
  ack(await walk(foe, 4, 4));
  expect([at(foe), gm.view.pendingMove?.exits?.map(e => e.id)]).toEqual([[3, 4], [hero]]);
  expect(await gm.send({ type: 'opportunities', enabled: true, by: 'table' })).toMatchObject({ reason: 'pending' });
  ack(await gm.send({ type: 'answerPrompt' as const, id: 'gm', prompt: gm.view.pendingMove!.request, choice: 'choices', choices: [], context: gm.view.locationId }));
  expect([at(foe), strikes()]).toEqual([[4, 4], []]);
  ack(await gm.send({ type: 'opportunities', enabled: false }));
  expect(gm.view.chaseBy).toBe('gm');
  ack(await gm.send({ type: 'opportunities', enabled: false, by: 'table' }));
  await turn(foe);
  await turn(null);
  await turn(foe);
  ack(await walk(foe, 3, 4));
  ack(await walk(foe, 4, 4));
  expect([at(foe), strikes(), gm.view.pendingMove, gm.view.chaseBy]).toEqual([[4, 4], [], undefined, undefined]);
});

it('что сделает стол, видят хозяин и ГМ: без «Щита» бьёт, с ним спрашивает, без ячейки бьёт, выбор игрока сильнее', async () => {
  for (const [more, habit] of [[armed, 'auto'], [wizard, 'ask'], [{ ...wizard, ...spent }, 'auto']] as const) {
    const { gm, player, guest, tv, hero, friend } = await table({ more });
    expect([token(player).chase, token(gm, hero).chase, token(guest).chase, token(gm, friend).chase]).toEqual([habit, habit, 'auto', 'auto']);
    for (const client of [guest, tv]) expect(token(client, hero)).not.toHaveProperty('chase');
    expect(gm.view.tokens.filter(t => t.kind === 'mob' && 'chase' in t)).toEqual([]);
    const other = habit === 'ask' ? 'auto' : 'ask';
    ack(await player.send({ type: 'habit', id: hero, chase: other }));
    expect([token(player).chase, token(gm, hero).chase]).toEqual([other, other]);
  }
  const { hero, foe, turn, walk, at, strikes } = await table({ more: { ...wizard, ...spent } });
  await turn(foe);
  dice(2);
  ack(await walk(foe, 4, 4));
  expect([at(foe), strikes()]).toEqual([[4, 4], [[hero, 'Длинный меч']]]);
});

it('Удар, выбранный на выходе, можно снять отдельно, не возвращая путь и вопрос', async () => {
  const { gm, hero, foe, turn, walk, at, hp, reacted, answer } = await table({ foe: { hp: 50 }, more: wizard });
  await turn(foe);
  ack(await walk(foe, 5, 4));
  dice(15, 5);
  ack(await answer('strike'));
  expect([at(foe), hp(foe), reacted(hero)]).toEqual([[5, 4], 41, true]);
  const blow = gm.view.log!.findLast(e => e.cause === 'chase')!;
  ack(await gm.send({ type: 'undo', id: blow.id }));
  expect([at(foe), hp(foe), reacted(hero), gm.view.prompts]).toEqual([[5, 4], 50, false, undefined]);
});

it('удар вслед из-под занавеса: игрок видит свой бросок, а не слово «Ударить»', async () => {
  const { gm, player, hero, foe, turn, walk } = await table();
  ack(await player.send({ type: 'habit', id: hero, chase: 'ask' }));
  await turn(foe);
  ack(await walk(foe, 5, 4));
  const [prompt] = player.view.prompts!;
  expect(prompt!.kind).toBe('reaction');
  ack(await gm.send({ type: 'curtain', closed: true }));
  const { rolled } = ack(await player.send({ type: 'answerPrompt', id: hero, prompt: prompt!.id, choice: prompt!.choices.find(c => !c.pass)!.id, context: player.view.locationId } as Command));
  expect(rolled).toMatchObject({ attack: { total: expect.any(Number) }, hit: expect.any(Boolean) });
  expect(JSON.stringify(rolled)).not.toContain(foe);
});
