import { randomInt } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { afterEach, expect, it, vi, type Mock } from 'vitest';
import { colors, defaultGrid, type Command } from '@vtt/shared/table/protocol.ts';
import { printOf } from '../src/seats.ts';
import { battle, profile, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, lastSave, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
const random = randomInt as unknown as Mock<() => number>;
afterEach(() => { vi.useRealTimers(); random.mockReset(); });

const rejected = (reason: string) => ({ type: 'reject', reason });
const taken = rejected('taken'), ended = rejected('login');
const login = (key: string) => ({ type: 'login', key } as const);
const take = (key: string) => ({ ...login(key), take: true } as const);
const back = (code: string, nickname: string, more: object = {}) => ({ type: 'returnHero', code, nickname, ...more } as const);
const last = (client: Client) => client.traffic.at(-1);
const returns = (gm: Client) => gm.view.log!.filter(e => e.cause === 'returnHero');
const line = 'Герой открыт на другом телефоне';
/** Сколько раз стол записал себя на диск. */
function saves(path: string) {
  const db = new DatabaseSync(path, { readOnly: true });
  const { n } = db.prepare('SELECT count(*) AS n FROM journal').get()!;
  db.close();
  return Number(n);
}

/** Мира открыта на втором телефоне, прежний ещё включён. Идёт бой, и стол спрашивает её про «Щит». */
async function two() {
  // Настоящее время тоже идёт: на нём запускается сам сервер.
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true });
  const path = database();
  const game = await battle({ path, nickname: 'Сова', more: { inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 10,
    resources: [...profile.resources, { id: 'ward', max: 1, used: 0, reset: 'long', unlimited: false }],
    spells: [...profile.spells, { ...profile.spells[0]!, id: 'shield', level: 1, economy: 'reaction', save: null, resourceId: 'ward', fixedSlot: 1 }] } });
  const { app, gm, code, player: old, hero, foe, turn, step, strike } = game;
  await turn(hero);
  ack(await step(old, { at: { x: 2, y: 3 } }));
  await turn(foe);
  // 10 + 4 попал бы по КД 12.
  random.mockReturnValueOnce(10);
  ack(await strike());
  const before = old.view, phone = await connect(app);
  expect([before.turn, token(old).movement!.spent, before.prompts!.length]).toEqual([foe, 5, 1]);
  const first = game.login.key!, second = ack(await phone.send(back(code, 'Сова'))).key!;
  return { ...game, path, old, phone, before, first, second,
    wait: (seconds: number) => vi.advanceTimersByTimeAsync(seconds * 1000),
    owners: () => Object.entries(lastSave(path).owners).filter(([, id]) => id === hero).map(([key]) => key),
    /** Телефон открыл страницу заново. */
    async open(cmd: Command, to = app) {
      const client = await connect(to);
      return { client, answer: await client.send(cmd) };
    },
    /** Выбрать кампанию. Без номера: завести новую. */
    async campaign(id?: string) {
      const { version, name, rules } = gm.view.campaign!;
      const { statusCode } = await app.inject({ method: 'POST', url: '/api/table/campaigns', payload: id ? { kind: 'select', id } : { kind: 'create', name: name + ' 2', rules },
        headers: { authorization: 'Bearer ' + game.key, 'if-match': String(version) } });
      expect(statusCode).toBe(204);
    } };
}

it('второй телефон посреди хода: у него тот же бой, прежний ждёт, у ГМа одна строка', async () => {
  const { gm, old, phone, before, hero, first, second, owners, path } = await two();
  expect(phone.view).toEqual(before);
  expect(last(old)).toEqual(taken);
  expect(returns(gm)).toMatchObject([{ by: hero, name: 'Лия', notes: [line] }]);
  expect(owners()).toEqual([first, second].map(printOf));
  // Сам прежний телефон героя не забирает, и записей от его попыток нет.
  const count = saves(path), log = gm.view.log;
  for (let i = 0; i < 2; i++) expect(await old.send(login(first))).toEqual(taken);
  expect([saves(path), gm.view.log, phone.view.self]).toEqual([count, log, hero]);
});

