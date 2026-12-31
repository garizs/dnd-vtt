import { fromHero } from '@garizs/dnd-core/legacy';
import { packEffects } from '@garizs/dnd-core/travel';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, maxHeroes } from '@vtt/shared/table/protocol.ts';
import { exportCampaign, importCampaign } from '../src/archive.ts';
import { openSchema } from '../src/schema.ts';
import { battle, copyOf, fromFile, profile, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, lastSave, liveOf, restore, savesOf, gather, setup } from './table-fixture.ts';

const thing = (uid: string, name: string): NonNullable<HeroProfile['inventory']>[number] =>
  ({ uid, baseId: null, magicId: null, custom: { name }, qty: 1, equipped: false, attuned: false });
const packs = { inventory: [thing('rope', 'Верёвка')], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 10 };
const own: HeroProfile = { ...profile, ...packs };
const start = { round: 0, turn: '', n: 0 };
/** Герой, каким он побывал дома: уровень выше, хитов меньше, ячейки потрачены, вещи другие. */
const home: HeroProfile = { ...own, name: 'Лия Тень', level: 7, ac: 17, hp: { current: 33, max: 72, temp: 4 }, xp: 900, money: { ...packs.money, gp: 80 },
  inventory: [thing('sword', 'Меч')], slots: { max: [4, 3, 0, 0, 0, 0, 0, 0, 0], used: [1, 2, 0, 0, 0, 0, 0, 0, 0] }, inspiration: true,
  resources: [{ id: 'reserve', max: 2, used: 1, reset: 'long', unlimited: false }],
  effects: packEffects(fromHero({ id: 'archer', conditions: ['poisoned'], exhaustion: 0, effects: [] }, undefined, start), 'archer', start) };
const picture = 'data:image/jpeg;base64,/9j/YWJj', library = '{"version":1,"classes":[{"id":"ghost","name":"Призрак"}]}';
const rejected = (reason: string) => ({ type: 'reject', reason });

async function table(options: Parameters<typeof battle>[0] = {}) {
  const game = await battle({ nickname: 'Сова', ...options, more: { ...packs, ...options?.more } });
  const { app, login, player } = game;
  const call = (method: 'GET' | 'PUT', url: string, payload?: object) => app.inject({ method, url: '/api/table/hero' + url, payload,
    headers: { authorization: 'Bearer ' + login.key!, ...(method === 'PUT' && { 'x-hero-root': player.view.sheet!.root + ' ' + player.view.sheet!.epoch }) } });
  /** Непустые записи игрока. */
  const texts = async () => Object.fromEntries(Object.entries((await call('GET', '/texts')).json().texts as Record<string, { text: string }>)
    .flatMap(([key, { text }]) => text ? [[key, text]] : []));
  const write = async (set: Record<string, string>) => {
    const now = (await call('GET', '/texts')).json().texts as Record<string, { n: number }>;
    expect((await call('PUT', '/texts', { set: Object.fromEntries(Object.entries(set).map(([key, text]) => [key, { text, n: now[key]?.n ?? 0 }])) })).statusCode).toBe(200);
  };
  return { ...game, call, texts, write };
}
const last = (gm: Client) => gm.view.log!.at(-1)!;
const undo = (gm: Client, id = last(gm).id) => gm.send({ type: 'undo', id });
const heroes = (client: Client) => client.view.tokens.filter(t => t.kind === 'hero');
/** Всё о герое, кроме счётчиков. */
const state = (client: Client) => {
  const { revision: _revision, n: _n, ...sheet } = client.view.sheet!, { x, y, name, portrait, health, slots, inspiration, effects } = token(client);
  return { sheet, x, y, name, portrait, health, levels: slots!.levels, inspiration, effects };
};
const read = <T>(path: string, look: (db: DatabaseSync) => T) => {
  const db = new DatabaseSync(path, { readOnly: true });
  try { return look(db); } finally { db.close(); }
};

