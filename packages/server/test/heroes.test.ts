import { createHash } from 'node:crypto';
import { inflateRawSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, defaultGrid, type Command, type View } from '@vtt/shared/table/protocol.ts';
import { portableCampaign } from '../src/archive.ts';
import { DisplayEvents, type DisplayEvent } from '../src/display-events.ts';
import { assetsOf, undescribed } from '../src/fields.ts';
import { covered } from '../src/hero-view.ts';
import { acceptHero } from '../src/hero-accept.ts';
import { sheetPart } from '../src/heroes.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { splitSource } from '../src/saved-hero.ts';
import { ack, connect, database, edit, lastSave, mapClosed, setup } from './table-fixture.ts';

const rope: NonNullable<HeroProfile['inventory']>[number] = { uid: 'rope', baseId: null, magicId: null, custom: { name: 'Верёвка' }, qty: 1, equipped: false, attuned: false };
const packs = { inventory: [rope], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 10 };
const own = { ...profile, ...packs };
const picture = 'data:image/jpeg;base64,/9j/YWJj', books = 'b'.repeat(64);
const rejected = (reason: string) => ({ type: 'reject', reason });

it('лист присылает только хозяин', async () => {
  const path = database();
  const { gm, tv, player, hero, friend } = await battle({ path, nickname: 'Сова', more: packs });
  const base = { sheet: 0, health: 0, slots: 0 }, before = lastSave(path);
  for (const client of [gm, tv]) expect(await client.send({ type: 'hero', id: hero, base, profile: own })).toEqual(rejected('access'));
  expect(await player.send({ type: 'hero', id: friend, base, profile: own })).toEqual(rejected('access'));
  expect(lastSave(path)).toEqual(before);
});

// ── Лист целиком ──

type HeroCommand = Extract<Command, { type: 'hero' }>;
const copy = (more: object = {}, level = own.level) => JSON.stringify({ v: 1, id: own.characterId, name: own.name, classes: [{ classId: 'cleric', level }], ...more });
/** Лист, посчитанный от нынешних чисел стола. */
const sheet = (client: Client, more: Partial<HeroProfile> = {}, rest: Partial<HeroCommand> = {}): HeroCommand => {
  const profile = { ...own, hp: { ...own.hp, current: Math.min(own.hp.max, token(client).health!.current) }, ...more };
  return { type: 'hero', id: client.view.self!, profile, character: copy({}, profile.level),
    base: { sheet: client.view.sheet!.revision, health: token(client).healthRevision ?? 0, slots: token(client).slots!.revision }, ...rest };
};
const notes = (gm: Client) => gm.view.log!.findLast(e => e.cause === 'hero')?.notes;
const table = (more: Partial<HeroProfile> = {}, options: Parameters<typeof battle>[0] = {}) => battle({ nickname: 'Сова', ...options, more: { ...packs, ...more } });

it('максимум и нынешние хиты берутся из листа, временные остаются от стола', async () => {
  const { gm, player } = await table({}, { hp: { current: 17, max: 24, temp: 3 } });
  const spells = [...own.spells, { ...own.spells[0]!, id: 'shield', name: 'Щит', level: 1 }], n = player.view.sheet!.n;
  expect(await player.send(sheet(player, { hp: { current: 24, max: 31, temp: 0 }, ac: 13, spells }, { lines: ['+ Зелье лечения'] }))).toEqual({ type: 'ack', id: String(n + 1) });
  expect(token(player).health).toEqual({ current: 24, max: 31, temp: 3 });
  expect(player.view.sheet!.n).toBe(n + 1);
  expect(notes(gm)).toEqual(['Лия: максимум хитов 24 → 31', 'Лия: КД 12 → 13', 'Лия: заклинания: + Щит', '+ Зелье лечения']);
  ack(await player.send(sheet(player, { hp: { current: 20, max: 31, temp: 0 }, ac: 13, spells: [] })));
  expect(notes(gm)).toEqual(['Лия: хиты 24 → 20', 'Лия: заклинания: − sacred-flame, − Щит']);
  ack(await player.send(sheet(player, { hp: { current: 20, max: 31, temp: 0 }, ac: 13, spells: [] })));
  expect(notes(gm)).toEqual(['Лия: лист обновлён']);
});

