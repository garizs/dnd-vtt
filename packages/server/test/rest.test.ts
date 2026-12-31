import { play, answer as choose } from './battle-play.ts';
import { four } from './battle-defence.ts';
import { currentScene } from '../src/locations.ts';
import { randomInt, randomUUID } from 'node:crypto';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import { type HeroProfile } from '@vtt/shared/table/profile.ts';
import { fillFog } from '@vtt/shared/table/fog.ts';
import { colors, command, defaultGrid, type Command } from '@vtt/shared/table/protocol.ts';
import { buildTag } from '@vtt/shared/table/reconcile.ts';
import type { RestChange, RestKind, SheetRest } from '@vtt/shared/table/rest.ts';
import { inspection } from '../src/journal.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { fromFile } from './battle-fixture.ts';
import { ack, connect, database, edit, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
const rejected = (reason: string) => ({ type: 'reject', reason });

type Client = Awaited<ReturnType<typeof connect>>;
const token = (client: Client, id = client.view.self!) => client.view.tokens.find(t => t.id === id)!;
const left = (client: Client, id?: string) => token(client, id).slots!.levels.map(s => s.current);
const stats = { str: 0, dex: 1, con: 2, int: 4, wis: 0, cha: 1 };
const gift = { id: 'gift', max: 1, used: 1, reset: 'long' as const, unlimited: false };
const passive = (id: string) => ({ id, economy: 'passive' as const, perTurn: null, cost: null, addsAction: false });

/** Уровень 10, 17/24, временных 3, ячейки I 1 из 4 и II 1 из 3 потрачены, договор 1 из 2. PHB RU, с. 186. */
function sheet(characterId: string, name: string, more: Partial<HeroProfile> = {}): HeroProfile {
  return {
    version: 1, characterId, name, level: 10, ac: 14, speed: 30, initiative: 1, hp: { current: 17, max: 24, temp: 3 },
    slots: { max: [4, 3, 2, 0, 0, 0, 0, 0, 0], used: [1, 1, 0, 0, 0, 0, 0, 0, 0] }, pact: { level: 3, max: 2, used: 1 }, resources: [gift],
    checks: stats, saves: stats, mods: stats, skills: {
      acrobatics: 1, 'animal-handling': 0, arcana: 4, athletics: 0, deception: 1, history: 4, insight: 0, intimidation: 1, investigation: 4,
      medicine: 0, nature: 4, perception: 0, performance: 1, persuasion: 1, religion: 4, 'sleight-of-hand': 1, stealth: 1, survival: 0,
    },
    inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 100, attacksPerAction: 1, attacks: [], abilities: [], concentration: null,
    spells: [{ id: 'haste', classId: 'wizard', level: 3, economy: 'action', concentration: true, attack: null, save: null, feature: null,
      resourceId: null, fixedSlot: null, ritual: false, ritualOnly: false }],
    ...more,
  };
}
/** Что лист насчитал после долгого отдыха. */
const slept = (profile: HeroProfile, more: Partial<HeroProfile> = {}): HeroProfile => ({ ...profile, hp: { current: profile.hp.max, max: profile.hp.max, temp: 0 },
  slots: { ...profile.slots, used: Array(9).fill(0) }, pact: profile.pact && { ...profile.pact, used: 0 },
  resources: profile.resources.map(r => ({ ...r, used: 0 })), ...more });

/** Три героя: два с листом, третий гость или тоже с листом. */
async function group(options: { path?: string; a?: Partial<HeroProfile>; b?: Partial<HeroProfile>; third?: Partial<HeroProfile> | null } = {}) {
  const table = await setup(options.path), { app, gm, code } = table;
  for (const { id } of [...gm.view.tokens]) ack(await gm.send({ type: 'remove', id }));
  const profiles = new Map<Client, HeroProfile>(), keys = new Map<Client, string>();
  async function seat(player: Client, profile: HeroProfile | undefined, name: string, color: number) {
    const login = ack(await player.send({ type: 'join', code, name, speed: 30, color: colors[color]!, profile }));
    if (profile) profiles.set(player, profile);
    keys.set(player, login.key!);
    return login.id!;
  }
  const a = table.player, b = await connect(app), c = await connect(app);
  const ids = { a: await seat(a, sheet('mira', 'Мира', options.a), 'Мира', 0), b: await seat(b, sheet('lev', 'Лев', options.b), 'Лев', 1),
    c: await seat(c, options.third === null ? undefined : sheet('ivar', 'Ивар', options.third), 'Ивар', 2) };
  const rest = (client: Client, change: RestChange, more: object = {}) =>
    client.send({ type: 'rest', ...(client !== gm && { id: client.view.self }), change, context: client.view.locationId, ...more } as Command);
  const open = () => gm.view.rest!.id;
  const states = () => Object.fromEntries(gm.view.rest!.heroes.map(h => [h.name, h.state]));
  const base = (client: Client): SheetRest['base'] => ({ sheet: client.view.sheet!.revision, health: token(client).healthRevision ?? 0, slots: token(client).slots!.revision });
  const result = (client: Client, profile: HeroProfile, { done = true, own = '{"hitDiceUsed":{"8":1}}', at = base(client) } = {}) =>
    rest(client, { kind: 'result', rest: open(), result: { base: at, profile, own }, done });
  /** Все согласны, отдых начался. */
  async function begin(what: RestKind, by = [a, b, c]) {
    ack(await rest(by[0]!, { kind: 'call', what }));
    for (const client of by.slice(1)) ack(await rest(client, { kind: 'join', rest: open() }));
    expect(gm.view.rest!.phase).toBe('rest');
  }
  const damage = async (id: string, amount: number) =>
    ack(await gm.send({ type: 'health', id, revision: token(gm, id).healthRevision ?? 0, change: { kind: 'damage', amount } }));
  const entries = () => gm.view.log!.filter(e => e.cause === 'rest');
  return { ...table, a, b, c, ids, profiles, keys, rest, open, states, base, result, begin, damage, entries };
}

// PHB RU, с. 186, 257. Лист присылает результат после отдыха, включая истёкшие часы.
it.each(['short', 'long'] as const)('Подмога истекает за отдых %s ровно один раз', async kind => {
  const aid = { name: 'Подмога', key: 'aid', art: 'spell:aid', conditions: [], mods: [{stat:'hpMax' as const, flat:5}],
    until: [{minutes:480}], uid: 'received:aid', rule: 'aid', power: 2, from: 'other',
    on: 'mira', since: { round: -4200, turn: '', n: 0 } };
  const { a, b, c, begin, profiles, result } = await group({ a: {
    effects: [aid], hp: { current: 22, max: 29, temp: 3 },
  } });
  expect(token(a).effects?.some(e => e.rule === 'aid')).toBe(true);
  await begin(kind);
  const before = sheet('mira', 'Мира'), after = kind === 'long' ? slept(before) : before;
  ack(await result(a, after));
  for (const client of [b, c]) {
    const p = profiles.get(client)!;
    ack(await result(client, kind === 'long' ? slept(p) : p));
  }
  expect(token(a).effects?.filter(e => e.rule === 'aid') ?? []).toEqual([]);
  expect(token(a).health).toEqual(after.hp);
  expect(a.view.sheet!.build).toBe(buildTag(after));
});

it('13.2. Долгий отдых ждёт всех и наступает у всех сразу одной записью', async () => {
  const { gm, tv, a, b, c, ids, profiles, rest, open, states, result, entries } = await group();
  const clock = gm.view.clock!;
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [ids.a], what: { condition: 'poisoned' }, until: [{ rest: 'short' }] } }));
  ack(await rest(a, { kind: 'call', what: 'long' }));
  expect(b.view.rest).toEqual({ id: open(), kind: 'long', phase: 'gather', by: 'Мира', heroes: [
    { id: ids.a, name: 'Мира', color: colors[0], portrait: null, state: 'ready' }, { id: ids.b, name: 'Лев', color: colors[1], portrait: null, state: 'wait' },
    { id: ids.c, name: 'Ивар', color: colors[2], portrait: null, state: 'wait' }] });
  ack(await rest(b, { kind: 'join', rest: open() }));
  // Передумал и вернулся.
  ack(await rest(b, { kind: 'leave', rest: open() }));
  expect([gm.view.rest!.phase, states()]).toEqual(['gather', { Мира: 'ready', Лев: 'wait', Ивар: 'wait' }]);
  ack(await rest(b, { kind: 'join', rest: open() }));
  // Второй зов на тот же отдых — согласие, на другой нельзя.
  expect(await rest(c, { kind: 'call', what: 'short' })).toEqual(rejected('pending'));
  ack(await rest(c, { kind: 'call', what: 'long' }));
  expect([tv.view.rest!.phase, states()]).toEqual(['rest', { Мира: 'ready', Лев: 'ready', Ивар: 'ready' }]);

  for (const client of [a, b]) ack(await result(client, slept(profiles.get(client)!)));
  for (const client of [a, b]) {
    expect([token(client).health, left(client), client.view.sheet!.pact!.used, client.view.sheet!.rests]).toEqual([{ current: 17, max: 24, temp: 3 }, [3, 2, 2], 1, undefined]);
  }
  expect([gm.view.clock, entries().length]).toEqual([clock, 0]);
  const before = c.view.sheet!.revision;
  ack(await result(c, slept(profiles.get(c)!)));
  for (const client of [a, b, c]) {
    expect([token(client).health, left(client), client.view.sheet!.pact!.used, client.view.sheet!.resources[0]!.used]).toEqual([{ current: 24, max: 24, temp: 0 }, [4, 3, 2], 0, 0]);
    expect(client.view.sheet!.rests).toEqual([{ id: open(), kind: 'long', dice: [], own: '{"hitDiceUsed":{"8":1}}' }]);
    expect(client.view.rest).toMatchObject({ phase: 'over', gains: [{ what: 'hp', from: 17, to: 24, max: 24 }, { what: 'slot', level: 1, n: 1 },
      { what: 'slot', level: 2, n: 1 }, { what: 'pact', n: 1 }, { what: 'resource', id: 'gift', n: 1 }, ...(client === a ? [{ what: 'ended', name: 'Отравлен' }] : []), { what: 'ended', name: 'Временные хиты' }] });
  }
  expect([c.view.sheet!.revision, token(c).healthRevision]).toEqual([before + 1, 1]);
  expect(token(gm, ids.a).effects).toBeUndefined();
  expect(gm.view.clock).toBe(clock + 4800);
  expect(entries()).toHaveLength(1);
  expect(entries()[0]).toMatchObject({ kind: 'party', title: 'Отдых', by: ids.c });
  expect(Object.keys(entries()[0]!).filter(key => ['actor', 'name', 'locked'].includes(key))).toEqual([]);
  expect(entries()[0]!.notes!.slice(0, 3)).toEqual(['Долгий отдых, 8 часов', expect.stringMatching(/^Мира: хиты 17 → 24, ячейки I \+1, II \+1, ячейки договора \+1, запасы вернулись, закончилось: «Отравлен», «Временные хиты»$/),
    'Лев: хиты 17 → 24, ячейки I +1, II +1, ячейки договора +1, запасы вернулись, закончилось: «Временные хиты»']);

  // Чужим и ТВ — только лица и кто готов.
  for (const client of [b, tv]) for (const m of client.traffic) if (m.type === 'view' && m.view.rest) for (const hero of m.view.rest.heroes) if (hero.id !== client.view.self) {
    expect(Object.keys(hero).filter(key => !['id', 'name', 'color', 'portrait', 'art', 'state'].includes(key))).toEqual([]);
  }
  for (const word of ['"gains"', '"own"', '"rests"', '"profile"']) expect(JSON.stringify(tv.traffic), word).not.toContain(word);
  for (const word of ['"own"', '"profile"']) expect(JSON.stringify(gm.traffic), word).not.toContain(word);
});

