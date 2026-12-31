import { creatures } from '@garizs/dnd-core/data/creatures';
import { fliesBy } from '@garizs/dnd-core/creature';
import { damageTypes } from '@garizs/dnd-core/items';
import type { Ability, Skill } from '@garizs/dnd-core/mechanic';
import { buildMob, editBody } from '@garizs/dnd-core/mob';
import { editAct } from '@garizs/dnd-core/mob-acts';
import { setGift, setHeal, type GiftId } from '@garizs/dnd-core/mobTraits';
import { skills } from '@garizs/dnd-core/data/skills';
import { randomInt, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import Fastify from 'fastify';
import sharp from 'sharp';
import { expect, it, vi, type Mock } from 'vitest';
import { swarm } from '@vtt/shared/table/footprint.ts';
import { speedsOf } from '@vtt/shared/table/movement-speed.ts';
import { libraryClient, type OwnMobItem } from '@vtt/shared/table/library.ts';
import { colors, defaultGrid, type Command, type Token } from '@vtt/shared/table/protocol.ts';
import { kindOf, type SceneBoard } from '@vtt/shared/table/scenes.ts';
import { registerLibrary } from '../src/library.ts';
import { dossierOf } from '../src/mob-record.ts';
import { mobShelf, originOf } from '../src/mob-shelf.ts';
import { inspection } from '../src/journal.ts';
import { bonusOf, dexterityOf } from '../src/queue.ts';
import { openMain } from '../src/schema.ts';
import { artOf } from '../src/srd/art.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { srdDossier } from '../src/srd/dossier.ts';
import type { Campaign, Scene } from '../src/locations.ts';
import { tableWorld } from '../src/battle-world.ts';
import { cards } from '@garizs/dnd-core/engine/forecast';
import { conditionsOf } from '@vtt/shared/table/effects.ts';
import { chance, play } from './battle-play.ts';
import { battle, token } from './battle-fixture.ts';
import { ack, connect, database, lastSave, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<(min: number, max: number) => number>;

/* Свой моб: рецепт в библиотеке, готовая запись у фигуры. Подготовленные сцены идут за библиотекой, начатый бой — нет. */

type Table = Awaited<ReturnType<typeof setup>>;
type Client = Table['gm'];
const libraryOf = ({ app, key }: Pick<Table, 'app' | 'key'>) => libraryClient(async (url, init = {}) => {
  const answer = await app.inject({ method: (init.method ?? 'GET') as 'GET', url, payload: init.body as string | undefined,
    headers: { ...init.headers as Record<string, string>, authorization: 'Bearer ' + key } });
  return new Response(answer.statusCode === 204 ? null : answer.body, { status: answer.statusCode });
});
const place = async (gm: Client, { recipe, image, updatedAt, usedAt, id, kind, from, art, ...mob }: OwnMobItem, x: number, y: number, more: object = {}) =>
  ack(await gm.send({ ...mob, type: 'add', at: { x, y }, hidden: false, origin: { id, version: updatedAt }, ...more } as Command)).id!;
const edit = (mob: OwnMobItem, ...edits: Parameters<typeof editBody>[1][]): OwnMobItem => ({ ...mob, recipe: edits.reduce(editBody, mob.recipe) });
const scene = async (gm: Client, name: string) => ack(await gm.send({ type: 'createScene', name, music: null, prep: true } as Command)).id!;
const go = async (gm: Client, id: string) => ack(await gm.send({ type: 'selectScene', id }));
const boards = async ({ app, key }: Table) => (await app.inject({ url: '/api/table/scenes', headers: { authorization: 'Bearer ' + key } })).json<SceneBoard[]>();
/** Что стол предлагает сделать этой фигурой: слова, цель и цена, без адресов карточек. */
const deeds = (gm: Client, id: string) => gm.view.battle?.find(r => r.id === id)?.cards.map(({ name, part, level, reason, aim, costs }) =>
  JSON.stringify([name, part, level, reason, { ...aim, targets: undefined }, costs.map(c => [c.kind, c.count])])) ?? [];
const saved = (path: string, id: string) => lastSave(path).scenes.flatMap(s => [...s.tokens, ...(s.waves ?? []).flatMap(w => w.tokens)]).find(t => t.id === id)!;

it('нетронутая копия любого существа книги умеет в бою всё то же, что книжное', async () => {
  const app = Fastify(), db = new DatabaseSync(':memory:'), key = 'k';
  openMain(db);
  registerLibrary(app, db, key, error => error);
  const library = libraryOf({ app, key }), shelf = mobShelf(db);
  const told = (t: Token) => {
    const mate = { ...t, id: 'b', x: 6, figure: { size: 'medium', side: 'party', facing: 0 } } as Token;
    const scene = { id: 's', name: '', map: null, grid: defaultGrid, tokens: [t, mate], turn: 'a', revision: 1, initiative: { order: ['a'], round: 1, scores: {} } } as unknown as Scene;
    const world = tableWorld({ scenes: [scene], activeId: 's' } as unknown as Campaign, scene);
    world.state.clock.order = ['a'];
    world.state.clock.current = 'a';
    const { ac, saves, skills, maxHp, speed, scores, size, senses } = world.state.actors.a!;
    return { ac, saves, skills, maxHp, speed, scores, size, senses, initiative: bonusOf({ sheets: {} } as unknown as Campaign, t), art: artOf(t),
      cards: cards(world, 'a').map(c => [c.name, c.part, c.level, c.reason, c.aim, c.costs.map(cost => [cost.kind, cost.count])]).sort() };
  };
  for (const id of Object.keys(creatures)) {
    const { mob } = monsterDetails(id)!, own = shelf.find((await library.make({ book: id })).id)!, { face } = own;
    const figure = (from: typeof mob | typeof face, creature: typeof mob.creature): Token => ({ id: 'a', kind: 'mob', name: 'Моб', color: colors[0], portrait: null, x: 5, y: 5, reach: from.reach,
      movement: { speed: from.speed, spent: 0 }, health: { current: from.hp!, max: from.hp!, temp: 0 }, figure: { size: creature!.size, side: 'enemy', facing: 0 }, stats: { ac: from.ac, note: '', creature } });
    expect(told({ ...figure(face, face.plain), record: own.record, origin: originOf(own) }), id).toEqual(told(figure(mob, mob.creature)));
    // Связи с книгой у копии нет: ни номера, ни чужих чисел.
    expect([own.record.id, fliesBy(own.record)], id).toEqual([own.id, fliesBy(creatures[id]!)]);
  }
  await app.close();
}, 60_000);

it('копия на столе показывает ГМу и игроку ту же карточку, что и книжный моб, а запись остаётся на сервере', async () => {
  const table = await setup(), { gm, player, tv, code } = table, library = libraryOf(table);
  ack(await player.send({ type: 'join', code, name: 'Мира', color: colors[0], speed: 30 }));
  const mob = await library.make({ book: 'young-red-dragon' });
  // Свой моб без выбранного цвета стоит цветом врага, как книжный, а не цветом героя.
  expect(mob.color).toBe(colors[4]);
  expect(mob).toMatchObject({ name: 'Молодой красный дракон', from: 'Молодой красный дракон', ac: 18, hp: 178, speed: 40 });
  const book = ack(await gm.send({ ...monsterDetails('young-red-dragon')!.mob, type: 'add', at: { x: 8, y: 1 }, hidden: false })).id!, own = await place(gm, mob, 8, 5);
  const { studies } = gm.view, whole = (id: string) => { const { like, ...study } = studies![id]!; return like ? { ...studies![like], ...study } : study; };
  expect({ ...whole(own), like: undefined }).toEqual({ ...whole(book), like: undefined });
  ack(await gm.send({ type: 'turn', id: own }));
  const acts = deeds(gm, own);
  ack(await gm.send({ type: 'turn', id: book }));
  expect(acts.length).toBeGreaterThan(3);
  expect(acts).toEqual(deeds(gm, book));
  expect(token(gm, own)).toMatchObject({ mine: true, art: token(gm, book).art });
  for (const { traffic } of [gm, player, tv]) expect(JSON.stringify(traffic)).not.toMatch(/"(record|recipe|mastery|look)":/);
});

it('изменённый в библиотеке укус доходит до «Проглатывания» на фигуре, числа видит только ГМ', async () => {
  const game = await battle(), { gm, player, tv, hero } = game, library = libraryOf(game), mob = await library.make({ book: 'behir' });
  const recipe = editAct(mob.recipe, 'bite', { name: 'Пасть', number: 24, reach: 15,
    parts: [{ id: 'part-1', n: 1, d: 6, plus: 14, mod: false, type: 'piercing' }] });
  await library.save({ ...mob, recipe });
  const id = await place(gm, await library.mob(mob.id), 5, 3);
  const hp = () => token(gm, hero).health!.current;
  await game.turn(id);
  random.mockImplementation((min, max) => Math.min(max - 1, 10));
  // Стоит за десять футов: книжный укус туда тоже достаёт, а урон уже из правки.
  ack(await play(gm, id, c => c.name === 'Пасть', { targets: [hero] }));
  expect(hp()).toBe(60 - 20);
  ack(await gm.send({ type: 'effect', change: { kind: 'add', what: { condition: 'grappled' }, targets: [hero], from: id } }));
  await game.turn(id);
  ack(await play(gm, id, c => c.name === 'Проглатывание', { targets: [hero] }));
  expect(hp()).toBe(60 - 40);
  expect(conditionsOf(token(gm, hero))).toMatchObject({ blinded: true });
  random.mockReset();
  for (const client of [player, tv]) expect(JSON.stringify(client.traffic)).not.toMatch(/"bonus":24|к6\+14|\+24/);
});

it('дракон и его копия с одними костями дерутся одинаково: мультиатака, дыхание, перезарядка и удар вслед', async () => {
  async function fought(own: boolean) {
    const game = await battle({ kind: 'young-red-dragon' }), { gm, hero, player } = game;
    let { foe } = game;
    if (own) {
      ack(await gm.send({ type: 'remove', id: foe }));
      foe = await place(gm, await libraryOf(game).make({ book: 'young-red-dragon' }), 3, 4);
    }
    // Кости по кругу, для обоих боёв с одного места.
    let n = 0;
    random.mockImplementation((min, max) => min + (n++ * 7 + 11) % (max - min));
    const told: unknown[] = [];
    const note = (what: string, reply: { type: string }) => told.push([what, reply.type, token(gm, hero).health!.current, deeds(gm, foe)]);
    await game.turn(foe);
    note('Мультиатака', await play(gm, foe, /Мультиатака/));
    await game.settle();
    note('после', { type: 'ack' });
    for (let i = 0; i < 3; i++) {
      await game.turn(foe);
      const breath = gm.view.battle!.find(r => r.id === foe)!.cards.find(c => c.name === 'Огненное дыхание')!;
      if (breath.reason) { note('пусто', { type: breath.reason }); continue; }
      note('дыхание', await play(gm, foe, 'Огненное дыхание', { point: { x: 3, y: 4 }, direction: { x: 2, y: 4 } }));
      await game.settle();
      note('после', { type: 'ack' });
    }
    // Герой уходит, дракон бьёт вслед укусом: он достаёт на 10 футов.
    await game.turn(hero);
    const { x, y, actions } = token(player, hero);
    ack(await player.send({ type: 'move', id: hero, turn: hero, from: { x, y }, at: { x: 0, y: 4 }, context: player.view.locationId, revision: actions?.revision ?? 0,
      initiativeRevision: player.view.initiative!.revision } as Command));
    await game.settle();
    note('ушёл', { type: 'ack' });
    random.mockReset();
    await game.app.close();
    return told;
  }
  const book = await fought(false), copy = await fought(true);
  expect(copy).toEqual(book);
  // Сравнивали не пустое.
  expect(new Set(book.map(row => (row as unknown[])[2])).size).toBeGreaterThan(2);
  expect(JSON.stringify(book)).toContain('дыхание');
});

it('чувства, навыки, языки и мультиатака своего моба приходят ГМу из записи фигуры, игрокам и ТВ никогда, идущий бой за правкой не идёт', async () => {
  const game = await battle(), { gm, player, guest, tv } = game, library = libraryOf(game), made = await library.make({ book: 'vampire-spawn' });
  await library.save(edit(made, { set: 'sense', id: 'blindsight', value: 60 }, { set: 'sense', id: 'truesight', value: 60 }, { set: 'sense', id: 'tremorsense', value: 60 }));
  const mob = await library.mob(made.id);
  const first = await place(gm, mob, 9, 1), second = await place(gm, mob, 12, 1), body = { passive: 13, skills: { perception: 3, stealth: 6 },
    senses: { darkvision: 60, blindsight: 60, truesight: 60, tremorsense: 60 }, multi: creatures['vampire-spawn']!.multi, languages: creatures['vampire-spawn']!.languages };
  expect(gm.view.studies![first]!.body).toEqual(body);
  // Одинаковые фигуры не носят запись дважды.
  expect(gm.view.studies![second]).toMatchObject({ like: first });
  expect(gm.view.studies![second]!.body).toBeUndefined();
  // Всё, что можно открыть, открыто.
  for (const id of [first, second]) ack(await gm.send({ type: 'reveal', id, revision: token(gm, id).revealRevision ?? 0,
    reveal: { health: 'exact', ac: true, speeds: true, defenses: true, attacks: true, features: true, conditions: true } }));
  ack(await gm.send({ type: 'known', kind: kindOf(token(gm, first)), parts: ['ac', 'hp', 'wound', 'defence', 'stats', 'acts', 'traits'] }));
  await game.turn(first);
  await library.save(edit(await library.mob(mob.id), { set: 'sense', id: 'blindsight', value: 10 }));
  expect(gm.view.studies![first]!.body).toEqual(body);
  expect(player.view.studies![first]!.acts!.length).toBeGreaterThan(0);
  for (const client of [player, guest, tv]) expect(JSON.stringify(client.view)).not.toMatch(/"body"|"multi"|blindsight|tremorsense|truesight/);
});

it('любой урон хоумбрю сохраняется и после следующей правки: без костей, меньше нуля и такой, что в строку не пишется', async () => {
  const app = Fastify(), db = new DatabaseSync(':memory:'), key = 'k';
  openMain(db);
  registerLibrary(app, db, key, error => error);
  const library = libraryOf({ app, key }), amounts: [object[], string][] = [[[{ n: 0, d: 6, plus: 44 }], '44'], [[{ n: 0, d: 6 }], '0'], [[{ n: 2, d: 6 }, { n: 0, d: 4 }], '2d6+0'], [[{ fixed: -3 }], ''], [[{ fixed: 99999 }], ''], [[{ n: 999, d: 12, plus: 9999 }], '']];
  for (const [dice, line] of amounts) {
    const mob = await library.make({ book: 'goblin' }), [first, ...rest] = mob.recipe.acts;
    const acts = [{ act: { ...first!.act, outcome: { hit: [{ kind: 'damage', parts: dice.map(dice => ({ dice, type: 'bludgeoning' })) }] } } }, ...rest] as typeof mob.recipe.acts;
    await library.save({ ...mob, recipe: { ...mob.recipe, acts } });
    const kept = await library.mob(mob.id);
    expect(kept.creature!.attacks[0]!.damage).toBe(line);
    // The entry comes back whole with the next edit, the retold line too.
    await library.save({ ...kept, note: 'вторая правка' });
    expect((await library.mob(mob.id)).note).toBe('вторая правка');
    const again = await library.mob(mob.id);
    await library.save({ ...again, note: 'третья', creature: { ...again.creature!, attacks: [{ ...again.creature!.attacks[0]!, damage: '0d6+44' }] } });
    expect((await library.mob(mob.id)).creature!.attacks[0]!.damage).toBe(line);
  }
  await app.close();
});

it('особенности, включённые щелчком, стол исполняет сам: стая, магия, оружие и регенерация', async () => {
  const game = await battle(), { gm, hero } = game, library = libraryOf(game);
  ack(await gm.send({ type: 'remove', id: game.foe }));
  async function made(book: string, x: number, y: number, side: 'enemy' | 'party', ...on: GiftId[]) {
    const mob = await library.make({ book });
    const recipe = on.reduce((recipe, id) => setGift(recipe, id, true), mob.recipe);
    await library.save({ ...mob, recipe: on.includes('regeneration') ? setHeal(recipe, 4) : recipe });
    return place(gm, await library.mob(mob.id), x, y, { figure: { size: mob.creature!.size, side, facing: 0 } });
  }
  const plain = await made('goblin', 7, 7, 'party'), keen = await made('goblin', 8, 6, 'party', 'pack', 'magical', 'regeneration'), stone = await made('ogre', 8, 7, 'enemy', 'nonmagical', 'antimagic');
  random.mockImplementation((min, max) => Math.min(max - 1, min + 14));
  const hit = async (id: string) => {
    await game.turn(id);
    const before = token(gm, stone).health!.current, forecast = await chance(gm, id, 'Скимитар', stone);
    ack(await play(gm, id, 'Скимитар', { targets: [stone] }));
    return [forecast!.mode, before - token(gm, stone).health!.current];
  };
  const [aimed, half] = await hit(plain) as [string, number];
  expect(await hit(keen)).toEqual(['advantage', half * 2]);
  expect([aimed, half]).toEqual(['normal', 4]);
  await game.turn(hero);
  ack(await play(game.player, hero, 'sacred-flame', { targets: [stone] }));
  expect(JSON.stringify(gm.view.log!.slice(-2))).toMatch(/advantage/);

  // Регенерация: сама, до максимума, не у павшего и вместе с ходом отменяется.
  const hp = () => token(gm, keen).health!.current, set = async (current: number) => ack(await game.health(keen, { kind: 'set', current, max: 7, temp: 0 }));
  const again = async (from: number) => { await game.turn(hero); await set(from); await game.turn(keen); return hp(); };
  expect([await again(1), await again(5)]).toEqual([5, 7]);
  await again(2);
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(hp()).toBe(2);
  await set(0);
  expect(await gm.send({ type: 'turn', id: keen })).toMatchObject({ type: 'reject' });
  await game.turn(plain);
  expect(hp()).toBe(0);
  random.mockReset();
});

it('моб, сохранённый до расчёта, получает опасность при первом открытии библиотеки, а версия записи прежняя', async () => {
  const app = Fastify(), db = new DatabaseSync(':memory:'), key = 'k';
  openMain(db);
  registerLibrary(app, db, key, error => error);
  const library = libraryOf({ app, key }), mob = await library.make({ blank: true });
  db.prepare("UPDATE gm_library SET details=json_set(details, '$.cr', '—')").run();
  expect(await library.list()).toMatchObject([{ id: mob.id, cr: '≈ 1/8', updatedAt: mob.updatedAt }]);
  await app.close();
});

it('правка моба меняет все подготовленные сцены и отменяется там же, а книга, другие мобы и начатый бой прежние', async () => {
  const path = database(), table = await setup(path), { gm } = table, library = libraryOf(table);
  const mob = await library.make({ book: 'wolf' }), other = await library.make({ own: mob.id });
  expect([mob.name, other.name, other.from]).toEqual(['Волк', 'Волк (2)', 'Волк']);
  const home = gm.view.activeId!, fight = await place(gm, mob, 5, 1);
  ack(await gm.send({ type: 'turn', id: fight }));
  // На показанной сцене одинаковых мобов нумерует стол.
  const inFight = token(gm, fight).name;
  expect(inFight).toMatch(/^Волк( \d+)?$/);
  const cave = await scene(gm, 'Пещера'), whole = await place(gm, mob, 1, 1, { name: 'Волк 2' }), hurt = await place(gm, mob, 3, 1), tuned = await place(gm, mob, 5, 1), twin = await place(gm, other, 7, 1);
  ack(await gm.send({ type: 'health', id: hurt, revision: 0, change: { kind: 'set', current: 4, max: 11, temp: 0 } }));
  // Этому ГМ поднял защиту и дал имя прямо на фигуре.
  ack(await gm.send({ type: 'edit', id: tuned, name: 'Вожак', color: mob.color, speed: 40, stats: { ...token(gm, tuned).stats!, ac: 17 } }));
  const wave = await place(gm, mob, 1, 6, { wave: ack(await gm.send({ type: 'wave', wave: null, round: 2, context: gm.view.locationId } as Command)).id });
  const joined = gm.view.log!.at(-1)!.id;
  const forest = await scene(gm, 'Лес'), far = await place(gm, mob, 2, 2);
  await go(gm, cave);

  const stronger = await library.save({ ...edit(mob, { set: 'ac', value: 15 }, { set: 'score', id: 'dex', value: 18 }, { set: 'dice', value: 4 }), name: 'Лютый волк' });
  expect(stronger).toMatchObject({ name: 'Лютый волк', ac: 15, hp: 22, cr: '≈ 2' });
  expect(stronger.stuck).toBeUndefined();
  expect(token(gm, whole)).toMatchObject({ name: 'Лютый волк 2', health: { current: 22, max: 22 }, stats: { ac: 15 }, x: 1, y: 1 });
  expect(token(gm, hurt)).toMatchObject({ name: 'Лютый волк', health: { current: 4, max: 22 } });
  expect(token(gm, tuned)).toMatchObject({ name: 'Вожак', stats: { ac: 17 }, health: { max: 22 } });
  expect(token(gm, twin)).toMatchObject({ name: 'Волк (2)', health: { max: 11 }, stats: { ac: 13 } });
  expect(gm.view.waves![0]!.tokens.find(t => t.id === wave)).toMatchObject({ name: 'Лютый волк', stats: { ac: 15 } });
  const bite = (id: string) => gm.view.studies![id]!.acts?.[0]?.check;
  expect(bite(whole)).toEqual({ kind: 'attack', mode: 'melee', bonus: { fixed: 6 } });
  // Экран той сцены не открывали, а она уже другая. Следующее сохранение всё запишет.
  ack(await gm.send({ type: 'hide', id: twin, hidden: true }));
  expect(saved(path, far)).toMatchObject({ name: 'Лютый волк', record: { ac: 15 }, origin: { version: stronger.updatedAt } });
  expect(saved(path, fight)).toMatchObject({ name: inFight, stats: { ac: 13 }, health: { max: 11 }, record: { ac: 13 }, origin: { version: mob.updatedAt } });
  expect((await library.mob(other.id)).recipe).toEqual(mob.recipe);
  expect(monsterDetails('wolf')!.mob).toMatchObject({ ac: 13, hp: 11 });

  // Отмена в мастерской возвращает прежний рецепт, а с ним и сцены.
  await library.save({ ...mob, updatedAt: stronger.updatedAt });
  expect(token(gm, whole)).toMatchObject({ name: 'Волк 2', health: { current: 11, max: 11 }, stats: { ac: 13 } });
  expect(token(gm, hurt).health).toMatchObject({ current: 4, max: 11 });
  expect(token(gm, tuned)).toMatchObject({ name: 'Вожак', stats: { ac: 17 } });
  // Постановку в волну можно отменить и после правки моба.
  ack(await gm.send({ type: 'undo', id: joined }));
  expect(gm.view.waves?.flatMap(w => w.tokens.map(t => t.id)) ?? []).not.toContain(wave);
  await go(gm, forest);
  expect(token(gm, far).stats!.ac).toBe(13);
  await go(gm, home);
  expect(token(gm, fight).stats!.ac).toBe(13);
});

it('моб волны после отмены ручной правки снова идёт за своим мобом, хотя того успели изменить', async () => {
  const table = await setup(), { gm } = table, library = libraryOf(table), last = () => gm.view.log!.at(-1)!.id, undo = async (id: string) => ack(await gm.send({ type: 'undo', id }));
  let mob = await library.make({ book: 'wolf' });
  const send = async (next: OwnMobItem) => { await library.save(next); return mob = await library.mob(mob.id); };
  await scene(gm, 'Пещера');
  const wave = ack(await gm.send({ type: 'wave', wave: null, round: 2, context: gm.view.locationId } as Command)).id!, id = await place(gm, mob, 1, 6, { wave }), other = await place(gm, mob, 3, 6, { wave });
  const now = (one = id) => gm.view.waves![0]!.tokens.find(t => t.id === one)!;
  const { name, color, movement, stats } = now();
  ack(await gm.send({ type: 'edit', id, name: 'Вожак', color, speed: movement!.speed, stats: { ...stats!, ac: 17 } } as Command));
  const tuned = last();
  ack(await gm.send({ type: 'health', id, revision: now().healthRevision ?? 0, change: { kind: 'damage', amount: 5 } }));
  const wound = last();
  await send({ ...edit(mob, { set: 'ac', value: 15 }, { set: 'dice', value: 4 }), name: 'Лютый волк' });
  expect(now()).toMatchObject({ name: 'Вожак', stats: { ac: 17 }, health: { current: 6, max: 22 } });
  await undo(tuned);
  expect(now()).toMatchObject({ name: 'Лютый волк', stats: { ac: 15 }, health: { current: 6, max: 22 } });
  await undo(wound);
  expect(now().health).toEqual({ current: 11, max: 22, temp: 0 });
  // Место соседа вернулось, а раунд волны, изменённый позже, остался.
  ack(await gm.send({ type: 'move', id: other, turn: null, relocate: true, from: { x: 3, y: 6 }, at: { x: 5, y: 6 } }));
  const moved = last();
  ack(await gm.send({ type: 'wave', wave, round: 4, context: gm.view.locationId } as Command));
  await send(edit(mob, { set: 'ac', value: 12 }));
  await undo(moved);
  expect([gm.view.waves![0]!.round, now(other)]).toMatchObject([4, { x: 3, y: 6, stats: { ac: 12 } }]);
});

it('идущий бой берёт новые числа только по «Обновить»: место, раны, состояния и скрытость те же, целый цел, и это отменяется', async () => {
  const path = database(), table = await setup(path), { gm, tv } = table, library = libraryOf(table);
  let mob = await library.make({ book: 'wolf' });
  const send = async (next: OwnMobItem) => { await library.save(next); return mob = await library.mob(mob.id); };
  const cave = await scene(gm, 'Пещера');
  for (const x of [1, 3, 5]) await place(gm, mob, x, 1);
  await place(gm, mob, 7, 1, { wave: ack(await gm.send({ type: 'wave', wave: null, round: null, context: cave } as Command)).id });
  const run = ack(await gm.send({ type: 'startScene', id: cave })).id!, call = gm.view.initiativeCall!;
  ack(await gm.send({ type: 'finishInitiative', context: run, call: call.id, revision: call.revision, start: true, force: true }));
  const [whole, hurt, lurks] = gm.view.tokens.filter(t => t.kind === 'mob').map(t => t.id) as [string, string, string], late = () => gm.view.waves![0]!.tokens[0]!;
  ack(await gm.send({ type: 'health', id: hurt, revision: token(gm, hurt).healthRevision ?? 0, change: { kind: 'damage', amount: 4 } }));
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hurt], what: { condition: 'poisoned' }, until: [{ rest: 'long' }] } } as Command));
  ack(await gm.send({ type: 'hide', id: lurks, hidden: true }));
  const stale = async () => (await boards(table)).map(b => b.pieces.filter(p => p.stale).length), renew: Command = { type: 'renewMob', scene: run, mob: mob.id };
  expect(await gm.send(renew)).toMatchObject({ reason: 'stale' });

  // Имя, цвет и заметка — не повод трогать бой.
  await send({ ...mob, name: 'Лютый волк', color: colors[5]!, note: 'Воет' });
  expect(await stale()).toEqual([0, 0, 0]);
  await send(edit(mob, { set: 'ac', value: 16 }, { set: 'score', id: 'dex', value: 18 }, { set: 'dice', value: 4 }));
  expect(await stale()).toEqual([0, 0, 4]);
  const before = structuredClone(gm.view), kept = ({ x, y, hidden, effects }: Token) => ({ x, y, hidden, effects }), all = [whole, hurt, lurks];
  expect(before.tokens.find(t => t.id === whole)).toMatchObject({ stats: { ac: 13 }, health: { current: 11, max: 11 } });
  // Просить можно и с другой сцены: бой назван в просьбе.
  await go(gm, cave);
  expect(ack(await gm.send(renew)).stuck).toEqual([]);
  await go(gm, run);
  const entry = gm.view.log!.at(-1)!;
  expect(entry).toMatchObject({ cause: 'renewMob', notes: ['Лютый волк: бой взял новые числа и действия'] });
  expect(token(gm, whole)).toMatchObject({ stats: { ac: 16 }, health: { current: 22, max: 22 } });
  expect(token(gm, hurt)).toMatchObject({ stats: { ac: 16 }, health: { current: 7, max: 22 } });
  expect(late()).toMatchObject({ stats: { ac: 16 }, health: { current: 22, max: 22 } });
  expect(all.map(id => kept(token(gm, id)))).toEqual(all.map(id => kept(before.tokens.find(t => t.id === id)!)));
  // Очередь и броски прежние, иначе ход перескочил бы посреди круга.
  const queue = ({ turn, initiative }: typeof before) => [turn, initiative!.order, initiative!.scores, initiative!.round];
  expect(queue(gm.view)).toEqual(queue(before));
  expect(gm.view.studies![whole]!.acts![0]!.check).toMatchObject({ bonus: { fixed: 6 } });
  expect(await stale()).toEqual([0, 0, 0]);
  expect(saved(path, hurt)).toMatchObject({ record: { ac: 16 }, origin: { version: mob.updatedAt } });

  // После обновления ударили: отмена возвращает числа, а удар остаётся.
  ack(await gm.send({ type: 'health', id: hurt, revision: token(gm, hurt).healthRevision ?? 0, change: { kind: 'damage', amount: 3 } }));
  ack(await gm.send({ type: 'undo', id: entry.id }));
  expect(token(gm, whole)).toMatchObject({ name: before.tokens.find(t => t.id === whole)!.name, stats: { ac: 13 }, health: { current: 11, max: 11 } });
  expect(token(gm, hurt)).toMatchObject({ stats: { ac: 13 }, health: { current: 4, max: 11 } });
  expect(late()).toMatchObject({ stats: { ac: 13 }, health: { current: 11, max: 11 } });
  expect(await stale()).toEqual([0, 0, 4]);
  expect(await tv.send(renew)).toMatchObject({ reason: 'access' });
});

