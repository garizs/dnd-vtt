import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, type Command } from '@vtt/shared/table/protocol.ts';
import type { RestChange } from '@vtt/shared/table/rest.ts';
import { battle, copyOf, profile, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, lastSave, setup } from './table-fixture.ts';

const thing = (uid: string, name: string): NonNullable<HeroProfile['inventory']>[number] =>
  ({ uid, baseId: null, magicId: null, custom: { name }, qty: 1, equipped: false, attuned: false });
const packs = { inventory: [thing('rope', 'Верёвка')], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 10 };
const own: HeroProfile = { ...profile, ...packs, level: 10 };
const bolt = { ...own.spells[0]!, id: 'guiding-bolt', level: 1 };
/** Одиннадцатый: больше хитов, вторая ячейка второго круга, новое заклинание. PHB RU, с. 15. */
const eleven: Partial<HeroProfile> = { level: 11, slots: { max: [4, 2, 0, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) }, spells: [...own.spells, bolt] };
const table = (options: Parameters<typeof battle>[0] = {}) => battle({ nickname: 'Сова', hp: { current: 50, max: 60, temp: 0 }, ...options, more: { ...packs, level: 10 } });

/** Лист, посчитанный от нынешних чисел стола. */
const sheet = (client: Client, more: Partial<HeroProfile> = {}, rest: object = {}): Extract<Command, { type: 'hero' }> => {
  const { health, slots } = token(client), max = more.hp?.max ?? health!.max;
  const next: HeroProfile = { ...own, ...more, hp: { ...health!, max, current: health!.current + max - health!.max } };
  for (const row of slots!.levels) next.slots = { ...next.slots, used: next.slots.used.with(row.level - 1, row.max - row.current) };
  return { type: 'hero', id: client.view.self!, profile: next, character: copyOf(next, 'Сова').character,
    base: { sheet: client.view.sheet!.revision, health: token(client).healthRevision ?? 0, slots: slots!.revision }, ...rest };
};
const levelUp = (client: Client) => client.send(sheet(client, { ...eleven, hp: { current: 0, max: 67, temp: 0 } }));
const grant = (gm: Client, ...heroes: string[]) => gm.send({ type: 'level', change: { kind: 'grant', heroes } });
const last = (gm: Client) => gm.view.log!.at(-1)!;
const undo = (gm: Client, id = last(gm).id) => gm.send({ type: 'undo', id });
const refused = (kept: string) => ({ type: 'reject', reason: 'stale', kept: [kept] });
/** Всё, что телефон знает о своём герое, без счётчиков. */
const state = (client: Client) => {
  const { revision: _revision, n: _n, rests: _rests, ...rest } = client.view.sheet!, { health, slots, name } = token(client);
  return { ...rest, health, name, levels: slots!.levels };
};
const spend = (gm: Client, hero: string, levels: number, by: Client) => {
  const { revision } = token(by, hero).slots!;
  return by.send({ type: 'slots', id: hero, revision, change: { kind: 'spend', level: levels } });
};
const newer = 'Лия: лист изменили позже, сначала отмените поздние правки листа или отдых';

it('уровень отменяется одной кнопкой вместе с разрешением, повтор берёт его снова', async () => {
  const path = database(), { gm, player, hero } = await table({ path });
  const before = state(player), saved = lastSave(path).sheets![hero]!, n = player.view.sheet!.n!;
  ack(await grant(gm, hero));
  const leave = last(gm).id;
  ack(await levelUp(player));
  const after = state(player);
  expect(last(gm)).toMatchObject({ cause: 'hero', title: 'Новый уровень', label: 'новый уровень' });
  expect([last(gm).locked, after.level, after.health]).toEqual([undefined, 11, { current: 57, max: 67, temp: 0 }]);
  // Разрешение уже потрачено: отменяется сам уровень.
  expect(await undo(gm, leave)).toEqual(refused('Лия: уровень уже взят, отмените запись «Новый уровень» этого героя'));
  expect(gm.view.undo?.id).not.toBe(leave);
  expect(state(player)).toEqual(after);

  ack(await undo(gm));
  expect(last(gm)).toMatchObject({ cause: 'undo', title: 'Отмена · Новый уровень' });
  expect(last(gm).kept).toBeUndefined();
  expect(state(player)).toEqual(before);
  expect(player.view.sheet!.n).toBe(n + 2);
  const back = lastSave(path).sheets![hero]!;
  expect([back.saved, back.profile.spells, back.grow]).toEqual([saved.saved, saved.profile.spells, undefined]);
  expect(await levelUp(player)).toEqual({ type: 'reject', reason: 'level' });

  ack(await undo(gm));
  expect(state(player)).toEqual(after);
  expect(lastSave(path).sheets![hero]!.grow).toBeUndefined();
  ack(await undo(gm));
  ack(await grant(gm, hero));
  ack(await levelUp(player));
  expect(state(player)).toEqual(after);
});