it('герой без связи: ГМ заканчивает за него общим расчётом, а игроку чужие команды закрыты', async () => {
  const { gm, a, b, c, ids, profiles, rest, open, states, result, keys, app } = await group();
  await c.close();
  ack(await gm.send({ type: 'rest', change: { kind: 'call', what: 'long' } }));
  expect(a.view.rest!.by).toBeUndefined();
  for (const client of [a, b]) ack(await rest(client, { kind: 'join', rest: open() }));
  expect(gm.view.rest!.phase).toBe('gather');
  for (const change of [{ kind: 'begin', rest: open() }, { kind: 'finish', rest: open() }, { kind: 'stop', rest: open() },
    { kind: 'seat', rest: open(), hero: ids.c, as: 'ready' }] as const) expect(await rest(a, change), change.kind).toEqual(rejected('access'));
  expect(await a.send({ type: 'rest', id: ids.b, change: { kind: 'leave', rest: open() } })).toEqual(rejected('access'));
  expect(await a.send({ type: 'rest', change: { kind: 'leave', rest: open() } })).toEqual(rejected('access'));
  ack(await rest(gm, { kind: 'seat', rest: open(), hero: ids.c, as: 'ready' }));
  // Кого отметил мастер, тому выбирать не обязательно.
  expect([gm.view.rest!.phase, states()]).toEqual(['rest', { Мира: 'ready', Лев: 'ready', Ивар: 'done' }]);
  expect([gm, a].map(v => v.view.rest!.heroes[2]!.byGm)).toEqual([true, undefined]);
  ack(await result(a, slept(profiles.get(a)!)));
  ack(await rest(gm, { kind: 'finish', rest: open() }));
  expect([token(gm, ids.c).health, left(gm, ids.c)]).toEqual([{ current: 24, max: 24, temp: 0 }, [4, 3, 2]]);
  const back = await connect(app);
  ack(await back.send({ type: 'login', key: keys.get(c)! }));
  expect([back.view.sheet!.pact!.used, back.view.sheet!.rests]).toEqual([0, [{ id: open(), kind: 'long', dice: [] }]]);
  expect([a, b].map(v => 'own' in v.view.sheet!.rests![0]!)).toEqual([true, false]);
});

it('начали без него: у героя ничего не вернулось, но время прошло', async () => {
  const { gm, a, b, c, ids, profiles, rest, open, result } = await group();
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [ids.c], what: { condition: 'frightened' }, from: ids.a, until: [{ minutes: 60 }] } }));
  ack(await rest(a, { kind: 'call', what: 'long' }));
  ack(await rest(b, { kind: 'join', rest: open() }));
  ack(await rest(gm, { kind: 'begin', rest: open() }));
  expect(c.view.rest!.heroes[2]).toMatchObject({ state: 'out' });
  expect(await rest(c, { kind: 'join', rest: open() })).toEqual(rejected('access'));
  expect(await result(c, slept(profiles.get(c)!))).toEqual(rejected('access'));
  for (const client of [a, b]) ack(await result(client, slept(profiles.get(client)!)));
  expect([gm.view.rest!.phase, token(gm, ids.c).health, left(gm, ids.c), c.view.sheet!.rests]).toEqual(['over', { current: 17, max: 24, temp: 3 }, [3, 2, 2], undefined]);
  expect(token(gm, ids.c).effects).toBeUndefined();
  expect(c.view.restWait).toBeUndefined();
  expect(a.view.restWait).toBe(960);
});

it('короткий отдых: предел хитов — брошенные кости с Телосложением', async () => {
  const { gm, a, b, c, ids, profiles, rest, open, result, begin, damage } = await group();
  await damage(ids.a, 10);
  expect(token(a).health).toMatchObject({ current: 10, temp: 0 });
  await begin('short');
  expect(await rest(a, { kind: 'die', rest: open(), die: 8, roll: { face: 9 } })).toEqual(rejected('range'));
  random.mockReturnValueOnce(5);
  ack(await rest(a, { kind: 'die', rest: open(), die: 8 }));
  expect([a.view.rest!.dice, b.view.rest!.dice, gm.view.rest!.heroes[0]!.dice, gm.view.rest!.dice]).toEqual([[{ die: 8, face: 5 }], undefined, 1, undefined]);
  const own = profiles.get(a)!, rested = (current: number, more: Partial<HeroProfile> = {}) => ({ ...own, hp: { current, max: 24, temp: 0 }, pact: { level: 3, max: 2, used: 0 }, ...more });
  expect(await result(a, rested(18))).toEqual(rejected('range'));
  expect(await result(a, rested(17, { slots: { ...own.slots, used: Array(9).fill(0) } }))).toEqual(rejected('range'));
  expect(await result(a, rested(17, { resources: [{ ...gift, used: 0 }] }))).toEqual(rejected('range'));
  expect(await result(a, { ...rested(17), level: 11 })).toEqual(rejected('access'));
  // Свои деньги и опыт лист не меняет.
  ack(await result(a, rested(17, { money: { ...own.money!, gp: 500 }, xp: 9000 })));
  // У Льва 17 из 24: семь от кости как раз дают максимум.
  random.mockReturnValueOnce(5);
  ack(await rest(b, { kind: 'die', rest: open(), die: 8 }));
  ack(await result(b, { ...profiles.get(b)!, hp: { current: 24, max: 24, temp: 3 }, pact: { level: 3, max: 2, used: 0 } }));
  // За Ивара считает стол, брошенная кость не пропадает.
  random.mockReturnValueOnce(1);
  ack(await rest(c, { kind: 'die', rest: open(), die: 6 }));
  ack(await rest(gm, { kind: 'finish', rest: open() }));
  const ended = [ids.a, ids.b, ids.c].map(id => token(gm, id).health);
  expect(ended).toEqual([{ current: 17, max: 24, temp: 0 }, { current: 24, max: 24, temp: 3 }, { current: 20, max: 24, temp: 3 }]);
  expect(left(gm, ids.a)).toEqual([3, 2, 2]);
  expect([a.view.sheet!.money!.gp, a.view.sheet!.xp, a.view.sheet!.pact!.used, a.view.sheet!.resources[0]!.used]).toEqual([5, 100, 0, 1]);
  expect(c.view.sheet!.rests).toEqual([{ id: open(), kind: 'short', dice: [{ die: 6, face: 1 }] }]);
  expect(gm.view.clock).toBe(600);
});

it('PHB, с. 115. Волшебник 1 среди десяти уровней возвращает только I, телефон не меняет предел на будущее', async () => {
  const recovery = { id: 'arcane-recovery', max: 1, used: 0, reset: 'long' as const, unlimited: false, recovery: 1 };
  const { a, begin, result, profiles } = await group({ a: { level: 10, resources: [recovery] } });
  await begin('short');
  const profile = profiles.get(a)!;
  const after = (i: number, ii: number, limit = 1) => ({ ...profile,
    slots: { ...profile.slots, used: [i, ii, 0, 0, 0, 0, 0, 0, 0] },
    resources: [{ ...recovery, recovery: limit, used: 1 }] });
  expect(await result(a, after(1, 0))).toEqual(rejected('range'));
  expect(await result(a, after(1, 0, 5))).toEqual(rejected('range'));
  expect(await result(a, after(1, 1, 5))).toEqual(rejected('range'));
  ack(await result(a, after(0, 1)));
});