it('в бою вырос и не помещается: прежним остаётся только он, стол называет его', async () => {
  const table = await setup(), { gm } = table, library = libraryOf(table), mob = await library.make({ book: 'ogre' });
  const cave = await scene(gm, 'Тесный ход');
  for (const x of [1, 3]) await place(gm, mob, x, 1);
  const run = ack(await gm.send({ type: 'startScene', id: cave })).id!, [a, b] = gm.view.tokens.filter(t => t.kind === 'mob').map(t => t.id) as [string, string];
  await library.save(edit(mob, { set: 'size', value: 'huge' }, { set: 'ac', value: 12 }));
  expect(ack(await gm.send({ type: 'renewMob', scene: run, mob: mob.id })).stuck).toEqual([{ name: 'Огр 1', why: 'size' }]);
  expect(token(gm, a)).toMatchObject({ figure: { size: 'large' }, stats: { ac: 11 } });
  expect(token(gm, b)).toMatchObject({ figure: { size: 'huge' }, stats: { ac: 12 } });
  expect(gm.view.log!.at(-1)!.notes).toEqual(['Огр: бой взял новые числа и действия', 'Остались прежними: Огр 1']);
});

it('новый размер не помещается: фигура остаётся прежней целиком, стол говорит, кто и где', async () => {
  const table = await setup(), { gm } = table, library = libraryOf(table), mob = await library.make({ book: 'ogre' });
  const cave = await scene(gm, 'Тесный ход'), a = await place(gm, mob, 1, 1, { name: 'Огр 1' }), b = await place(gm, mob, 3, 1, { name: 'Огр 2' });
  const huge = await library.save(edit(mob, { set: 'size', value: 'huge' }, { set: 'ac', value: 12 }));
  expect(huge.stuck).toEqual([{ mob: mob.id, scene: cave, place: 'Тесный ход', name: 'Огр 1', why: 'size' }]);
  expect(token(gm, a)).toMatchObject({ figure: { size: 'large' }, stats: { ac: 11, creature: { size: 'large' } }, health: { max: 59 } });
  expect(token(gm, b)).toMatchObject({ figure: { size: 'huge' }, stats: { ac: 12, creature: { size: 'huge' } } });
  const [, board] = await boards(table);
  expect(board!.pieces.map(p => p.origin!.version)).toEqual([mob.updatedAt, huge.updatedAt]);
  // Сосед отошёл — и первый догнал остальных.
  ack(await gm.send({ type: 'move', id: b, turn: null, relocate: true, from: { x: 3, y: 1 }, at: { x: 8, y: 1 } }));
  expect(token(gm, a)).toMatchObject({ figure: { size: 'huge' }, stats: { ac: 12 } });
});