it('«Вернуть сюда»: герой снова на прежнем телефоне с тем же ходом, движением и вопросом', async () => {
  const { gm, old, phone, before, hero, first, second, owners } = await two();
  expect(await old.send(take(first))).toEqual({ type: 'ack' });
  expect(old.view).toEqual(before);
  expect(last(phone)).toEqual(taken);
  expect(returns(gm)).toHaveLength(2);
  expect(returns(gm)[1]).toMatchObject({ by: hero, name: 'Лия', title: 'Возвращение игрока', notes: [line] });
  const answer = { type: 'answerPrompt', id: hero, prompt: before.prompts![0]!.id, choice: before.prompts![0]!.choices.find(c => !c.pass)!.id, context: before.locationId! } as const;
  expect(await phone.send(answer)).toEqual(rejected('access'));
  ack(await old.send(answer));
  expect(gm.view.outcome!.results).toMatchObject([{ id: hero, hit: false }]);
  // Нажимают по очереди: играет последний, ключей по-прежнему два.
  for (let i = 0; i < 3; i++) for (const [mine, key, other] of [[phone, second, old], [old, first, phone]] as const) {
    ack(await mine.send(take(key)));
    expect([mine.view.self, last(other)]).toEqual([hero, taken]);
  }
  expect(owners()).toEqual([second, first].map(printOf));
  expect(gm.view.online).toHaveLength(2);
});

it('новый телефон моргнул — прежний ждёт, пропал дольше 10 секунд — прежний садится сам', async () => {
  const { gm, phone, hero, first, second, wait, open } = await two();
  await phone.close();
  await wait(5);
  const early = await open(login(first));
  expect(early.answer).toEqual(taken);
  await wait(6);
  // Открытая страница ждёт кнопки: на связи прежний телефон не числится.
  expect([last(early.client), gm.view.online!.includes(hero), gm.view.links!.find(l => l.id === hero)!.on]).toEqual([taken, false, false]);
  const { client, answer } = await open(login(first));
  expect(answer).toEqual({ type: 'ack' });
  expect([client.view.self, gm.view.online!.includes(hero)]).toEqual([hero, true]);
  expect(returns(gm)).toHaveLength(2);
  const late = await open(login(second));
  expect(late.answer).toEqual(taken);
  expect(client.view.self).toBe(hero);
});

it('пятый телефон: самый старый ключ больше не место, четыре живут', async () => {
  const { app, code, old, phone, first, second, hero, owners, open } = await two();
  const more: { client: Client; key: string }[] = [];
  for (let i = 0; i < 2; i++) {
    const client = await connect(app);
    more.push({ client, key: ack(await client.send(back(code, 'Сова'))).key! });
  }
  expect(last(old)).toEqual(taken);
  const fifth = await connect(app), key = ack(await fifth.send(back(code, 'Сова'))).key!;
  expect(last(old)).toEqual(ended);
  expect(owners()).toEqual([second, ...more.map(m => m.key), key].map(printOf));
  for (const client of [phone, ...more.map(m => m.client)]) expect(last(client)).toEqual(taken);
  expect((await open(login(first))).answer).toEqual(ended);
  for (const known of [second, ...more.map(m => m.key)]) expect((await open(login(known))).answer).toEqual(taken);
  // Прежний ключ, поставленный последним, никого не вытесняет.
  ack(await phone.send(take(second)));
  expect(owners()).toEqual([...more.map(m => m.key), key, second].map(printOf));
  expect(phone.view.self).toBe(hero);
});

it.each([['прежний раньше', [0, 1]], ['новый раньше', [1, 0]]] as const)('программу перезапустили, %s: играет последний', async (_, order) => {
  const { app, path, first, second, hero, open } = await two();
  await app.close();
  const next = await setup(path), keys = [first, second], count = saves(path);
  const answers = [];
  for (const i of order) answers[i] = await open(login(keys[i]!), next.app);
  expect(answers.map(a => a!.answer)).toEqual([taken, { type: 'ack' }]);
  expect(answers[1]!.client.view.self).toBe(hero);
  expect(next.gm.view.prompts).toHaveLength(1);
  expect(saves(path)).toBe(count);
});