it('максимум, который понизил или поднял стол, лист не трогает, пока не посчитал новый', async () => {
  const { player, health, hero } = await table();
  ack(await health(hero, { kind: 'set', current: 40, max: 50, temp: 0 }));
  ack(await player.send(sheet(player, { hp: { current: 60, max: 60, temp: 0 } })));
  expect(token(player).health).toEqual({ current: 50, max: 50, temp: 0 });
  ack(await health(hero, { kind: 'set', current: 65, max: 65, temp: 0 }));
  ack(await player.send(sheet(player, { hp: { current: 60, max: 60, temp: 0 } })));
  ack(await player.send(sheet(player, { ac: 14, hp: { current: 60, max: 60, temp: 0 } })));
  expect(token(player).health).toEqual({ current: 60, max: 65, temp: 0 });
});

// PHB RU, с. 15: новый уровень прибавляет максимум и не поднимает с нуля.
it('ноль хитов остаётся нулём со своими спасбросками', async () => {
  const { gm, player, hero } = await table();
  ack(await gm.send({ type: 'health', id: hero, revision: 0, deathSaves: { ok: 1, fail: 2 }, change: { kind: 'set', current: 0, max: 60, temp: 0 } }));
  ack(await player.send(sheet(player, { hp: { current: 67, max: 67, temp: 0 } })));
  expect(token(player).health).toEqual({ current: 0, max: 67, temp: 0 });
  expect(player.view.sheet!.deathSaves).toEqual({ ok: 1, fail: 2 });
});

it('посреди своего хода меняется только лист: место, очередь, действие и эффекты прежние', async () => {
  const path = database(), { gm, player, hero, foe, health, turn, shoot, step, settle } = await table({ attacksPerAction: 3 }, { path });
  // Кости настоящие: гоблин с семью хитами умирал от первой стрелы через раз.
  ack(await health(foe, { kind: 'set', current: 90, max: 90, temp: 0 }));
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], what: { condition: 'poisoned' }, until: [{ rest: 'long' }] } }));
  await turn(hero);
  ack(await step());
  await settle();
  ack(await shoot());
  await settle();
  ack(await shoot());
  await settle();
  const now = () => { const { x, y, movement, actions, effects, health } = token(gm, hero); return { x, y, movement, actions, effects, health, queue: gm.view.initiative!.order, turn: gm.view.turn }; };
  const before = now();
  expect(lastSave(path).scenes[0]!.engine!.actors[hero]!.turn.attacks).toBe(1);
  ack(await player.send(sheet(player, { attacksPerAction: 1, spells: [] })));
  expect(now()).toEqual(before);
  expect(lastSave(path).scenes[0]!.engine!.actors[hero]!.turn.attacks).toBe(0);
});

// PHB RU, с. 291.
it('истощение считает стол, и скорость режется один раз', async () => {
  const path = database(), { gm, player, hero } = await table({}, { path });
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], what: { exhaustion: 2 } } }));
  expect(player.view.sheet!.exhaustion).toBe(2);
  ack(await player.send(sheet(player, { ac: 13 })));
  expect(player.view.sheet!.exhaustion).toBe(2);
  const { profile: kept } = lastSave(path).sheets![hero]!;
  expect([kept.ac, kept.speed, kept.travel]).toMatchObject([13, 15, { walk: 30, conditions: { exhaustion: 2 } }]);
  // На телефон и мастеру уходит скорость, с которой герой сейчас ходит.
  expect(token(player).movement!.speed).toBe(15);
  // Лист знает своё число и присылает его вместе со скоростью.
  ack(await player.send(sheet(player, { ac: 13, speed: 30, travel: { walk: 30, conditions: { exhaustion: 1 } } })));
  expect(player.view.sheet!.exhaustion).toBe(2);
});