it('правка моба не стирает раны и числа, поставленные на фигуре, а отмена возвращает фигуру к мобу', async () => {
  const path = database(), table = await setup(path), { gm } = table, library = libraryOf(table);
  const send = async (mob: OwnMobItem) => { const { id } = await library.save(mob); return library.mob(id); }, undo = async (id: string) => ack(await gm.send({ type: 'undo', id })), last = () => gm.view.log!.at(-1)!.id;
  await scene(gm, 'Пещера');
  const set = async (id: string, current: number, max: number) => ack(await gm.send({ type: 'health', id, revision: token(gm, id).healthRevision ?? 0, change: { kind: 'set', current, max, temp: 0 } }));
  const tune = async (id: string, ac: number, more: object = {}) => {
    const { name, color, movement, stats } = token(gm, id);
    ack(await gm.send({ type: 'edit', id, name, color, speed: movement!.speed, stats: { ...stats!, ac }, ...more } as Command));
    return last();
  };

  // Максимум упал ниже ран и вернулся. Раненый ровно до нового максимума целым тоже не стал.
  let ogre = await library.make({ book: 'ogre' });
  const whole = await place(gm, ogre, 1, 1), hurt = await place(gm, ogre, 4, 1), edge = await place(gm, ogre, 7, 1);
  const dice = (value: number) => edit(ogre, { set: 'dice', value }), recipe = ogre.recipe;
  await set(hurt, 30, 59);
  const wound = last(), low = await send(dice(2));
  expect(low.hp).toBeLessThan(30);
  ogre = await send({ ...low, recipe });
  expect([whole, hurt].map(id => token(gm, id).health)).toMatchObject([{ current: 59, max: 59 }, { current: 30, max: 59 }]);
  await set(edge, low.hp!, 59);
  ogre = await send(dice(2));
  expect([whole, hurt, edge].map(id => token(gm, id).health!.current)).toEqual([low.hp, low.hp, low.hp]);
  // Рана, отменённая при малом максимуме, с большим не возвращается.
  await undo(wound);
  ogre = await send({ ...ogre, recipe });
  expect([whole, hurt, edge].map(id => token(gm, id).health)).toMatchObject([{ current: 59, max: 59 }, { current: 59, max: 59 }, { current: low.hp, max: 59 }]);
  // Лечение отменили при малом максимуме: остались прежние раны.
  await set(hurt, 30, 59);
  ack(await gm.send({ type: 'health', id: hurt, revision: token(gm, hurt).healthRevision!, change: { kind: 'heal', amount: 10 } }));
  const healed = last();
  ogre = await send(dice(2));
  await undo(healed);
  expect(saved(path, hurt)).toMatchObject({ health: { current: low.hp }, lowered: { above: 30 - low.hp!, of: 59 } });
  ogre = await send({ ...ogre, recipe });
  expect(token(gm, hurt).health).toMatchObject({ current: 30, max: 59 });

  // Числа моба проходят через ручные и идут дальше.
  let wolf = await library.make({ book: 'wolf' });
  const a = await place(gm, wolf, 1, 5), b = await place(gm, wolf, 3, 5), { color, note } = wolf;
  await tune(a, 15, { name: 'Вожак', speed: 45, color: colors[5], stats: { ...token(gm, a).stats!, ac: 15, note: 'Хромает' } });
  await set(a, 20, 20);
  for (const ac of [14, 15, 16]) wolf = await send({ ...edit(wolf, { set: 'ac', value: ac }), ...(ac === 15 ? { name: 'Вожак', color: colors[5], note: 'Хромает' } : { name: 'Волк', color, note }) });
  for (const hp of [19, 20, 21]) wolf = await send(edit(wolf, { set: 'hp', value: hp }));
  for (const value of [40, 45, 50]) wolf = await send(edit(wolf, { set: 'speed', id: 'walk', value }));
  expect(token(gm, a)).toMatchObject({ name: 'Вожак', color: colors[5], movement: { speed: 45 }, health: { current: 20, max: 20 }, stats: { ac: 15, note: 'Хромает' } });
  expect(token(gm, b)).toMatchObject({ color, movement: { speed: 50 }, health: { current: 21, max: 21 }, stats: { ac: 16, note } });

  // Отмена ручной правки снимает отметку, возврат ставит её снова. Из двух ручных правок ранняя не снимает отметку поздней.
  const ac = () => token(gm, b).stats!.ac, step = async (value: number) => { wolf = await send(edit(wolf, { set: 'ac', value })); };
  const first = await tune(b, 17);
  await step(15);
  await undo(first);
  expect(ac()).toBe(15);
  const back = last();
  await undo(back);
  expect(ac()).toBe(17);
  await step(14);
  expect(ac()).toBe(17);
  await undo(last());
  expect(ac()).toBe(14);
  await step(13);
  expect(ac()).toBe(13);
  const early = await tune(b, 17), second = await tune(b, 18);
  await step(12);
  await gm.send({ type: 'undo', id: early });
  expect(ac()).toBe(18);
  await undo(second);
  expect(ac()).toBe(17);
  // Число моба, поставленное руками, снова ведёт моб.
  await tune(b, 12);
  await step(11);
  expect(ac()).toBe(11);

  // Отметки едут в копию сцены и не уходят на экран.
  ack(await gm.send({ type: 'copyScene', id: gm.view.locationId!, prep: true }));
  await step(15);
  await step(16);
  await go(gm, gm.view.locationId!);
  expect(lastSave(path).scenes.flatMap(s => s.tokens.filter(t => t.record && t.name === 'Вожак').map(t => t.stats!.ac))).toEqual([15, 15]);
  expect(JSON.stringify(gm.traffic)).not.toMatch(/"(hand|lowered)":/);
});