it('разрешение отменяется, пока уровень не взят', async () => {
  const { gm, player, hero } = await table();
  ack(await grant(gm, hero));
  expect(last(gm).title).toBe('Разрешение на уровень');
  ack(await undo(gm));
  expect(gm.view.heroDesk![hero]).toEqual({ level: 10 });
  expect(await levelUp(player)).toEqual({ type: 'reject', reason: 'level' });
  // Отмена уровня гасит и разрешение, которое мастер дал на следующий.
  ack(await grant(gm, hero));
  ack(await levelUp(player));
  const taken = last(gm).id;
  ack(await grant(gm, hero));
  ack(await undo(gm, taken));
  expect(gm.view.heroDesk![hero]).toEqual({ level: 10 });
});

it('окно листа названо в журнале умением или вещью, и имени от телефона мало', async () => {
  const { gm, player } = await table(), before = state(player);
  let ac = 14;
  const told = async (act: Extract<Command, { type: 'hero' }>['act'], more: Partial<HeroProfile> = {}) => {
    ack(await player.send(sheet(player, { ac: ac++, ...more }, { act })));
    const { title, kind, about } = last(gm);
    return [title, kind, about];
  };
  const plain = ['Лист героя', 'party', undefined], thing = { thing: 'rope', name: 'Верёвка до небес' };
  expect(await told({ card: 'flexible-casting-creating-spell-slots#0' })).toEqual(['Действие', 'fight', 'Создать ячейку']);
  // Свою вещь стол зовёт сам, даже если правка её истратила.
  expect(await told(thing, { inventory: [] })).toEqual(['Действие', 'fight', 'Верёвка']);
  expect(await told(thing)).toEqual(plain);
  expect(await told({ card: 'dragon-wings#0' })).toEqual(plain);
  expect(await told(undefined)).toEqual(plain);
  for (const act of [{ card: 'Привет всем' }, { thing: 'rope', name: 'я'.repeat(121) }, { thing: 'rope', name: 'две\nстроки' }, { card: 'a', name: 'б' }]) {
    expect(await player.send(sheet(player, {}, { act })), JSON.stringify(act)).toMatchObject({ type: 'reject' });
  }
  for (let i = 0; i < 5; i++) ack(await undo(gm, gm.view.log!.findLast(entry => !entry.undone && entry.cause === 'hero')!.id));
  expect(last(gm)).toMatchObject({ title: 'Отмена · Действие', about: 'Создать ячейку', kind: 'fight' });
  expect(state(player)).toEqual(before);
});

it('правка, после которой лист меняли ещё раз, ждёт отмены поздней', async () => {
  const { gm, player } = await table(), before = state(player);
  ack(await player.send(sheet(player, { ac: 14 })));
  const first = last(gm).id;
  expect(last(gm)).toMatchObject({ title: 'Лист героя', label: 'правку листа' });
  ack(await player.send(sheet(player, { ac: 16 })));
  const second = last(gm).id, now = state(player), entries = gm.view.log!.length;
  expect(await undo(gm, first)).toEqual(refused(newer));
  expect([state(player), gm.view.log!.length]).toEqual([now, entries]);
  ack(await undo(gm, second));
  ack(await undo(gm, first));
  expect(state(player)).toEqual(before);
});