it('О-6. У старого героя уточняется предел класса, привязка и расход прежние, следующий вход не повышает предел', async () => {
  const pool = { id: 'arcane-recovery', max: 1, used: 0, reset: 'long' as const, unlimited: false };
  const { app, code, a, b, c, begin, profiles, ids, result } = await group({ a: { resources: [pool] } });
  const profile = profiles.get(a)!, sheet = a.view.sheet!;
  const returning = async (recovery: number) => {
    const player = await connect(app), incoming = { ...profile, resources: [{ ...pool, recovery }] };
    expect(buildTag(incoming)).toBe(sheet.build);
    const login = ack(await player.send({ type: 'join', code, name: profile.name, speed: 30, color: colors[0]!, profile: incoming }));
    expect(login.id).toBe(ids.a);
    expect(player.view.sheet).toEqual({ ...sheet, resources: [{ ...pool, recovery: 1 }] });
    return player;
  };
  await returning(1);
  const current = await returning(5);
  await begin('short', [current, b, c]);
  const paid = (recovery: number) => ({ ...profile, resources: [{ ...pool, used: 1, recovery }] });
  expect(await result(current, paid(5))).toEqual(rejected('range'));
  expect(await result(current, { ...profile, resources: [{ ...pool, used: 1 }] })).toEqual(rejected('range'));
  ack(await result(current, { ...paid(1), slots: { ...profile.slots, used: [0, 1, 0, 0, 0, 0, 0, 0, 0] } }));
});

it('«Магическое восстановление» и «Песнь отдыха»', async () => {
  const recovery = { id: 'arcane-recovery', max: 1, used: 0, reset: 'long' as const, unlimited: false };
  const wizard = { level: 5, slots: { max: [4, 3, 2, 0, 0, 0, 0, 0, 0], used: [2, 1, 0, 0, 0, 0, 0, 0, 0] }, pact: null };
  const { gm, a, b, c, ids, profiles, rest, open, result } = await group({ a: { ...wizard, resources: [recovery] },
    b: { abilities: [passive('song-of-rest-d6#0')] }, third: { ...wizard, level: 9, resources: [], abilities: [passive('song-of-rest-d8#0')] } });
  expect(await rest(b, { kind: 'call', what: 'long', song: 6 })).toEqual(rejected('range'));
  ack(await rest(a, { kind: 'call', what: 'short' }));
  expect(await rest(b, { kind: 'join', rest: open(), song: 8 })).toEqual(rejected('range'));
  ack(await rest(b, { kind: 'join', rest: open(), song: 6 }));
  ack(await rest(c, { kind: 'join', rest: open(), song: 8 }));
  const used = (i: number, ii: number) => ({ max: wizard.slots.max, used: [i, ii, 0, 0, 0, 0, 0, 0, 0] });
  const after = (client: Client, slots: HeroProfile['slots']) => ({ ...profiles.get(client)!, slots, ...(client === a && { resources: [{ ...recovery, used: 1 }] }) });
  // Половина пятого уровня вверх — три: I и II, но не ещё одна I.
  expect(await result(a, after(a, used(0, 0)))).toEqual(rejected('range'));
  expect(await result(a, { ...after(a, used(1, 0)), resources: [recovery] })).toEqual(rejected('range'));
  expect(await result(c, after(c, used(1, 1)))).toEqual(rejected('range'));
  ack(await result(a, after(a, used(1, 0))));
  // Самая большая песнь, один раз. Свои кубики названы гранями, поэтому кость песни известна заранее.
  expect([a.view.rest!.sings, b.view.rest!.sings, gm.view.rest!.sings]).toEqual([8, 8, undefined]);
  expect(await rest(b, { kind: 'die', rest: open(), die: 8, roll: { face: 2, song: 9 } })).toEqual(rejected('range'));
  ack(await rest(b, { kind: 'die', rest: open(), die: 8, roll: { face: 2, song: 3 } }));
  expect(b.view.rest).toMatchObject({ dice: [{ die: 8, face: 2 }], song: { die: 8, face: 3 } });
  expect(b.view.rest!.sings).toBeUndefined();
  expect(await rest(b, { kind: 'die', rest: open(), die: 8, roll: { face: 1, song: 1 } })).toEqual(rejected('range'));
  random.mockReturnValueOnce(1);
  ack(await rest(b, { kind: 'die', rest: open(), die: 8 }));
  expect(b.view.rest!.song).toEqual({ die: 8, face: 3 });
  ack(await rest(gm, { kind: 'finish', rest: open() }));
  expect([left(gm, ids.a), token(gm, ids.b).health!.current, token(gm, ids.c).health!.current]).toEqual([[3, 3, 2], 24, 17]);
  expect(b.view.sheet!.rests![0]).toMatchObject({ song: { die: 8, face: 3 } });
});

it('Песнь отдыха, PHB RU, с. 54. Без карточки кость не назначают. Принятую прежним столом сохраняют', async () => {
  const path = database(), { a, b, c, app, keys, ids, open, rest } = await group({ path, third: null });
  expect(await rest(a, { kind: 'call', what: 'short', song: 6 })).toEqual(rejected('range'));
  ack(await rest(a, { kind: 'call', what: 'short' }));
  for (const client of [b, c]) {
    expect(await rest(client, { kind: 'join', rest: open(), song: 8 })).toEqual(rejected('range'));
    ack(await rest(client, { kind: 'join', rest: open() }));
  }
  expect(a.view.rest!.sings).toBeUndefined();
  const die = { kind: 'die', rest: open(), die: 8, roll: { face: 2, song: 4 } } as const;
  expect(await rest(a, die)).toEqual(rejected('range'));
  await app.close();
  edit(path, game => { game.rest!.heroes.find(row => row.id === ids.b)!.song = 6; });
  const { player } = await setup(path);
  ack(await player.send({ type: 'login', key: keys.get(a)! }));
  expect(player.view.rest!.sings).toBe(6);
  ack(await player.send({ type: 'rest', id: ids.a, context: player.view.locationId, change: die }));
  expect(player.view.rest!.song).toEqual({ die: 6, face: 4 });
});

it('13.2. Бой прерывает отдых, и никто ничего не потерял', async () => {
  const { gm, a, b, c, ids, profiles, rest, open, begin, result, entries } = await group();
  await begin('short');
  ack(await rest(a, { kind: 'die', rest: open(), die: 8 }));
  ack(await result(b, { ...profiles.get(b)!, pact: { level: 3, max: 2, used: 0 } }));
  ack(await gm.send({ type: 'turn', id: ids.a }));
  for (const client of [a, b, c, gm]) expect(client.view.rest).toMatchObject({ phase: 'off', stopped: 'fight' });
  expect(a.view.rest!.dice).toBeUndefined();
  expect([token(b).health!.current, b.view.sheet!.pact!.used, gm.view.clock]).toEqual([17, 1, 1]);
  expect(gm.view.log!.at(-1)!.notes).toContain('Короткий отдых прерван: начался бой');
  expect(await rest(a, { kind: 'call', what: 'short' })).toEqual(rejected('access'));
  ack(await gm.send({ type: 'advance', id: ids.a, revision: gm.view.initiative!.revision }));
  expect([gm.view.rest, a.view.rest]).toEqual([undefined, undefined]);
  ack(await gm.send({ type: 'turn', id: null }));

  // Мастер отметил того, кто уже ответил сам: выбор остаётся за игроком.
  ack(await rest(a, { kind: 'call', what: 'short' }));
  ack(await rest(gm, { kind: 'seat', rest: open(), hero: ids.a, as: 'ready' }));
  expect(a.view.rest!.heroes[0]!.byGm).toBeUndefined();
  ack(await rest(gm, { kind: 'stop', rest: open() }));
  // Мастер отклоняет со словами, а все передумавшие распускают отдых сами.
  ack(await rest(a, { kind: 'call', what: 'short' }));
  ack(await rest(gm, { kind: 'stop', rest: open(), why: 'Здесь опасно' }));
  expect(b.view.rest).toMatchObject({ phase: 'off', stopped: 'gm', text: 'Здесь опасно' });
  expect(entries().at(-1)).toMatchObject({ notes: ['Короткий отдых отклонён: Здесь опасно'], locked: 'Отменять нечего.' });
  ack(await rest(a, { kind: 'call', what: 'short' }));
  ack(await rest(a, { kind: 'leave', rest: open() }));
  expect(b.view.rest).toMatchObject({ phase: 'off', stopped: 'empty' });
  // Отдых уже шёл: мастер его прерывает, а не отклоняет.
  ack(await rest(a, { kind: 'call', what: 'short' }));
  ack(await rest(gm, { kind: 'begin', rest: open() }));
  ack(await rest(gm, { kind: 'stop', rest: open(), why: 'Вас прервали' }));
  expect(b.view.rest).toMatchObject({ phase: 'off', stopped: 'broken', text: 'Вас прервали' });
});

it('перезапуск посреди отдыха ничего не теряет, повтор команды не бросает второй кости', async () => {
  const path = database(), { app, a, b, keys, profiles, rest, open, begin, result, states } = await group({ path });
  await begin('short');
  const requestId = randomUUID();
  for (let i = 0; i < 2; i++) ack(await rest(a, { kind: 'die', rest: open(), die: 8 }, { requestId }));
  expect(a.view.rest!.dice).toHaveLength(1);
  ack(await result(b, { ...profiles.get(b)!, pact: { level: 3, max: 2, used: 0 } }));
  const before = { rest: a.view.rest, states: states() };
  expect(before.states).toEqual({ Мира: 'ready', Лев: 'done', Ивар: 'ready' });
  await app.close();
  const next = await setup(path);
  ack(await next.player.send({ type: 'login', key: keys.get(a)! }));
  expect(next.player.view.rest).toEqual(before.rest);
  ack(await next.gm.send({ type: 'rest', change: { kind: 'finish', rest: before.rest!.id } }));
  expect(next.player.view.rest!.phase).toBe('over');
  const other = await connect(next.app);
  ack(await other.send({ type: 'login', key: keys.get(b)! }));
  expect(other.view.sheet).toMatchObject({ pact: { used: 0 }, rests: [{ own: '{"hitDiceUsed":{"8":1}}' }] });
});