it('замена: герой целиком из файла, место, номер, ник и телефон прежние, ГМа не спрашивают', async () => {
  const path = database(), { gm, player, hero, call, texts, write, code, app } = await table({ path, more: { transferId: 'evening-1' } });
  await write({ notes: 'старый дневник', 'item:rope': 'от деда' });
  const { hash } = (await call('PUT', '/books', { data: library })).json(), { x, y, color } = token(player), n = player.view.sheet!.n;
  ack(await gm.send({ type: 'level', change: { kind: 'grant', heroes: [hero] } }));
  const row = read(path, db => db.prepare('SELECT max(id) AS id FROM journal').get()!.id);
  expect(await player.send(fromFile(hero, home, { books: hash, portrait: picture, texts: { notes: 'дневник из дома', player: '' }, saved: new Date(2026, 11, 24, 21, 43).getTime() })))
    .toEqual({ type: 'ack', id: String(n + 1) });
  expect(token(player)).toMatchObject({ id: hero, x, y, color, name: 'Лия Тень', health: home.hp, inspiration: true, portrait: expect.stringMatching(/^[0-9a-f]{64}$/),
    slots: { levels: [{ level: 1, max: 4, current: 3 }, { level: 2, max: 3, current: 1 }] } });
  expect(player.view.sheet).toMatchObject({ level: 7, xp: 900, money: home.money, inventory: home.inventory, n: n + 1 });
  expect(player.view.sheet!.resources).toMatchObject([{ id: 'reserve', used: 1 }]);
  expect(token(player).effects?.map(e => e.key)).toEqual(['poisoned']);
  // Файл достиг разрешённого уровня.
  expect(gm.view.heroDesk![hero]).toEqual({ level: 7 });
  expect(await texts()).toEqual({ notes: 'дневник из дома' });
  const saved = lastSave(path).sheets![hero]!;
  expect([saved.saved, saved.profile.transferId]).toEqual([expect.objectContaining({ nickname: 'Сова', books: hash }), 'evening-1']);
  expect(last(gm)).toMatchObject({ cause: 'heroFile', title: 'Замена героя', label: 'замену героя', kind: 'party' });
  expect(last(gm).notes!.slice(0, 3)).toEqual(['Лия Тень: герой из файла от 24.12.2026, 21:43', 'Лия Тень: уровень 5 → 7', 'Лия Тень: максимум хитов 60 → 72']);
  // Перед заменой стоит отметка: сюда ГМ вернётся.
  expect(read(path, db => db.prepare('SELECT row, kind FROM marks ORDER BY id DESC LIMIT 1').get())).toEqual({ row, kind: 'file' });
  // Ник прежний, и другой телефон получает нового героя.
  const phone = await connect(app);
  expect(ack(await phone.send({ type: 'returnHero', code, nickname: 'Сова' })).admission).toMatchObject({ name: 'Лия Тень', characterId: 'archer' });
});

it('замена героем младше гасит лишнее разрешение', async () => {
  const { gm, player, hero } = await table();
  ack(await gm.send({ type: 'level', change: { kind: 'grant', heroes: [hero] } }));
  ack(await player.send(fromFile(hero, { ...home, level: 3 })));
  expect(gm.view.heroDesk![hero]).toEqual({ level: 3 });
  // Отмена замены возвращает и прежнее разрешение.
  ack(await undo(gm));
  expect(gm.view.heroDesk![hero]).toEqual({ level: 5, grow: 6 });
});