it('две вкладки одного телефона живут обе, и вместе с ними возвращается герой', async () => {
  const { old, phone, first, second, hero, open } = await two();
  const tab = (await open(login(second))).client;
  expect([tab.view.self, tab.traffic.concat(phone.traffic).some(m => m.type === 'reject')]).toEqual([hero, false]);
  ack(await old.send(take(first)));
  for (const client of [tab, phone]) expect(last(client)).toEqual(taken);
});

it('другая кампания и обратно: новый телефон снова за столом, прежний ждёт кнопки', async () => {
  const { gm, old, phone, first, hero, path, campaign, open } = await two();
  await campaign();
  for (const client of [old, phone]) expect(last(client)).toEqual(rejected('campaign'));
  expect(await old.send(take(first))).toEqual(rejected('campaign'));
  await campaign('home');
  expect([last(old), phone.view.self, last(phone)!.type]).toEqual([taken, hero, 'view']);
  expect(returns(gm)).toHaveLength(1);
  // Последнего телефона нет вовсе: прежний всё равно не садится сам в миг возврата.
  await phone.close();
  await campaign(gm.view.campaigns![1]!.id);
  const count = saves(path);
  await campaign('home');
  expect([last(old), (await open(login(first))).answer, saves(path)]).toEqual([taken, taken, count + 1]);
  ack(await old.send(take(first)));
  expect(old.view.self).toBe(hero);
});

it.each([
  ['другой герой', (code: string) => ({ type: 'join', code, name: 'Лев', speed: 30, color: colors[2]! } as const)],
  ['тот же герой', (code: string) => back(code, 'Сова')],
] as const)('два ключа одной кампании, %s: погасили экран, кампания вернулась — за столом последний', async (_, entry) => {
  const { old, phone, code, first, hero, campaign, open } = await two();
  // «Войти другим героем» с прежнего телефона: у него теперь и новый ключ, и старый.
  const { key, id } = ack(await old.send(entry(code)));
  await phone.close();
  await campaign();
  await old.close();
  const { client, answer } = await open(login(key!));
  expect([answer, await client.send(login(first))]).toEqual([rejected('campaign'), rejected('campaign')]);
  // Последним показан старый ключ. Стол просит показать все ещё раз и не говорит, что герой на другом телефоне.
  await campaign('home');
  expect([last(client), client.traffic.filter(m => m.type === 'view')]).toEqual([rejected('campaign'), []]);
  expect(await client.send(login(key!))).toEqual({ type: 'ack' });
  expect(client.view.self).toBe(id);
  expect(id === hero).toBe(entry(code).type === 'returnHero');
});