it('кампания и мобы файлами на другом компьютере: сцены идут за полкой, занятый номер остаётся за своим мобом', async () => {
  const table = async () => {
    const made = await setup(), version = () => ({ authorization: 'Bearer ' + made.key, 'if-match': String(made.gm.view.campaign!.version) });
    const ask = (path: string, payload: object | Buffer, type = 'application/json') =>
      made.app.inject({ method: 'POST', url: '/api/table/campaigns' + path, payload, headers: { ...version(), 'content-type': type } });
    return { ...made, ask, library: libraryOf(made) };
  };
  // Что из моба лежит в файле и с чем его просят у библиотеки, см. mob-file.ts и own-mobs.ts.
  const carried = ({ id, updatedAt, usedAt, ...mob }: OwnMobItem) => [mob, id] as const;
  const first = await table(), mob = await first.library.make({ book: 'wolf' }), cave = await scene(first.gm, 'Пещера');
  const wolf = await place(first.gm, mob, 1, 1), late = await place(first.gm, mob, 7, 1, { wave: ack(await first.gm.send({ type: 'wave', wave: null, round: null, context: cave } as Command)).id });
  const zip = await first.ask('/export', {}), file = carried(await first.library.mob(mob.id));
  expect(zip.statusCode).toBe(200);

  const { gm, ask, library } = await table();
  expect((await ask('/import', zip.rawPayload, 'application/zip')).statusCode).toBe(204);
  expect((await ask('', { kind: 'select', id: gm.view.campaigns!.at(-1)!.id })).statusCode).toBe(204);
  await go(gm, cave);
  const hp = () => [token(gm, wolf), gm.view.waves![0]!.tokens.find(t => t.id === late)!].map(t => t.health!.max);
  const { id } = await library.create(...file);
  await library.save(edit(await library.mob(id), { set: 'hp', value: 40 }));
  expect(hp()).toEqual([40, 40]);
  expect(token(gm, wolf).origin!.id).toBe(id);

  // Тот же файл ещё раз: поправленный моб цел, из файла встал новый, сцены остались за своим.
  const again = await library.create(...file);
  expect(again.id).not.toBe(id);
  expect([(await library.mob(id)).hp, (await library.mob(again.id)).hp, ...hp()]).toEqual([40, 11, 40, 40]);
  // Удалили и вернули из файла: сцены сразу идут за тем, что вернулось.
  await library.remove(await library.mob(id));
  expect(hp()).toEqual([40, 40]);
  expect((await library.create(...file)).id).toBe(id);
  expect(hp()).toEqual([11, 11]);
  await expect(library.create(file[0], 'не номер')).rejects.toThrow('Проверьте');
});

