import { randomInt } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, vi, type Mock } from 'vitest';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, defaultGrid, maxHeroes, type Command } from '@vtt/shared/table/protocol.ts';
import type { Campaign } from '../src/locations.ts';
import { freeSeat, giveSeat, holds, printOf, seatOf } from '../src/seats.ts';
import { battle, copyOf, profile as archer, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, framesOf, liveOf, mapClosed, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;

type Join = Extract<Command, { type: 'join' }>;
const rejected = (reason: string) => ({ type: 'reject', reason });
const picture = 'data:image/jpeg;base64,/9j/YWJj';
/** Ключ места, как его придумывает телефон. */
const seatKey = (n: number) => n.toString(16).padStart(48, 'a');
const login = (key: string) => ({ type: 'login', key } as const);
const quick = (code: string, name = 'Лия', more: Partial<Join> = {}): Join => ({ type: 'join', code, name, speed: 30, color: colors[0], ...more });
const back = (code: string, nickname: string, more: object = {}) => ({ type: 'returnHero', code, nickname, ...more } as const);
const free = (code: string, more: object = {}) => ({ type: 'returnHero', code, free: true, ...more } as const);
const wrong = (code: string) => String((Number(code) + 1) % 10000).padStart(4, '0');

const rope: NonNullable<HeroProfile['inventory']>[number] = { uid: 'rope', baseId: null, magicId: null, custom: { name: 'Верёвка' }, qty: 1, equipped: false, attuned: false };
const packs = { inventory: [rope], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 10 };
/** Герой с листом, вещами и номером файла. nickname — вместе с копией листа. */
function file(code: string, id: string, { nickname, ...more }: Partial<HeroProfile> & { nickname?: string } = {}): Join & { profile: HeroProfile } {
  const profile: HeroProfile = { ...archer, characterId: id, name: 'Мира', initiative: 1, transferId: 'export-' + id, ...packs, ...more };
  return { ...quick(code, profile.name), profile, ...(nickname && { source: copyOf(profile, nickname) }) };
}
const heroes = (gm: Client) => gm.view.tokens.filter(t => t.kind === 'hero').map(t => t.id);

/** Правит последнее сохранение закрытой базы. */
function edit(path: string, change: (campaign: Campaign) => void) {
  const db = new DatabaseSync(path);
  const { id, snapshot } = db.prepare('SELECT id, snapshot FROM journal ORDER BY id DESC LIMIT 1').get()!;
  const campaign: Campaign = JSON.parse(String(snapshot));
  change(campaign);
  db.prepare('UPDATE journal SET snapshot=? WHERE id=?').run(JSON.stringify(campaign), id!);
  db.close();
}
const saves = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true });
  const rows = db.prepare('SELECT action, snapshot FROM journal ORDER BY id').all() as { action: string; snapshot: string }[];
  db.close();
  return rows.map(({ action, snapshot }) => ({ action, campaign: JSON.parse(snapshot) as Campaign }));
};

// ── Новый игрок ──

const covers: [string, Command | undefined, { curtain?: true }?][] = [
  ['карта открыта', undefined],
  ['занавес', { type: 'curtain', closed: true }, { curtain: true }],
  ['картинка', { type: 'present', image: picture, caption: '' }, {}],
];
it.each(covers)('%s: лист, быстрый герой и файл сажают за стол сразу', async (_, cover, closed) => {
  const { app, gm, code } = await setup();
  if (cover) ack(await gm.send(cover));
  for (const cmd of [quick(code), { ...file(code, 'sheet'), profile: { ...archer, name: 'Мира' } }, file(code, 'export', { nickname: 'Сова' })]) {
    const phone = await connect(app), sent = gm.traffic.filter(m => m.type === 'ack').length;
    const { id, key } = ack(await phone.send(cmd));
    expect(key).toMatch(/^[a-f0-9]{48}$/);
    expect(heroes(gm)).toContain(id);
    expect(gm.view.online).toContain(id);
    // Мастер ничего не нажимал.
    expect(gm.traffic.filter(m => m.type === 'ack')).toHaveLength(sent);
    expect(phone.view.self).toBe(id);
    if (closed) mapClosed(phone, closed);
    else expect(phone.view.tokens.length).toBeGreaterThan(1);
  }
  expect(gm.view.lobby).toEqual({ sheetHeroes: heroes(gm).slice(1), nicknames: { [heroes(gm)[2]!]: 'Сова' } });
  expect(gm.view.log!.map(e => e.cause)).toEqual([...(cover ? [cover.type] : []), 'join', 'join', 'join']);
});