it('прежнему телефону стол не отдаёт карту и не слушает его', async () => {
  const { app, gm, key, old, phone, first, second, hero, before, answer } = await two();
  const grid = { ...defaultGrid, cellPx: 80 };
  const image = await sharp({ create: { width: grid.cols * 80, height: grid.rows * 80, channels: 3, background: '#00ff00' } }).png().toBuffer();
  const { id } = (await app.inject({ method: 'POST', url: '/api/table/maps', payload: image,
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/octet-stream' } })).json<{ id: string }>();
  // Карту под открытым вопросом не меняют.
  ack(await answer('pass', phone));
  ack(await gm.send({ type: 'calibrate', context: gm.view.locationId!, revision: gm.view.mapRevision!, asset: id, grid }));
  const tile = async (seat: string) => (await app.inject({ url: `/api/table/tiles/${gm.view.art!.id}/0/0/0`, headers: { authorization: 'Bearer ' + seat } })).statusCode;
  expect([await tile(first), await tile(second)]).toEqual([404, 200]);
  for (const cmd of [{ type: 'move', id: hero, turn: before.turn, from: { x: 2, y: 3 }, at: { x: 2, y: 4 } }, { type: 'habit', id: hero, chase: 'ask' }] as Command[]) {
    expect(await old.send(cmd)).toEqual(rejected('access'));
  }
  ack(await old.send(take(first)));
  expect([await tile(first), await tile(second)]).toEqual([200, 404]);
});

it.each(['revoke', 'remove'] as const)('%s: места нет ни у того, ни у другого телефона', async type => {
  const { gm, old, phone, first, second, hero, owners, answer } = await two();
  // Пока герой держит вопрос, убрать его нельзя.
  ack(await answer('pass', phone));
  ack(await gm.send({ type, id: hero }));
  expect([last(old), last(phone), owners()]).toEqual([ended, ended, []]);
  for (const [client, key] of [[old, first], [phone, second]] as const) expect(await client.send(take(key))).toEqual(ended);
});

it('героя, добавленного мастером, отменили: ждать нечего обоим', async () => {
  const path = database(), { app, gm, code, player } = await setup(path);
  const id = ack(await gm.send({ type: 'addHero', at: { x: 0, y: 0 }, name: 'Кай', color: colors[1]!, speed: 30 })).id!, add = gm.view.undo!;
  const first = ack(await player.send({ type: 'returnHero', code, free: true, hero: id })).key!;
  const phone = await connect(app);
  ack(await phone.send(back(code, 'Кай')));
  ack(await gm.send({ type: 'undo', id: add.id }));
  expect(gm.view.tokens.some(t => t.id === id)).toBe(false);
  expect([last(player), last(phone)]).toEqual([ended, ended]);
  const count = saves(path);
  expect(await player.send(take(first))).toEqual(ended);
  expect(saves(path)).toBe(count);
});

it('«Пересадить»: прежний телефон идёт вслед за новым', async () => {
  const { app, gm, code, player } = await setup();
  const id = ack(await player.send({ type: 'join', code, name: 'Арно', speed: 30, color: colors[0] })).id!;
  const hero = ack(await gm.send({ type: 'addHero', at: { x: 0, y: 0 }, name: 'Кай', color: colors[1]!, speed: 30 })).id!;
  const phone = await connect(app), sent = player.traffic.length;
  ack(await phone.send(back(code, 'Арно')));
  ack(await gm.send({ type: 'reseat', id, hero }));
  expect([phone.view.self, player.traffic.slice(sent)]).toEqual([hero, [taken]]);
  const key = (player.traffic.find(m => m.type === 'ack') as { key: string }).key;
  expect(await player.send(login(key))).toEqual(taken);
  ack(await player.send(take(key)));
  expect([player.view.self, last(phone)]).toEqual([hero, taken]);
});

it('повтор потерянного входа не отбирает героя у телефона, открывшего его позже', async () => {
  const path = database(), { app, gm, code, player } = await setup(path);
  const cmd = { type: 'join', code, name: 'Арно', speed: 30, color: colors[0]!, key: 'a'.repeat(48) } as const;
  const { id } = ack(await player.send(cmd));
  await player.close();
  const phone = await connect(app);
  ack(await phone.send(back(code, 'Арно')));
  const count = saves(path), again = await connect(app);
  expect(await again.send(cmd)).toEqual(taken);
  expect([saves(path), phone.view.self, gm.view.tokens.filter(t => t.name === 'Арно').length]).toEqual([count, id, 1]);
  // Другой герой с того же телефона: прежнее место ему не мешает.
  const other = ack(await again.send({ ...cmd, name: 'Лев', key: 'b'.repeat(48) })).id!;
  expect([again.view.self, phone.view.self]).toEqual([other, id]);
});

it('включённый прежний телефон отдых не держит', async () => {
  const { gm, guest, hero, friend, old, phone, first, wait, open, answer, turn } = await two();
  ack(await answer('pass', phone));
  await turn(null);
  await phone.close();
  await wait(11);
  ack(await guest.send({ type: 'rest', id: friend, change: { kind: 'call', what: 'short' }, context: guest.view.locationId! } as Command));
  const row = () => gm.view.rest!.heroes.find(h => h.id === hero)!;
  expect([gm.view.rest!.phase, row().state, row().byGm]).toEqual(['rest', 'done', true]);
  expect(last(old)).toEqual(taken);
  const { client } = await open(login(first));
  expect([client.view.self, row().state, row().byGm]).toEqual([hero, 'ready', undefined]);
});