it('13.2. Второй долгий за сутки — только с разрешения мастера, при нуле хитов — никак', async () => {
  const { gm, a, b, ids, profiles, rest, open, states, result, begin, damage } = await group();
  ack(await rest(a, { kind: 'call', what: 'long' }));
  ack(await rest(gm, { kind: 'begin', rest: open() }));
  ack(await rest(gm, { kind: 'finish', rest: open() }));
  expect(await rest(a, { kind: 'call', what: 'long' })).toEqual(rejected('rested'));
  ack(await gm.send({ type: 'rest', change: { kind: 'call', what: 'long' } }));
  expect(gm.view.rest!.heroes.map(({ state, why, wait }) => [state, why, wait])).toEqual([['out', 'soon', 960], ['wait', undefined, undefined], ['wait', undefined, undefined]]);
  expect(await rest(a, { kind: 'join', rest: open() })).toEqual(rejected('rested'));
  ack(await rest(gm, { kind: 'seat', rest: open(), hero: ids.a, as: 'ready' }));
  expect(states()).toEqual({ Мира: 'wait', Лев: 'wait', Ивар: 'wait' });
  ack(await rest(a, { kind: 'join', rest: open() }));
  ack(await gm.send({ type: 'drag', id: null }));
  expect(states()).toEqual({ Мира: 'ready', Лев: 'wait', Ивар: 'wait' });
  ack(await rest(gm, { kind: 'stop', rest: open() }));

  await damage(ids.b, 20);
  expect(token(b).health!.current).toBe(0);
  ack(await gm.send({ type: 'rest', change: { kind: 'call', what: 'long' } }));
  expect(b.view.rest!.heroes[1]).toMatchObject({ state: 'out', why: 'down' });
  expect(await rest(b, { kind: 'join', rest: open() })).toEqual(rejected('down'));
  expect(await rest(gm, { kind: 'seat', rest: open(), hero: ids.b, as: 'ready' })).toEqual(rejected('down'));
  // Подняли — его снова ждут.
  ack(await gm.send({ type: 'health', id: ids.b, revision: token(gm, ids.b).healthRevision!, change: { kind: 'heal', amount: 1 } }));
  expect(states()).toMatchObject({ Лев: 'wait' });
  await damage(ids.b, 1);
  ack(await rest(gm, { kind: 'stop', rest: open() }));
  // В коротком он участвует, но кости тратить нечем.
  await begin('short');
  expect(await rest(b, { kind: 'die', rest: open(), die: 8 })).toEqual(rejected('down'));
  expect(await result(b, { ...profiles.get(b)!, hp: { current: 1, max: 24, temp: 0 } })).toEqual(rejected('range'));
  ack(await result(b, { ...profiles.get(b)!, hp: { current: 0, max: 24, temp: 0 }, pact: { level: 3, max: 2, used: 0 } }));
  ack(await rest(gm, { kind: 'finish', rest: open() }));
  expect([token(b).health!.current, b.view.sheet!.pact!.used, b.view.sheet!.deathSaves]).toEqual([0, 0, { ok: 0, fail: 0 }]);
});

it('долгий был у всех: мастер разрешает по одному, и первое разрешение не заканчивает отдых без остальных', async () => {
  const { gm, a, b, ids, profiles, rest, open, states, result, begin } = await group();
  await begin('long');
  ack(await rest(gm, { kind: 'finish', rest: open() }));
  const clock = gm.view.clock;
  ack(await gm.send({ type: 'rest', change: { kind: 'call', what: 'long' } }));
  expect(states()).toEqual({ Мира: 'out', Лев: 'out', Ивар: 'out' });
  ack(await rest(gm, { kind: 'seat', rest: open(), hero: ids.a, as: 'ready' }));
  expect(a.view.rest!.heroes[0]).toMatchObject({ state: 'wait' });
  ack(await rest(a, { kind: 'join', rest: open() }));
  // Остальных мастер ещё не разобрал.
  expect([gm.view.rest!.phase, states(), gm.view.clock]).toEqual(['gather', { Мира: 'ready', Лев: 'out', Ивар: 'out' }, clock]);
  ack(await rest(gm, { kind: 'seat', rest: open(), hero: ids.b, as: 'ready' }));
  ack(await rest(b, { kind: 'join', rest: open() }));
  ack(await rest(gm, { kind: 'begin', rest: open() }));
  expect([gm.view.rest!.phase, states()]).toEqual(['rest', { Мира: 'ready', Лев: 'ready', Ивар: 'out' }]);
  // Передумал посреди отдыха: игрок на связи выбирает сам.
  ack(await rest(gm, { kind: 'seat', rest: open(), hero: ids.c, as: 'ready' }));
  expect(states()).toMatchObject({ Ивар: 'ready' });
  ack(await rest(gm, { kind: 'seat', rest: open(), hero: ids.c, as: 'done' }));
  for (const client of [a, b]) ack(await result(client, slept(profiles.get(client)!)));
  expect(gm.view.rest!.phase).toBe('over');
});

it('числа героя изменились после «Готово»: старый итог не применяется никогда', async () => {
  const { gm, a, b, c, ids, profiles, rest, open, begin, base, result } = await group();
  await begin('long');
  const old = base(a);
  ack(await result(a, slept(profiles.get(a)!)));
  ack(await gm.send({ type: 'health', id: ids.a, revision: 0, change: { kind: 'set', current: 9, max: 24, temp: 0 } }));
  expect(a.view.rest).toMatchObject({ stale: true, heroes: [{ state: 'ready' }, {}, {}] });
  expect(b.view.rest!.stale).toBeUndefined();
  expect(await result(a, slept(profiles.get(a)!), { at: old })).toEqual(rejected('stale'));
  const undone = gm.view.undo!.id;
  ack(await result(a, slept(profiles.get(a)!, { xp: 1 })));
  expect([a.view.rest!.stale, a.view.rest!.heroes[0]!.state]).toEqual([undefined, 'done']);
  // Отмена мастера — такая же правка.
  ack(await gm.send({ type: 'undo', id: undone }));
  expect(a.view.rest).toMatchObject({ stale: true });
  ack(await rest(gm, { kind: 'seat', rest: open(), hero: ids.a, as: 'done' }));
  for (const client of [b, c]) ack(await result(client, slept(profiles.get(client)!)));
  expect([gm.view.rest!.phase, token(a).health!.current, a.view.sheet!.rests![0]!.own]).toEqual(['over', 24, undefined]);
});

it('моб: дыхание после короткого, «в день» и ячейки после долгого, хиты прежние', async () => {
  const { gm, a, ids, rest, open, damage, bench } = await group();
  const put = async (kind: string, x: number) => ack(await gm.send({ ...monsterDetails(kind)!.mob, type: 'add', hidden: false, at: { x, y: 6 } })).id!;
  const hound = await put('hell-hound', 9), planetar = await put('planetar', 12);
  const act = async (id: string, name: string | RegExp, fire = false) => {
    ack(await gm.send({ type: 'turn', id }));
    ack(await play(gm, id, name, fire ? { point: {x: 9,y: 6}, direction: {x: 9,y: 7} } : {}));
  };
  await act(hound, 'mob:fire-breath', true);
  await act(planetar, /Рассеивание добра|Рассеивание зла/);
  ack(await gm.send({ type: 'turn', id: null }));
  await damage(hound, 5);
  const health = token(gm, hound).health!.current;
  const spent = () => [hound, planetar].map(id => Object.values(currentScene(bench.campaign()).engine!.actors[id]!.stock)
    .filter(s => s.used > 0).map(s => s.used));
  expect(spent()).toEqual([[1], [1]]);
  for (const what of ['short', 'long'] as const) {
    ack(await rest(a, { kind: 'call', what }));
    ack(await rest(gm, { kind: 'begin', rest: open() }));
    ack(await rest(gm, { kind: 'finish', rest: open() }));
    expect(spent()).toEqual([[], what === 'short' ? [1] : []]);
  }
  expect(token(gm, hound).health!.current).toBe(health);
  expect(token(gm, ids.b).health!.current).toBe(17);
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(spent()[1]).toEqual([1]);
});

it('отмена возвращает весь отдых у всех, возврат отмены повторяет его', async () => {
  const boots = { id: 'boots', max: 3, used: 0, reset: 'long' as const, unlimited: false };
  const { gm, a, b, c, ids, profiles, begin, result, open, bench } = await group();
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [ids.a], what: { exhaustion: 2 } } }));
  const original = bench.campaign().sheets![ids.a]!.profile;
  const state = () => ({ health: token(a).health, left: left(a), sheet: { ...a.view.sheet!, revision: 0, rests: undefined }, clock: gm.view.clock, build: a.view.sheet!.build });
  const before = state();
  await begin('long');
  const spells = profiles.get(a)!.spells.map(s => ({ ...s, id: 'fly' }));
  // Новая подготовка, ступень истощения и настроенный предмет меняют сам лист, не только расход.
  const next = slept(profiles.get(a)!, { spells, ac: 15, resources: [{ ...gift, used: 0 }, boots], speed: 30, travel: { walk: 30, conditions: { exhaustion: 1 } } });
  ack(await result(a, next));
  for (const client of [b, c]) ack(await result(client, slept(profiles.get(client)!)));
  const after = state();
  expect(a.view.rest!.gains).toEqual(expect.arrayContaining([{ what: 'exhaustion', from: 2, to: 1 }, { what: 'spells' }]));
  expect([after.build, after.clock, after.sheet.exhaustion, a.view.sheet!.resources.length]).toEqual([buildTag(next), before.clock! + 4800, 1, 2]);
  const id = open(), entry = gm.view.undo!.id;
  expect(gm.view.undo).toMatchObject({ label: 'отдых' });
  ack(await gm.send({ type: 'undo', id: entry }));
  expect(gm.view.log!.at(-1)!.kept).toBeUndefined();
  expect(bench.campaign().sheets![ids.a]!.profile).toEqual(original);
  expect(state()).toEqual(before);
  expect([token(b).health, left(b), b.view.sheet!.rests, b.view.rest, b.view.restWait]).toEqual([{ current: 17, max: 24, temp: 3 }, [3, 2, 2],
    [expect.objectContaining({ id, undone: true })], undefined, undefined]);
  ack(await gm.send({ type: 'undo', id: gm.view.log!.at(-1)!.id }));
  expect(state()).toEqual(after);
  expect([a.view.sheet!.rests, a.view.restWait]).toEqual([[expect.not.objectContaining({ undone: true })], 960]);
  expect(a.view.sheet!.build).toBe(buildTag(next));
});

