import { commandFor } from './battle-play.ts';
import { randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { heroNow, type HeroProfile } from '@vtt/shared/table/profile.ts';
import type { Prompt } from '@vtt/shared/table/prompts.ts';
import { colors, defaultGrid, type Command } from '@vtt/shared/table/protocol.ts';
import { battle, copyOf, profile, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, fileFor, framesOf, liveOf, mapClosed } from './table-fixture.ts';

const rejected = (reason: string) => ({ type: 'reject', reason });
const picture = 'data:image/jpeg;base64,/9j/YWJj';
const rope: NonNullable<HeroProfile['inventory']>[number] = { uid: 'rope', baseId: null, magicId: null, custom: { name: 'Верёвка' }, own: { effect: 'Подарок бабушки' }, qty: 1, equipped: false, attuned: false };
const packs = { inventory: [rope], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 10 };
/** Один «Щит» от предмета: удар врага оставляет вопрос. */
const shield = {
  resources: [...profile.resources, { id: 'ward', max: 1, used: 0, reset: 'long' as const, unlimited: false }],
  spells: [...profile.spells, { ...profile.spells[0]!, id: 'shield', level: 1, economy: 'reaction' as const, save: null, resourceId: 'ward', fixedSlot: 1 }],
};

async function fog(gm: Client, mask: string | null) {
  ack(await gm.send({ type: 'fog', context: gm.view.locationId, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!, mask }));
}
const ways: [string, { curtain?: true; fogged?: true }, (gm: Client, closed: boolean) => Promise<unknown>][] = [
  ['занавес', { curtain: true }, async (gm, closed) => ack(await gm.send({ type: 'curtain', closed }))],
  ['картинка', {}, async (gm, closed) => ack(await gm.send({ type: 'present', image: closed ? picture : null, caption: '' }))],
  // Закрыта клетка самого героя. Туман, меняющий исход уже начатого удара, стол не примет: сначала ответ.
  ['туман', { fogged: true }, (gm, closed) => fog(gm, closed ? paintFog(undefined, defaultGrid, { kind: 'brush', radius: 0, points: [{ x: 2, y: 4 }] }, false) : null)],
];

it.each(ways)('%s: у телефона только свой герой и лист, а после прежний ход и прежний вопрос', async (_, why, close) => {
  const game = await battle({ kind: 'wolf', more: { ...packs, ...shield }, foe: { name: 'Седой волк', ac: 11 } });
  const { gm, player, hero, friend, foe, turn, strike } = game;
  const place = gm.view.locationName!;
  const add = async (change: object) => ack(await gm.send({ type: 'effect',
    change: { kind: 'add', targets: [hero], from: foe, what: { condition: 'frightened' }, ...change } } as Command));
  await turn(hero);
  await add({ until: [{ minutes: 1 }] });
  await add({ what: { known: 'bane' }, concentration: true });
  while (!gm.view.prompts) { await turn(foe); ack(await strike()); }
  const before = player.view, hold = token(gm, foe).effects!.find(e => e.concentration === e.uid)!.uid;
  expect(before.tokens.map(t => t.name)).toContain('Седой волк');
  expect(token(player)).toMatchObject({ fearSource: foe });

  const offset = player.traffic.length;
  await close(gm, true);
  // Вопрос герою остаётся: стол его ждёт, а кто бьёт, телефон уже не помнит.
  expect(before.prompts).toMatchObject([{ by: foe }]);
  mapClosed(player, why, before.prompts);
  expect(Object.keys(player.view).sort()).toEqual([...Object.keys(why), 'clock', 'locationId', 'map', 'paused', 'prompts', 'self', 'sheet', 'tokens', 'turn'].sort());
  expect(token(player).effects!.map(e => e.key)).toEqual(['frightened']);
  expect(token(player).fearSource).toBeUndefined();
  expect(player.view.sheet).toEqual(before.sheet);
  expect(player.view.clock).toBe(before.clock);
  const closed = JSON.stringify(player.traffic.slice(offset));
  for (const secret of ['Седой волк', foe, hold, 'bane', 'Ивар', friend, place, picture]) expect(closed, secret).not.toContain(secret);
  expect(player.traffic).toHaveLength(offset + 1);

  await close(gm, false);
  expect(player.view.turn).toBe(foe);
  expect(player.view.prompts![0]!.id).toBe(before.prompts![0]!.id);
  expect(token(player)).toEqual(token({ view: before } as Client, hero));
});

it.each(ways)('%s: лист работает, а всё, что делают на карте, ждёт', async (_, why, close) => {
  const game = await battle({ more: packs }), { gm, player, hero, friend, foe, turn } = game;
  ack(await gm.send({ type: 'inspiration', id: hero, revision: 0, active: true }));
  await turn(hero);
  const open = player.view, me = token(player), initiativeRevision = open.initiative!.revision;
  const bow = commandFor(player, hero, 'bow', { targets: [foe] });
  const flame = commandFor(player, hero, 'sacred-flame', { targets: [foe] });
  await close(gm, true);
  const base = () => ({ id: hero, context: player.view.locationId, revision: player.view.sheet!.revision });

  const saved = JSON.stringify([gm.view.tokens, gm.view.log, gm.view.turn, gm.view.rest]);
  const waits: Command[] = [
    { type: 'move', id: hero, turn: hero, from: { x: me.x, y: me.y }, at: { x: 1, y: 4 }, revision: me.actions!.revision, initiativeRevision },
    bow, flame,
    { type: 'advance', id: hero, revision: initiativeRevision },
    { type: 'action', id: hero, revision: me.actions!.revision, initiativeRevision, change: { kind: 'dash' } },
    { type: 'roll', visibility: 'gm', roll: { kind: 'digital', formula: '1d20', mode: 'normal' } },
    { type: 'health', id: hero, revision: me.healthRevision ?? 0, change: { kind: 'deathSave' } },
    { type: 'rest', id: hero, change: { kind: 'call', what: 'short' } },
  ];
  // В тумане отдых идёт вместе с группой, здесь его держит только бой.
  for (const cmd of waits) expect(await player.send(cmd), cmd.type).toEqual(rejected(cmd.type === 'rest' && why.fogged ? 'access' : 'paused'));
  expect(JSON.stringify([gm.view.tokens, gm.view.log, gm.view.turn, gm.view.rest])).toBe(saved);
  expect(await player.send({ type: 'health', id: friend, revision: 0, change: { kind: 'set', current: 1, max: 1, temp: 0 } })).toEqual(rejected('access'));

  ack(await player.send({ type: 'inventory', id: hero, revision: player.view.sheet!.revision, inventory: [{ ...rope, qty: 2 }], money: { ...packs.money, gp: 4 } }));
  ack(await player.send({ type: 'health', id: hero, revision: me.healthRevision ?? 0, change: { kind: 'set', current: 41, max: 60, temp: 3 } }));
  ack(await player.send({ type: 'slots', id: hero, revision: me.slots!.revision, change: { kind: 'spend', level: 1 } }));
  ack(await player.send({ ...base(), type: 'adjust', change: { kind: 'counter', resource: 'reserve', delta: 1 } }));
  ack(await player.send({ type: 'inspiration', id: hero, revision: 1, active: false }));
  ack(await player.send({ type: 'habit', id: hero, chase: 'ask' }));
  mapClosed(player, why);
  expect(player.view.sheet).toMatchObject({ inventory: [{ ...rope, qty: 2 }], money: { gp: 4 }, resources: [{ id: 'reserve', used: 1 }] });
  // Слова хозяина о вещи видит он один.
  for (const { traffic } of [gm, game.tv, game.guest]) expect(JSON.stringify(traffic)).not.toContain('Подарок бабушки');
  for (const client of [player, gm]) {
    expect(token(client, hero)).toMatchObject({ health: { current: 41, temp: 3 }, slots: { levels: [{ level: 1, current: 3 }] }, chase: 'ask' });
    expect(token(client, hero).inspiration).toBeUndefined();
  }
  expect(gm.view.heroCards![hero]!.money!.gp).toBe(4);
  await close(gm, false);
  expect(player.view).toMatchObject({ turn: hero, initiative: { round: open.initiative!.round } });
});

it.each(ways)('%s: на вопрос отвечают и без карты, даже если телефон открыли заново', async (_, why, close) => {
  const game = await battle({ more: shield, foe: { name: 'Седой волк' } }), { app, login, gm, player, hero, foe, turn, strike } = game;
  while (!gm.view.prompts) { await turn(foe); ack(await strike()); }
  const asked = player.view.prompts!, [prompt] = asked, health = token(gm, hero).health!.current;
  const reply = { type: 'answerPrompt', id: hero, prompt: prompt!.id, choice: 'pass' } as const;
  await close(gm, true);
  const again = await connect(app);
  ack(await again.send({ type: 'login', key: login.key! }));
  mapClosed(again, why, asked);
  expect(await again.send({ ...reply, id: foe, context: again.view.locationId })).toEqual(rejected('access'));
  ack(await again.send({ ...reply, context: again.view.locationId }));
  mapClosed(again, why);
  expect([gm.view.prompts, token(gm, hero).health!.current < health]).toEqual([undefined, true]);
  expect(await again.send({ ...reply, context: again.view.locationId })).toEqual(rejected('stale'));
  expect(JSON.stringify(again.traffic)).not.toContain('Седой волк');
});

it.each(ways)('%s: ответивший видит свои кости и итог, а врага, сложность и тайную проверку нет', async (_, why, close) => {
  const { gm, player, hero, foe, friend, turn, strike, health } = await battle({ more: shield, foe: { name: 'Седой волк' } });
  const hold = async () => {
    if (!token(gm, hero).effects?.some(e => e.concentration === e.uid)) ack(await gm.send({ type: 'effect',
      change: { kind: 'add', targets: [hero], from: hero, what: { known: 'shield-of-faith' }, concentration: true } } as Command));
    ack(await health(hero, { kind: 'damage', amount: 1 }));
  };
  const check = async (secret: boolean) => ack(await gm.send({ type: 'askCheck', ids: [hero], skill: 'perception', dc: 13, secret }));
  const reply = async (suits: (one: Prompt) => boolean, choice = 'roll') => ack(await player.send({ type: 'answerPrompt', id: hero,
    prompt: player.view.prompts!.find(suits)!.id, choice, context: player.view.locationId })).rolled;
  const held = ({ kind }: Prompt) => kind === 'save', open = ({ kind }: Prompt) => kind === 'check';
  ack(await player.send({ type: 'habit', id: hero, dice: 'self' }));
  // На открытой карте всё рассказывает она сама.
  await hold();
  expect(await reply(held)).toBeUndefined();

  await hold();
  const pending = player.view.prompts;
  await check(true);
  expect(player.view.prompts).toEqual(pending);
  await close(gm, true);
  const offset = player.traffic.length;
  const save = await reply(held), row = gm.view.outcome!.results[0]!.after;
  expect(save).toEqual({ save: row!.save, saved: row!.saved });
  expect(save).toMatchObject({ saved: expect.any(Boolean), save: { kind: 'digital', groups: expect.any(Array), total: expect.any(Number) } });
  const saves = player.traffic.slice(offset);
  await close(gm, false);
  await check(false);
  await close(gm, true);
  const asking = player.traffic.length;
  expect(await reply(open)).toEqual({ check: gm.view.outcome!.results[0]!.check });
  expect(player.view.prompts).toBeUndefined();
  mapClosed(player, why);
  const told = [...saves, ...player.traffic.slice(asking)];

  await close(gm, false);
  const focus = token(gm, hero).effects?.find(e => e.uid === e.concentration);
  if (focus) ack(await gm.send({ type: 'effect', change: { kind: 'end', uids: [focus.uid] } }));
  while (!gm.view.prompts) { await turn(foe); ack(await strike()); }
  await close(gm, true);
  const later = player.traffic.length;
  // Удар принят: попал ли, герой чувствует на себе. Чей он и сколько выпало, здесь уже никто не скажет.
  expect(await reply(({ kind }) => kind === 'reaction', 'pass')).toEqual({ hit: true, critical: expect.any(Boolean) });
  const text = JSON.stringify([...told, ...player.traffic.slice(later)]);
  for (const name of ['Седой волк', foe, friend]) expect(text, name).not.toContain(name);
  expect(text).not.toMatch(/"(dc|passed|outcome|why)"/);
});

it('занавес: свой удар своими кубиками виден и без карты, а потерянный ответ приходит ещё раз', async () => {
  for (const ac of [1, 40]) {
    const { gm, player, hero, foe, turn, shoot } = await battle({ foe: { name: 'Седой волк', ac } });
    ack(await player.send({ type: 'habit', id: hero, dice: 'self' }));
    await turn(hero);
    ack(await shoot());
    ack(await gm.send({ type: 'curtain', closed: true }));
    const reply = (thrown: number, more: object = {}) => {
      const [prompt] = player.view.prompts!;
      return { type: 'answerPrompt', id: hero, prompt: prompt!.id, choice: 'roll', roll: { by: 'self', totals: [prompt!.plan!.groups[0]!.flat + thrown], ...more },
        context: player.view.locationId, requestId: randomUUID() } as Command;
    };
    const blow = reply(15, { natural: 15 }), { rolled } = ack(await player.send(blow));
    expect(rolled).toEqual({ attack: expect.objectContaining({ natural: 15 }), hit: ac === 1, critical: false });
    expect(ack(await player.send(blow)).rolled).toEqual(rolled);
    expect(!!player.view.prompts).toBe(ac === 1);
    const hurt = ac === 1 && ack(await player.send(reply(3))).rolled;
    if (hurt) expect(Object.keys(hurt).sort()).toEqual(['damage', 'damageParts']);
    expect(JSON.stringify([rolled, hurt])).not.toContain(foe);
  }
});

it('туман: удар по герою, указка мастера и конец боя на закрытый телефон не приходят', async () => {
  const { gm, player, foe, turn, strike } = await battle({ foe: { name: 'Седой волк' } });
  await turn(foe);
  // Открыт только дальний угол.
  await fog(gm, paintFog(fillFog(defaultGrid, false), defaultGrid, { kind: 'brush', radius: 0, points: [{ x: 9, y: 7 }] }, true));
  const offset = player.traffic.length;
  ack(await strike());
  ack(await gm.send({ type: 'signal', context: gm.view.locationId!, points: [{ x: 9, y: 7 }] }));
  ack(await gm.send({ type: 'turn', id: null, verdict: 'victory' }));
  mapClosed(player, { fogged: true });
  expect(JSON.stringify(player.traffic.slice(offset))).not.toMatch(/"(outcome|signal|ending|initiative|rolls)"/);
});

it('QR на ТВ включают отдельно от входа, а мастер видит приглашение всегда', async () => {
  const { app, gm, tv, player, code } = await battle();
  const invite = gm.view.invite!, qr = async (show: boolean) => ack(await gm.send({ type: 'qr', show }));
  for (const client of [player, tv]) expect(await client.send({ type: 'qr', show: false })).toEqual(rejected('access'));
  // Кампания, где QR ещё не трогали, показывает его по прежнему выключателю.
  expect(tv.view.invite).toBe(invite);
  await qr(false);
  expect([tv.view.invite, gm.view.preview!.invite, gm.view.qr]).toEqual([undefined, undefined, undefined]);
  expect(gm.view.invite).toBe(invite);
  const late = await connect(app);
  ack(await late.send({ type: 'join', code, name: 'Норин', speed: 30, color: colors[2] }));

  ack(await gm.send({ type: 'curtain', closed: true }));
  const blank = { curtain: true, paused: true, tokens: [], map: null, turn: null };
  expect(tv.view).toEqual(blank);
  await qr(true);
  // Рядом с QR лица тех, кто уже за столом, и больше о сцене ничего.
  const { faces, ...rest } = tv.view;
  expect(rest).toEqual({ ...blank, invite });
  expect(faces!.map(face => face.id)).toEqual(gm.view.online);
  expect(gm.view).toMatchObject({ invite, qr: true });
  // Картинка, приготовленная за занавесом, себя не выдаёт.
  const frames = tv.traffic.length;
  ack(await gm.send({ type: 'present', image: picture, caption: '' }));
  expect(tv.traffic).toHaveLength(frames);
  ack(await gm.send({ type: 'curtain', closed: false }));
  expect(tv.view.presentation).toBeDefined();
  expect([tv.view.invite, gm.view.preview!.invite]).toEqual([undefined, undefined]);
  expect(gm.view).toMatchObject({ invite, qr: true });
  for (const { traffic } of [player, late]) expect(JSON.stringify(traffic)).not.toMatch(/"invite"|"qr"/);
});

it('под картинкой мастер закрывает место, даёт золото и убирает QR, а карту не трогает', async () => {
  const { gm, player, hero, friend, guest } = await battle({ more: packs });
  ack(await gm.send({ type: 'present', image: picture, caption: '' }));
  const { x, y } = token(gm, hero);
  expect(await gm.send({ type: 'move', id: hero, turn: null, relocate: true, from: { x, y }, at: { x: 1, y: 1 } })).toEqual(rejected('paused'));
  expect(await gm.send({ type: 'add', name: 'Волк', color: colors[3], at: { x: 0, y: 0 }, hidden: false, speed: 30, hp: 1, ac: null, note: '' })).toEqual(rejected('paused'));
  ack(await gm.send({ type: 'qr', show: false }));
  expect(gm.view.qr).toBeUndefined();
  const gold = { type: 'reward', id: hero, revision: gm.view.heroCards![hero]!.revision!, xp: 0, gp: 3 } as const;
  expect(await player.send(gold)).toEqual(rejected('access'));
  ack(await gm.send(gold));
  expect(player.view.sheet!.money!.gp).toBe(packs.money.gp + 3);
  ack(await gm.send({ type: 'revoke', id: friend }));
  expect(guest.traffic.at(-1)).toEqual(rejected('login'));
});

it('героя забирают домой посреди боя и под занавесом, и за столом ничего не меняется', async () => {
  const path = database(), game = await battle({ path, sheet: false }), { app, gm, tv, guest, code, friend, foe, turn, hero } = game;
  const phone = await connect(app), stranger = await connect(app);
  const claim = { ...profile, ...packs, characterId: 'norin', name: 'Норин', transferId: 'evening-1' };
  const entered = ack(await phone.send({ type: 'join', code, name: claim.name, speed: 30, color: colors[2], profile: claim, source: copyOf(claim, 'Сова') }));
  const id = phone.view.self!;
  await turn(id);
  ack(await phone.send({ type: 'slots', id, revision: 0, change: { kind: 'spend', level: 1 } }));
  const scare = (from: string, condition: string, more: object = {}) => gm.send({ type: 'effect',
    change: { kind: 'add', targets: [id], from, what: { condition }, until: [{ minutes: 10 }], ...more } } as Command).then(ack);
  await scare(foe, 'frightened');
  await scare(foe, 'restrained', { hidden: true });
  const db = new DatabaseSync(path, { readOnly: true });
  const entries = () => db.prepare('SELECT count(*) AS n FROM journal').get()!.n;
  const written = entries(), counts = [gm, tv, guest].map(framesOf);

  const home = await liveOf(game, id);
  expect(heroNow.safeParse(home).success).toBe(true);
  expect(home).toMatchObject({ characterId: 'norin', hp: { current: 60, max: 60 }, inventory: [rope], money: { gp: 5 } });
  expect(home!.slotsUsed[0]).toBe(1);
  // Имя врага на карте герой читает, а скрытое мастером остаётся у мастера.
  expect(home!.effects!.map(e => [e.key, e.from])).toEqual([['frightened', token(gm, foe).name]]);
  expect(home!.conditions).toEqual([]);
  expect([entries(), ...[tv, guest].map(c => c.traffic.length)]).toEqual([written, counts[1], counts[2]]);
  expect(gm.view.heroCards![id]!.home).toBe(true);

  ack(await phone.send({ type: 'advance', id, revision: phone.view.initiative!.revision }));
  ack(await gm.send({ type: 'curtain', closed: true }));
  expect(await liveOf(game, id)).toMatchObject({ slotsUsed: home!.slotsUsed });
  ack(await gm.send({ type: 'curtain', closed: false }));
  // Врага накрыл туман: имени на карте больше нет, нет и в файле.
  const { x, y } = token(gm, foe);
  await fog(gm, paintFog(fillFog(defaultGrid, true), defaultGrid, { kind: 'brush', radius: 0, points: [{ x, y }] }, false));
  expect(phone.view.tokens.some(t => t.id === foe)).toBe(false);
  expect((await liveOf(game, id))!.effects!.map(e => [e.key, e.from])).toEqual([['frightened', undefined]]);

  // Файл мастера отдают только ему, а записей игрока в нём нет: их игрок сохраняет сам.
  for (const key of [entered.key!, gm.view.displayKey!, 'wrong']) expect((await fileFor(game, id, key)).statusCode).toBe(401);
  for (const { traffic } of [guest, tv, stranger]) expect(JSON.stringify(traffic)).not.toContain('"home"');
  const put = await app.inject({ method: 'PUT', url: '/api/table/hero/texts', payload: { set: { notes: { text: 'тайный дневник', n: 0 } } },
    headers: { authorization: 'Bearer ' + entered.key, 'x-hero-root': phone.view.sheet!.root + ' ' + phone.view.sheet!.epoch } });
  expect(put.statusCode).toBe(200);
  const file = await fileFor(game, id);
  expect(file.json()).toMatchObject({ kind: 'dnd-hero', version: 1, from: 'gm', character: { id: 'norin', inventory: [rope], portrait: null } });
  expect(file.body).not.toContain('тайный');
  // Героя без листа в файл не сохранить.
  for (const guest of [friend, hero]) expect(await liveOf(game, guest)).toBeUndefined();
  expect(gm.view.heroCards![hero]?.home).toBeUndefined();
  db.close();
});

it.each(ways)('%s: файл домой не называет врага, поставленного за закрытой картой', async (way, why, close) => {
  const game = await battle({ sheet: false }), { app, gm, code, friend } = game, phone = await connect(app);
  const claim = { ...profile, ...packs, characterId: 'norin', name: 'Норин', transferId: 'evening-1' };
  ack(await phone.send({ type: 'join', code, name: 'Норин', speed: 30, color: colors[2], profile: claim, source: copyOf(claim, 'Сова') }));
  const id = phone.view.self!, at = { x: 5, y: 5 };
  ack(await gm.send({ type: 'curtain', closed: true }));
  const dragon = ack(await gm.send({ type: 'add', name: 'Тайный дракон', color: colors[3], at, hidden: false, speed: 30, hp: 100, ac: 18, note: '' })).id!;
  for (const [from, condition] of [[dragon, 'frightened'], [friend, 'charmed']]) ack(await gm.send({ type: 'effect',
    change: { kind: 'add', targets: [id], from, what: { condition }, until: [{ minutes: 1 }] } } as Command));
  // Туман лежит на герое, а клетка дракона открыта.
  const shut = () => why.fogged ? fog(gm, paintFog(fillFog(defaultGrid, false), defaultGrid, { kind: 'brush', radius: 0, points: [at] }, true)) : close(gm, true);
  await shut();
  if (way !== 'занавес') ack(await gm.send({ type: 'curtain', closed: false }));
  mapClosed(phone, why);

  const take = async () => (await liveOf(game, id))!.effects!.map(e => [e.key, e.from]);
  const nameless = [['frightened', undefined], ['charmed', 'Ивар']];
  expect(await take()).toEqual(nameless);
  for (const secret of ['Тайный дракон', dragon]) expect(JSON.stringify(phone.traffic)).not.toContain(secret);

  await close(gm, false);
  expect(await take()).toEqual([['frightened', 'Тайный дракон'], ['charmed', 'Ивар']]);
});