it('лист вернулся к тому же виду, а поздние правки в силе: прежняя ждёт их отмены', async () => {
  const { gm, player } = await table(), states = [state(player)], made: string[] = [];
  for (const ac of [14, 12, 14]) {
    ack(await player.send(sheet(player, { ac })));
    made.push(last(gm).id);
    states.push(state(player));
  }
  const entries = gm.view.log!.length;
  for (const early of made.slice(0, 2)) expect(await undo(gm, early)).toEqual(refused(newer));
  expect([state(player), gm.view.log!.length]).toEqual([states[3], entries]);
  // От новой к старой отменяются все, и повтор возвращает их обратно.
  for (const at of [2, 1, 0]) {
    ack(await undo(gm, made[at]));
    expect(state(player)).toEqual(states[at]);
    made.push(last(gm).id);
  }
  for (const at of [1, 2, 3]) {
    ack(await undo(gm, made.pop()));
    expect(state(player)).toEqual(states[at]);
  }
});

it('траты, урон, награда и истощение, что пришли после правки листа, остаются', async () => {
  const { gm, player, hero, health } = await table();
  ack(await spend(gm, hero, 1, player));
  ack(await player.send(sheet(player, { ...eleven, level: 10, hp: { current: 0, max: 67, temp: 0 }, inventory: [...packs.inventory, thing('pot', 'Зелье')] })));
  const edited = last(gm).id;
  ack(await spend(gm, hero, 1, player));
  ack(await spend(gm, hero, 2, player));
  ack(await health(hero, { kind: 'damage', amount: 12 }));
  ack(await gm.send({ type: 'reward', id: hero, revision: player.view.sheet!.revision, xp: 90, gp: 2 }));
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], what: { exhaustion: 2 } } }));
  ack(await undo(gm, edited));
  expect(last(gm).kept).toBeUndefined();
  expect(token(player)).toMatchObject({ health: { current: 38, max: 60 }, slots: { levels: [{ level: 1, max: 4, current: 2 }] } });
  expect(player.view.sheet).toMatchObject({ xp: 100, money: { gp: 7 }, inventory: packs.inventory, exhaustion: 2 });
  // И снова: зелье, второй круг и потраченная ячейка на месте.
  ack(await undo(gm));
  expect(token(player)).toMatchObject({ health: { current: 45, max: 67 }, slots: { levels: [{ level: 1, current: 2 }, { level: 2, max: 2, current: 1 }] } });
  expect(player.view.sheet!.inventory).toHaveLength(2);
});

it('правка листа посреди боя отменяется, и ход остаётся тем же', async () => {
  const { gm, player, hero, turn, surge, step, settle } = await table();
  await turn(hero);
  ack(await player.send(sheet(player, { ac: 18 })));
  const edited = last(gm).id;
  ack(await surge());
  await settle();
  ack(await step());
  await settle();
  const { x, y, movement } = token(gm, hero);
  ack(await undo(gm, edited));
  expect(gm.view.heroCards![hero]!.ac).toBe(own.ac);
  expect(token(gm, hero)).toMatchObject({ x, y, movement });
  expect([gm.view.turn, player.view.sheet!.resources[0]!.used]).toEqual([hero, 1]);
});

it('новый доспех через вещи отменяется вместе с вещами', async () => {
  const { gm, player, hero } = await table(), before = state(player), armor = { ...thing('plate', 'Латы'), equipped: true };
  const next = { ...sheet(player, { ac: 18, inventory: [armor] }).profile };
  ack(await player.send({ type: 'inventory', id: hero, revision: player.view.sheet!.revision, inventory: [armor], money: packs.money, profile: next,
    healthRevision: token(player).healthRevision ?? 0, slotRevision: token(player).slots!.revision }));
  expect([last(gm).title, last(gm).locked, gm.view.heroCards![hero]!.ac]).toEqual(['Вещи и деньги', undefined, 18]);
  expect(last(gm).notes).toEqual([`Лия: КД ${own.ac} → 18`]);
  ack(await undo(gm));
  expect([state(player), gm.view.heroCards![hero]!.ac]).toEqual([before, own.ac]);
});

it('КД в журнале та же, что у героя на экране ГМа: вместе с наложенным', async () => {
  const { gm, player, hero } = await table();
  // Щит веры: +2 к КД. PHB RU, с. 288.
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], what: { known: 'shield-of-faith' } } }));
  expect(gm.view.heroCards![hero]!.ac).toBe(own.ac + 2);
  ack(await player.send(sheet(player, { ac: 18 })));
  expect([last(gm).notes, gm.view.heroCards![hero]!.ac]).toEqual([[`Лия: КД ${own.ac + 2} → 20`], 20]);
});