it('замену отменяют вместе с записями, поздний урон остаётся, повтор возвращает героя из файла', async () => {
  const path = database(), { gm, player, hero, health, texts, write } = await table({ path });
  await write({ notes: 'старый дневник', 'item:rope': 'от деда', player: 'Аня' });
  ack(await gm.send({ type: 'level', change: { kind: 'grant', heroes: [hero] } }));
  const before = state(player);
  ack(await player.send(fromFile(hero, home, { texts: { notes: 'из дома', player: 'Аня', 'item:sword': 'острый' } })));
  const made = last(gm).id, after = state(player);
  ack(await undo(gm, made));
  expect(last(gm).kept).toBeUndefined();
  expect(state(player)).toEqual(before);
  expect(gm.view.heroDesk![hero]).toEqual({ level: 5, grow: 6 });
  expect(await texts()).toEqual({ notes: 'старый дневник', 'item:rope': 'от деда', player: 'Аня' });
  ack(await undo(gm));
  expect(state(player)).toEqual(after);
  expect(await texts()).toEqual({ notes: 'из дома', player: 'Аня', 'item:sword': 'острый' });

  // После замены герой пострадал, а игрок дописал дневник и переписал заметку.
  ack(await health(hero, { kind: 'damage', amount: 10 }));
  await write({ notes: 'из дома\nи дальше', 'item:sword': 'тупой' });
  ack(await undo(gm, made));
  expect(last(gm).kept).toEqual(['Лия: записи, изменённые позже, остались']);
  expect(token(player).health!.current).toBe(before.health!.current - 6);
  expect(await texts()).toEqual({ notes: 'старый дневник\nи дальше', 'item:rope': 'от деда', player: 'Аня', 'item:sword': 'тупой' });
});

it('правка листа после замены: сначала отменяют её, а запись старше замены героя не трогает', async () => {
  const { gm, player, hero, health } = await table();
  ack(await health(hero, { kind: 'damage', amount: 20 }));
  const blow = last(gm).id;
  ack(await player.send(fromFile(hero, home)));
  const made = last(gm).id, after = state(player);
  expect(await undo(gm, blow)).toEqual({ type: 'reject', reason: 'stale', kept: ['Лия Тень: героя заменили позже, его числа остались'] });
  expect(state(player)).toEqual(after);
  const { revision } = player.view.sheet!, base = { sheet: revision, health: token(player).healthRevision!, slots: token(player).slots!.revision };
  const { effects: _effects, inspiration: _inspiration, ...sheet } = home;
  ack(await player.send({ type: 'hero', id: hero, base, profile: { ...sheet, ac: 20 }, character: copyOf(home, '').character }));
  expect(await undo(gm, made)).toMatchObject({ reason: 'stale', kept: ['Лия Тень: лист изменили позже, сначала отмените поздние правки листа или отдых'] });
  ack(await undo(gm));
  ack(await undo(gm, made));
  expect(token(player).health!.current).toBe(40);
});

it('отмена замены гасит разрешение, данное от уровня файла, и возвращает то, что было до неё', async () => {
  const { gm, player, hero } = await table();
  const grant = () => gm.send({ type: 'level', change: { kind: 'grant', heroes: [hero] } });
  /** Уровень, взятый на телефоне от нынешних чисел стола. */
  const take = (level: number) => {
    const { health, slots } = token(player), next: HeroProfile = { ...own, level, hp: health!,
      slots: { ...own.slots, used: own.slots.max.map((max, i) => max - (slots!.levels.find(row => row.level === i + 1)?.current ?? max)) } };
    return player.send({ type: 'hero', id: hero, profile: next, character: copyOf(next, 'Сова').character,
      base: { sheet: player.view.sheet!.revision, health: token(player).healthRevision ?? 0, slots: slots!.revision } });
  };
  for (const before of [undefined, 6]) {
    if (before) ack(await grant());
    ack(await player.send(fromFile(hero, home)));
    const made = last(gm).id;
    ack(await grant());
    expect(gm.view.heroDesk![hero]).toEqual({ level: 7, grow: 8 });
    ack(await undo(gm, made));
    expect(gm.view.heroDesk![hero]).toEqual({ level: 5, ...(before && { grow: before }) });
    expect(await take(8)).toMatchObject(rejected('level'));
  }
});