it('гость без листа называет только лечение, хиты возвращает стол', async () => {
  const { gm, a, b, c, ids, profiles, rest, open, begin, result } = await group({ third: null });
  ack(await gm.send({ type: 'health', id: ids.c, revision: 0, change: { kind: 'set', current: 5, max: 20, temp: 0 } }));
  await begin('short');
  ack(await rest(c, { kind: 'die', rest: open(), die: 8, roll: { face: 4 } }));
  expect(await rest(c, { kind: 'result', rest: open(), result: { heal: 15 }, done: true })).toEqual(rejected('range'));
  expect(await result(c, profiles.get(a)!, { at: { sheet: 0, health: 0, slots: 0 } })).toEqual(rejected('invalid'));
  ack(await rest(c, { kind: 'result', rest: open(), result: { heal: 6 }, done: true }));
  expect(token(c).health!.current).toBe(5);
  for (const client of [a, b]) ack(await result(client, { ...profiles.get(client)!, pact: { level: 3, max: 2, used: 0 } }));
  expect(token(c).health).toEqual({ current: 11, max: 20, temp: 0 });
  // На столе хитов нет — трогать нечего.
  ack(await gm.send({ type: 'health', id: ids.c, revision: token(gm, ids.c).healthRevision!, change: { kind: 'clear' } }));
  ack(await gm.send({ type: 'rest', change: { kind: 'call', what: 'long' } }));
  for (const as of [ids.a, ids.b, ids.c]) ack(await rest(gm, { kind: 'seat', rest: open(), hero: as, as: 'ready' }));
  expect([gm.view.rest!.phase, token(gm, ids.c).health, token(gm, ids.a).health!.current]).toEqual(['over', undefined, 24]);
});

it('мастер решает без героя, а потом всё-таки с ним', async () => {
  const { gm, a, ids, rest, open, begin } = await group();
  await begin('short');
  ack(await gm.send({ type: 'rest', change: { kind: 'seat', rest: open(), hero: ids.a, as: 'out' } }));
  expect(await rest(a, { kind: 'die', rest: open(), die: 8 })).toEqual(rejected('access'));
  ack(await rest(gm, { kind: 'seat', rest: open(), hero: ids.a, as: 'ready' }));
  expect(gm.view.rest!.heroes[0]).toMatchObject({ state: 'done', byGm: true });
});

it('истощение героя, который не делится вещами, ведёт стол', async () => {
  // Лист такого героя об истощении стола не узнаёт и присылает своё, прежнее.
  const { gm, a, ids, profiles, rest, open, result } = await group({ a: { inventory: undefined, money: undefined, xp: undefined } });
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [ids.a], what: { exhaustion: 2 } } }));
  ack(await rest(a, { kind: 'call', what: 'long' }));
  ack(await rest(gm, { kind: 'begin', rest: open() }));
  ack(await result(a, slept(profiles.get(a)!)));
  expect(a.view.rest!.gains).toContainEqual({ what: 'exhaustion', from: 2, to: 1 });
  expect(token(gm, ids.a).effects).toMatchObject([{ power: 1 }]);
});

it('забытый за давностью отдых не выглядит отменённым', async () => {
  const { gm, a, c, ids, rest, open } = await group();
  async function nap(without: string[]) {
    ack(await gm.send({ type: 'rest', change: { kind: 'call', what: 'short' } }));
    for (const id of Object.values(ids)) ack(await rest(gm, { kind: 'seat', rest: open(), hero: id, as: without.includes(id) ? 'out' : 'ready' }));
    expect(gm.view.rest!.phase).toBe('over');
  }
  await nap([]);
  for (let i = 0; i < 15; i++) await nap([ids.c]);
  expect([a.view.sheet!.rests!.length, c.view.sheet!.rests!.length]).toEqual([8, 1]);
  await nap([ids.c]);
  expect([a.view.sheet!.rests!.some(mark => mark.undone), c.view.sheet!.rests]).toEqual([false, undefined]);
});

it('герой без телефона готов сразу, нового героя тоже ждут', async () => {
  const { app, gm, a, b, c, code, rest, open, states, ids } = await group();
  ack(await gm.send({ type: 'revoke', id: ids.c }));
  ack(await rest(a, { kind: 'call', what: 'short' }));
  expect(states()).toEqual({ Мира: 'ready', Лев: 'wait', Ивар: 'ready' });
  const late = await connect(app);
  ack(await late.send({ type: 'join', code, name: 'Ума', speed: 30, color: colors[4]! }));
  expect(states()).toMatchObject({ Ума: 'wait' });
  ack(await gm.send({ type: 'remove', id: ids.b }));
  ack(await rest(late, { kind: 'join', rest: open() }));
  expect([gm.view.rest!.phase, states()]).toEqual(['rest', { Мира: 'ready', Ивар: 'done', Ума: 'ready' }]);
  expect([b, c].map(client => client.traffic.at(-1))).toEqual([rejected('login'), rejected('login')]);
});

it('подготовку сверх мест стол не принимает, а новую отдаёт вместе с концом отдыха и забирает вместе с ним', async () => {
  // Жрец 5, Мудрость 14: семь мест, доменное «Благословение» их не занимает. PHB RU, с. 58.
  const spell = (id: string, level = 1): HeroProfile['spells'][number] => ({ id, classId: 'cleric', level, economy: 'action', concentration: false, attack: null, save: null,
    feature: null, resourceId: null, fixedSlot: null, ritual: false, ritualOnly: false });
  const prepared = (ids: string[], taken = ids, max = 7): Partial<HeroProfile> =>
    ({ spells: [spell('light', 0), spell('bless'), ...ids.map(id => spell(id))], prepared: [{ classId: 'cleric', max, ids: taken }] });
  const seven = ['bane', 'aid', 'spirit-shroud', 'aura-of-vitality', 'command', 'silence', 'augury'], old = ['sanctuary'];
  const { gm, a, b, c, ids, profiles, rest, open, result, begin } = await group({ a: prepared(old) }), own = profiles.get(a)!, first = a.view.sheet!.build;

  await begin('short', [a, b, c]);
  expect(await result(a, { ...own, ...prepared(['bane']) })).toEqual(rejected('prepared'));
  ack(await rest(gm, { kind: 'stop', rest: open() }));

  await begin('long');
  for (const more of [prepared([...seven, 'sanctuary']), prepared([...seven, 'sanctuary'], undefined, 20), prepared([...seven, 'sanctuary'], seven), { ...prepared(seven), prepared: undefined }]) {
    expect(await result(a, slept(own, more))).toEqual(rejected('prepared'));
  }
  ack(await result(a, slept(own, prepared(seven))));
  // До общего конца подготовка прежняя.
  expect(a.view.sheet!.build).toBe(first);
  for (const client of [b, c]) ack(await result(client, slept(profiles.get(client)!)));
  const after = a.view.sheet!.build;
  expect(after).not.toBe(first);
  expect(a.view.rest).toMatchObject({ phase: 'over', gains: expect.arrayContaining([{ what: 'spells' }]) });
  expect(gm.view.rest!.phase).toBe('over');
  // Мест никто, кроме хозяина, не видит: даже ему стол их не присылает, их считает лист.
  for (const client of [gm, a, b]) expect(JSON.stringify(client.view)).not.toContain('"prepared"');
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect(a.view.sheet).toMatchObject({ build: first, rests: [{ undone: true }] });
  expect(token(gm, ids.a).health!.current).toBe(17);
});

it('Копия из файла помнит долгий отдых, который герой уже провёл: второй за сутки ей не положен', async () => {
  // PHB RU, с. 186: польза от долгого отдыха не чаще одного раза в 24 часа.
  const { gm, a, b, c, profiles, rest, open, begin, result, entries } = await group(), own = slept(profiles.get(a)!);
  const waits = async (what: RestKind = 'long') => {
    ack(await gm.send({ type: 'rest', change: { kind: 'call', what } }));
    const found = Object.fromEntries(gm.view.rest!.heroes.map(({ name, why, wait }) => [name, why && [why, wait]]));
    ack(await rest(gm, { kind: 'stop', rest: open() }));
    return found;
  };
  const night = async () => { for (const client of [a, b, c]) ack(await result(client, slept(profiles.get(client)!))); };
  await begin('long');
  const id = open();
  await night();
  const copy = async (n: number, rests?: string[]) => ack(await a.send(fromFile(a.view.self!, { ...own, characterId: 'mira-' + n, name: 'Копия ' + n }, { way: 'copy', rests }))).id!;
  // Файл до отдыха и файл чужой кампании ничего о нём не знают.
  await copy(1, []);
  await copy(2, [randomUUID()]);
  await copy(3, [randomUUID(), id]);
  expect(await waits()).toMatchObject({ Мира: ['soon', 960], 'Копия 1': undefined, 'Копия 2': undefined, 'Копия 3': ['soon', 960] });
  // Тот же герой, снова взятый из файла, суток не сбрасывает.
  ack(await a.send(fromFile(a.view.self!, { ...own, characterId: 'mira-3', name: 'Копия 3' })));
  expect(await waits()).toMatchObject({ 'Копия 3': ['soon', 960] });
  // Мастер вернул отдых: его не было и у копии.
  ack(await gm.send({ type: 'undo', id: entries()[0]!.id }));
  expect(await waits()).toMatchObject({ 'Копия 3': undefined });
});