it('опоздавший бросает инициативу и встаёт по итогу, а в бою без бросков — в конец', async () => {
  const { app, gm, code } = await setup();
  const [a, b, c] = gm.view.tokens.map(t => t.id) as [string, string, string];
  ack(await gm.send({ type: 'turn', id: a }));
  const last = ack(await (await connect(app)).send(quick(code, 'Арно'))).id!;
  expect(gm.view.initiative!.order).toEqual([a, b, c, last]);
  ack(await gm.send({ type: 'remove', id: last }));
  ack(await gm.send({ type: 'initiative', revision: gm.view.initiative!.revision, order: [a, b, c], scores: { [a]: 18, [b]: 12, [c]: 5 } }));
  ack(await gm.send({ type: 'advance', id: a, revision: gm.view.initiative!.revision }));
  random.mockReturnValueOnce(9);
  const phone = await connect(app), late = ack(await phone.send(file(code, 'late'))).id!;
  expect(gm.view.initiative).toMatchObject({ order: [a, b, late, c], scores: { [a]: 18, [b]: 12, [late]: 10, [c]: 5 }, round: 1 });
  expect(gm.view.turn).toBe(b);
  expect(phone.view.turn).toBe(b);
});

it('девятый герой не входит', async () => {
  const { app, gm, code, player } = await setup();
  ack(await player.send(file(code, 'first')));
  const other = await connect(app);
  for (let i = 1; i < maxHeroes; i++) ack(await (await connect(app)).send(quick(code, 'Гость ' + i)));
  const saved = JSON.stringify([gm.view.tokens, gm.view.log]);
  expect(await other.send(quick(code))).toEqual(rejected('full'));
  expect(JSON.stringify([gm.view.tokens, gm.view.log])).toBe(saved);
});

// ── Возвращение ──

it('новый телефон по нику посреди боя: тот же ход, движение и вопрос, и на вопрос он отвечает', async () => {
  const { app, gm, code, player, hero, foe, turn, step, strike } = await battle({ nickname: 'Сова',
    more: { ...packs, resources: [...archer.resources, { id: 'ward', max: 1, used: 0, reset: 'long', unlimited: false }],
      spells: [...archer.spells, { ...archer.spells[0]!, id: 'shield', level: 1, economy: 'reaction', save: null, resourceId: 'ward', fixedSlot: 1 }] } });
  await turn(hero);
  ack(await step(player, { at: { x: 2, y: 3 } }));
  await turn(foe);
  // 10 + 4 попал бы по КД 12, и стол спрашивает про «Щит».
  random.mockReturnValueOnce(10);
  ack(await strike());
  const before = player.view;
  expect([before.turn, token(player).movement!.spent, before.prompts!.length]).toEqual([foe, 5, 1]);
  const phone = await connect(app);
  const seated = ack(await phone.send(back(code, ' сОВА ')));
  expect(seated).toMatchObject({ id: hero, admission: { nickname: 'Сова', characterId: 'archer', character: copyOf(archer, '').character } });
  expect(phone.view).toEqual(before);
  expect(player.traffic.at(-1)).toEqual(rejected('taken'));
  const answer = { type: 'answerPrompt', id: hero, prompt: before.prompts![0]!.id, choice: before.prompts![0]!.choices.find(c => !c.pass)!.id, context: before.locationId! } as const;
  expect(await player.send(answer)).toEqual(rejected('access'));
  ack(await phone.send(answer));
  expect(gm.view.prompts).toBeUndefined();
  expect(gm.view.outcome!.results).toMatchObject([{ id: hero, hit: false }]);
  expect([phone.view.turn, token(phone).movement!.spent, token(phone).health!.current]).toEqual([foe, 5, 60]);
});

it('имя героя открывает его, когда такого ника нет, и становится ником у героя с листом', async () => {
  const path = database(), { app, gm, code, player } = await setup(path);
  const guest = ack(await player.send(quick(code, 'Арно'))).id!;
  const mira = ack(await (await connect(app)).send(file(code, 'mira', { nickname: 'Сова' }))).id!;
  const known = await connect(app);
  // Лист без своей копии на новом телефоне открыть нечем: он входит файлом.
  ack(await known.send(file(code, 'lone', { name: 'Лев' })));
  await app.close();
  edit(path, campaign => { delete campaign.sheets![mira]!.saved!.nickname; });

  const next = await setup(path);
  const phone = await connect(next.app);
  expect(ack(await phone.send(back(next.code, 'арно')))).toMatchObject({ id: guest });
  const other = await connect(next.app);
  expect(ack(await other.send(back(next.code, 'МИРА')))).toMatchObject({ id: mira, admission: { nickname: 'МИРА' } });
  expect(next.gm.view.lobby!.nicknames).toEqual({ [mira]: 'МИРА' });
  for (let i = 0; i < 12; i++) expect(await next.player.send(back(next.code, i ? 'Никто' : 'Лев'))).toEqual(rejected('nick'));
  // Ошибкой в коде это не считается.
  ack(await next.player.send(back(next.code, 'Арно')));
  expect(gm.view.lobby!.nicknames).toEqual({ [mira]: 'Сова' });
});