it('лист от прежних чисел, без вещей, чужой или с лишним не принимается и ничего не меняет', async () => {
  const path = database(), { gm, player, hero } = await table({}, { path });
  const old = sheet(player);
  ack(await gm.send({ type: 'reward', id: hero, revision: 0, xp: 0, gp: 7 }));
  expect(await player.send(old)).toEqual(rejected('stale'));
  expect(player.view.sheet!.money!.gp).toBe(12);
  const before = lastSave(path);
  const wrong: [Partial<HeroProfile>, Partial<HeroCommand>?][] = [
    [{ inventory: undefined, money: undefined, xp: undefined }], [{ characterId: 'another' }], [{}, { character: undefined }], [{}, { character: copy({}, 4) }],
    [{}, { character: copy({ notes: 'дневник' }) }], [{}, { character: copy({ supplement: { classes: [] } }) }],
    [{}, { books }],
  ];
  for (const [more, rest] of wrong) expect(await player.send(sheet(player, more, rest)), JSON.stringify([more, rest])).toEqual(rejected('invalid'));
  expect(lastSave(path)).toEqual(before);
  // Опыт — от стола, вещи и деньги — из листа.
  ack(await player.send(sheet(player, { money: { ...packs.money, gp: 2 }, inventory: [], xp: 9000 })));
  expect(player.view.sheet).toMatchObject({ money: { gp: 2 }, inventory: [], xp: 10 });
});

it('герой, которого стол знал без копии, после листа открывается на другом телефоне', async () => {
  const { app, code, player, hero } = await battle({ more: packs });
  ack(await player.send(sheet(player, { name: 'Лия Тень' }, { portrait: picture })));
  expect(token(player)).toMatchObject({ name: 'Лия Тень', portrait: expect.stringMatching(/^[0-9a-f]{64}$/) });
  const phone = await connect(app);
  expect(ack(await phone.send({ type: 'returnHero', code, nickname: 'лия тень' }))).toMatchObject({ id: hero, admission: { character: copy() } });
});

it('книги героя записываются только те, что есть у стола', async () => {
  const path = database(), { player, hero } = await table({}, { path });
  const campaign = lastSave(path), scene = campaign.scenes[0]!, binding = campaign.sheets![hero]!, figure = scene.tokens.find(t => t.id === hero)!;
  const take = (rest: Partial<HeroCommand>) => acceptHero({ campaign, scene, seat: { role: 'play', id: hero }, notes: [], phones: { here: () => true, linked: () => true, seen: () => true },
    shelf: { find: () => undefined, image: () => null }, image: () => null, books: hash => hash === books, texts: () => true }, figure, binding,
  { ...sheet(player), base: { sheet: binding.revision, health: figure.healthRevision ?? 0, slots: figure.slots!.revision }, ...rest });
  expect(take({ books: 'c'.repeat(64) })).toBe('invalid');
  expect(take({ books, short: true })).toBeUndefined();
  expect(binding.saved).toMatchObject({ nickname: 'Сова', exportedAt: 100, books, short: true });
  expect(take({})).toBeUndefined();
  expect(binding.saved!.books).toBe(books);
  expect(binding.saved).not.toHaveProperty('short');
  expect(take({ books: null })).toBeUndefined();
  expect(binding.saved).not.toHaveProperty('books');
});

it('отдых и правка листа не кладут книги в копию, если стол держит их отдельно, а без них копия как пришла', async () => {
  for (const apart of [true, false]) {
    const path = database(), first = await setup(path);
    for (const { id } of [...first.gm.view.tokens]) ack(await first.gm.send({ type: 'remove', id }));
    const { id: hero, key } = ack(await first.player.send({ type: 'join', code: first.code, name: own.name, speed: 30, color: colors[0], profile: own,
      source: { nickname: 'Сова', exportedAt: 100, character: copy() } }));
    await first.app.close();
    const inside = { supplement: { classes: ['Призрак'] } };
    const text = JSON.stringify(inside.supplement);
    // Отдельно — книги лежат под своим номером, внутри копии — читаются из неё же.
    const kept = { nickname: 'Сова', exportedAt: 100, books: apart ? createHash('sha256').update(text).digest('hex') : text };
    if (apart) edit(path, (campaign, db) => {
      db.prepare('INSERT INTO images VALUES (?, ?)').run(kept.books, text);
      campaign.sheets![hero!]!.saved!.books = kept.books;
    });
    const { player } = await setup(path);
    ack(await player.send({ type: 'login', key: key! }));
    const saved = () => { const { character, ...rest } = lastSave(path).sheets![hero!]!.saved!; return { ...rest, ...splitSource(inflateRawSync(Buffer.from(character, 'base64')).toString()) }; };

    const change = sheet(player, { ac: 13 }), { profile, id } = change;
    if (apart) {
      ack(await player.send({ ...change, character: copy() }));
      expect(saved()).toEqual({ ...kept, character: copy() });
    }
    const n = player.view.sheet!.n;
    const rest = (change: Extract<Command, { type: 'rest' }>['change']) => player.send({ type: 'rest', id, change, context: player.view.locationId });
    ack(await rest({ kind: 'call', what: 'long' }));
    const slept = copy({ hitDiceUsed: { 8: 1 } });
    ack(await rest({ kind: 'result', rest: player.view.rest!.id, done: true,
      result: { base: sheet(player).base, profile, own: '{}', character: JSON.stringify({ ...JSON.parse(slept), ...inside }) } }));
    expect(player.view.rest!.phase).toBe('over');
    expect(saved()).toEqual({ ...kept, character: slept });
    // Отдых телефон узнаёт по своим меткам, а не по номеру листа.
    expect(player.view.sheet!.n).toBe(n);
  }
});