it('моб с цифрой в имени переименовывается целиком, а номер фигуры остаётся её номером', async () => {
  const table = await setup(), { gm } = table, library = libraryOf(table);
  await scene(gm, 'Пещера');
  const mob = await library.save({ ...await library.make({ book: 'wolf' }), name: 'Страж 7' }).then(({ id }) => library.mob(id));
  const a = await place(gm, mob, 1, 1), b = await place(gm, mob, 3, 1, { name: 'Страж 7 2' }), c = await place(gm, mob, 5, 1), names = () => [a, b, c].map(id => token(gm, id).name);
  const { color, movement, stats } = token(gm, c);
  ack(await gm.send({ type: 'edit', id: c, name: 'Хромой', color, speed: movement!.speed, stats } as Command));
  const byHand = gm.view.log!.at(-1)!.id;
  const chief = await library.save({ ...mob, name: 'Вожак' });
  expect(names()).toEqual(['Вожак', 'Вожак 2', 'Хромой']);
  // Имя, вернувшееся отменой, ещё прежнего моба: семёрка в нём не номер.
  ack(await gm.send({ type: 'undo', id: byHand }));
  expect(names()).toEqual(['Вожак', 'Вожак 2', 'Вожак']);
  await library.save({ ...mob, updatedAt: chief.updatedAt });
  expect(names()).toEqual(['Страж 7', 'Страж 7 2', 'Страж 7']);
});