it('из двух героев с одним ником игрок выбирает сам', async () => {
  const path = database(), { app, gm, code, player } = await setup(path);
  const first = ack(await player.send(file(code, 'one', { nickname: 'Сова', level: 5 }))).id!;
  const second = ack(await (await connect(app)).send(file(code, 'two', { nickname: 'сова', name: 'Норин', level: 3 }))).id!;
  const stranger = ack(await (await connect(app)).send(quick(code, 'Арно'))).id!;
  const phone = await connect(app), count = saves(path).length, traffic = framesOf(gm);
  const choices = [{ id: first, name: 'Мира', color: colors[0], level: 5 }, { id: second, name: 'Норин', color: colors[0], level: 3 }];
  expect(await phone.send(back(code, 'Сова'))).toEqual({ type: 'ack', choices });
  expect(await phone.send(back(code, 'Сова', { hero: stranger }))).toEqual(rejected('stale'));
  expect([saves(path).length, framesOf(gm)]).toEqual([count, traffic]);
  expect(ack(await phone.send(back(code, 'Сова', { hero: second }))).id).toBe(second);
  expect(phone.view.self).toBe(second);
  expect(await phone.send(back(code, 'Сова'))).toEqual(rejected('access'));
});

it('файл героя, который уже за столом, открывает его со стола и ничего в нём не меняет', async () => {
  const { app, key, gm, code, player } = await setup();
  const original = file(code, 'mira', { nickname: 'Сова' });
  const id = ack(await player.send(original)).id!;
  ack(await gm.send({ type: 'health', id, revision: 0, change: { kind: 'damage', amount: 7 } }));
  const before = player.view;
  const changed = file(code, 'mira', { nickname: 'Филин', ac: 19, transferId: 'export-later', hp: { current: 60, max: 60, temp: 5 }, money: { ...packs.money, gp: 900 } });
  const phone = await connect(app), seated = ack(await phone.send(changed));
  expect(seated.admission).toMatchObject({ character: original.source!.character, transferId: 'export-mira', nickname: 'Филин' });
  expect(phone.view).toEqual(before);
  expect(token(phone).health!.current).toBe(53);
  expect(gm.view.heroCards![id]).toMatchObject({ ac: archer.ac, money: { gp: 5 } });
  expect(await liveOf({ app, key }, id)).toMatchObject({ characterId: 'mira', hp: { current: 53 } });
  expect(gm.view.lobby!.nicknames).toEqual({ [id]: 'Филин' });
  expect(heroes(gm)).toEqual([id]);
});

it.each([['та же сборка', {}], ['уровнем выше', { level: 6 }]] as const)('ник, который подставила форма, прежнего не меняет: %s', async (_, more) => {
  const { app, gm, code, player } = await setup();
  const id = ack(await player.send(file(code, 'mira', { nickname: 'Аня' }))).id!;
  const again = (nickname: string) => {
    const cmd = file(code, 'mira', { nickname, ...more });
    return { ...cmd, source: { ...cmd.source!, suggested: true as const } };
  };
  expect(ack(await (await connect(app)).send(again('Мира'))).admission).toMatchObject({ nickname: 'Аня' });
  expect(gm.view.lobby!.nicknames).toEqual({ [id]: 'Аня' });
  expect(ack(await (await connect(app)).send(back(code, 'аня')))).toMatchObject({ id, admission: { nickname: 'Аня' } });
  // Без ника героя подписывает и подставленный.
  ack(await gm.send({ type: 'revoke', id }));
  ack(await (await connect(app)).send(again('Мира')));
  expect(gm.view.lobby!.nicknames).toEqual({ [id]: 'Мира' });
});

it.each([['та же сборка', {}], ['уровнем выше', { level: 6 }]] as const)('герой пришёл без копии листа, а файл теперь есть: %s', async (_, more) => {
  const { app, gm, code, player } = await setup();
  const id = ack(await player.send(file(code, 'mira'))).id!, before = player.view;
  const known = !('level' in more);
  const phone = await connect(app), later = file(code, 'mira', { nickname: 'Сова', ...more });
  const { admission } = ack(await phone.send(later));
  expect(admission).toEqual(known ? expect.objectContaining({ character: later.source!.character, transferId: 'export-mira' }) : undefined);
  expect(gm.view.lobby!.nicknames).toEqual(known ? { [id]: 'Сова' } : {});
  expect(phone.view).toEqual(before);
  expect(gm.view.heroCards![id]!.level).toBe(5);
});

it('стол ещё не знал ни вещей, ни номера файла: герой той же сборки приносит их с собой', async () => {
  const { app, key, gm, code, player } = await setup();
  const id = ack(await player.send({ ...quick(code, 'Мира'), profile: { ...archer, characterId: 'mira', name: 'Мира', initiative: 1 } })).id!;
  expect([player.view.sheet!.inventory, gm.view.heroCards![id]!.home]).toEqual([undefined, undefined]);
  const phone = await connect(app);
  expect(ack(await phone.send(file(code, 'mira', { nickname: 'Сова' }))).admission).toMatchObject({ nickname: 'Сова', transferId: 'export-mira' });
  expect(phone.view.sheet).toMatchObject({ inventory: [rope], money: { gp: 5 }, xp: 10 });
  expect(await liveOf({ app, key }, id)).toMatchObject({ characterId: 'mira', inventory: [rope] });
});

// ── Свободные герои ──

