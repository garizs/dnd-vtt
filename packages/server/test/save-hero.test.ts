import { createHash, randomInt, randomUUID } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import type { SavePreview, SavesInfo } from '@vtt/shared/table/saves.ts';
import { masterView } from '../src/battle-flags.ts';
import { currentScene, type Campaign } from '../src/locations.ts';
import { GamePoints } from '../src/points.ts';
import { battle, fromFile, profile, token } from './battle-fixture.ts';
import { ack, connect, database, edit, lastSave, savesOf, gather, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
vi.setConfig({ testTimeout: 60_000 });
const random = randomInt as unknown as Mock<() => number>;
afterEach(() => { random.mockReset(); vi.restoreAllMocks(); });

const thing = (uid: string, name: string): NonNullable<HeroProfile['inventory']>[number] =>
  ({ uid, baseId: null, magicId: null, custom: { name }, qty: 1, equipped: false, attuned: false });
const shield = { ...profile.spells[0]!, id: 'shield', classId: 'wizard', level: 1, economy: 'reaction' as const, save: null };
const packs = { inventory: [thing('rope', 'Верёвка')], money: { cp: 0, sp: 0, ep: 0, gp: 50, pp: 0 }, xp: 10, spells: [...profile.spells, shield] };
/** После точки: купленный меч и забытое заклинание. */
const later = { ...profile, ...packs, inventory: [...packs.inventory, thing('sword', 'Меч')], money: { ...packs.money, gp: 5 }, spells: profile.spells };

async function table(path = database()) {
  const game = await battle({ path, nickname: 'Сова', more: packs }), { gm, player, hero, health } = game, call = savesOf(game);
  return {
    ...game, path, call, save: () => lastSave(path),
    async keep() {
      const answer = await call({ kind: 'save', name: 'Точка' });
      expect(answer.statusCode, answer.body).toBe(200);
      return (answer.json().info as SavesInfo).rows.find(r => r.kind === 'own')!.id;
    },
    async back(id: string, who = hero) {
      const answer = await call({ kind: 'hero', id, hero: who });
      return answer.statusCode === 200 ? undefined : answer.json().message as string;
    },
    spend: async () => ack(await player.send({ type: 'slots', id: hero, revision: token(player).slots!.revision, change: { kind: 'spend', level: 1 } })),
    set: async (current: number) => ack(await health(hero, { kind: 'set', current, max: 60, temp: 0 })),
    shop: async () => ack(await player.send(fromFile(hero, { ...later, hp: { ...token(player).health!, max: 60 } as HeroProfile['hp'],
      slots: { ...later.slots, used: later.slots.used.with(0, 4 - token(player).slots!.levels[0]!.current) } }))),
    last: () => gm.view.log!.at(-1)!,
  };
}
const figure = (campaign: Campaign, id: string) => currentScene(campaign).tokens.find(t => t.id === id)!;
const others = (campaign: Campaign, id: string) => campaign.scenes.map(s => s.tokens.filter(t => t.id !== id));

it('в бою вещи, деньги и заклинания из сохранения, а хиты, ячейки и все остальные нынешние', async () => {
  const game = await table(), { gm, player, hero, friend, turn, call, app, login } = game, point = await game.keep();
  await game.shop();
  await turn(hero);
  await game.spend();
  await game.set(12);
  const now = game.save(), n = player.view.sheet!.n!;
  expect(await game.back(point)).toBeUndefined();
  const next = game.save(), { profile: sheet } = next.sheets![hero]!;
  expect(sheet).toMatchObject({ inventory: packs.inventory, money: packs.money });
  expect(sheet.spells.map(s => s.id)).toEqual(['sacred-flame', 'shield']);
  expect(figure(next, hero)).toMatchObject({ health: { current: 12, max: 60 }, slots: { levels: [{ level: 1, max: 4, current: 3 }] } });
  expect(others(next, hero)).toEqual(others(now, hero));
  const { turn: whose, initiative } = currentScene(next), before = currentScene(now);
  expect([whose, initiative]).toEqual([before.turn, before.initiative]);
  expect([next.owners, Object.keys(next.sheets!)]).toEqual([now.owners, [hero]]);

  // Телефон берёт лист со стола под новым номером и с прежним ключом.
  expect(player.view.sheet!.n).toBeGreaterThan(n);
  expect(player.view.sheet!.inventory).toEqual(packs.inventory);
  const phone = await connect(app);
  ack(await phone.send({ type: 'login', key: login.key! }));
  expect([phone.view.self, phone.view.sheet!.inventory]).toEqual([hero, packs.inventory]);

  expect(game.last()).toMatchObject({ kind: 'party', cause: 'heroBack', title: 'Возврат героя', name: 'Лия', actor: hero, by: 'gm', round: 1,
    notes: [expect.stringMatching(/^Лия: лист от \d\d:\d\d$/)] });
  expect(game.last().locked).toBeUndefined();
  const steps = await app.inject({ url: '/api/table/saves/steps?game=home', headers: { authorization: 'Bearer ' + game.key } });
  expect(steps.json()[0]).toMatchObject({ title: 'Возврат героя' });

  // Отмена: снова меч, пять монет и ни одного лишнего изменения.
  ack(await gm.send({ type: 'undo', id: game.last().id }));
  const undone = game.save();
  expect(undone.sheets![hero]!.profile).toMatchObject({ inventory: later.inventory, money: later.money, spells: later.spells });
  expect(figure(undone, hero)).toMatchObject({ health: figure(now, hero).health, slots: { levels: [{ current: 3 }] } });
  expect(others(undone, hero)).toEqual(others(now, hero));
  expect([game.last().title, game.last().kept, token(gm, friend).name]).toEqual(['Отмена · Возврат героя', undefined, 'Ивар']);
  expect((await call()).statusCode).toBe(200);
});

it('вне боя хиты, ячейки, эффект на десять раундов и место из сохранения, занятая клетка остаётся чужой', async () => {
  const game = await table(), { gm, hero, foe, put } = game;
  await game.spend();
  await game.set(30);
  ack(await gm.send({ type: 'effect', change: { kind: 'add', targets: [hero], what: { condition: 'poisoned' }, until: [{ minutes: 1 }] } }));
  const point = await game.keep(), old = game.save();
  ack(await gm.send({ type: 'time', minutes: 10 }));
  await game.set(60);
  await game.shop();
  await put(hero, 6, 6);
  const now = game.save();
  expect(masterView(currentScene(now),hero) ?? []).toEqual([]);
  expect(now.clock! - (old.clock ?? 0)).toBe(100);
  expect(await game.back(point)).toBeUndefined();
  const after = figure(game.save(), hero);
  expect(after).toMatchObject({ x: 2, y: 4, health: { current: 30, max: 60 }, slots: { levels: [{ current: 3 }] } });
  expect(masterView(currentScene(game.save()),hero)).toMatchObject([{ conditions:['poisoned'], until:[{rounds:10}] }]);
  expect(currentScene(game.save()).engine!.active[0]!.expiry).toEqual(currentScene(old).engine!.active[0]!.expiry);
  expect(others(game.save(), hero)).toEqual(others(now, hero));
  // Героев за столом несколько: строка говорит, чей это возврат.
  const steps = async () => (await game.app.inject({ url: '/api/table/saves/steps?game=home', headers: { authorization: 'Bearer ' + game.key } })).json();
  expect((await steps())[0].title).toBe('Возврат героя: Лия');

  ack(await gm.send({ type: 'undo', id: game.last().id }));
  expect(figure(game.save(), hero)).toMatchObject({ x: 6, y: 6, health: { current: 60 } });
  expect(masterView(currentScene(game.save()),hero) ?? []).toEqual([]);
  await put(foe, 2, 4);
  expect(await game.back(point)).toBeUndefined();
  expect(figure(game.save(), hero)).toMatchObject({ x: 6, y: 6, health: { current: 30 } });

  // Сбор инициативы уже бой: и для героя, и для слов в окне.
  await game.set(44);
  await gather(gm);
  const preview = await game.app.inject({ url: '/api/table/saves/preview?game=home&id=' + point, headers: { authorization: 'Bearer ' + game.key } });
  expect(preview.json()).toMatchObject({ fight: true });
  expect(await game.back(point)).toBeUndefined();
  expect(figure(game.save(), hero).health!.current).toBe(44);
});

it('дневник остаётся последним, а возврат к отдельному действию работает так же', async () => {
  const game = await table(), { app, player, login, path } = game;
  const write = (text: string, n: number) => app.inject({ method: 'PUT', url: '/api/table/hero/texts', payload: { set: { notes: { text, n } } },
    headers: { authorization: 'Bearer ' + login.key!, 'x-hero-root': player.view.sheet!.root + ' ' + player.view.sheet!.epoch } });
  const texts = () => {
    const db = new DatabaseSync(path, { readOnly: true }), rows = db.prepare('SELECT * FROM texts').all();
    db.close();
    return JSON.stringify(rows);
  };
  expect((await write('Вошли в склеп', 0)).statusCode).toBe(200);
  await game.spend();
  const steps = await app.inject({ url: '/api/table/saves/steps?game=home', headers: { authorization: 'Bearer ' + game.key } });
  const { id } = steps.json()[0] as { id: string };
  await game.shop();
  // Герой из файла начал дневник заново.
  const added = await write('Нашли меч', 2);
  expect(added.statusCode, added.body).toBe(200);
  const before = texts();
  expect(id).toMatch(/^s:/);
  expect(await game.back(id)).toBeUndefined();
  expect(player.view.sheet!.inventory).toEqual(packs.inventory);
  expect(texts()).toBe(before);
  expect(before).toContain('Нашли меч');
});

it('герой под другим номером фигуры найден по листу, а картинка и книги доложены из сохранения', async () => {
  const path = database(), first = await table(path), { hero } = first, former = randomUUID();
  await first.app.close();
  // Прежде у него был другой номер, портрет и книги, которых в базе уже нет.
  const portrait = 'data:image/jpeg;base64,/9j/2Q==', books = '["Призрак"]', hash = (text: string) => createHash('sha256').update(text).digest('hex');
  const other = (campaign: Campaign, from: string, to: string) => Object.assign(campaign, JSON.parse(JSON.stringify(campaign).replaceAll(from, to)));
  edit(path, (campaign, db) => {
    for (const text of [portrait, books]) db.prepare('INSERT INTO images VALUES (?, ?)').run(hash(text), text);
    other(campaign, hero, former);
    delete campaign.sheets![hero];
    for (const s of campaign.scenes) for (const t of s.tokens) if (t.id === former) t.portrait = hash(portrait);
    campaign.sheets![former]!.saved!.books = hash(books);
  });
  const old = await setup(path), kept = await savesOf(old)({ kind: 'save', name: 'Точка' });
  const point = (kept.json().info as SavesInfo).rows.find(r => r.kind === 'own')!.id;
  await old.app.close();
  edit(path, (campaign, db) => {
    other(campaign, former, hero);
    delete campaign.sheets![former];
    for (const s of campaign.scenes) for (const t of s.tokens) if (t.id === hero) t.portrait = null;
    delete campaign.sheets![hero]!.saved!.books;
    db.prepare('DELETE FROM images').run();
  });
  const next = await setup(path), call = savesOf(next);
  const seen: SavePreview = (await next.app.inject({ url: '/api/table/saves/preview?game=home&id=' + point, headers: { authorization: 'Bearer ' + next.key } })).json();
  expect(seen.heroes.find(h => h.id === former)).toMatchObject({ now: { id: hero } });
  const answer = await call({ kind: 'hero', id: point, hero });
  expect(answer.statusCode, answer.body).toBe(200);
  const campaign = lastSave(path);
  expect(figure(campaign, hero).portrait).toBe(hash(portrait));
  expect(campaign.sheets![hero]!.saved!.books).toBe(hash(books));
  expect(campaign.sheets).not.toHaveProperty(former);
  const db = new DatabaseSync(path, { readOnly: true });
  expect(db.prepare('SELECT hash FROM images').all().map(r => r.hash)).toEqual(expect.arrayContaining([hash(portrait), hash(books)]));
  db.close();
});

it('без листа, без героя в сохранении, посреди «Щита» и во время возврата: отказ словами, и ничего не изменилось', async () => {
  const game = await table(), { gm, hero, friend, foe, turn, strike } = game, point = await game.keep();
  const same = async (id: string, who: string, message: string) => {
    const before = game.save();
    expect(await game.back(id, who)).toBe(message);
    expect(game.save()).toEqual(before);
  };
  await same(point, friend, 'У этого героя нет листа, вернуть его отдельно нельзя');
  for (const stranger of [foe, randomUUID()]) await same(point, stranger, 'Этого героя сейчас нет в игре. Отдельно возвращают только того, кто за столом');
  await same('f'.repeat(64), hero, 'Этого сохранения уже нет');
  await turn(foe);
  random.mockReturnValueOnce(10);
  ack(await strike());
  expect(gm.view.prompts).toMatchObject([{ to: hero }]);
  await same(point, hero, 'Лия сейчас в незаконченном действии. Дождитесь ответа');
  ack(await game.answer('pass'));

  // Возврат всей игры начался, пока сохранение читалось с диска, и ещё идёт.
  const { read } = GamePoints.prototype;
  let go = () => {};
  const going = new Promise<void>(resolve => { go = resolve; });
  let whole: Promise<unknown> | undefined;
  vi.spyOn(GamePoints.prototype, 'read').mockImplementationOnce(async function (this: GamePoints, id) {
    const state = await read.call(this, id);
    whole = Promise.resolve(game.call({ kind: 'return', id: point }));
    await vi.waitFor(() => expect(gm.view.saved?.returning).toBeTruthy());
    return state;
  }).mockImplementationOnce(async function (this: GamePoints, id) {
    await going;
    return read.call(this, id);
  });
  expect(await game.back(point)).toBe('Дождитесь конца возврата');
  go();
  await whole;

  const empty = await table(), { path } = empty;
  await empty.app.close();
  const sheets = lastSave(path).sheets!;
  edit(path, campaign => { delete campaign.sheets; });
  const old = await setup(path), early = ((await savesOf(old)({ kind: 'save' })).json().info as SavesInfo).rows.find(r => r.kind === 'own')!.id;
  await old.app.close();
  edit(path, campaign => { campaign.sheets = sheets; });
  const refused = await savesOf(await setup(path))({ kind: 'hero', id: early, hero: empty.hero });
  expect([refused.statusCode, refused.json()]).toEqual([409, { message: 'Лия: в этом сохранении листа этого героя ещё нет' }]);
});
