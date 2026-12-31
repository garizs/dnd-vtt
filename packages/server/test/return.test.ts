import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, expect, it, vi } from 'vitest';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, type Command, type View } from '@vtt/shared/table/protocol.ts';
import type { SavePreview, SaveRow, SavesInfo } from '@vtt/shared/table/saves.ts';
import { GamePoints } from '../src/points.ts';
import { battle, copyOf as sheetOf, profile, token, type Client } from './battle-fixture.ts';
import { play } from './battle-play.ts';
import { answer, bare, dice, lev, random, refused, table, third, torin } from './return-fixture.ts';
import { ack, connect, database, edit, lastSave, savesOf, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
vi.setConfig({ testTimeout: 60_000 });
afterEach(() => { random.mockReset(); vi.restoreAllMocks(); });

type Opened = Pick<Awaited<ReturnType<typeof setup>>, 'app' | 'gm' | 'key'>;
/** Окно «Сохранения» этого стола. */
function saves(opened: Opened) {
  const call = savesOf(opened), list = async () => (await call()).json() as SavesInfo;
  const back = (id: string) => call({ kind: 'return', id });
  return {
    back,
    async keep(name = 'Точка') {
      const answer = await call({ kind: 'save', name });
      expect(answer.statusCode, answer.body).toBe(200);
      return (answer.json().info as SavesInfo).rows.find(r => r.kind === 'own' && r.name === name)!.id;
    },
    async go(id: string) {
      const answer = await back(id);
      expect(answer.statusCode, answer.body).toBe(200);
      return answer.json().info as SavesInfo;
    },
    /** «Перед возвратом», самое новое. */
    before: async () => (await list()).rows.find(r => r.kind === 'return')!.id,
    /** «Последние действия», новые сверху. */
    titles: async () => ((await opened.app.inject({ url: '/api/table/saves/steps?game=home', headers: { authorization: 'Bearer ' + opened.key } })).json() as SaveRow[]).map(row => row.title),
    preview: async (id: string) => (await opened.app.inject({ url: '/api/table/saves/preview?game=home&id=' + id, headers: { authorization: 'Bearer ' + opened.key } })),
  };
}
const log = (gm: Client) => gm.view.log!;
const undo = (gm: Client, id: string) => gm.send({ type: 'undo', id });
const hp = (gm: Client, id: string) => token(gm, id).health!.current;
const actions = (path: string) => {
  const db = new DatabaseSync(path, { readOnly: true }), rows = db.prepare('SELECT id, action FROM journal ORDER BY id').all();
  db.close();
  return rows.map(r => String(r.action));
};
const lastStep = (path: string) => 's:' + actions(path).length;
/** Возврат останавливается перед копией нынешней игры, пока не разрешат. */
function gate() {
  const { mark } = GamePoints.prototype;
  let open = () => {}, reached = () => {};
  const waits = new Promise<void>(resolve => { open = resolve; }), there = new Promise<void>(resolve => { reached = resolve; });
  vi.spyOn(GamePoints.prototype, 'mark').mockImplementation(async function (this: GamePoints, ...args) {
    reached();
    await waits;
    return mark.apply(this, args);
  });
  return { open, there };
}

const packs = { inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 10 } satisfies Partial<HeroProfile>;

it('раунд 3, раунд 7, вернуться и «Перед возвратом»: оба раза состояние той точки', async () => {
  const game = await table(), { gm, tv, foe, yard, cellar, path } = game, { keep, go, before, preview } = saves(game);
  await third(game);
  await game.show(cellar);
  ack(await gm.send({ type: 'rest', change: { kind: 'call', what: 'long' }, context: cellar }));
  const point = await keep(), early = game.save();
  await game.show(yard);
  ack(await answer(gm, gm.view.prompts![0]!.id));
  ack(await answer(gm, gm.view.prompts![0]!.id, 'roll'));
  await game.round(7);
  await game.damage(foe, 2);
  ack(await gm.send({ type: 'createScene', name: 'Чердак', music: null }));
  const late = game.save();

  const seen: SavePreview = (await preview(point)).json();
  expect(seen).toMatchObject({ row: { id: point, name: 'Точка' }, now: { round: 7 }, fight: true, scenes: ['Чердак'], missing: [] });
  expect(seen.heroes.map(h => [h.name, h.then?.hp?.current, h.now?.hp?.current, h.stays])).toEqual([['Мира', 40, hp(gm, game.a.id), undefined], ['Лев', 60, 60, undefined]]);
  expect(game.save()).toEqual(late);

  const from = [game.a.client, tv].map(client => client.traffic.length);
  await go(point);
  expect(bare(game.save())).toEqual(bare(early));
  expect(gm.view).toMatchObject({ activeId: cellar, saved: { n: expect.any(Number) } });
  expect(gm.view.saved).not.toHaveProperty('returning');
  expect(gm.view).not.toHaveProperty('curtain');
  // Телефон и ТВ видели заставку и снова карту.
  [game.a.client, tv].forEach((client, i) => {
    const shown = client.traffic.slice(from[i]).flatMap(m => m.type === 'view' ? [!!m.view.curtain] : []);
    expect(shown).toContain(true);
    expect(shown.at(-1)).toBe(false);
    expect(JSON.stringify(client.traffic.slice(from[i]))).not.toContain('renamed');
  });
  const entry = log(gm).at(-1)!;
  expect(entry).toMatchObject({ kind: 'scene', cause: 'return', title: expect.stringMatching(/^Возврат · \d\d:\d\d$/), locked: 'Передумали — вернитесь на «Перед возвратом»', back: expect.any(Number) });
  expect(entry).not.toHaveProperty('renamed');

  const again = await go(await before());
  expect(again.rows[0]).toMatchObject({ kind: 'return', about: { scene: 'Подвал' } });
  expect(bare(game.save())).toEqual(bare(late));
  expect(game.save().scenes.find(s => s.id === yard)!.initiative!.round).toBe(7);
  expect(actions(path).slice(-4)).toEqual(['returning', 'return', 'returning', 'return']);
});

it('удар, отменённый после точки, снова действует и отменяется вместе со своим вопросом', async () => {
  const game = await table(), { gm, a, b, foe } = game, { keep, go, before } = saves(game);
  await game.turn(foe);
  await game.effect([b.id], { known: 'bless' }, { from: a.id, concentration: true });
  dice(15, 3);
  await game.strike();
  ack(await answer(gm, gm.view.prompts![0]!.id));
  const [asked] = gm.view.prompts!;
  expect(asked).toMatchObject({ kind: 'save', ability: 'con', to: a.id });
  expect(hp(gm, a.id)).toEqual(40);
  const waiting = await keep();
  dice(17);
  ack(await answer(gm, asked!.id, 'roll'));
  const hurt = hp(gm, a.id), strike = log(gm).findLast(e => e.outcome)!;
  expect(hurt).toBe(35);
  const point = await keep();
  ack(await undo(gm, strike.id));
  expect([hp(gm, a.id), gm.view.prompts]).toEqual([40, undefined]);

  await go(point);
  expect(hp(gm, a.id)).toBe(hurt);
  expect(log(gm).at(-1)!.title).toMatch(/^Возврат · \d\d:\d\d, раунд 1$/);
  expect(gm.view.prompts).toBeUndefined();
  // Отмена осталась позади и ничего не зачёркивает.
  expect(log(gm).find(e => e.id === strike.id)).not.toHaveProperty('undone');
  const behind = log(gm).find(e => e.undoes === strike.id)!;
  expect(behind).toMatchObject({ past: true, locked: 'Это было до возврата' });
  expect(await undo(gm, behind.id)).toMatchObject(refused('stale'));

  // Ctrl+Z не идёт дальше возврата, а новое действие отменяет.
  expect([gm.view.undo, gm.view.combatUndo]).toEqual([undefined, undefined]);
  await game.damage(foe, 1);
  expect(gm.view.undo).toMatchObject({ healthTarget: foe });
  ack(await undo(gm, gm.view.undo!.id));

  // Второй возврат даёт вопросу третий номер: отмена находит его и теперь.
  const first = await before();
  await go(point);
  const entries = log(gm).filter(e => e.cause === 'return');
  expect(entries.map(e => e.past)).toEqual([true, undefined]);
  ack(await undo(gm, strike.id));
  expect([hp(gm, a.id), gm.view.prompts]).toEqual([40, undefined]);

  // Точка, которая сама лежит до обоих возвратов, но уже с отменой.
  await go(first);
  expect(hp(gm, a.id)).toBe(40);
  expect(log(gm).filter(e => e.cause === 'return').map(e => e.past)).toEqual([true, true, undefined]);
  expect(log(gm).find(e => e.id === behind.id)).not.toHaveProperty('past');
  expect(log(gm).find(e => e.id === strike.id)).toMatchObject({ undone: true });

  // Вопрос входит в то же действие. После отката к нему повторное применение
  // не переснимает первоначальную цену и не бросает заново урон скимитара.
  await go(waiting);
  const [again] = gm.view.prompts!;
  expect(again).toMatchObject({ kind: 'save', ability: 'con', to: a.id });
  expect(again!.id).not.toBe(asked!.id);
  expect(hp(gm, a.id)).toBe(40);
  expect(await answer(gm, asked!.id, 'roll')).toMatchObject(refused('stale'));
  dice(17);
  ack(await answer(gm, again!.id, 'roll'));
  expect(hp(gm, a.id)).toBe(hurt);
  ack(await undo(gm, gm.view.combatUndo!));
  expect([hp(gm, a.id), gm.view.prompts]).toEqual([40, undefined]);
});

it('точка после другого возврата: линия идёт через него', async () => {
  const game = await table(), { gm, foe } = game, { keep, go } = saves(game), full = hp(gm, foe);
  const start = await keep('Начало');
  await game.damage(foe, 1);
  await go(start);
  await game.damage(foe, 2);
  const second = log(gm).at(-1)!, middle = await keep('Середина');
  await game.damage(foe, 3);
  await go(middle);
  expect(hp(gm, foe)).toBe(full - 2);
  expect(log(gm).filter(e => ['health', 'return'].includes(e.cause)).map(e => [e.cause, e.amount, e.past])).toEqual([
    ['health', 1, true], ['return', undefined, undefined], ['health', 2, undefined], ['health', 3, true], ['return', undefined, undefined]]);
  ack(await undo(gm, second.id));
  expect(hp(gm, foe)).toBe(full);
});

it('начатый удар после возврата заканчивается своим числом и снимается целиком', async () => {
  const game = await table(), { gm, a, foe } = game, { keep, go } = saves(game);
  await game.turn(foe);
  dice(12);
  await game.strike();
  const point = await keep(), { id } = game.save().scenes[0]!.waiting!;
  ack(await answer(gm, gm.view.prompts![0]!.id));
  expect(log(gm).at(-1)!.id).toBe(id);
  await go(point);
  const open = game.save().scenes[0]!.waiting!;
  expect([open.id === id, hp(gm, a.id)]).toEqual([false, 40]);
  ack(await undo(gm, open.id));
  expect([game.save().scenes[0]!.waiting, gm.view.prompts, token(gm, foe).actions?.action ?? null]).toEqual([undefined, undefined, null]);
  await go(point);
  ack(await answer(gm, gm.view.prompts![0]!.id));
  const ids = log(gm).map(e => e.id);
  expect(new Set(ids).size).toBe(ids.length);
});

it('команда, набранная до возврата, устарела, а уже выполненная не выполняется второй раз', async () => {
  const game = await table(), { a, foe } = game, { keep, go } = saves(game), { client } = a;
  await game.turn(foe);
  const point = await keep(), spend = (): Command => ({ type: 'slots', id: a.id, revision: token(client).slots!.revision, change: { kind: 'spend', level: 1 } });
  const done = { ...spend(), requestId: randomUUID() }, answered = ack(await client.send(done)), late = spend();
  await go(point);
  const saved = game.save(), left = () => token(client).slots!.levels[0]!.current;
  expect(left()).toBe(2);
  expect(await client.send(late)).toMatchObject(refused('stale'));
  expect(ack(await client.send(done))).toEqual(answered);
  expect([left(), game.save()]).toEqual([2, saved]);
  ack(await client.send(spend()));
  expect(left()).toBe(1);
});

it('вошедший позже остаётся за столом вне карты, «Снова с нами» ставит его на неё', async () => {
  const game = await table(), { gm } = game, { keep, go, preview } = saves(game), point = await keep();
  const late = await game.join('Торин', torin), from = late.client.traffic.length;
  expect(((await preview(point)).json() as SavePreview).heroes.at(-1)).toEqual({ id: late.id, name: 'Торин', now: expect.anything(), stays: true });
  await go(point);
  expect(late.client.traffic.slice(from).filter(m => m.type === 'reject')).toEqual([]);
  expect([token(late.client, late.id).away, late.client.view.sheet?.revision]).toEqual([true, expect.any(Number)]);
  ack(await gm.send({ type: 'aside', id: late.id, on: false }));
  expect(token(gm, late.id).away).toBeFalsy();
});

it('герой вошёл заново под другим номером: телефон сразу у фигуры из сохранения', async () => {
  const game = await table(), { gm, b } = game, { keep, go, preview } = saves(game), point = await keep();
  ack(await gm.send({ type: 'remove', id: b.id }));
  const again = await game.join('Лев', lev);
  expect(again.id).not.toBe(b.id);
  expect(((await preview(point)).json() as SavePreview).heroes.map(h => [h.id, !!h.then, !!h.now, h.stays])).toEqual([[game.a.id, true, true, undefined], [b.id, true, true, undefined]]);
  await go(point);
  expect([again.client.view.self, token(again.client, b.id).name]).toEqual([b.id, 'Лев']);
  expect(gm.view.tokens.filter(t => t.name === 'Лев').map(t => t.id)).toEqual([b.id]);
});

it('больше восьми героев вместе: отказ, нынешняя игра цела', async () => {
  const game = await table(), { gm } = game, { keep, back } = saves(game), point = await keep();
  ack(await gm.send({ type: 'remove', id: game.a.id }));
  ack(await gm.send({ type: 'remove', id: game.b.id }));
  for (let n = 0; n < 7; n++) await game.join('Гость ' + n, { ...torin, characterId: 'guest' + n, name: 'Гость ' + n });
  const now = game.save(), answer = await back(point);
  expect([answer.statusCode, answer.json()]).toEqual([409, { message: 'В той точке и сейчас вместе больше восьми героев. Уберите лишнего и повторите' }]);
  expect(game.save()).toEqual(now);
});

it('заведомый отказ: заставки нет ни на ТВ, ни на телефоне, в журнал ничего не пишется', async () => {
  const game = await table(), { gm, a, b, tv, foe, path } = game, { keep, back, titles } = saves(game);
  const crowded = await keep('Вдвоём');
  await game.damage(foe, 1);
  const damaged = await keep('Повреждённое'), folder = join(dirname(path), 'autosaves', 'home');
  const [whole, spoilt] = [crowded, damaged].map(id => (JSON.parse(readFileSync(join(folder, id + '.point'), 'utf8')) as { blobs: { hash: string; bytes: number }[] }).blobs);
  ack(await gm.send({ type: 'remove', id: b.id }));
  for (let n = 0; n < 7; n++) await game.join('Гость ' + n, { ...torin, characterId: 'guest' + n, name: 'Гость ' + n });
  for (const { hash, bytes } of spoilt!) if (!whole!.some(b => b.hash === hash)) writeFileSync(join(folder, hash + '.asset'), Buffer.alloc(bytes, 1));
  const now = game.save(), rows = actions(path), listed = await titles(), from = [a.client, tv].map(client => client.traffic.length);
  for (const [id, message] of [
    [crowded, 'В той точке и сейчас вместе больше восьми героев. Уберите лишнего и повторите'],
    [damaged, 'Сохранение повреждено. Выберите другое'],
    ['a'.repeat(64), 'Этого сохранения уже нет'], ['s:99999', 'Этого сохранения уже нет'],
  ] as const) expect((await back(id)).json()).toEqual({ message: expect.stringContaining(message) });
  expect([game.save(), actions(path), await titles()]).toEqual([now, rows, listed]);
  // Смену хода видят все. Что стол разослал раньше, к этому времени уже пришло.
  await game.turn(foe);
  const seen = () => [a.client, tv].map((client, i) => client.traffic.slice(from[i]).flatMap(m => m.type === 'view' ? [m.view] : []));
  await vi.waitFor(() => expect(seen().map(views => views.at(-1)?.turn)).toEqual([foe, foe]));
  expect(seen().flat().filter(view => view.curtain)).toEqual([]);
});

it('возврат не записался или копию негде хранить: 409, игра прежняя, карта открыта', async () => {
  const game = await table(), { gm, foe, path } = game, { keep, back, titles } = saves(game), quiet = vi.spyOn(console, 'error').mockImplementation(() => {});
  const point = await keep();
  await game.damage(foe, 2);
  const step = lastStep(path), now = game.save(), entries = log(gm), db = new DatabaseSync(path);
  db.exec("CREATE TRIGGER fail AFTER INSERT ON journal WHEN NEW.action='return' BEGIN SELECT RAISE(FAIL,'full'); END");
  const refusal = await back(point);
  expect([refusal.statusCode, refusal.json().message]).toEqual([409, 'Возврат не записался, игра осталась прежней. Проверьте место на диске']);
  db.exec('DROP TRIGGER fail');
  db.close();
  expect(quiet).toHaveBeenCalled();
  expect([game.save(), log(gm), gm.view.curtain, gm.view.saved?.returning]).toEqual([now, entries, undefined, undefined]);
  expect(game.tv.view).not.toHaveProperty('curtain');

  // Копию не записать: папка копий стала файлом.
  const folder = join(dirname(path), 'autosaves');
  renameSync(folder, folder + '-old');
  writeFileSync(folder, 'занято');
  await game.damage(foe, 1);
  const later = game.save(), blocked = await back(step);
  expect([blocked.statusCode, blocked.json().message]).toEqual([409, expect.stringMatching(/^Не удалось сохранить нынешнюю игру, поэтому возврат не начат\. Копия не записалась: /)]);
  expect(game.save()).toEqual(later);
  expect(gm.view).not.toHaveProperty('curtain');
  // Заставку оба раза опускал и поднимал сам стол: вернуться к ней ГМу не предлагают.
  expect(actions(path).slice(-6)).toEqual(['health', 'returning', 'returning', 'health', 'returning', 'returning']);
  expect((await titles()).slice(0, 2)).toEqual(['Изменение хитов: Гоблин', 'Изменение хитов: Гоблин']);
  expect((await back(lastStep(path))).json()).toEqual({ message: 'Этого сохранения уже нет' });
  unlinkSync(folder);
  // Точки, которой нет ни в списке, ни в журнале.
  for (const id of ['a'.repeat(64), 's:99999']) expect((await back(id)).json()).toEqual({ message: 'Этого сохранения уже нет' });
});

it('во время возврата: игроку пауза, вход открыт, дневник пишется, вторая вкладка ждёт', async () => {
  const game = await table(), { a, foe, app } = game, { keep, back, preview } = saves(game);
  await game.turn(foe);
  const point = await keep(), { open, there } = gate(), first = back(point);
  await there;
  expect(await a.client.send({ type: 'slots', id: a.id, revision: token(game.gm, a.id).slots!.revision, change: { kind: 'spend', level: 1 } })).toMatchObject(refused('paused'));
  const phone = await connect(app);
  ack(await phone.send({ type: 'login', key: a.key }));
  const second = await back(point);
  expect([second.statusCode, second.json()]).toEqual([409, { message: 'Дождитесь конца возврата' }]);
  expect((await preview(point)).statusCode).toBe(200);
  const { root, epoch } = game.b.client.view.sheet!;
  const put = await app.inject({ method: 'PUT', url: '/api/table/hero/texts', payload: { set: { notes: { text: 'посреди возврата', n: 0 } } },
    headers: { authorization: 'Bearer ' + game.b.key, 'x-hero-root': root + ' ' + epoch } });
  expect([put.statusCode, put.json()]).toEqual([200, { texts: { notes: 1 } }]);
  open();
  expect((await first).statusCode).toBe(200);
  expect(phone.view.self).toBe(a.id);
  expect(phone.view).not.toHaveProperty('curtain');
});

it('героя взяли на другой телефон посреди возврата: место осталось за ним, в копии всё', async () => {
  const path = database(), game = await battle({ path, nickname: 'Сова', more: packs }), { gm, app, code, hero, login } = game, { keep, back } = saves(game);
  const newer = await connect(app), { key } = ack(await newer.send({ type: 'returnHero', code, nickname: 'Сова' }));
  expect([newer.view.self, key]).toEqual([hero, expect.not.stringMatching(login.key!)]);
  const point = await keep(), rows = actions(path).length, { open, there } = gate(), done = back(point);
  await there;
  const former = await connect(app);
  ack(await former.send({ type: 'login', key: login.key!, take: true }));
  open();
  expect((await done).statusCode).toBe(200);
  expect(actions(path).slice(rows)).toEqual(['returning', 'returnHero', 'return']);
  expect([former.view.self, former.view.curtain, gm.view.curtain, newer.traffic.at(-1)]).toEqual([hero, undefined, undefined, refused('taken')]);
});

it('телефон пропал, пока идёт возврат: между заставкой и возвратом ничего не записано', async () => {
  const game = await table(), { gm, b, path } = game, { keep, back } = saves(game);
  ack(await gm.send({ type: 'rest', change: { kind: 'call', what: 'short' }, context: gm.view.locationId }));
  const point = await keep(), { open, there } = gate();
  await b.client.close();
  const done = back(point);
  await there;
  // Десять секунд ждут потерянный телефон, прежде чем двинуть отдых.
  await sleep(10_500);
  const rows = actions(path);
  expect(rows.at(-1)).toBe('returning');
  open();
  expect((await done).statusCode).toBe(200);
  expect(actions(path)[rows.length]).toBe('return');
});

it('возврат к действию работает без его копии и помнит линию после перезапуска', async () => {
  const game = await table(), { gm, foe, path } = game, { go, preview, titles } = saves(game), full = hp(gm, foe);
  await game.damage(foe, 2);
  const kept = log(gm).at(-1)!, step = lastStep(path);
  await game.damage(foe, 3);
  expect((await preview(step)).json()).toMatchObject({ row: { id: step, kind: 'step', title: 'Изменение хитов: Гоблин' }, fight: false });
  await go(step);
  expect(hp(gm, foe)).toBe(full - 2);
  // Заставку опустил сам стол: вернись ГМ к ней, карта осталась бы закрытой.
  const steps = await titles();
  expect(actions(path).slice(-2)).toEqual(['returning', 'return']);
  expect(steps.slice(0, 2)).toEqual(['Возврат к сохранению', 'Изменение хитов: Гоблин']);
  const saved = game.save(), entries = log(gm);
  await game.app.close();
  const next = await setup(path);
  expect([lastSave(path), log(next.gm)]).toEqual([saved, entries]);
  expect(next.gm.view.undo).toBeUndefined();
  ack(await undo(next.gm, kept.id));
  expect(hp(next.gm, foe)).toBe(full);
});

it('заставка, опущенная ГМом, остаётся опущенной', async () => {
  const game = await table(), { gm, path } = game, { keep, go, titles } = saves(game), point = await keep();
  ack(await gm.send({ type: 'curtain', closed: true }));
  const rows = actions(path).length;
  await go(point);
  expect([gm.view.curtain, actions(path).slice(rows)]).toEqual([true, ['return']]);
  // Эту опустил ГМ, и в списке она есть.
  expect((await titles()).slice(0, 2)).toEqual(['Возврат к сохранению', 'Заставка']);
});

it('записи, которых в базе уже нет, приходят из копии, а чужие только читаются', async () => {
  const game = await table(), { gm, foe, path } = game, { keep } = saves(game), full = hp(gm, foe);
  await game.damage(foe, 2);
  const strike = log(gm).at(-1)!, point = await keep();
  await game.app.close();
  edit(path, (_, db) => { db.prepare('DELETE FROM log WHERE id>=?').run(strike.n - 1); });
  const next = await setup(path);
  await saves(next).go(point);
  expect(log(next.gm).slice(-3).map(e => [e.n, e.past])).toEqual([[strike.n - 1, undefined], [strike.n, undefined], [strike.n + 1, undefined]]);
  ack(await undo(next.gm, strike.id));
  expect(hp(next.gm, foe)).toBe(full);
  await next.app.close();

  edit(path, (_, db) => {
    const event = JSON.parse(String(db.prepare('SELECT event FROM log WHERE id=?').get(strike.n)!.event));
    db.prepare('UPDATE log SET event=? WHERE id=?').run(JSON.stringify({ ...event, id: randomUUID() }), strike.n);
  });
  const other = await setup(path);
  await saves(other).go(point);
  expect(log(other.gm).map(e => !!e.past)).toEqual(log(other.gm).map((_, i, all) => i < all.length - 1));
});

it('отмена, для которой нет картинки, ничего не меняет', async () => {
  const game = await table(), { gm, foe, path } = game;
  ack(await gm.send({ type: 'edit', id: foe, name: 'Гоблин', color: colors[1], speed: 30, portrait: 'data:image/jpeg;base64,/9j/YWJj' }));
  const { portrait } = game.save().scenes[0]!.tokens.find(t => t.id === foe)!;
  expect(portrait).toEqual(expect.any(String));
  ack(await gm.send({ type: 'remove', id: foe }));
  const db = new DatabaseSync(path), saved = game.save(), { id } = log(gm).at(-1)!;
  const [data] = db.prepare('SELECT data FROM images WHERE hash=?').all(portrait!);
  db.prepare('DELETE FROM images WHERE hash=?').run(portrait!);
  expect(await undo(gm, id)).toMatchObject(refused('picture'));
  expect(game.save()).toEqual(saved);
  db.prepare('INSERT INTO images VALUES (?, ?)').run(portrait!, data!.data!);
  db.close();
  ack(await undo(gm, id));
  expect(token(gm, foe).name).toBe('Гоблин');
});

it('дневник не откатывается, уровень откатывается вместе с листом', async () => {
  const path = database(), game = await battle({ path, nickname: 'Сова', hp: { current: 50, max: 60, temp: 0 }, more: { ...packs, level: 10 } });
  const { gm, player, hero, login, app } = game, { keep, go, before } = saves(game);
  const url = '/api/table/hero', headers = () => ({ authorization: 'Bearer ' + login.key, 'x-hero-root': player.view.sheet!.root + ' ' + player.view.sheet!.epoch });
  const write = async (text: string, n: number) => expect((await app.inject({ method: 'PUT', url: url + '/texts', payload: { set: { notes: { text, n } } }, headers: headers() })).statusCode).toBe(200);
  const texts = async () => (await app.inject({ url, headers: headers() })).json().texts;
  const past = async () => (await app.inject({ url: url + '/texts/past?key=notes', headers: headers() })).json().days.map((d: { text: string }) => d.text);
  await write('до точки', 0);
  const point = await keep(), { n = 0 } = player.view.sheet!, saved = lastSave(path).sheets![hero]!;
  await write('до точки и после', 1);
  const days = await past();

  ack(await gm.send({ type: 'level', change: { kind: 'grant', heroes: [hero] } }));
  const { health, slots } = token(player), own: HeroProfile = { ...profile, ...packs, level: 11, hp: { ...health!, max: 67, current: health!.current + 7 } };
  ack(await player.send({ type: 'hero', id: hero, profile: own, character: sheetOf(own, 'Сова').character,
    base: { sheet: player.view.sheet!.revision, health: token(player).healthRevision ?? 0, slots: slots!.revision } }));
  const taken = log(gm).at(-1)!, higher = player.view.sheet!.n!;
  expect([taken.title, player.view.sheet!.level]).toEqual(['Новый уровень', 11]);

  await go(point);
  const now = lastSave(path).sheets![hero]!;
  expect([now.profile.level, now.saved, hp(gm, hero)]).toEqual([10, saved.saved, 50]);
  expect(player.view.sheet!.n).toBeGreaterThan(Math.max(n, higher));
  expect(log(gm).find(e => e.id === taken.id)).toMatchObject({ past: true });
  expect(await undo(gm, taken.id)).toMatchObject(refused('stale'));
  expect([await texts(), await past()]).toEqual([{ notes: { text: 'до точки и после', n: 2 } }, days]);

  await go(await before());
  expect([player.view.sheet!.level, hp(gm, hero)]).toEqual([11, 57]);
  expect([await texts(), await past()]).toEqual([{ notes: { text: 'до точки и после', n: 2 } }, days]);
  ack(await undo(gm, taken.id));
  expect(player.view.sheet!.level).toBe(10);
});

/** Экран ГМа. Его типы знают о браузере, а типы сервера нет, поэтому он берётся по адресу. */
const screen = new URL('../../web/src/', import.meta.url).href;
type Card = { title: string; waiting?: boolean };
/** Что «ждёт» в журнале ГМа: его экран получил все кадры этого стола. */
async function waits(gm: Client) {
  const { createCombatFeeds }: { createCombatFeeds: (role: 'gm') => (view: View) => void } = await import(/* @vite-ignore */ screen + 'table/DisplayFeed.ts');
  const { journalOf }: { journalOf: (view: View, images: Map<string, string>) => Card[] } = await import(/* @vite-ignore */ screen + 'gm/journal.ts');
  const feed = createCombatFeeds('gm');
  for (const m of gm.traffic) if (m.type === 'view') feed(m.view);
  return journalOf(gm.view, new Map()).filter(card => card.waiting).map(card => card.title);
}
const bite = async (gm: Client, wolf: string, target: string) => {
  dice(15, 2, 3);
  ack(await play(gm, wolf, /Укус/, { targets: [target] }));
};

it('укус ждал спасброска, вернулись в точку до него', async () => {
  const game = await table(), { gm, add } = game, { keep, go } = saves(game), wolf = await add('wolf', 1, 6);
  await game.turn(wolf);
  const point = await keep();
  await bite(gm, wolf, game.b.id);
  expect(await waits(gm)).toHaveLength(1);
  await go(point);
  expect(game.save().scenes[0]!.waiting).toBeUndefined();
  expect(await waits(gm)).toEqual([]);
  // Стол помнит возврат, но новый укус ГМ видит, как обычно.
  await bite(gm, wolf, game.b.id);
  expect(await waits(gm)).toHaveLength(1);
});

it('точка посреди укуса, после возврата ответили', async () => {
  const game = await table(), { gm, add } = game, { keep, go } = saves(game), wolf = await add('wolf', 1, 6);
  await game.turn(wolf);
  await bite(gm, wolf, game.b.id);
  const point = await keep();
  await go(point);
  ack(await answer(gm, gm.view.prompts![0]!.id, 'roll'));
  expect(await waits(gm)).toEqual([]);
});