it('в списке свободных только герой без телефона и без ника, туман ему не мешает', async () => {
  const path = database(), first = await setup(path);
  const own = ack(await first.player.send(file(first.code, 'own', { nickname: 'Сова' }))).id!;
  const lone = ack(await (await connect(first.app)).send(file(first.code, 'lone', { name: 'Лев' }))).id!;
  await first.app.close();
  // Телефонов у этих двоих больше нет: у одного ник, у другого стол не хранит лист.
  edit(path, campaign => { campaign.owners = {}; });
  const { app, gm, code, player } = await setup(path);
  const kai = ack(await gm.send({ type: 'addHero', at: { x: 0, y: 0 }, name: 'Кай', color: colors[1], speed: 40 })).id!;
  ack(await player.send(quick(code)));
  ack(await gm.send({ type: 'fog', context: gm.view.locationId, revision: 0, mapRevision: 0,
    mask: paintFog(fillFog(defaultGrid, true), defaultGrid, { kind: 'brush', points: [{ x: 0, y: 0 }], radius: 0 }, false) }));
  const guest = await connect(app), rival = await connect(app);
  const choices = [{ id: kai, name: 'Кай', color: colors[1] }];
  expect(await guest.send(free(code))).toEqual({ type: 'ack', choices });
  expect(guest.traffic.some(m => m.type === 'view' || m.type === 'image')).toBe(false);
  for (const id of [own, lone]) expect(await guest.send(free(code, { hero: id, nickname: 'Чужой' }))).toEqual(rejected('stale'));
  // Двое сразу: по очереди.
  expect(ack(await guest.send(free(code, { hero: kai }))).id).toBe(kai);
  expect(await rival.send(free(code, { hero: kai }))).toEqual(rejected('stale'));
  expect(await rival.send(free(code))).toEqual({ type: 'ack', choices: [] });
  expect(await rival.send(free(wrong(code)))).toEqual(rejected('code'));
  mapClosed(guest, { fogged: true });
});

it('«Закрыть место» убирает телефон и ник, и героя берёт другой игрок со своим ником', async () => {
  const { app, gm, code, player } = await setup();
  const { id, key } = ack(await player.send(file(code, 'mira', { nickname: 'Сова' })));
  ack(await gm.send({ type: 'revoke', id: id! }));
  expect(player.traffic.at(-1)).toEqual(rejected('login'));
  expect(await player.send(login(key!))).toEqual(rejected('login'));
  expect([gm.view.gmHeroes, gm.view.lobby!.nicknames, gm.view.lobby!.sheetHeroes]).toEqual([[id], {}, [id]]);
  expect(await gm.send({ type: 'revoke', id: id! })).toEqual(rejected('stale'));
  const guest = await connect(app);
  expect(await guest.send(free(code))).toEqual({ type: 'ack', choices: [{ id, name: 'Мира', color: colors[0], level: 5 }] });
  expect(await guest.send(free(code, { hero: id }))).toEqual(rejected('invalid'));
  expect(ack(await guest.send(free(code, { hero: id, nickname: 'Филин' }))).admission).toMatchObject({ nickname: 'Филин', character: expect.any(String) });
  expect(gm.view.lobby!.nicknames).toEqual({ [id!]: 'Филин' });
  expect(await player.send(back(code, 'Сова'))).toEqual(rejected('nick'));
});

it('кампания из ZIP: телефонов нет, чужих героев в свободных тоже, ник прежний', async () => {
  const { app, gm, key, code, player } = await setup(database());
  const one = ack(await player.send(file(code, 'one', { nickname: 'Сова' }))).id!;
  const two = ack(await (await connect(app)).send(file(code, 'two', { nickname: 'Филин', name: 'Норин' }))).id!;
  const call = (payload: object | Buffer, suffix = '') => app.inject({ method: 'POST', url: '/api/table/campaigns' + suffix, payload, headers: {
    authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version),
    'content-type': Buffer.isBuffer(payload) ? 'application/zip' : 'application/json' } });
  const { rawPayload } = await call({ kind: 'export' }, '/export');
  expect((await call(rawPayload, '/import')).statusCode).toBe(204);
  expect((await call({ kind: 'select', id: gm.view.campaigns![1]!.id })).statusCode).toBe(204);
  expect(heroes(gm)).toEqual([one, two]);
  const phone = await connect(app), door = gm.view.invite!.slice(-4);
  expect(await phone.send(free(door))).toEqual({ type: 'ack', choices: [] });
  expect(ack(await phone.send(back(door, 'сова'))).id).toBe(one);
  expect(gm.view.lobby!.nicknames).toEqual({ [one]: 'Сова', [two]: 'Филин' });
});

// ── Повтор и ключи ──