it('книги возвращаются вместе с листом, а копия кампании видит их строку в журнале', async () => {
  const path = database(), { app, gm, player, hero, login } = await table({ path }), { root, epoch } = player.view.sheet!;
  const put = await app.inject({ method: 'PUT', url: '/api/table/hero/books', payload: { data: '{"version":1,"classes":[{"id":"ghost","name":"Призрак"}]}' },
    headers: { authorization: 'Bearer ' + login.key!, 'x-hero-root': root + ' ' + epoch } });
  const { hash: books } = put.json() as { hash: string };
  ack(await player.send(sheet(player, {}, { books })));
  ack(await player.send(sheet(player, { ac: 13 }, { books: null, short: true })));
  const read = () => {
    const db = new DatabaseSync(path, { readOnly: true }), { changes, event } = db.prepare('SELECT changes, event FROM log ORDER BY id DESC LIMIT 1').get()!;
    db.close();
    return { changes: String(changes), event: String(event) };
  };
  expect(read().changes).toContain(books);
  for (const text of Object.values(read())) expect(text).not.toMatch(/ghost|cleric|Призрак/);
  ack(await undo(gm));
  expect(lastSave(path).sheets![hero]!.saved).toMatchObject({ books });
  expect(lastSave(path).sheets![hero]!.saved).not.toHaveProperty('short');
});

it('отмена отдыха не трогает героя, чей лист изменили после отдыха', async () => {
  const { app, gm, code, player: a, hero } = await table(), b = await connect(app);
  const lev: HeroProfile = { ...own, characterId: 'lev', name: 'Лев', hp: { current: 20, max: 60, temp: 0 } };
  ack(await b.send({ type: 'join', code, name: 'Лев', speed: 30, color: colors[2], profile: lev, source: copyOf(lev, 'Барс') }));
  for (const t of [...gm.view.tokens].filter(t => t.id !== hero && t.id !== b.view.self)) ack(await gm.send({ type: 'remove', id: t.id }));
  const rest = (client: Client, change: RestChange) => client.send({ type: 'rest', id: client.view.self!, change, context: client.view.locationId } as Command);
  const first = [state(a), state(b)];
  ack(await rest(a, { kind: 'call', what: 'long' }));
  const open = gm.view.rest!.id;
  ack(await rest(b, { kind: 'join', rest: open }));
  for (const [client, sent] of [[a, own], [b, lev]] as const) {
    const { profile: at, base } = sheet(client, sent);
    ack(await rest(client, { kind: 'result', rest: open, done: true, result: { base, own: '{}', character: copyOf(at, '').character.replace('"v"', '"hitDiceUsed":{},"v"'),
      profile: { ...sent, hp: { current: 60, max: 60, temp: 0 } } } }));
  }
  expect([a, b].map(c => token(c).health!.current)).toEqual([60, 60]);
  const rested = last(gm).id, clock = gm.view.clock;
  ack(await grant(gm, hero));
  ack(await levelUp(a));
  const taken = last(gm).id, now = state(a);

  ack(await undo(gm, rested));
  expect(last(gm).kept).toEqual(['Лия: лист изменили позже, отдых остался']);
  expect([state(a), state(b)]).toEqual([now, first[1]]);
  expect([a.view.sheet!.rests!.at(-1)!.undone, b.view.sheet!.rests!.at(-1)!.undone]).toEqual([undefined, true]);
  expect([a.view.restWait === undefined, b.view.restWait]).toEqual([false, undefined]);

  // Вернули отдых, отменили уровень: теперь отдых возвращается у обоих.
  ack(await undo(gm));
  expect(gm.view.clock).toBe(clock);
  ack(await undo(gm, taken));
  ack(await undo(gm, rested));
  expect(last(gm).kept).toBeUndefined();
  expect([state(a), state(b)]).toEqual(first);
});

it('после перезапуска правка листа отменяется так же', async () => {
  const path = database(), first = await table({ path }), before = state(first.player);
  ack(await first.player.send(sheet(first.player, { ac: 15 })));
  await first.app.close();
  const next = await setup(path);
  ack(await next.player.send({ type: 'login', key: first.login.key! }));
  ack(await undo(next.gm));
  expect(state(next.player)).toEqual(before);
});