it('один файл применён дважды: первую замену отменяют только после второй', async () => {
  const { gm, player, hero, health, texts, write } = await table(), before = state(player);
  await write({ notes: 'старый дневник' });
  const file = () => fromFile(hero, home, { texts: { notes: 'из дома' } });
  ack(await player.send(file()));
  const one = last(gm).id;
  ack(await health(hero, { kind: 'damage', amount: 10 }));
  const hurt = state(player);
  ack(await player.send(file()));
  const two = last(gm).id, now = state(player), entries = gm.view.log!.length;
  expect(await undo(gm, one)).toEqual({ type: 'reject', reason: 'stale', kept: ['Лия Тень: лист изменили позже, сначала отмените поздние правки листа или отдых'] });
  expect([state(player), await texts(), gm.view.log!.length]).toEqual([now, { notes: 'из дома' }, entries]);
  ack(await undo(gm, two));
  expect(state(player)).toEqual(hurt);
  ack(await undo(gm, one));
  expect(await texts()).toEqual({ notes: 'старый дневник' });
  expect(state(player).sheet).toEqual(before.sheet);
});

it('отмена замены: начатый после неё дневник дописывается к прежнему с новой строки', async () => {
  const { gm, player, hero, texts, write } = await table();
  await write({ notes: 'Барон врёт.' });
  ack(await player.send(fromFile(hero, home, { texts: {} })));
  const made = last(gm).id;
  await write({ notes: 'Нашли ключ.' });
  ack(await undo(gm, made));
  expect((await texts()).notes).toMatch(/^Барон врёт\.\n+Нашли ключ\.$/);
});

it('копия: новый герой, игрок за ним, прежний свободен и открывается по нику, повтор не делает второго', async () => {
  const path = database(), { app, gm, tv, player, hero, code, login, texts, write } = await table({ path });
  await write({ notes: 'дневник прежнего' });
  const second: HeroProfile = { ...home, characterId: 'archer-2', transferId: 'evening-1' }, count = heroes(gm).length;
  const command = fromFile(hero, second, { way: 'copy', texts: { notes: 'дневник копии' } });
  const id = ack(await player.send(command)).id!;
  expect(id).not.toBe(hero);
  expect([player.view.self, player.view.sheet!.level, heroes(gm).length]).toEqual([id, 7, count + 1]);
  expect(new Set(heroes(gm).map(t => t.color)).size).toBe(count + 1);
  expect(token(gm, hero)).toMatchObject({ name: 'Лия', health: profile.hp });
  expect(await texts()).toEqual({ notes: 'дневник копии' });
  expect(last(gm)).toMatchObject({ title: 'Копия героя', label: 'копия героя', locked: expect.any(String), name: 'Лия' });

  // Ответ потерялся: тот же запрос с того же места и с нового соединения.
  const entries = gm.view.log!.length;
  expect(await player.send(command)).toEqual({ type: 'ack', id });
  await player.close();
  const again = await connect(app);
  ack(await again.send({ type: 'login', key: login.key! }));
  expect(await again.send(command)).toEqual({ type: 'ack', id });
  expect([heroes(gm).length, gm.view.log!.length]).toEqual([count + 1, entries]);

  const phone = await connect(app), { choices } = ack(await phone.send({ type: 'returnHero', code, nickname: 'Сова' }));
  expect(choices!.map(c => c.id).sort()).toEqual([hero, id].sort());
  ack(await phone.send({ type: 'returnHero', code, nickname: 'Сова', hero }));
  expect([phone.view.self, phone.view.sheet!.level]).toEqual([hero, 5]);
  expect(again.view.self).toBe(id);
  for (const client of [gm, tv, phone]) expect(JSON.stringify(client.traffic)).not.toContain('дневник копии');
});