it.each(['гость', 'лист'])('ответ на вход потерялся: повтор с тем же ключом второго героя не создаёт (%s)', async kind => {
  const path = database(), { app, gm, code, player } = await setup(path);
  const key = seatKey(1), cmd = { ...(kind === 'гость' ? quick(code) : file(code, 'mira', { nickname: 'Сова' })), key };
  const first = ack(await player.send(cmd));
  expect(first.key).toBe(key);
  const count = saves(path).length;
  // Код к этому времени мог смениться: место уже есть, и его не спрашивают.
  const phone = await connect(app), again = ack(await phone.send({ ...cmd, code: wrong(code) }));
  expect(again).toMatchObject({ key, id: first.id });
  expect(again.admission?.character).toBe(cmd.source?.character);
  ack(await player.send(cmd));
  expect([player.view.self, phone.view.self]).toEqual([first.id, first.id]);
  await player.close();
  await phone.close();
  // Страницу перезагрузили, так и не узнав ответа.
  const reloaded = await connect(app);
  ack(await reloaded.send(login(key)));
  expect(reloaded.view.self).toBe(first.id);
  expect(heroes(gm)).toEqual([first.id]);
  expect(gm.view.log!.filter(e => e.cause === 'join')).toHaveLength(1);
  const now = saves(path);
  expect(now).toHaveLength(count);
  expect(now.at(-1)!.campaign.owners).toEqual({ [printOf(key)]: first.id });
});

it('повтор «Вернуться к герою» оставляет то же место и нового ключа не заводит', async () => {
  const path = database(), { app, gm, code, player, key: master } = await setup(path);
  const { id, key: old } = ack(await player.send(quick(code)));
  const key = seatKey(2), cmd = back(code, 'Лия', { key });
  ack(await (await connect(app)).send(cmd));
  const count = saves(path).length;
  expect(ack(await (await connect(app)).send(cmd))).toMatchObject({ key, id });
  expect(saves(path)).toHaveLength(count);
  expect(Object.entries(saves(path).at(-1)!.campaign.owners)).toEqual([[printOf(old!), id], [printOf(key), id]]);
  // Тот же ключ на другом герое: место уже выбрано.
  expect(ack(await (await connect(app)).send({ ...quick(code, 'Арно'), key })).id).toBe(id);
  const guest = await connect(app);
  for (const taken of [master, gm.view.displayKey!]) expect(await guest.send({ ...quick(code, 'Арно'), key: taken })).toEqual(rejected('invalid'));
  expect(await guest.send(login(old!))).toEqual(rejected('taken'));
});

it('после десяти неверных кодов не подходит и верный, до конца минуты', async () => {
  const { gm, code, player, app } = await setup();
  for (const cmd of [quick(wrong(code)), back(wrong(code), 'Сова'), free(wrong(code))]) expect(await player.send(cmd)).toEqual(rejected('code'));
  for (let i = 3; i < 11; i++) expect(await player.send(quick(wrong(code)))).toEqual(rejected('code'));
  expect(await player.send(quick(code))).toEqual(rejected('code'));
  const clock = vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 60_001);
  try { ack(await (await connect(app)).send(quick(code))); } finally { clock.mockRestore(); }
  expect(heroes(gm)).toHaveLength(1);
});

it('ключи мест не видит никто, кроме самого телефона', async () => {
  const path = database(), { app, gm, tv, key: master, code, player } = await setup(path);
  const other = await connect(app), phone = await connect(app);
  const asked = { ...file(code, 'mira', { nickname: 'Сова' }), key: seatKey(3), requestId: '7b0f4d6e-2f0b-4a53-9d0c-111111111111' };
  const keys = [ack(await player.send(asked)).key!, ack(await other.send(quick(code, 'Арно'))).key!];
  keys.push(ack(await phone.send(back(code, 'Сова'))).key!);
  ack(await gm.send({ type: 'turn', id: phone.view.self! }));
  const page = await app.inject({ url: '/api/table/log', headers: { authorization: 'Bearer ' + master } });
  const db = new DatabaseSync(path, { readOnly: true });
  const stored = JSON.stringify([db.prepare('SELECT * FROM log').all(), db.prepare('SELECT * FROM receipts').all()]);
  db.close();
  const wires = [player, other, phone].map((c, i) => JSON.stringify(c.traffic).replace(keys[i]!, ''));
  for (const key of keys) for (const text of [...wires, stored, page.body, JSON.stringify([gm.traffic, tv.traffic])]) expect(text).not.toContain(key);
  expect(page.body).toContain('Мира');
});

it('прежней странице с заявками, шестью цифрами и кнопками начала и конца игры отвечают, что команда неверна, и ничего не меняют', async () => {
  const path = database(), { app, gm, code, player } = await setup(path);
  const id = ack(await player.send(quick(code))).id!, count = saves(path).length;
  for (const client of [gm, player, await connect(app)]) for (const cmd of [
    { type: 'decide', request: id, accept: true }, { type: 'chooseHero', hero: id }, { type: 'withdraw' },
    { type: 'recover' }, { type: 'cancelRecovery' }, { type: 'transfer', id, pin: '123456' }, { type: 'finishSession' },
    { type: 'startSession' }, { type: 'invite', open: true },
  ] as unknown as Command[]) expect(await client.send(cmd), cmd.type).toEqual(rejected('invalid'));
  expect(saves(path)).toHaveLength(count);
  expect(player.view.self).toBe(id);
});