it('с картинкой на ТВ и под занавесом лист принимается', async () => {
  const { gm, player } = await table();
  ack(await gm.send({ type: 'present', image: picture, caption: '' }));
  ack(await player.send(sheet(player, { ac: 13 })));
  ack(await gm.send({ type: 'present', image: null, caption: '' }));
  ack(await gm.send({ type: 'curtain', closed: true }));
  ack(await player.send(sheet(player, { ac: 14 })));
  expect(gm.view.heroCards![player.view.self!]!.ac).toBe(14);
});

// ── Новый уровень ──

const level = (client: Client, kind: 'grant' | 'revoke', ...heroes: string[]) => client.send({ type: 'level', change: { kind, heroes } });
const choose = (client: Client, on: boolean) => client.send({ type: 'level', id: client.view.self!, change: { kind: 'choosing', on } });
const levels = (gm: Client) => gm.view.log!.filter(e => e.cause === 'level').map(e => e.notes);
const frames = (client: Client) => [...new Map(client.traffic.flatMap(m => m.type === 'view' && m.view.leveled ? [[m.view.leveled.id, m.view.leveled]] : [])).values()];

it('уровень выше нынешнего проходит, только если его дал мастер, и один раз', async () => {
  const { gm, player, hero } = await table({ level: 10 });
  const up = (to: number) => player.send(sheet(player, { level: to, hp: { current: 60, max: 67, temp: 0 } }));
  expect(await up(11)).toEqual(rejected('level'));
  expect(await choose(player, true)).toEqual(rejected('stale'));
  ack(await level(gm, 'grant', hero));
  expect(gm.view.heroDesk![hero]).toEqual({ level: 10, grow: 11 });
  expect(player.view.sheet).toMatchObject({ level: 10, grow: 11 });
  ack(await choose(player, true));
  expect(gm.view.heroDesk![hero]).toEqual({ level: 10, grow: 11, choosing: true });
  expect(await up(12)).toEqual(rejected('level'));
  const n = player.view.sheet!.n;
  expect(await up(11)).toEqual({ type: 'ack', id: String(n + 1) });
  expect(player.view.sheet).toMatchObject({ level: 11, n: n + 1 });
  expect(player.view.sheet).not.toHaveProperty('grow');
  expect(gm.view.heroDesk![hero]).toEqual({ level: 11 });
  expect(notes(gm)).toEqual(['Лия: уровень 10 → 11', 'Лия: максимум хитов 60 → 67']);
  expect(await up(12)).toEqual(rejected('level'));
  // Вниз можно: видно в журнале.
  ack(await up(9));
  expect(gm.view.heroDesk![hero]).toEqual({ level: 9 });
});