it('моба удалили: фигуры остались и дерутся, переживают перезапуск посреди боя, отмену, копию сцены и архив', async () => {
  const path = database(), first = await setup(path), library = libraryOf(first), mob = await library.make({ book: 'priest' });
  const strong = await library.save(edit(mob, { set: 'hp', value: 40 }, { set: 'ac', value: 16 }));
  const own = await place(first.gm, { ...mob, updatedAt: strong.updatedAt, ac: 16, hp: 40 }, 5, 1), cave = await scene(first.gm, 'Склеп'), guard = await place(first.gm, mob, 2, 2);
  await go(first.gm, first.gm.view.activeId!);
  await library.remove(strong);
  await expect(library.mob(mob.id)).rejects.toThrow('удалена');
  ack(await first.gm.send({ type: 'turn', id: own }));
  ack(await first.gm.send({ type: 'health', id: own, revision: 0, change: { kind: 'set', current: 33, max: 40, temp: 0 } }));
  const before = deeds(first.gm, own);
  await first.app.close();

  const table = await setup(path), { gm, key } = table;
  expect(token(gm, own)).toMatchObject({ health: { current: 33, max: 40 }, stats: { ac: 16 }, mine: true });
  expect([gm.view.turn, deeds(gm, own)]).toEqual([own, before]);
  ack(await gm.send({ type: 'remove', id: own }));
  ack(await gm.send({ type: 'undo', id: gm.view.log!.at(-1)!.id }));
  expect(saved(path, own).record).toMatchObject({ ac: 16, hp: { own: 40 } });
  // Число из заготовки снято с полки заново: в окне ГМа моб был ещё прежним.
  await go(gm, cave);
  expect(token(gm, guard)).toMatchObject({ stats: { ac: 16 }, health: { max: 40 } });
  ack(await gm.send({ type: 'copyScene', id: cave, prep: true }));
  const records = () => lastSave(path).scenes.flatMap(s => s.tokens.flatMap(t => t.record ? [t.record] : []));
  expect(records()).toHaveLength(3);
  const version = () => ({ authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version) });
  const zip = await table.app.inject({ method: 'POST', url: '/api/table/campaigns/export', payload: {}, headers: version() });
  expect(zip.statusCode).toBe(200);
  expect((await table.app.inject({ method: 'POST', url: '/api/table/campaigns/import', payload: zip.rawPayload, headers: { ...version(), 'content-type': 'application/zip' } })).statusCode).toBe(204);
  const { id } = gm.view.campaigns!.at(-1)!;
  expect((await table.app.inject({ method: 'POST', url: '/api/table/campaigns', payload: { kind: 'select', id }, headers: version() })).statusCode).toBe(204);
  expect(gm.view.campaign!.id).toBe(id);
  await go(gm, gm.view.activeId!);
  expect(gm.view.tokens.find(t => t.mine)).toMatchObject({ stats: { ac: 16 } });
});