it('место помнит четыре последних ключа, играет последний, а ключом служит только ключ', () => {
  const campaign = { owners: {}, sheets: { mira: { saved: { nickname: 'Сова' } } } } as unknown as Campaign;
  expect(giveSeat(campaign, 'mira', 'a')).toBe(false);
  expect(giveSeat(campaign, 'ivar', 'c')).toBe(false);
  expect(giveSeat(campaign, 'mira', 'b')).toBe(true);
  expect(giveSeat(campaign, 'mira', 'b')).toBe(false);
  // В кампании лежат только отпечатки.
  const letters = new Map([...'abcdef'].map(key => [printOf(key), key]));
  const keys = () => Object.keys(campaign.owners).map(print => letters.get(print)).join('');
  expect(keys()).toBe('acb');
  expect([seatOf(campaign, 'b'), seatOf(campaign, 'a'), seatOf(campaign, 'constructor')]).toEqual(['mira', 'mira', undefined]);
  expect([holds(campaign, 'mira', 'b'), holds(campaign, 'mira', 'a'), holds(campaign, 'mira', 'c'), holds(campaign, 'nobody', 'b')]).toEqual([true, false, false, false]);
  // Прежний ключ встаёт последним, пятый с конца уходит, чужие на своих местах.
  expect(giveSeat(campaign, 'mira', 'a')).toBe(true);
  expect(keys()).toBe('cba');
  for (const key of 'def') expect(giveSeat(campaign, 'mira', key)).toBe(true);
  expect(keys()).toBe('cadef');
  expect([freeSeat(campaign, 'mira'), freeSeat(campaign, 'mira')]).toEqual([true, false]);
  expect([campaign.owners, campaign.sheets!.mira!.saved]).toEqual([{ [printOf('c')]: 'ivar' }, {}]);
});

// ── «Закрыть место», «Пересадить» и новый телефон, как было ──

const hero = { name: 'Лия', speed: 30, color: colors[0] };
const freeHero = async (gm: Client, name = 'Кай') =>
  ack(await gm.send({ type: 'addHero', at: { x: 0, y: 0 }, name, color: colors[1], portrait: picture, speed: 40 })).id!;

it('revokes every tab and the durable key without removing the hero or interrupting combat', async () => {
  const path = database();
  const { app, gm, player, code } = await setup(path);
  const original = ack(await player.send(quick(code)));
  const id = original.id!, old = login(original.key!);
  const tab = await connect(app);
  ack(await tab.send(old));
  ack(await gm.send({ type: 'turn', id }));
  const before = gm.view.tokens;
  ack(await gm.send({ type: 'revoke', id }));
  expect(gm.view.tokens).toEqual(before);
  expect(gm.view.turn).toBe(id);
  expect(gm.view.online).toEqual([]);
  expect(gm.view.gmHeroes).toContain(id);
  for (const phone of [player, tab]) {
    expect(phone.traffic.at(-1)).toEqual(rejected('login'));
    expect(await phone.send({ type: 'edit', id, ...hero, name: 'Без прав' })).toEqual(rejected('access'));
    expect(await phone.send(old)).toEqual(rejected('login'));
  }
  const cursor = player.traffic.length;
  ack(await gm.send({ type: 'turn', id: null }));
  expect(player.traffic).toHaveLength(cursor);
  await app.close();
  const restored = await setup(path);
  expect(await restored.player.send(old)).toEqual(rejected('login'));
  expect(restored.gm.view.gmHeroes).toContain(id);
  expect(await restored.player.send(free(restored.code))).toEqual({ type: 'ack', choices: [{ id, name: hero.name, color: hero.color }] });
});

it('reseats every open tab in a single update and keeps the device key bound to the new hero across restart', async () => {
  const path = database();
  const { app, gm, tv, player, code } = await setup(path);
  const original = ack(await player.send(quick(code)));
  const id = original.id!, credential = login(original.key!);
  const tab = await connect(app);
  ack(await tab.send(credential));
  const other = await connect(app);
  const occupied = ack(await other.send(quick(code, 'Ивар'))).id!;
  const target = await freeHero(gm);
  const reseat = (hero: string) => ({ type: 'reseat', id, hero } as const);
  for (const taken of [id, occupied, gm.view.tokens.find(t => t.kind === 'mob')!.id]) {
    expect(await gm.send(reseat(taken))).toEqual(rejected('access'));
  }
  const before = gm.view.tokens;
  const cursors = [player, tab].map(c => [c, c.traffic.length] as const);
  ack(await gm.send(reseat(target)));
  expect(gm.view.tokens).toEqual(before);
  expect(gm.view.gmHeroes).toEqual([id]);
  expect(gm.view.online).toContain(target);
  expect(gm.view.online).not.toContain(id);
  for (const [phone, cursor] of cursors) {
    expect(phone.traffic.slice(cursor).filter(m => m.type !== 'image')).toEqual([{ type: 'view', view: phone.view }]);
    expect(phone.view.self).toBe(target);
    expect(phone.view.tokens.find(t => t.id === id)?.movement).toBeUndefined();
    expect(phone.view.tokens.find(t => t.id === target)?.movement?.speed).toBe(40);
    expect(await phone.send({ type: 'edit', id, ...hero })).toEqual(rejected('access'));
  }
  for (const viewer of [other, tv]) expect(JSON.stringify(viewer.traffic)).not.toContain(credential.key);
  await app.close();
  const next = await setup(path);
  ack(await next.player.send(credential));
  expect(next.player.view.self).toBe(target);
  expect(next.gm.view.gmHeroes).toEqual([id]);
});