it('герой с листа прежней сборки отдыхает как прежде, а места стол узнаёт при следующем отдыхе', async () => {
  const { a, b, c, profiles, result, begin } = await group(), own = profiles.get(a)!;
  const haste = own.spells[0]!, more = (ids: string[], taken?: string[]) => slept(own, { spells: [haste, ...ids.map(id => ({ ...haste, id }))], ...(taken && { prepared: [{ classId: 'wizard', max: 2, ids: taken }] }) });
  await begin('long');
  ack(await result(a, more(['fly'], ['haste', 'fly'])));
  for (const client of [b, c]) ack(await result(client, slept(profiles.get(client)!)));
  expect(a.view.rest!.phase).toBe('over');
  await begin('short');
  expect(await result(a, more(['fly', 'slow'], ['haste', 'fly', 'slow']))).toEqual(rejected('prepared'));
});

it('копия героя уносит отдых на другой телефон, а команду проверяет схема', async () => {
  const { app, gm, player, code } = await setup();
  const profile = sheet('mira', 'Мира', { transferId: 'export-one' });
  const copy = (more: object = {}) => JSON.stringify({ v: 1, id: 'mira', name: 'Мира', classes: [{ classId: 'wizard', level: 10 }], ...more });
  ack(await player.send({ type: 'join', code, name: 'Мира', speed: 30, color: colors[0], profile, source: { nickname: 'Сова', exportedAt: 1, character: copy() } }));
  const id = player.view.self!, rest = (change: RestChange) => player.send({ type: 'rest', id, change });
  ack(await rest({ kind: 'call', what: 'long' }));
  const send = (character?: string) => rest({ kind: 'result', rest: player.view.rest!.id, done: true, result: { profile: slept(profile), own: '{}', character,
    base: { sheet: player.view.sheet!.revision, health: 0, slots: 0 } } });
  expect(await send()).toEqual(rejected('invalid'));
  const after = copy({ tableRest: { id: player.view.rest!.id, before: '{}' }, hitDiceUsed: { 6: 2 } });
  ack(await send(after));
  expect(player.view.rest!.phase).toBe('over');
  const phone = await connect(app);
  expect(ack(await phone.send({ type: 'returnHero', code, nickname: 'Сова' }))).toMatchObject({ id, admission: { character: after } });
  const parsed = (change: object) => command.safeParse({ type: 'rest', id, change }).success;
  const rid = randomUUID();
  expect([{ kind: 'die', rest: rid, die: 7 }, { kind: 'call', what: 'nap' }, { kind: 'result', rest: rid, done: true, result: { heal: -1 } }, { kind: 'leave' }].map(parsed)).toEqual([false, false, false, false]);
});

// ── Кто на связи ──

const saving = inspection.saving!;
afterEach(() => { vi.useRealTimers(); inspection.saving = saving; });
/** Стол, у которого можно промотать время обрыва и посчитать записи. */
async function phones(options: Parameters<typeof group>[0] = {}) {
  // Настоящее время тоже идёт: на нём запускается сам сервер.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  const table = await group(options), { gm, tv, app, keys } = table;
  let saves = 0;
  inspection.saving = snapshot => { saves++; saving(snapshot); };
  const wait = (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000);
  async function back(client: Client, to = app) {
    const phone = await connect(to);
    ack(await phone.send({ type: 'login', key: keys.get(client)! }));
    return phone;
  }
  const online = () => gm.view.tokens.filter(t => gm.view.online!.includes(t.id)).map(t => t.name);
  const marked = () => gm.view.rest!.heroes.filter(h => h.byGm).map(h => h.name);
  return { ...table, gm, tv, wait, back, online, marked, saves: () => { const n = saves; saves = 0; return n; } };
}
/** Общий долгий отдых по книге: те же числа, что у slept, но без выбора игрока. */
const full = { current: 24, max: 24, temp: 0 };

it('пропал во время сбора: пять секунд никто не замечает, через десять отдых его не ждёт, вернулся — ждёт снова', async () => {
  const { gm, a, b, c, rest, open, states, wait, back, online, marked, saves, entries } = await phones();
  ack(await rest(a, { kind: 'call', what: 'long' }));
  saves();
  const frames = [gm.traffic.length, a.traffic.length];
  await c.close();
  await wait(5);
  const c2 = await back(c);
  await wait(20);
  expect([states(), online(), saves()]).toEqual([{ Мира: 'ready', Лев: 'wait', Ивар: 'wait' }, ['Мира', 'Лев', 'Ивар'], 0]);
  // Заминка не послала никому ни одного лишнего кадра.
  expect([gm.traffic.length, a.traffic.length]).toEqual(frames);

  await c2.close();
  await wait(9);
  expect([states().Ивар, online(), saves()]).toEqual(['wait', ['Мира', 'Лев', 'Ивар'], 0]);
  await wait(3);
  expect([gm.view.rest!.phase, states(), marked(), online(), saves()]).toEqual(['gather', { Мира: 'ready', Лев: 'wait', Ивар: 'ready' }, ['Ивар'], ['Мира', 'Лев'], 1]);
  expect(a.view.rest!.heroes[2]).toMatchObject({ state: 'ready' });
  const c3 = await back(c);
  expect([states().Ивар, marked(), c3.view.rest!.heroes[2]!.state, saves()]).toEqual(['wait', [], 'wait', 1]);

  // Снова пропал, и последний, кого ждали, согласился: отдых начался без Ивара.
  await c3.close();
  await wait(12);
  ack(await rest(b, { kind: 'join', rest: open() }));
  expect([gm.view.rest!.phase, states()]).toEqual(['rest', { Мира: 'ready', Лев: 'ready', Ивар: 'done' }]);
  expect(entries()).toEqual([]);
});

it('пропал во время выбора: начатое не пропадает, вернулся до конца — выбирает сам', async () => {
  const { gm, a, b, c, ids, profiles, rest, open, states, result, begin, wait, back, marked, saves } = await phones();
  await begin('short');
  ack(await rest(c, { kind: 'die', rest: open(), die: 8, roll: { face: 3 } }));
  ack(await result(c, { ...profiles.get(c)!, hp: { current: 22, max: 24, temp: 3 }, pact: { level: 3, max: 2, used: 0 } }, { done: false }));
  saves();
  await c.close();
  await wait(5);
  const c2 = await back(c);
  await wait(20);
  expect([states().Ивар, saves()]).toEqual(['ready', 0]);
  await c2.close();
  await wait(12);
  expect([gm.view.rest!.phase, states(), marked(), saves()]).toEqual(['rest', { Мира: 'ready', Лев: 'ready', Ивар: 'done' }, ['Ивар'], 1]);
  const short = (client: Client) => ({ ...profiles.get(client)!, pact: { level: 3, max: 2, used: 0 } });
  ack(await result(a, short(a)));
  const c3 = await back(c);
  expect([states(), marked(), c3.view.rest!.dice]).toEqual([{ Мира: 'done', Лев: 'ready', Ивар: 'ready' }, [], [{ die: 8, face: 3 }]]);
  // Его ждут по-настоящему: без его «Готово» отдых не кончается.
  ack(await result(b, short(b)));
  expect(gm.view.rest!.phase).toBe('rest');
  ack(await result(c3, { ...short(c), hp: { current: 22, max: 24, temp: 3 } }));
  expect([gm.view.rest!.phase, marked(), token(gm, ids.c).health!.current]).toEqual(['over', [], 22]);
  expect(c3.view.sheet!.rests).toEqual([{ id: open(), kind: 'short', dice: [{ die: 8, face: 3 }], own: '{"hitDiceUsed":{"8":1}}' }]);
});

it('последний, кого ждали, пропал: отдых наступил, за него — общие правила и пометка мастера', async () => {
  const { gm, a, b, c, ids, profiles, open, result, begin, wait, back, marked, saves, entries } = await phones();
  await begin('long');
  for (const client of [a, b]) ack(await result(client, slept(profiles.get(client)!)));
  // Недоделанный выбор — ещё не выбор: чужие числа из него не берутся.
  ack(await result(c, slept(profiles.get(c)!, { ac: 18 }), { done: false }));
  saves();
  await c.close();
  await wait(9);
  expect([gm.view.rest!.phase, saves()]).toEqual(['rest', 0]);
  await wait(3);
  expect([a, b, gm].map(client => client.view.rest!.phase)).toEqual(['over', 'over', 'over']);
  expect([marked(), saves(), entries().length]).toEqual([['Ивар'], 1, 1]);
  expect(entries()[0]).toMatchObject({ kind: 'party', title: 'Отдых', notes: expect.arrayContaining(['Долгий отдых, 8 часов']) });
  expect([ids.a, ids.c].map(id => [token(gm, id).health, left(gm, id)])).toEqual([[full, [4, 3, 2]], [full, [4, 3, 2]]]);
  const late = await back(c);
  expect([gm.view.heroCards![ids.c]!.ac, late.view.sheet!.rests, late.view.rest!.phase]).toEqual([14, [{ id: open(), kind: 'long', dice: [] }], 'over']);
  // Отменяется как любой другой отдых.
  ack(await gm.send({ type: 'undo', id: gm.view.undo!.id }));
  expect([token(gm, ids.c).health!.current, late.view.sheet!.rests![0]!.undone]).toEqual([17, true]);
});

it('долгий был у всех, кто за столом, а пропавший не спал: отдых за него одного не проходит, мастер решает', async () => {
  const { gm, a, b, c, ids, rest, open, states, wait, damage } = await phones();
  ack(await rest(a, { kind: 'call', what: 'long' }));
  ack(await rest(b, { kind: 'join', rest: open() }));
  ack(await rest(gm, { kind: 'begin', rest: open() }));
  ack(await rest(gm, { kind: 'finish', rest: open() }));
  await c.close();
  await wait(12);
  await damage(ids.a, 5);
  const { clock } = gm.view, hurt = token(gm, ids.a).health;
  ack(await gm.send({ type: 'rest', change: { kind: 'call', what: 'long' } }));
  await wait(20);
  expect([gm.view.rest!.phase, states(), gm.view.clock, token(gm, ids.a).health]).toEqual(['gather', { Мира: 'out', Лев: 'out', Ивар: 'ready' }, clock, hurt]);
  ack(await rest(gm, { kind: 'seat', rest: open(), hero: ids.a, as: 'ready' }));
  expect(a.view.rest!.heroes[0]).toMatchObject({ state: 'wait' });
  ack(await rest(a, { kind: 'join', rest: open() }));
  ack(await rest(gm, { kind: 'begin', rest: open() }));
  expect([gm.view.rest!.phase, states()]).toEqual(['rest', { Мира: 'ready', Лев: 'out', Ивар: 'done' }]);
});