it('второе нажатие не даёт второго уровня и ничего не пишет в журнал', async () => {
  const path = database(), { app, gm, tv, player, hero, friend, code } = await table({ level: 10 }, { path });
  const phone = await connect(app);
  const young: HeroProfile = { ...own, characterId: 'mira', name: 'Мира', level: 4 }, old: HeroProfile = { ...own, characterId: 'elder', name: 'Старец', level: 12 };
  const join = (client: Client, profile: HeroProfile) => client.send({ type: 'join', code, name: profile.name, speed: 30, color: colors[2], profile });
  expect(await join(await connect(app), { ...old,level:20 })).toMatchObject({type:'reject',reason:'level'});
  const mira = ack(await join(phone, young)).id!, elder = ack(await join(await connect(app), old)).id!;
  const revision = player.view.sheet!.revision;
  // Без листа и на двенадцатом уровне повышать нечего.
  expect(await level(gm, 'grant', friend, elder)).toEqual(rejected('access'));
  for (const client of [player, tv]) expect(await level(client, 'grant', hero)).toEqual(rejected('access'));
  expect(await player.send({ type: 'level', id: hero, change: { kind: 'grant', heroes: [hero] } })).toEqual(rejected('access'));
  expect(await phone.send({ type: 'level', id: hero, change: { kind: 'choosing', on: true } })).toEqual(rejected('access'));
  for (let i = 0; i < 2; i++) ack(await level(gm, 'grant', hero, mira, friend, elder, hero));
  expect([hero, mira, elder].map(id => gm.view.heroDesk![id])).toEqual([{ level: 10, grow: 11 }, { level: 4, grow: 5 }, { level: 12 }]);
  expect(levels(gm)).toEqual([['Лия: новый уровень 10 → 11', 'Мира: новый уровень 4 → 5']]);
  expect(player.view.sheet!.revision).toBe(revision);
  ack(await choose(phone, true));
  for (let i = 0; i < 2; i++) ack(await level(gm, 'revoke', hero, mira));
  expect(gm.view.heroDesk![mira]).toEqual({ level: 4 });
  expect(levels(gm)).toEqual([['Лия: новый уровень 10 → 11', 'Мира: новый уровень 4 → 5'], ['Лия: новый уровень отозван', 'Мира: новый уровень отозван']]);
  // Телефон закрывает окно уже после отзыва.
  ack(await choose(phone, false));
});

it('лист, посчитанный дома, тоже не поднимает уровень без мастера', async () => {
  const { gm, player, hero } = await table();
  const update = () => player.send(sheet(player, { level: 6 }));
  expect(await update()).toEqual(rejected('level'));
  ack(await level(gm, 'grant', hero));
  ack(await update());
  expect(gm.view.heroDesk![hero]).toEqual({ level: 6 });
});

it('в бою уровень не дают, а данный до боя цел и отзывается', async () => {
  const { gm, player, hero, turn } = await table();
  await turn(hero);
  expect(await level(gm, 'grant', hero)).toEqual(rejected('fight'));
  expect(gm.view.heroDesk![hero]).toEqual({ level: 5 });
  expect(levels(gm)).toEqual([]);
  await turn(null);
  ack(await level(gm, 'grant', hero));
  await turn(hero);
  expect(player.view.sheet).toMatchObject({ level: 5, grow: 6, fights: true });
  // Телефон, открытый под занавесом, боя не видит, но о нём знает: метки уровня в бою нет.
  ack(await gm.send({ type: 'curtain', closed: true }));
  expect(player.view).not.toHaveProperty('initiative');
  expect(player.view.sheet).toMatchObject({ grow: 6, fights: true });
  await turn(null);
  expect(player.view.sheet).not.toHaveProperty('fights');
  await turn(hero);
  ack(await gm.send({ type: 'curtain', closed: false }));
  // Второе нажатие и в бою ничего не меняет.
  ack(await level(gm, 'grant', hero));
  ack(await level(gm, 'revoke', hero));
  expect(player.view.sheet).not.toHaveProperty('grow');
});

it('портреты выходят на ТВ один раз: при занавесе, картинке и в бою ждут', async () => {
  const { gm, tv, player, hero, turn } = await table();
  ack(await level(gm, 'grant', hero));
  const { name, color, portrait } = token(tv, hero);
  expect(frames(tv)).toEqual([{ id: expect.any(String), expiresAt: expect.any(Number), heroes: [{ id: hero, name, color, portrait, from: 5, to: 6 }] }]);
  ack(await level(gm, 'revoke', hero));
  ack(await gm.send({ type: 'present', image: picture, caption: '' }));
  ack(await level(gm, 'grant', hero));
  expect(frames(tv)).toHaveLength(1);
  ack(await gm.send({ type: 'present', image: null, caption: '' }));
  ack(await gm.send({ type: 'curtain', closed: true }));
  ack(await gm.send({ type: 'curtain', closed: false }));
  expect(frames(tv)).toHaveLength(2);
  // Дали под занавесом, и начался бой: портрет выходит после него.
  const hidden = async () => {
    ack(await level(gm, 'revoke', hero));
    ack(await gm.send({ type: 'curtain', closed: true }));
    ack(await level(gm, 'grant', hero));
    await turn(hero);
    ack(await gm.send({ type: 'curtain', closed: false }));
  };
  await hidden();
  expect(frames(tv)).toHaveLength(2);
  await turn(null);
  expect(frames(tv)).toHaveLength(3);
  // Отозвали раньше, чем кончился бой: показывать некого.
  await hidden();
  ack(await level(gm, 'revoke', hero));
  await turn(null);
  expect(frames(tv)).toHaveLength(3);
  expect(frames(player)).toEqual([]);
});