it('keeps sheets out of the quick roster and shows the character ID to nobody but the owner', async () => {
  const { app, gm, tv, player, code } = await setup();
  const quickId = ack(await player.send(quick(code))).id!;
  const spare = await freeHero(gm);
  const original = file(code, 'private-sheet-id');
  const phone = await connect(app);
  const { id } = ack(await phone.send(original));
  expect(gm.view.lobby!.sheetHeroes).toEqual([id]);
  expect(await gm.send({ type: 'reseat', id: id!, hero: spare })).toEqual(rejected('access'));
  ack(await gm.send({ type: 'revoke', id: id! }));
  expect(await gm.send({ type: 'reseat', id: quickId, hero: id! })).toEqual(rejected('access'));
  const guest = await connect(app);
  expect(await guest.send(free(code))).toEqual({ type: 'ack', choices: [{ id: spare, name: 'Кай', color: colors[1] }] });
  // Файл с целыми хитами и ячейками их не вернёт.
  ack(await gm.send({ type: 'health', id: id!, revision: 0, change: { kind: 'damage', amount: 7 } }));
  const copy = await connect(app), replacement = ack(await copy.send(original));
  expect(replacement.id).toBe(id);
  expect(copy.view.sheet?.characterId).toBe('private-sheet-id');
  expect(token(copy).health!.current).toBe(53);
  for (const viewer of [gm, tv, player, guest]) {
    const traffic = JSON.stringify(viewer.traffic);
    expect(traffic).not.toContain('private-sheet-id');
    expect(traffic).not.toContain(replacement.key);
  }
});

it('hands over the same hero and turn budget, and leaves every old tab waiting', async () => {
  const { app, gm, tv, code } = await setup();
  const player = await connect(app);
  const original = ack(await player.send(quick(code)));
  const id = original.id!;
  const oldTab = await connect(app);
  await oldTab.send(login(original.key!));
  await gm.send({ type: 'turn', id });
  await player.send({ type: 'move', id, turn: id, from: { x: 2, y: 4 }, at: { x: 4, y: 4 } });
  const before = player.view;
  expect(before.tokens.find(token => token.id === id)?.movement).toEqual({ speed: 30, spent: 10 });
  const phone = await connect(app);
  const replacement = ack(await phone.send(back(code, hero.name)));
  expect(replacement).toEqual({ type: 'ack', id, key: expect.stringMatching(/^[a-f0-9]{48}$/) });
  expect(replacement.key).not.toBe(original.key);
  expect(phone.view).toEqual(before);
  for (const old of [player, oldTab]) {
    expect(old.traffic.at(-1)).toEqual(rejected('taken'));
    expect(await old.send({ type: 'move', id, turn: id, from: { x: 4, y: 4 }, at: { x: 5, y: 4 } }))
      .toMatchObject({ type: 'reject' });
  }
  const unauthenticated = await connect(app);
  expect(await unauthenticated.send(login(original.key!))).toEqual(rejected('taken'));
  const newTab = await connect(app);
  expect(await newTab.send(login(replacement.key!))).toEqual({ type: 'ack' });
  expect(newTab.view).toEqual(before);
  const privateToken = gm.view.tokens.find(token => token.hidden)!;
  for (const client of [phone, newTab, tv]) {
    const views = client.traffic.filter(message => message.type === 'view');
    const data = JSON.stringify(views);
    expect(data).not.toContain(privateToken.id);
    expect(data).not.toContain('"stats":');
    expect(data).not.toContain('"scores"');
    expect(data).not.toContain(original.key!);
    expect(data).not.toContain(replacement.key!);
  }
  expect(await phone.send({ type: 'move', id, turn: id, from: { x: 4, y: 4 }, at: { x: 5, y: 4 } }))
    .toEqual({ type: 'ack' });
  expect(phone.view.tokens.find(token => token.id === id)?.movement).toEqual({ speed: 30, spent: 15 });
});

it('persists the replacement key and original combat state across a database restart', async () => {
  const path = database();
  const first = await setup(path);
  const player = await connect(first.app);
  const original = ack(await player.send(quick(first.code)));
  const id = original.id!;
  await first.gm.send({ type: 'turn', id });
  const participants = first.gm.view.initiative!.order.length;
  for (let i = 0; i < participants; i++) {
    expect(await first.gm.send({
      type: 'advance', id: first.gm.view.turn!, revision: first.gm.view.initiative!.revision,
    })).toEqual({ type: 'ack' });
  }
  expect(player.view.initiative?.round).toBe(2);
  await player.send({ type: 'move', id, turn: id, from: { x: 2, y: 4 }, at: { x: 4, y: 4 } });
  const before = player.view;
  const phone = await connect(first.app);
  const replacement = ack(await phone.send(back(first.code, hero.name)));
  expect(replacement.key).toEqual(expect.any(String));
  await first.app.close();

  const restored = await setup(path);
  const oldPhone = await connect(restored.app);
  expect(await oldPhone.send(login(original.key!))).toEqual(rejected('taken'));
  expect(oldPhone.traffic.some(message => message.type === 'view')).toBe(false);
  const currentPhone = await connect(restored.app);
  expect(await currentPhone.send(login(replacement.key!))).toEqual({ type: 'ack' });
  expect(currentPhone.view).toEqual(before);
});