it('знак класса на карте и в очереди берётся из файла: у копии, при замене, отмене и повторе', async () => {
  const { gm, tv, player, hero } = await table();
  const sign = (id = hero) => [gm, tv].map(client => token(client, id).figure?.emblem);
  const classed = (classId: string, of = home) => JSON.stringify({ v: 1, id: of.characterId, name: of.name, classes: [{ classId, level: of.level }] });
  const figure = async (emblem: 'cleric' | 'bard', facing: number) => ack(await gm.send({ type: 'figure', id: hero, revision: token(gm, hero).figureRevision ?? 0,
    figure: { size: 'medium', side: 'party', facing, emblem } }));
  // Знака не было: отмена его и убирает.
  ack(await player.send(fromFile(hero, home, { character: classed('wizard') })));
  ack(await undo(gm));
  expect(token(gm, hero).figure).toBeUndefined();
  await figure('cleric', 90);
  ack(await player.send(fromFile(hero, home, { character: classed('wizard') })));
  expect(sign()).toEqual(['wizard', 'wizard']);
  expect(token(gm, hero).figure).toMatchObject({ size: 'medium', side: 'party', facing: 90 });
  ack(await undo(gm));
  expect(sign()).toEqual(['cleric', 'cleric']);
  ack(await undo(gm));
  expect(sign()).toEqual(['wizard', 'wizard']);
  // Класс тот же: знак, который выбрал ГМ, остаётся. Своего класса в списке знаков нет, и знака нет.
  await figure('bard', 0);
  ack(await player.send(fromFile(hero, home, { character: classed('wizard') })));
  expect(sign()).toEqual(['bard', 'bard']);
  ack(await player.send(fromFile(hero, home, { character: classed('ghost') })));
  expect(sign()).toEqual([undefined, undefined]);

  await figure('cleric', 0);
  const copied = async (classId: string, characterId: string) => {
    const next = { ...home, characterId, name: 'Мерлин' };
    return ack(await player.send(fromFile(player.view.self!, next, { way: 'copy', character: classed(classId, next) }))).id!;
  };
  expect(sign(await copied('wizard', 'merlin'))).toEqual(['wizard', 'wizard']);
  expect(sign(await copied('ghost', 'spirit'))).toEqual([undefined, undefined]);
  expect(sign()).toEqual(['cleric', 'cleric']);
});

it('у копии героя двух классов знак первого из них', async () => {
  const { gm, player, hero } = await table(), next = { ...home, characterId: 'archer-2' };
  const character = JSON.stringify({ v: 1, id: next.characterId, name: next.name, classes: [{ classId: 'rogue', level: 1 }, { classId: 'cleric', level: 6 }] });
  const id = ack(await player.send(fromFile(hero, next, { way: 'copy', character }))).id!;
  expect(token(gm, id).figure?.emblem).toBe('rogue');
});

it('героев не больше восьми, а копия под номером, который уже есть, не создаётся', async () => {
  const { gm, player, hero, foe } = await table();
  ack(await gm.send({ type: 'remove', id: foe }));
  expect(await player.send(fromFile(hero, home, { way: 'copy', id: hero }))).toEqual({ type: 'ack', id: hero });
  expect(heroes(gm)).toHaveLength(2);
  for (let i = 0; heroes(gm).length < maxHeroes; i++) {
    ack(await gm.send({ type: 'addHero', at: { x: i, y: 0 }, name: 'Гость ' + i, color: colors[2]!, speed: 30 }));
  }
  expect(await player.send(fromFile(hero, { ...home, characterId: 'archer-2' }, { way: 'copy' }))).toEqual(rejected('full'));
  expect(player.view.self).toBe(hero);
});