it('разрешение переживает перезапуск, а «выбирает» — нет', async () => {
  const path = database(), { app, gm, player, hero } = await table({}, { path });
  ack(await level(gm, 'grant', hero));
  ack(await choose(player, true));
  expect(gm.view.heroDesk![hero]!.choosing).toBe(true);
  await app.close();
  const again = await setup(path);
  expect(again.gm.view.heroDesk![hero]).toEqual({ level: 5, grow: 6 });
});

it('строка о правке листа не бывает пустой, длинной и многострочной', async () => {
  const { player } = await table();
  const pack = (lines: string[]): Command => ({ type: 'inventory', id: player.view.self!, revision: player.view.sheet!.revision, inventory: [], money: packs.money, lines });
  for (const line of [' ', 'я'.repeat(161), 'Зелье\nлечения']) for (const command of [sheet(player, {}, { lines: [line] }), pack([line])]) expect(await player.send(command)).toEqual(rejected('invalid'));
  expect(await player.send(pack(Array(13).fill('− Верёвка')))).toEqual(rejected('invalid'));
});

it('номер листа, разрешённый уровень и книги описаны и уходят в ZIP', async () => {
  const path = database();
  const { hero } = await battle({ path, nickname: 'Сова', more: packs });
  const campaign = lastSave(path), binding = campaign.sheets![hero]!;
  const kept = { n: 3, grow: 6 };
  Object.assign(binding, kept);
  Object.assign(binding.saved!, { books, short: true });
  expect(undescribed(campaign)).toEqual([]);
  const away = portableCampaign(campaign).sheets![hero]!;
  expect(away).toMatchObject({ ...kept, saved: { nickname: 'Сова', books, short: true } });
  expect([...assetsOf(campaign)].filter(a => a.id === books)).toEqual([{ id: books, kind: 'image', books: true, limit: 0, label: 'Книги героя · Лия' }]);
  expect(sheetPart(campaign, hero)).toEqual({ n: 3, grow: 6 });
  expect(covered(campaign, campaign.scenes[0]!, hero, { curtain: true }).sheet).toMatchObject({ n: 3, grow: 6 });
});

it('номер версии листа видит только хозяин, на карте и под занавесом', async () => {
  const { gm, tv, player, guest } = await battle({ nickname: 'Сова', more: packs });
  expect(player.view.sheet!.n).toBe(0);
  ack(await gm.send({ type: 'curtain', closed: true }));
  expect(player.view.sheet!.n).toBe(0);
  for (const { traffic } of [gm, tv, guest]) expect(JSON.stringify(traffic)).not.toMatch(/"sheet":|"n":0/);
});

it('портреты с новым уровнем приходят на экран один раз и гаснут сами', async () => {
  const { tv, hero } = await battle({ more: packs });
  const { id, name, color, portrait } = token(tv, hero);
  const heroes = [{ id, name, color, portrait, from: 5, to: 6 }];
  const screen = (): View => ({ tokens: [], map: null, turn: null, grid: defaultGrid });
  const events = new DisplayEvents('scene');
  vi.useFakeTimers({ now: 1000 });
  try {
    const event: DisplayEvent = { kind: 'level', id: 'new', heroes, expiresAt: 5000 };
    expect(events.project(screen(), event)).toBe(true);
    expect(events.leveled).toEqual({ id: 'new', heroes, expiresAt: 5000 });
    expect(events.project(screen())).toBe(false);
    expect(events.leveled?.id).toBe('new');
    vi.setSystemTime(5000);
    expect(events.project(screen())).toBe(false);
    expect(events.leveled).toBeUndefined();
  } finally { vi.useRealTimers(); }
});