it('lets the GM start with a hero, move and give the seat to a phone without a QR on the TV', async () => {
  const { app, gm, player, tv, code } = await setup();
  const create = { type: 'addHero', ...hero, at: { x: 0, y: 0 } } as const;
  ack(await player.send(quick(code, 'Кай')));
  for (const seat of [player, tv]) expect(await seat.send(create)).toMatchObject({ reason: 'access' });
  ack(await gm.send({ type: 'qr', show: false }));
  ack(await gm.send({ type: 'turn', id: player.view.self! }));
  const id = ack(await gm.send(create)).id!;
  expect(await gm.send(create)).toMatchObject({ reason: 'occupied' });
  expect(gm.view.gmHeroes).toEqual([id]);
  expect(tv.view.gmHeroes).toBeUndefined();
  expect(player.view.gmHeroes).toBeUndefined();
  expect(tv.view.initiative?.order.at(-1)).toBe(id);
  ack(await gm.send({ type: 'turn', id }));
  ack(await gm.send({ type: 'move', id, turn: id, from: create.at, at: { x: 1, y: 0 } }));
  const phone = await connect(app);
  ack(await phone.send(free(code, { hero: id })));
  expect(gm.view.gmHeroes).toEqual([]);
  expect(phone.view.self).toBe(id);
  expect(phone.view.turn).toBe(id);
  expect(phone.view.tokens.at(-1)).toMatchObject({ kind: 'hero', x: 1, y: 0, movement: { speed: 30, spent: 5 } });
  expect(tv.view.invite).toBeUndefined();
});

it('героя с компьютера ГМа лобби ставит без клетки: на свободное место, в идущий бой и при картинке на ТВ', async () => {
  const { app, gm, tv, code } = await setup();
  const create = (name: string) => gm.send({ type: 'addHero', name, color: colors[1]!, speed: 25, reach: 10 });
  ack(await gm.send({ type: 'present', image: picture, caption: '' }));
  const first = ack(await create('Кай')).id!, second = ack(await create('Лия')).id!;
  const [kai, lia] = [first, second].map(id => gm.view.tokens.find(t => t.id === id)!);
  expect(kai).toMatchObject({ kind: 'hero', name: 'Кай', reach: 10, movement: { speed: 25, spent: 0 } });
  expect([kai!.away, lia!.away, kai!.x === lia!.x && kai!.y === lia!.y]).toEqual([undefined, undefined, false]);
  expect(gm.view.gmHeroes).toEqual([first, second]);
  // С клеткой, как на прежнем экране, под картинкой по-прежнему нельзя.
  expect(await gm.send({ type: 'addHero', at: { x: 0, y: 0 }, name: 'Рой', color: colors[1]!, speed: 30 })).toEqual(rejected('paused'));
  ack(await gm.send({ type: 'present', image: null, caption: '' }));
  ack(await gm.send({ type: 'turn', id: first }));
  const late = ack(await create('Опоздавший')).id!;
  expect(tv.view.initiative!.order).toContain(late);
  // Любой игрок берёт такого героя сам.
  const phone = await connect(app);
  expect(await phone.send(free(code))).toMatchObject({ choices: [{ name: 'Кай' }, { name: 'Лия' }, { name: 'Опоздавший' }] });
  ack(await phone.send(free(code, { hero: second })));
  expect(phone.view.self).toBe(second);
});

it('под заставкой ТВ с QR знает только лица тех, кто на связи', async () => {
  const { app, gm, tv, player, code } = await setup();
  ack(await player.send(quick(code, 'Мира', { portrait: picture })));
  ack(await gm.send({ type: 'addHero', name: 'Кай', color: colors[1]!, speed: 30 }));
  const mira = player.view.self!, offset = tv.traffic.length;
  ack(await gm.send({ type: 'qr', show: true }));
  ack(await gm.send({ type: 'curtain', closed: true }));
  expect(tv.view.tokens).toEqual([]);
  expect(tv.view.faces).toMatchObject([{ id: mira, name: 'Мира', color: colors[0] }]);
  expect(Object.keys(tv.view.faces![0]!).sort()).toEqual(['color', 'id', 'name', 'portrait']);
  // Экран, открытый уже под заставкой, получает и рисунок лица.
  const late = await connect(app);
  ack(await late.send({ type: 'login', key: gm.view.displayKey! }));
  expect(late.traffic).toContainEqual({ type: 'image', hash: late.view.faces![0]!.portrait, data: picture });
  expect(JSON.stringify([tv.traffic.slice(offset), late.traffic])).not.toContain('Кай');
  ack(await gm.send({ type: 'qr', show: false }));
  expect(tv.view.faces).toBeUndefined();
  expect(player.view.faces).toBeUndefined();
});