it('погибший и тот, кто не с нами, места в группе не занимают: игрок входит новым героем, прежние остаются в кампании', async () => {
  const path = database(), { gm, player, hero, foe } = await table({ path });
  ack(await gm.send({ type: 'remove', id: foe }));
  for (let i = 0; heroes(gm).length < maxHeroes; i++) ack(await gm.send({ type: 'addHero', at: { x: i, y: 0 }, name: 'Гость ' + i, color: colors[2]!, speed: 30 }));
  const fresh = (n: number) => fromFile(player.view.self!, { ...home, characterId: 'archer-' + n }, { way: 'copy' });
  expect(await player.send(fresh(2))).toEqual(rejected('full'));
  // Герой за героем: в истории кампании их больше, чем мест в группе.
  for (let n = 2; n < 6; n++) {
    ack(await gm.send({ type: 'defeat', id: player.view.self!, defeated: true }));
    const id = ack(await player.send(fresh(n))).id!;
    expect(player.view.self).toBe(id);
    expect(await player.send(fresh(9))).toEqual(rejected('full'));
  }
  const guest = heroes(gm).find(t => t.name === 'Гость 0')!.id, newcomer = { type: 'addHero', at: { x: 9, y: 0 }, name: 'Новый', color: colors[2]!, speed: 30 } as const;
  expect(await gm.send(newcomer)).toEqual(rejected('full'));
  ack(await gm.send({ type: 'aside', id: guest, on: true }));
  ack(await gm.send(newcomer));
  // Вернулся тот, кого не было: его не выгоняют.
  ack(await gm.send({ type: 'aside', id: guest, on: false }));
  expect([heroes(gm).length, gm.view.partySize]).toEqual([maxHeroes + 5, maxHeroes + 1]);
  expect(heroes(gm).filter(t => t.defeated).map(t => t.id)).toContain(hero);
  // И в файл кампании, и обратно все помещаются.
  const zipped = read(path, db => exportCampaign(db, lastSave(path))), other = new DatabaseSync(':memory:');
  openSchema(other);
  expect((await importCampaign(zipped, other)).scenes[0]!.tokens.filter(t => t.kind === 'hero')).toHaveLength(maxHeroes + 5);
  // Стол закрыли и открыли снова.
  const again = await setup(path);
  expect(heroes(again.gm)).toHaveLength(maxHeroes + 5);
});

it('в бою и на сборе отказ «После боя», под картинкой и занавесом работает', async () => {
  const path = database(), { gm, player, hero, turn } = await table({ path }), copy = fromFile(hero, { ...home, characterId: 'archer-2' }, { way: 'copy' });
  await turn(hero);
  for (const cmd of [fromFile(hero, home), copy]) expect(await player.send(cmd)).toEqual(rejected('fight'));
  await turn(null);
  await gather(gm);
  for (const cmd of [fromFile(hero, home), copy]) expect(await player.send(cmd)).toEqual(rejected('fight'));
  ack(await undo(gm));
  ack(await gm.send({ type: 'present', image: picture, caption: '' }));
  ack(await player.send(fromFile(hero, home)));
  ack(await gm.send({ type: 'present', image: null, caption: '' }));
  ack(await gm.send({ type: 'curtain', closed: true }));
  const id = ack(await player.send(copy)).id!;
  ack(await gm.send({ type: 'curtain', closed: false }));
  expect([player.view.self, token(player).name]).toEqual([id, 'Лия Тень']);
});

it('чужое, неполное и слишком длинное не принимается и ничего не меняет', async () => {
  const path = database(), { gm, tv, player, guest, hero, friend } = await table({ path }), before = lastSave(path);
  for (const client of [gm, tv, guest]) expect(await client.send(fromFile(hero, home))).toEqual(rejected('access'));
  expect(await guest.send(fromFile(friend, home))).toEqual(rejected('access'));
  for (const [more, rest] of [[{ characterId: 'mira' }], [{ inventory: undefined }], [{}, { character: copyOf({ ...home, level: 3 }, '').character }],
    [{}, { books: 'c'.repeat(64) }], [{}, { texts: { password: 'x' } }]] as [Partial<HeroProfile>, object?][]) {
    expect(await player.send(fromFile(hero, { ...home, ...more }, rest))).toEqual(rejected('invalid'));
  }
  const long = 'я'.repeat(200_000);
  expect(await player.send(fromFile(hero, home, { texts: { notes: long, player: long, 'story.past': long } }))).toEqual(rejected('texts'));
  expect(await player.send(fromFile(hero, home, { texts: { 'item:rope': 'я'.repeat(40_000) } }))).toEqual(rejected('texts'));
  expect(lastSave(path)).toEqual(before);
});