it('правки мастера сильнее связи, а «закончить за него» — нет', async () => {
  const { gm, a, b, c, ids, profiles, rest, open, states, result, wait, back, marked } = await phones();
  ack(await rest(a, { kind: 'call', what: 'long' }));
  await c.close();
  await wait(12);
  // Стол уже отметил его сам. Мастер подтвердил: теперь возвращение группу не задержит.
  ack(await rest(gm, { kind: 'seat', rest: open(), hero: ids.c, as: 'ready' }));
  const c2 = await back(c);
  expect([states().Ивар, marked()]).toEqual(['ready', ['Ивар']]);
  ack(await rest(gm, { kind: 'seat', rest: open(), hero: ids.b, as: 'out' }));
  expect([gm.view.rest!.phase, states()]).toEqual(['rest', { Мира: 'ready', Лев: 'out', Ивар: 'done' }]);
  await b.close();
  await wait(12);
  const b2 = await back(b);
  expect(states()).toEqual({ Мира: 'ready', Лев: 'out', Ивар: 'done' });
  expect(await rest(b2, { kind: 'join', rest: open() })).toEqual(rejected('access'));
  // Не ждут, но выбрать самому можно.
  ack(await result(c2, slept(profiles.get(c)!)));
  expect([states().Ивар, marked()]).toEqual(['done', ['Лев']]);

  // Мастер закончил за пропавшего: вернулся до конца — снова выбирает.
  await a.close();
  ack(await rest(gm, { kind: 'stop', rest: open() }));
  const a2 = await back(a);
  ack(await rest(a2, { kind: 'call', what: 'long' }));
  for (const client of [b2, c2]) ack(await rest(client, { kind: 'join', rest: open() }));
  await c2.close();
  ack(await rest(gm, { kind: 'seat', rest: open(), hero: ids.c, as: 'done' }));
  expect([states().Ивар, marked()]).toEqual(['done', ['Ивар']]);
  await back(c);
  expect([states().Ивар, marked()]).toEqual(['ready', []]);
});

it('перезапуск посреди отдыха: без телефонов отдых стоит, с первым вернувшимся идёт дальше', async () => {
  const path = database(), { app, gm, a, b, c, profiles, rest, open, result, begin, wait, back } = await phones({ path });
  await begin('short');
  ack(await rest(b, { kind: 'die', rest: open(), die: 8, roll: { face: 2 } }));
  ack(await result(a, { ...profiles.get(a)!, pact: { level: 3, max: 2, used: 0 } }));
  const before = gm.view.rest;
  await app.close();
  const next = await setup(path), states = () => next.gm.view.rest!.heroes.map(h => h.state);
  const online = () => next.gm.view.online!.length;
  let saves = 0;
  inspection.saving = () => { saves++; };
  expect([next.gm.view.rest, online()]).toEqual([before, 3]);
  // Прошла неделя, а телефоны ещё в карманах.
  await wait(3600);
  expect([next.gm.view.rest, online(), saves]).toEqual([before, 0, 0]);
  const b2 = await back(b, next.app);
  expect([states(), next.gm.view.rest!.phase, b2.view.rest!.dice, saves]).toEqual([['done', 'ready', 'done'], 'rest', [{ die: 8, face: 2 }], 1]);
  const c2 = await back(c, next.app);
  expect(states()).toEqual(['done', 'ready', 'ready']);
  await c2.close();
  await wait(12);
  const own = { ...profiles.get(b)!, hp: { current: 21, max: 24, temp: 3 }, pact: { level: 3, max: 2, used: 0 } };
  ack(await b2.send({ type: 'rest', id: b2.view.self!, change: { kind: 'result', rest: before!.id, done: true, result: { profile: own, own: '{}',
    base: { sheet: b2.view.sheet!.revision, health: token(b2).healthRevision ?? 0, slots: token(b2).slots!.revision } } } }));
  expect([next.gm.view.rest!.phase, token(b2).health!.current]).toEqual(['over', 21]);
});

it('герой открыт на двух телефонах: пропал, только когда закрыты оба', async () => {
  const { a, b, c, rest, begin, states, wait, back, online, marked, open } = await phones();
  const second = await back(c);
  await begin('short', [a, b, c]);
  await c.close();
  await wait(30);
  expect([states().Ивар, online()]).toEqual(['ready', ['Мира', 'Лев', 'Ивар']]);
  ack(await rest(second, { kind: 'die', rest: open(), die: 8 }));
  await second.close();
  await wait(12);
  expect([states().Ивар, online(), marked()]).toEqual(['done', ['Мира', 'Лев'], ['Ивар']]);
});

it('пропали все сразу — это роутер, а не конец отдыха; мастер один отдыхает без ожидания', async () => {
  const { gm, a, b, c, ids, profiles, rest, open, states, result, begin, wait, back, marked } = await phones();
  await begin('long');
  ack(await result(a, slept(profiles.get(a)!)));
  const before = states();
  for (const client of [c, b, a]) { await client.close(); await wait(1); }
  await wait(60);
  expect([gm.view.rest!.phase, states(), marked()]).toEqual(['rest', before, []]);
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [ids.b], what: { condition: 'poisoned' }, until: [{ rest: 'long' }] } }));
  expect([gm.view.rest!.phase, states()]).toEqual(['rest', before]);
  await back(b);
  expect([gm.view.rest!.phase, states(), marked()]).toEqual(['rest', { Мира: 'done', Лев: 'ready', Ивар: 'done' }, ['Ивар']]);
  ack(await rest(gm, { kind: 'finish', rest: open() }));
  expect(gm.view.rest!.phase).toBe('over');

  const { gm: alone, wait: pass, a: x, b: y, c: z, ids: them } = await phones();
  for (const client of [x, y, z]) await client.close();
  await pass(12);
  ack(await alone.send({ type: 'rest', change: { kind: 'call', what: 'long' } }));
  expect([alone.view.rest!.phase, alone.view.rest!.heroes.map(h => h.byGm)]).toEqual(['over', [true, true, true]]);
  expect(Object.values(them).map(id => token(alone, id).health)).toEqual([full, full, full]);
});

it('вопрос стола придержал конец отдыха: ответ на него его и заканчивает', async () => {
  const flame = { id: 'sacred-flame', classId: 'cleric', level: 0, economy: 'action' as const, concentration: false, attack: null, save: { ability: 'dex' as const, dc: 15 },
    feature: null, resourceId: null, fixedSlot: null, ritual: false, ritualOnly: false };
  const { gm, a, b, c, ids, profiles, result, begin, wait, marked } = await phones({ a: { spells: [flame] } });
  const { x, y } = token(gm, ids.a);
  const foe = ack(await gm.send({ ...monsterDetails('goblin')!.mob, type: 'add', hidden: false, at: { x: x + 1, y } })).id!;
  ack(await gm.send({ type: 'mobDice', dice: 'hand' }));
  await begin('short');
  // Спасбросок гоблина бросает мастер, и пока он не ответил, стол ждёт.
  ack(await play(a, ids.a, flame.id, { targets: [foe] }));
  const prompt = gm.view.prompts![0]!;
  for (const client of [a, b]) ack(await result(client, { ...profiles.get(client)!, pact: { level: 3, max: 2, used: 0 } }));
  await c.close();
  await wait(12);
  expect([gm.view.rest!.phase, marked()]).toEqual(['rest', ['Ивар']]);
  ack(await gm.send({ type: 'answerPrompt', id: foe, prompt: prompt.id, choice: prompt.choices[0]!.id, context: gm.view.locationId }));
  expect([gm.view.prompts, gm.view.rest!.phase]).toEqual([undefined, 'over']);
  // Заклинание и отдых — две записи, и отменяются они порознь.
  expect(gm.view.log!.slice(-2).map(e => e.cause)).toEqual(['battle', 'rest']);
});

it('герой, которого вёл мастер, получил телефон посреди сбора: теперь ждут и его', async () => {
  const { gm, a, b, c, code, ids, rest, open, states, marked, app } = await phones({ third: null });
  ack(await rest(a, { kind: 'call', what: 'short' }));
  ack(await gm.send({ type: 'revoke', id: ids.c }));
  expect([states(), marked(), gm.view.gmHeroes, gm.view.online]).toEqual([{ Мира: 'ready', Лев: 'wait', Ивар: 'ready' }, ['Ивар'], [ids.c], [ids.a, ids.b]]);
  const phone = await connect(app);
  ack(await phone.send({ type: 'returnHero', code, free: true, hero: ids.c }));
  expect([states().Ивар, marked(), gm.view.gmHeroes]).toEqual(['wait', [], []]);
  for (const client of [b, phone]) ack(await rest(client, { kind: 'join', rest: open() }));
  expect([gm.view.rest!.phase, states().Ивар]).toEqual(['rest', 'ready']);
  expect([c.traffic.at(-1), code.length]).toEqual([rejected('login'), 4]);
});