it('моб прежней сборки бьёт теми же атаками, а при первой правке становится рецептом с прежними числами', async () => {
  const path = database(), table = await setup(path), { gm } = table, library = libraryOf(table);
  const plain = { kind: 'mob' as const, note: 'Пугается света', color: colors[3], image: null };
  const beast = await library.create({ ...plain, name: 'Пепельник', speed: 35, reach: 10, hp: 57, ac: 14, creature: { size: 'large', type: 'Чудовище', initiative: 3, darkvision: 60, speeds: { climb: 20 },
    attacks: [{ name: 'Хвост', hit: 7, damage: '2d8+4', reach: 10, type: 'bludgeoning' }, { name: 'Искра', hit: 5, damage: '1d10' }] } });
  // Гоблин из книги, которому ГМ поднял удар и хиты.
  const { mob: goblin } = monsterDetails('goblin')!;
  const chief = await library.create({ ...goblin, ...plain, name: 'Вождь', hp: 21, creature: { ...goblin.creature!, attacks: goblin.creature!.attacks.map((a, i) => i ? a : { ...a, hit: 9, damage: '2d6+3' }) } });
  expect(await library.list({ kind: 'mob' })).toMatchObject([{ name: 'Вождь', cr: '1/4', from: 'Гоблин' }, { name: 'Пепельник' }]);

  await scene(gm, 'Пещера');
  const figures: string[] = [];
  for (const [i, row] of [beast, chief].entries()) {
    const { recipe: _, ...item } = await library.mob(row.id);
    figures.push(await place(gm, item as OwnMobItem, 2 + 3 * i, 2, { origin: { id: row.id, version: row.updatedAt } }));
  }
  const looks = figures.map(id => token(gm, id));
  // Ударами из простых строк фигура дерётся и без рецепта.
  const strikes = async (id: string) => {
    ack(await gm.send({ type: 'turn', id }));
    const cards = gm.view.battle!.find(r => r.id === id)!.cards.filter(c => c.category === 'creature' && c.aim.kind === 'target').map(c => [c.name, c.gives]);
    ack(await gm.send({ type: 'turn', id: null }));
    return cards;
  };
  const old = [await strikes(figures[0]!), await strikes(figures[1]!)];
  expect(old.map(list => list.map(([name]) => name))).toMatchObject([['Хвост', 'Искра'], expect.arrayContaining(['Скимитар'])]);
  expect(saved(path, figures[0]!).record).toBeUndefined();

  for (const [i, row] of [beast, chief].entries()) {
    const mob = await library.mob(row.id), next = await library.save({ ...mob, note: 'Новая заметка' });
    expect(next).toMatchObject({ hp: row.kind === 'mob' && row.hp, ac: row.kind === 'mob' && row.ac, speed: [35, 30][i], note: 'Новая заметка' });
    expect(next.stuck).toBeUndefined();
  }
  expect([await strikes(figures[0]!), await strikes(figures[1]!)]).toEqual(old);
  figures.forEach((id, i) => expect(token(gm, id)).toMatchObject({ mine: true, stats: { ac: looks[i]!.stats!.ac, note: 'Новая заметка' }, health: looks[i]!.health!, movement: { speed: looks[i]!.movement!.speed },
    reach: looks[i]!.reach }));
  const { recipe } = await library.mob(chief.id), record = buildMob(recipe, { id: 'x', name: 'x' });
  expect(record.acts.find(a => a.id === 'scimitar')!.check).toMatchObject({ bonus: { fixed: 9, own: true } });
  expect([record.hp.own, record.own, record.scores.dex]).toEqual([21, ['hp'], 14]);

  // Окно прежней сборки меняет простые числа. Рецепт при этом остаётся.
  const seen = await library.get(chief.id);
  if (seen.kind !== 'mob') throw Error();
  const { recipe: _, ...window } = seen;
  await library.update({ ...window, ac: 19 } as typeof seen);
  expect((await library.mob(chief.id)).recipe).toEqual({ ...recipe, ac: 19 });
  expect(token(gm, figures[1]!).stats!.ac).toBe(19);
});

it('кнопка «Обновить шаблон» прежнего экрана делает старую запись рецептом, и сцены идут за ней вместе с правленой атакой', async () => {
  const table = await setup(), { gm } = table, library = libraryOf(table), plain = { kind: 'mob' as const, note: '', color: colors[3], image: null };
  const creature = { size: 'medium' as const, type: 'Зверь', initiative: 0, darkvision: 0, speeds: {}, attacks: [{ name: 'Укус', hit: 3, damage: '1к6+1к4+1', reach: 5, type: 'piercing' as const }, { name: 'Плевок', hit: 2, damage: '4' }] };
  const { mob: goblin } = monsterDetails('goblin')!;
  const rows = [await library.create({ ...plain, name: 'Пёс', speed: 30, reach: 5, hp: 10, ac: 11, creature }), await library.create({ ...goblin, ...plain, name: 'Вождь' }), await library.create({ ...plain, name: 'Туман', speed: 20, reach: 10, hp: 9, ac: 8 })];
  await scene(gm, 'Пещера');
  // Окно прежнего экрана открыто всё время и шлёт то, что в нём стоит. Номер версии оно берёт из ответа.
  const windows = await Promise.all(rows.map(async ({ id }) => { const item = await library.get(id); if (item.kind !== 'mob') throw Error(); return item; }));
  const [dog, chief, mist] = windows as [typeof windows[number], typeof windows[number], typeof windows[number]], figures: string[] = [];
  for (const [i, item] of windows.entries()) figures.push(await place(gm, item as OwnMobItem, 1 + 3 * i, 1));
  const send = async (item: typeof dog, change: Partial<typeof dog>) => {
    Object.assign(item, change);
    const { cr, family, preview, ...stamp } = await library.update(item) as Awaited<ReturnType<typeof library.update>> & { cr?: string; family?: string };
    item.updatedAt = stamp.updatedAt;
  };
  const [a, b, c] = figures as [string, string, string], blow = (id: string, i = 0) => gm.view.studies![id]!.acts![i]!;

  await send(dog, { ac: 15 });
  expect(token(gm, a)).toMatchObject({ stats: { ac: 15 }, health: { max: 10 }, movement: { speed: 30 }, reach: 5 });
  expect(blow(a)).toMatchObject({ name: 'Укус', check: { bonus: { fixed: 3 } }, outcome: { hit: [{ parts: [{ dice: { n: 1, d: 6, plus: 1 }, type: 'piercing' }, { dice: { n: 1, d: 4 } }] }] } });
  // Второе нажатие в том же окне: атака прежнего вида не задвоилась, другая правится, третья добавлена.
  const [bite, spit] = creature.attacks as [typeof creature.attacks[number], typeof creature.attacks[number]];
  await send(dog, { creature: { ...creature, attacks: [bite, { ...spit, hit: 6, damage: '2к8' }, { name: 'Хвост', hit: 4, damage: '1к4', reach: 10, type: 'bludgeoning' }] } });
  expect(gm.view.studies![a]!.acts!.map(act => [act.name, act.check, act.outcome.hit])).toMatchObject([
    ['Укус', { mode: 'melee', bonus: { fixed: 3 } }, [{ parts: [{ dice: { n: 1, d: 6, plus: 1 } }, { dice: { n: 1, d: 4 } }] }]],
    ['Плевок', { mode: 'ranged', bonus: { fixed: 6 } }, [{ parts: [{ dice: { n: 2, d: 8 } }] }]],
    ['Хвост', { mode: 'melee', bonus: { fixed: 4 } }, [{ parts: [{ dice: { n: 1, d: 4 }, type: 'bludgeoning' }] }]]]);
  expect(token(gm, a).reach).toBe(10);
  await send(dog, { creature: { ...creature, attacks: [{ ...spit, name: 'Плевок ядом' }] } });
  expect(gm.view.studies![a]!.acts!.map(act => [act.name, act.check])).toMatchObject([['Плевок ядом', { mode: 'ranged', bonus: { fixed: 2 } }]]);

  // Книжный: скимитар сильнее, лук прежний, потом меняется только КД.
  const bow = blow(b, 1), [scimitar, ...rest] = chief.creature!.attacks;
  await send(chief, { creature: { ...chief.creature!, attacks: [{ ...scimitar!, hit: 9 }, ...rest] } });
  await send(chief, { ac: 18 });
  expect(token(gm, b)).toMatchObject({ mine: true, stats: { ac: 18 } });
  expect(blow(b)).toMatchObject({ check: { bonus: { fixed: 9 } } });
  expect(blow(b, 1)).toMatchObject({ name: bow.name, check: bow.check, outcome: bow.outcome });
  expect(await library.mob(chief.id)).toMatchObject({ from: 'Гоблин', recipe: { ac: 18, skills: { stealth: expect.anything() } } });

  // Атак нет вовсе: своя досягаемость осталась числом и пошла в сцену, а отметки ручной правки на фигуре нет.
  await send(mist, { ac: 12 });
  expect(token(gm, c)).toMatchObject({ reach: 10, stats: { ac: 12 } });
  await send(mist, { reach: 15 });
  expect(token(gm, c).reach).toBe(15);
  const { id } = await library.save({ ...await library.mob(mist.id), note: 'Холодный' });
  expect([(await library.mob(id)).reach, (await library.make({ own: id })).reach, token(gm, c).reach]).toEqual([15, 15, 15]);
  expect(await place(gm, await library.mob(id), 7, 5).then(id => token(gm, id))).toMatchObject({ reach: 15, stats: { note: 'Холодный' } });
});