it('записи игрока не попадают ни в журнал, ни на чужие экраны, а отмена переживает перезапуск и ZIP', async () => {
  const path = database(), first = await table({ path }), { gm, tv, guest, player, hero } = first;
  const old = 'Барон-мой-отец', fresh = 'Барон-мой-дядя';
  await first.write({ notes: old });
  const { hash } = (await first.call('PUT', '/books', { data: library })).json();
  ack(await player.send(fromFile(hero, home, { books: hash, texts: { notes: fresh } })));
  for (const client of [gm, tv, guest, player]) for (const text of [old, fresh]) expect(JSON.stringify(client.traffic)).not.toContain(text);
  for (const name of ['journal', 'log', 'steps', 'receipts']) {
    const rows = read(path, db => JSON.stringify(db.prepare('SELECT * FROM ' + name).all()));
    for (const text of [old, fresh]) expect(rows, name).not.toContain(text);
  }
  await first.app.close();
  const zipped = read(path, db => exportCampaign(db, lastSave(path))), other = new DatabaseSync(':memory:');
  openSchema(other);
  const campaign = await importCampaign(zipped, other);
  expect([campaign.sheets![hero]!.saved!.books, other.prepare("SELECT text FROM texts WHERE key='notes'").get()!.text]).toEqual([hash, fresh]);
  other.close();

  const next = await setup(path);
  ack(await next.player.send({ type: 'login', key: first.login.key! }));
  ack(await undo(next.gm, next.gm.view.log!.findLast(e => e.cause === 'heroFile')!.id));
  expect([next.player.view.sheet!.level, read(path, db => db.prepare("SELECT text FROM texts WHERE key='notes'").get()!.text)]).toEqual([5, old]);
});

it('файл мастера несёт нынешние числа и эффекты героя: их хватает, чтобы вернуть его ровно таким же', async () => {
  const game = await table(), { gm, player, hero, health } = game;
  ack(await health(hero, { kind: 'damage', amount: 7 }));
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], what: { condition: 'poisoned' } } }));
  const live = (await liveOf(game, hero))!;
  expect(live).toMatchObject({ characterId: 'archer', name: 'Лия', hp: { current: 53, max: 60, temp: 0 }, money: packs.money, xp: 10, inventory: packs.inventory,
    slotsUsed: Array(9).fill(0), effects: [{ on: 'archer', conditions: ['poisoned'] }] });
  // Файл из этих чисел возвращает ровно того же героя.
  const before = state(player);
  ack(await player.send(fromFile(hero, { ...own, hp: live.hp, effects: live.effects })));
  expect(state(player)).toEqual(before);
});

it('копия кампании несёт снимки записей: в ней замену отменяют так же', async () => {
  const path = database(), first = await table({ path }), { player, hero, write } = first;
  await write({ notes: 'до замены' });
  const { hash } = (await first.call('PUT', '/books', { data: library })).json();
  ack(await player.send(fromFile(hero, home, { books: hash, texts: { notes: 'из файла' } })));
  const { rows } = (await savesOf(first)({ kind: 'save' })).json().info, restored = restore(path, rows[0].id);
  expect(restored.warning).toBeUndefined();
  const other = restored.path!, next = await setup(other);
  const notes = () => read(other, db => db.prepare("SELECT text FROM texts WHERE key='notes'").get()!.text);
  ack(await next.player.send({ type: 'login', key: first.login.key! }));
  expect([next.player.view.sheet!.level, notes(), lastSave(other).sheets![hero]!.saved!.books]).toEqual([7, 'из файла', hash]);
  expect(read(other, db => db.prepare('SELECT 1 AS one FROM images WHERE hash=?').get(hash)?.one)).toBe(1);
  ack(await undo(next.gm, next.gm.view.log!.findLast(e => e.cause === 'heroFile')!.id));
  expect(next.gm.view.log!.at(-1)!.kept).toBeUndefined();
  expect([next.player.view.sheet!.level, notes()]).toEqual([5, 'до замены']);
});