it('герой в тумане видит приглашение и отвечает, а под заставкой отдых ждёт', async () => {
  const { gm, a, b, c, profiles, rest, open, states, result } = await group();
  const fog = async (mask: string | null) => ack(await gm.send({ type: 'fog', context: gm.view.locationId, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!, mask }));
  await fog(fillFog(defaultGrid, false));
  expect([a.view.fogged, a.view.rest]).toEqual([true, undefined]);
  ack(await rest(a, { kind: 'call', what: 'long' }));
  // Карты нет, а лица группы те же, что и без тумана. О себе видно всё, о соседях только имя и ответ.
  expect(b.view).toMatchObject({ fogged: true, map: null, tokens: [{ name: 'Лев' }], rest: { phase: 'gather', by: 'Мира' } });
  expect(b.view.rest!.heroes.map(h => [h.name, h.state])).toEqual([['Мира', 'ready'], ['Лев', 'wait'], ['Ивар', 'wait']]);
  ack(await gm.send({ type: 'curtain', closed: true }));
  expect([b.view.rest, await rest(b, { kind: 'join', rest: open() })]).toEqual([undefined, rejected('paused')]);
  ack(await gm.send({ type: 'curtain', closed: false }));
  for (const client of [b, c]) ack(await rest(client, { kind: 'join', rest: open() }));
  for (const client of [a, b, c]) ack(await result(client, slept(profiles.get(client)!)));
  expect([a.view.rest!.phase, states()]).toEqual(['over', { Мира: 'done', Лев: 'done', Ивар: 'done' }]);
  expect(a.view.rest!.gains).toContainEqual({ what: 'hp', from: 17, to: 24, max: 24 });
  await fog(null);
});

it('Устойчивость исчадия. Выбор после отдыха, отказ, замена и отмена. PHB RU, с. 109', async () => {
  const ability = passive('fiendish-resilience#0');
  const { gm, a, b, c, tv, ids, bench, begin, rest, open } = await group({ a: { abilities: [ability] } });
  const ask = () => a.view.prompts?.[0];
  const answer = (choice: string, by = a, prompt = ask()!.id) => {
    const label = choice === 'fire' ? 'огонь' : choice === 'cold' ? 'холод' : choice;
    const button = ask()?.choices.find(b => b.label === label)?.id;
    return by.send({ type: 'answerPrompt', id: ids.a, prompt, choice: button ?? choice, context: by.view.locationId });
  };
  const resist = (type: 'fire' | 'cold', weapon = false, magical = false) =>
    four(bench.campaign(), ids.a, type, weapon, magical);
  const finish = async (kind: RestKind) => {
    await begin(kind);
    expect(ask()).toBeUndefined();
    ack(await rest(gm, { kind: 'finish', rest: open() }));
    expect(gm.view.rest?.phase).toBe('rest');
    expect(ask()).toMatchObject({ to: ids.a, kind: 'choose', label: 'Устойчивость исчадия' });
    expect(ask()!.choices.filter(c => !c.pass)).toHaveLength(13);
    expect(ask()!.choices.filter(c => c.pass)).toHaveLength(1);
    for (const other of [b, c, tv]) expect(other.view.prompts).toBeUndefined();
  };

  await begin('short');
  ack(await rest(gm, { kind: 'stop', rest: open() }));
  expect(ask()).toBeUndefined();
  await finish('short');
  const id = ask()!.id;
  expect((await answer('fire', b)).type).toBe('reject');
  expect((await answer('unknown')).type).toBe('reject');
  ack(await answer('fire'));
  expect(ask()).toBeUndefined();
  expect((await answer('cold', a, id)).type).toBe('reject');
  expect(resist('fire', true)).toBe(2);
  expect(resist('fire', false, true)).toBe(2);
  expect(resist('fire', true, true)).toBe(4);
  expect(resist('cold')).toBe(4);
  const selected = () => currentScene(bench.campaign()).engine!.actors[ids.a]!.restChoices;
  expect(selected()).toEqual({ 'choice:fiendish-resilience': ['damage:fire'] });
  await finish('long');
  ack(await answer('pass'));
  expect(resist('fire')).toBe(2);
  await finish('short');
  const change = ask()!.id;
  ack(await answer('cold', gm));
  expect(selected()).toEqual({ 'choice:fiendish-resilience': ['damage:cold'] });
  expect(resist('cold')).toBe(2);
  expect(resist('fire')).toBe(4);
  ack(await gm.send({ type: 'undo', id: gm.view.log!.at(-1)!.id }));
  expect(ask()?.id).not.toBe(change);
  expect(resist('fire')).toBe(2);
  expect(resist('cold')).toBe(4);
});

it('Устойчивость исчадия. Выбор только для отдохнувших, у каждого свой. PHB RU, с. 109', async () => {
  const fiend = { abilities: [passive('fiendish-resilience#0')] };
  const { gm, a, b, c, ids, begin, rest, open, bench } = await group({ a: fiend, third: fiend });
  await begin('short');
  ack(await rest(gm, { kind: 'seat', rest: open(), hero: ids.a, as: 'out' }));
  ack(await rest(gm, { kind: 'finish', rest: open() }));
  expect(a.view.prompts).toBeUndefined();
  const old = c.view.prompts![0]!.id;
  ack(await choose(c, 'pass'));
  await begin('short');
  ack(await rest(gm, { kind: 'finish', rest: open() }));
  expect(a.view.prompts?.map(q => q.to)).toEqual([ids.a]);
  expect(b.view.prompts).toBeUndefined();
  ack(await choose(a, /холод/));
  expect(c.view.prompts?.map(q => q.to)).toEqual([ids.c]);
  expect(c.view.prompts![0]!.id).not.toBe(old);
  expect((await c.send({ type: 'answerPrompt', prompt: old, choice: 'fire', id: ids.c, context: c.view.locationId })).type).toBe('reject');
  ack(await choose(c, /огонь/));
  expect(four(bench.campaign(), ids.a, 'cold')).toBe(2);
  expect(four(bench.campaign(), ids.c, 'fire')).toBe(2);
});


it('Знамение, PHB RU, с. 119. На коротком нельзя заменить грани, на долгом их даёт стол', async () => {
  const pool = { ...gift, id: 'divination-portent', max: 2, portents: [{ face: 3, spent: true }, { face: 14, spent: false }] };
  const { gm, a, profiles, rest, open, result, begin } = await group({ a: { resources: [pool] } });
  const sent = profiles.get(a)!;
  await begin('short');
  const changed = { ...pool, portents: [pool.portents[0]!, { face: 20, spent: false }] };
  for (const row of [changed, { ...pool, portents: undefined }]) {
    expect(await result(a, { ...sent, resources: [row] })).toEqual(rejected('range'));
  }
  ack(await result(a, sent));
  ack(await rest(gm, { kind: 'finish', rest: open() }));
  expect(a.view.sheet!.resources[0]).toMatchObject({ used: 1, portents: pool.portents });
  await begin('long');
  ack(await result(a, slept(sent, { resources: [{ ...pool, used: 0, portents: undefined }] })));
  random.mockReturnValueOnce(9).mockReturnValueOnce(18);
  ack(await rest(gm, { kind: 'finish', rest: open() }));
  expect(a.view.sheet!.resources[0]).toMatchObject({ used: 0, portents: [{ face: 9, spent: false }, { face: 18, spent: false }] });
});

it('Космическое знамение, TCE RU с. 39. Короткий отдых сохраняет знак, долгий обновляет вместе с запасом', async () => {
  const row = { ...gift, id: 'stars-cosmic-omen', omen: 2, max: 4 };
  const { gm, a, profiles, rest, open, result, begin } = await group({ a: { resources: [row] } });
  const sent = profiles.get(a)!;
  await begin('short');
  expect(await result(a, { ...sent, resources: [{ ...row, omen: 3 }] })).toMatchObject(rejected('range'));
  ack(await result(a, sent));
  ack(await rest(gm, { kind: 'finish', rest: open() }));
  expect(a.view.sheet!.resources[0]).toMatchObject({ omen: 2, used: 1 });
  await begin('long');
  ack(await result(a, slept(sent, { resources: [{ ...row, omen: 3, used: 0 }] })));
  ack(await rest(gm, { kind: 'finish', rest: open() }));
  expect(a.view.sheet!.resources[0]).toMatchObject({ omen: 3, used: 0 });
});

it('TCE RU, с. 21. Нельзя заменить копию на коротком отдыхе. На долгом возвращаются только заряды к4', async () => {
  const row = { ...gift, id: 'infusion-radiant-weapon', copy: 'sword', used: 4, max: 4 };
  const { gm, a, profiles, rest, open, result, begin } = await group({ a: { resources: [row] } });
  const sent = profiles.get(a)!;
  await begin('short');
  expect(await result(a, { ...sent, resources: [{ ...row, copy: 'other' }] })).toMatchObject(rejected('range'));
  ack(await result(a, sent));
  ack(await rest(gm, { kind: 'finish', rest: open() }));
  expect(a.view.sheet!.resources[0]).toMatchObject({ copy: 'sword', used: 4 });
  await begin('long');
  ack(await result(a, slept(sent)));
  random.mockReturnValueOnce(2);
  ack(await rest(gm, { kind: 'finish', rest: open() }));
  expect(a.view.sheet!.resources[0]).toMatchObject({ copy: 'sword', used: 2 });
});

it('«Закончить отдых» после того, как он кончился сам: всё получилось, а не «стол изменился»', async () => {
  const { gm, a, b, c, profiles, rest, open, begin, result } = await group();
  await begin('short');
  const old = open();
  for (const client of [a, b, c]) ack(await result(client, profiles.get(client)!));
  expect(gm.view.rest!.phase).toBe('over');
  const before = [gm.view.clock, gm.view.tokens.map(t => t.health), gm.view.log!.length];
  ack(await rest(gm, { kind: 'finish', rest: old }));
  expect([gm.view.clock, gm.view.tokens.map(t => t.health), gm.view.log!.length]).toEqual(before);
  // Идёт уже другой отдых: старая кнопка его не заканчивает.
  ack(await rest(a, { kind: 'call', what: 'short' }));
  expect(open()).not.toBe(old);
  expect(await rest(gm, { kind: 'finish', rest: old })).toEqual(rejected('stale'));
});