it('прежнее окно библиотеки правит укус один раз, «Проглатывание» следует за ним', async () => {
  const library = libraryOf(await setup()), { recipe, ...mob } = await library.make({ book: 'behir' });
  const [bite, ...rest] = mob.creature!.attacks;
  expect(rest.map(a => a.name)).toEqual(['Сдавливание']);
  await library.update({ ...mob, creature: { ...mob.creature!, attacks: [{ ...bite!, name: 'Пасть', hit: 24, damage: '1d6+2' }, ...rest] } });
  const next = await library.mob(mob.id), built = buildMob(next.recipe, { id: next.id, name: next.name });
  const swallow = built.acts.find(a => a.id === 'swallow')!;
  expect(swallow).toMatchObject({ name: 'Проглатывание', check: { bonus: { fixed: 24 } } });
  expect(swallow.outcome.hit![0]).toEqual(built.acts.find(a => a.id === 'bite')!.outcome.hit![0]);
});

it('рецепт из мастерской после правки атаки в прежнем окне сохраняет то, чего в строке не видно', async () => {
  const library = libraryOf(await setup()), { recipe, ...mob } = await library.make({ book: 'giant-spider' }), attacks = mob.creature!.attacks;
  const act = recipe.acts.find(a => a.act.name === attacks[0]!.name)!.act, hits = act.outcome.hit!, parts = (list: typeof hits) => list.flatMap(e => e.kind === 'damage' ? e.parts : []);
  const sent = await library.update({ ...mob, creature: { ...mob.creature!, attacks: [{ ...attacks[0]!, damage: '3к8' }, ...attacks.slice(1)] } });
  const next = await library.mob(sent.id), after = next.recipe.acts.find(a => a.act.id === act.id)!;
  expect(parts(after.act.outcome.hit!)).toEqual([{ ...parts(hits)[0]!, dice: { n: 3, d: 8 } }, ...parts(hits).slice(1)]);
  expect(after.act.outcome.hit!.filter(e => e.kind !== 'damage')).toEqual(hits.filter(e => e.kind !== 'damage'));
  expect(after.act.check).toEqual(buildMob(recipe, { id: 'x', name: 'x' }).acts.find(a => a.id === act.id)!.check);
  expect(next.recipe.acts.filter(a => a.act.id !== act.id)).toEqual(recipe.acts.filter(a => a.act.id !== act.id));
});

it('второе окно не затирает чужую правку, рисунок моба доходит до сцен', async () => {
  const table = await setup(), { gm } = table, library = libraryOf(table), mob = await library.make({ blank: true });
  expect(mob).toMatchObject({ name: 'Новое существо', hp: 13, ac: 12, creature: { type: 'Гуманоид' } });
  expect((await library.list())[0]).toMatchObject({ cr: '≈ 1/8', family: 'humanoid' });
  await scene(gm, 'Пещера');
  const own = await place(gm, mob, 1, 1);
  const image = 'data:image/jpeg;base64,' + (await sharp({ create: { width: 40, height: 40, channels: 3, background: '#445' } }).jpeg().toBuffer()).toString('base64');
  const next = await library.save({ ...mob, image });
  expect(token(gm, own).portrait).toMatch(/^[0-9a-f]{64}$/);
  await expect(library.save({ ...mob, name: 'Второе окно' })).rejects.toMatchObject({ status: 409 });
  expect(await library.mob(mob.id)).toMatchObject({ name: 'Новое существо', updatedAt: next.updatedAt });
  // Копия берёт рисунок с собой.
  expect((await library.make({ own: mob.id })).image).toBe(image);
});

it('сотня своих мобов не тормозит ход', async () => {
  const path = database(), table = await setup(path), { gm } = table, library = libraryOf(table);
  const time = async (run: () => Promise<unknown>) => {
    // Первый ход проверен, как в любой проверке. Дальше замеряется стол: повторный разбор всей кампании есть только у проверок.
    await run();
    const { saving } = inspection, spent: number[] = [];
    delete inspection.saving;
    try { for (let i = 0; i < 9; i++) { const at = performance.now(); await run(); spent.push(performance.now() - at); } }
    finally { inspection.saving = saving; }
    return spent.sort((a, b) => a - b)[4]!;
  };
  await scene(gm, 'Поле');
  const kinds = ['goblin', 'priest', 'werewolf', 'archmage'], own: OwnMobItem[] = [];
  for (const book of kinds) own.push(await library.make({ book }));
  const turn = () => time(async () => { const { id, hidden } = gm.view.tokens.find(t => t.kind === 'mob')!; ack(await gm.send({ type: 'hide', id, hidden: !hidden })); });
  const { cols } = defaultGrid, taken = () => new Set(gm.view.tokens.filter(t => t.kind === 'mob').map(t => t.y * cols + t.x));
  const free = () => { const cells = taken(); let i = 0; while (cells.has(i)) i++; return { x: i % cols, y: Math.floor(i / cols) }; };
  const rows = Array.from({ length: 20 }, (_, n) => n);
  for (const n of rows) ack(await gm.send({ ...monsterDetails(kinds[n % 4]!)!.mob, type: 'add', at: free(), count: 5, hidden: true } as Command));
  const books = await turn();
  await scene(gm, 'Второе поле');
  for (const n of rows) await place(gm, own[n % 4]!, free().x, free().y, { count: 5, hidden: true });
  expect(gm.view.tokens.filter(t => t.mine)).toHaveLength(100);
  const mine = await turn();
  console.info(`Ход с сотней: книжные ${books.toFixed(1)} мс, свои ${mine.toFixed(1)} мс, снимок ${Math.round(JSON.stringify(lastSave(path)).length / 1024)} КБ`);
  // Сравнивается с книжными на той же машине: занятая машина замедляет обоих.
  expect(mine).toBeLessThan(Math.max(150, books * 2.5));
}, 120_000);

it('моб с незнакомым внутри не принят и назван причиной, попавший раньше открывается простыми числами и удаляется', async () => {
  const app = Fastify(), db = new DatabaseSync(':memory:'), key = 'k';
  openMain(db);
  registerLibrary(app, db, key, () => ({ message: 'Сбой' }));
  const library = libraryOf({ app, key }), { id } = await library.make({ book: 'wolf' }), { updatedAt, usedAt, id: same, ...wolf } = await library.mob(id);
  const broken = [{ mods: [{ conditionImmune: 3 }] }, { mods: [{ damage: 5, how: 'resist' }] }, { mods: [{ conditionImmune: ['dazed'] }] }, { traits: [{ id: 't', name: 'Т', acts: 5 }] }, { wards: [{ how: 'resist', from: 'spells', damage: [5] }] }];
  for (const part of broken) await expect(library.create({ ...wolf, recipe: { ...wolf.recipe, ...part } } as never), JSON.stringify(part)).rejects.toThrow('Моб повреждён: стол не понимает его защиты, особенности или действия. Ничего не сохранено.');
  expect((await library.list()).map(mob => mob.id)).toEqual([id]);
  db.prepare("UPDATE gm_library SET details=json_set(details, '$.recipe.mods', json('[{\"conditionImmune\":3}]')) WHERE id=?").run(id);
  const healed = await library.mob(id);
  expect([healed.name, healed.ac, buildMob(healed.recipe, { id, name: '' }).acts.length > 0]).toEqual(['Волк', 13, true]);
  await library.remove({ id, updatedAt } as never);
  expect(await library.list()).toEqual([]);
});
