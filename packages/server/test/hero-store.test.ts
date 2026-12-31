import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { unzipSync, zipSync } from 'fflate';
import { expect, it, vi } from 'vitest';
import { fillFog } from '@vtt/shared/table/fog.ts';
import { maxItemText, maxText } from '@vtt/shared/table/hero.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, defaultGrid } from '@vtt/shared/table/protocol.ts';
import { exportCampaign, importCampaign } from '../src/archive.ts';
import { heroStore, packBooks, readBooks, type TextRow } from '../src/hero-store.ts';
import type { Campaign } from '../src/locations.ts';
import { pointList, runPointJob } from '../src/point-store.ts';
import { openSchema } from '../src/schema.ts';
import { battle, copyOf, profile, token, type Client } from './battle-fixture.ts';
import { ack, connect, database, edit, lastSave, liveOf, savesOf, setup } from './table-fixture.ts';

type App = Awaited<ReturnType<typeof setup>>['app'];
const packs = { inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 10 } satisfies Partial<HeroProfile>;
const path = '/api/table/hero';
const library = JSON.stringify({ version: 1, classes: [{ id: 'gunslinger', name: 'Стрелок' }] });
const picture = 'data:image/jpeg;base64,/9j/YWJj';

/** Телефон хозяина: ключ места и то, что стол прислал о себе. */
function phone(app: App, key: string, client?: Client) {
  const root = () => client ? client.view.sheet!.root + ' ' + client.view.sheet!.epoch : 'home/x 0';
  const call = (method: 'GET' | 'PUT', url: string, payload?: object, headers: object = {}) => app.inject({ method, url: path + url, payload,
    headers: { authorization: 'Bearer ' + key, ...(method === 'PUT' && { 'x-hero-root': root() }), ...headers } });
  return {
    call, get: (url = '') => call('GET', url), put: (url: string, payload: object, headers?: object) => call('PUT', url, payload, headers),
    write: (set: Record<string, TextRow>) => call('PUT', '/texts', { set }),
    texts: async () => (await call('GET', '/texts')).json().texts as Record<string, TextRow>,
  };
}
async function table(options: Parameters<typeof battle>[0] = {}) {
  const game = await battle({ nickname: 'Сова', ...options, more: { ...packs, ...options?.more } });
  return { ...game, own: phone(game.app, game.login.key!, game.player) };
}
/** Хранилище без стола. */
function store(file = ':memory:') {
  const db = new DatabaseSync(file), changed = vi.fn();
  openSchema(db);
  return { db, changed, ...heroStore(() => db, changed) };
}
const at = (day: number, hours: number, minutes = 0) => new Date(2026, 11, day, hours, minutes).getTime();

// ── Правила записи ──

it('номер текста растёт, повтор с прежним номером не спор, чужая правка возвращается, остальное записано', () => {
  const { write, texts, past, changed } = store();
  expect(write('a', { notes: { text: 'первый', n: 0 } }, at(1, 12))).toEqual({ texts: { notes: 1 }, stale: {} });
  expect(write('a', { notes: { text: 'второй', n: 1 } }, at(1, 13))).toEqual({ texts: { notes: 2 }, stale: {} });
  expect(write('a', { notes: { text: 'третий', n: 1 }, player: { text: 'Аня', n: 0 } }, at(1, 14)))
    .toEqual({ texts: { player: 1 }, stale: { notes: { text: 'второй', n: 2 } } });
  expect(changed).toHaveBeenCalledTimes(3);
  const before = past('a', 'notes');
  expect(write('a', { notes: { text: 'второй', n: 1 } }, at(2, 14))).toEqual({ texts: { notes: 2 }, stale: {} });
  expect([past('a', 'notes'), changed.mock.calls.length]).toEqual([before, 3]);
  expect(texts('b')).toEqual({});
  // Половина символа не дойдёт до базы такой же, но повтор всё равно не спор.
  expect(write('a', { alignment: { text: 'д\ud800', n: 0 } })).toEqual({ texts: { alignment: 1 }, stale: {} });
  expect(write('a', { alignment: { text: 'д\ud800', n: 0 } })).toEqual({ texts: { alignment: 1 }, stale: {} });
});

it('стёртый текст остаётся пустой строкой, длинный не записывает ничего', () => {
  const { write, texts, changed } = store();
  write('a', { notes: { text: 'дневник', n: 0 } });
  write('a', { notes: { text: '', n: 1 } });
  expect(texts('a')).toEqual({ notes: { text: '', n: 2 } });
  changed.mockClear();
  const long = 'я'.repeat(maxText), sets: Record<string, TextRow>[] = [{ player: { text: 'Аня', n: 0 }, notes: { text: long + 'я', n: 2 } }, { 'item:a': { text: 'я'.repeat(maxItemText + 1), n: 0 } },
    { notes: { text: long, n: 2 }, 'story.past': { text: long, n: 0 }, player: { text: 'Аня', n: 0 } }];
  for (const set of sets) expect(write('a', set)).toBe('full');
  expect([texts('a'), changed.mock.calls.length]).toEqual([{ notes: { text: '', n: 2 } }, 0]);
  expect(write('a', { notes: { text: long, n: 2 }, 'story.past': { text: long, n: 0 } })).toMatchObject({ stale: {} });
});

it('прежние записи: самая длинная за день, день кончается в шесть утра, дней не больше 120', () => {
  const { write, past, db } = store();
  let n = 0;
  const save = (text: string, when: number) => { n = (write('a', { notes: { text, n } }, when) as { texts: Record<string, number> }).texts.notes!; };
  for (let size = 2000; size >= 0; size -= 100) save('я'.repeat(size), at(1, 20));
  save('утро', at(2, 9));
  expect(past('a', 'notes')).toEqual([{ day: '2026-12-01', at: at(1, 20), text: 'я'.repeat(2000) }]);
  n = 0;
  db.exec('DELETE FROM texts; DELETE FROM texts_past');
  for (const [text, when] of [['до полуночи', at(3, 23, 50)], ['ночь', at(4, 2, 10)], ['рассвет', at(4, 6, 5)], ['', at(4, 7)]] as const) save(text, when);
  expect(past('a', 'notes').map(({ day, text }) => [day, text])).toEqual([['2026-12-04', 'рассвет'], ['2026-12-03', 'до полуночи']]);
  for (let day = 1; day <= 122; day++) save('день ' + day, at(4 + day, 12));
  const days = past('a', 'notes');
  expect([days.length, days[0]!.text, days.at(-1)!.text]).toEqual([120, 'день 121', 'день 2']);
});

it('книги отличаются от картинки, битые и слишком длинные не читаются', () => {
  const { addBooks, books, db } = store(), hash = addBooks(library);
  expect([addBooks(library), books(hash)]).toEqual([hash, library]);
  db.prepare('INSERT INTO images VALUES (?, ?)').run('a'.repeat(64), picture);
  expect([books('a'.repeat(64)), books('b'.repeat(64)), readBooks('books:!!'), readBooks(packBooks(' '.repeat(2 * 1024 * 1024 + 1)))]).toEqual(Array(4).fill(undefined));
});

// ── Пути ──

it('чужим, ГМу и ТВ не отдаётся ничего, прежнему телефону говорят, что героя забрали', async () => {
  const { app, key, gm, code, own, login, player } = await table();
  const codes = async (key: string, headers = {}) => { const r = await phone(app, key, player).call('GET', '', undefined, headers); return [r.statusCode, r.body && r.json()]; };
  expect(await codes('f'.repeat(48))).toEqual([401, '']);
  expect(await codes('constructor')).toEqual([401, '']);
  expect(await codes(key)).toEqual([403, '']);
  expect(await codes(gm.view.displayKey!)).toEqual([403, '']);
  expect(await codes(login.key!, { origin: 'https://other.example', host: 'table.local' })).toEqual([403, '']);
  expect((await own.get()).headers['cache-control']).toBe('no-store');
  const second = await connect(app), next = ack(await second.send({ type: 'returnHero', code, nickname: 'Сова' })).key!;
  expect(await codes(login.key!)).toEqual([409, { taken: true }]);
  expect((await own.write({ notes: { text: 'x', n: 0 } })).json()).toEqual({ taken: true });
  expect((await phone(app, next, second).get()).statusCode).toBe(200);
});

it('без листа 404: быстрый герой и герой, добавление которого ГМ отменил', async () => {
  const { app, gm, code, player } = await setup(database());
  const quick = ack(await player.send({ type: 'join', code, name: 'Арно', speed: 30, color: colors[0] })).key!;
  const hero = ack(await gm.send({ type: 'addHero', at: { x: 0, y: 0 }, name: 'Кай', color: colors[1]!, speed: 30 })).id!, add = gm.view.undo!;
  const second = await connect(app), taken = ack(await second.send({ type: 'returnHero', code, free: true, hero })).key!;
  ack(await gm.send({ type: 'undo', id: add.id }));
  for (const key of [quick, taken]) for (const url of ['', '/texts', '/texts/past?key=notes']) {
    expect((await phone(app, key).get(url)).statusCode).toBe(404);
  }
});

it('лист без копии: героя целиком нет, а тексты и книги работают', async () => {
  const { app, login, player } = await battle({ more: packs }), own = phone(app, login.key!, player);
  expect((await own.get()).statusCode).toBe(404);
  expect((await own.write({ notes: { text: 'дневник', n: 0 } })).json()).toEqual({ texts: { notes: 1 } });
  expect((await own.put('/books', { data: library })).json()).toEqual({ hash: expect.stringMatching(/^[0-9a-f]{64}$/) });
  expect((await own.put('/files/file-1', { way: 'out', saved: 5, data: 'снимок' })).statusCode).toBe(404);
});

it('герой целиком: тексты, книги, портрет и нынешние числа, в любой момент игры', async () => {
  const file = database(), served = await table({ path: file }), { gm, player, hero, foe, own, turn } = served;
  const base = { sheet: player.view.sheet!.revision, health: token(player).healthRevision ?? 0, slots: token(player).slots!.revision };
  const { hash } = (await own.put('/books', { data: library })).json();
  const next = { ...profile, ...packs }, character = copyOf(next, 'Сова').character;
  ack(await player.send({ type: 'hero', id: hero, base, profile: next, character, books: hash, portrait: picture }));
  await own.write({ notes: { text: 'дневник', n: 0 } });
  const whole = (await own.get()).json(), { root, epoch } = player.view.sheet!;
  expect(whole).toEqual({ root, epoch, campaign: 'Первая кампания', n: player.view.sheet!.n, from: 100, character, books: { hash, data: library }, portrait: picture,
    texts: { notes: { text: 'дневник', n: 1 } }, });
  expect(await liveOf(served, hero)).toMatchObject({ characterId: 'archer', hp: token(player).health, xp: 10, money: packs.money, effects: [] });
  expect(root).toBe('home/' + hero);
  expect((await own.get('?books=' + hash)).json().books).toBe('same');

  const count = () => { const db = new DatabaseSync(file, { readOnly: true });
    try { return db.prepare('SELECT (SELECT count(*) FROM journal) AS n, (SELECT count(*) FROM receipts) AS r').get(); } finally { db.close(); } };
  let n = 1;
  for (const [title, change] of Object.entries({
    'чужой ход': () => turn(foe),
    'занавес': async () => ack(await gm.send({ type: 'curtain', closed: true })),
    'туман': async () => {
      ack(await gm.send({ type: 'curtain', closed: false }));
      ack(await gm.send({ type: 'fog', context: gm.view.locationId, revision: gm.view.fogRevision!, mapRevision: gm.view.mapRevision!, mask: fillFog(defaultGrid, false) }));
      expect(player.view.fogged).toBe(true);
    },
    'картинка': async () => ack(await gm.send({ type: 'present', image: picture, caption: 'Письмо' })),
  })) {
    await change();
    const before = count();
    expect((await own.write({ notes: { text: title, n } })).json(), title).toEqual({ texts: { notes: ++n } });
    expect([(await own.get()).statusCode, await own.texts(), count()], title).toEqual([200, { notes: { text: title, n } }, before]);
  }
  // Строка книг пропала: герой играет и без них.
  const db = new DatabaseSync(file);
  db.prepare('DELETE FROM images WHERE hash=?').run(hash);
  db.close();
  const left = await own.get();
  expect([left.statusCode, 'books' in left.json()]).toEqual([200, false]);
});

it('два телефона, два ключа: спорный возвращается с текстом первого, другой записан', async () => {
  const { own } = await table();
  expect((await own.write({ notes: { text: 'начало', n: 0 } })).json()).toEqual({ texts: { notes: 1 } });
  expect((await own.write({ notes: { text: 'первый', n: 1 } })).json()).toEqual({ texts: { notes: 2 } });
  const late = await own.write({ notes: { text: 'второй', n: 1 }, 'item:rope': { text: 'от деда', n: 0 } });
  expect([late.statusCode, late.json()]).toEqual([409, { texts: { notes: { text: 'первый', n: 2 } }, saved: { 'item:rope': 1 } }]);
  const { days } = (await own.get('/texts/past?key=notes')).json();
  expect(days).toEqual([{ day: expect.any(String), at: expect.any(Number), text: 'начало' }]);
  expect((await own.get('/texts/past?key=password')).statusCode).toBe(400);
});

it('дневник не ложится в другую базу и переживает перезапуск', async () => {
  const file = database(), first = await table({ path: file });
  await first.own.write({ notes: { text: 'дневник', n: 0 } });
  const set = { notes: { text: 'чужой', n: 1 } }, { root, epoch } = first.player.view.sheet!;
  for (const header of ['other/x 0', root + ' 7', root]) {
    const { statusCode, body } = await first.own.put('/texts', { set }, { 'x-hero-root': header });
    expect([statusCode, body]).toEqual([409, '{"other":true}']);
  }
  const bare = await first.app.inject({ method: 'PUT', url: path + '/texts', payload: { set }, headers: { authorization: 'Bearer ' + first.login.key! } });
  expect([bare.statusCode, bare.body]).toEqual([409, '{"other":true}']);
  expect(await first.own.texts()).toEqual({ notes: { text: 'дневник', n: 1 } });
  await first.app.close();

  const { app, player } = await setup(file);
  ack(await player.send({ type: 'login', key: first.login.key! }));
  expect([player.view.sheet!.root, player.view.sheet!.epoch]).toEqual([root, epoch]);
  expect((await phone(app, first.login.key!, player).get()).json()).toMatchObject({ texts: { notes: { text: 'дневник', n: 1 } } });
});

it('у каждой кампании свои тексты, и телефон той, что закрыта, это узнаёт', async () => {
  const { app, gm, key, own, player, code } = await table({ path: database() });
  await own.write({ notes: { text: 'дневник', n: 0 } });
  const home = gm.view.campaign!.id, { root } = player.view.sheet!;
  const open = async (payload: object) => expect((await app.inject({ method: 'POST', url: '/api/table/campaigns', payload,
    headers: { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version) } })).statusCode).toBe(204);
  await open({ kind: 'create', name: 'Вторая', rules: '' });
  expect([(await own.get('/texts')).statusCode, (await own.get('/texts')).json()]).toEqual([409, { other: true }]);
  const guest = await connect(app), own2 = { ...profile, ...packs };
  const seat = ack(await guest.send({ type: 'join', code: gm.view.invite!.slice(-4), name: 'Лия', speed: 30, color: colors[0], profile: own2, source: copyOf(own2, 'Сова') }));
  const other = phone(app, seat.key!, guest);
  expect(await other.texts()).toEqual({});
  await other.write({ notes: { text: 'другой', n: 0 } });
  expect(guest.view.sheet!.root).not.toBe(root);
  await open({ kind: 'select', id: home });
  expect([await own.texts(), player.view.sheet!.root]).toEqual([{ notes: { text: 'дневник', n: 1 } }, root]);
  expect((await other.get()).json()).toEqual({ other: true });
  expect(code).toHaveLength(4);
});

it('негодное тело: 400 и 413 без текста игрока, диск не пишет — 503, и ничего не записано', async () => {
  const file = database(), { app, own, login, player } = await table({ path: file }), text = 'Тайна-Лии', print = vi.spyOn(console, 'error').mockImplementation(() => {});
  const { root, epoch } = player.view.sheet!, raw = (url: string, payload: string) => app.inject({ method: 'PUT', url: path + url, payload,
    headers: { authorization: 'Bearer ' + login.key!, 'x-hero-root': root + ' ' + epoch, 'content-type': 'application/json' } });
  const answers = [
    [400, await raw('/texts', `{"set":{"notes":{"text":"${text}`)], [400, await own.put('/texts', { set: { [text]: { text, n: 0 } } })],
    [400, await own.put('/texts', { set: { notes: { text, n: -1 } } })],
    [400, await own.put('/texts', { set: Object.fromEntries(Array.from({ length: 701 }, (_, i) => ['item:' + i, { text, n: 0 }])) })],
    [413, await own.write({ notes: { text: text.repeat(40_000), n: 0 } })], [413, await own.write({ notes: { text: text.repeat(200_000), n: 0 } })],
    [400, await own.put('/books', { data: text })], [400, await own.put('/books', { data: '["' + text + '"]' })],
    [413, await own.put('/books', { data: JSON.stringify({ text: text.repeat(150_000) }) })],
  ] as const;
  for (const [code, r] of answers) expect([r.statusCode, r.body.includes(text), r.json().message]).toEqual([code, false, expect.any(String)]);
  const db = new DatabaseSync(file);
  db.exec("CREATE TRIGGER full BEFORE INSERT ON texts BEGIN SELECT RAISE(ABORT, 'full'); END");
  const failed = await own.write({ notes: { text, n: 0 } });
  db.exec('DROP TRIGGER full');
  db.close();
  expect([failed.statusCode, failed.body.includes(text), await own.texts()]).toEqual([503, false, {}]);
  expect(JSON.stringify(print.mock.calls)).not.toContain(text);
  print.mockRestore();
});

// ── Копии, ZIP ──

it('автокопия снимается от одной правки дневника и возвращает тексты, прошлые записи и книги', async () => {
  const file = database(), { app, own, key, gm, hero } = await table({ path: file });
  const folder = join(dirname(file), 'copies'), job = { folder, game: 'home', file, empty: '{}' };
  const { rows } = (await savesOf({ app, gm, key })({ kind: 'save' })).json().info;
  await own.write({ notes: { text: 'длинный дневник', n: 0 } });
  await own.write({ notes: { text: '', n: 1 } });
  const { hash } = (await own.put('/books', { data: library })).json();
  await app.close();
  // Строка журнала та же, другие только тексты: при закрытии стол снял ещё одну копию.
  const { points } = pointList(join(dirname(file), 'autosaves', 'home'), 'home');
  expect(points.map(p => p.version)).toEqual([rows[0].row, ...rows.map((r: { row: number }) => r.row)]);
  edit(file, campaign => { campaign.sheets![hero]!.saved!.books = hash; });

  const look = (path: string) => { const { db, ...kept } = store(path);
    try { return [kept.texts('archer'), kept.past('archer', 'notes'), kept.books(hash)]; } finally { db.close(); } };
  expect(runPointJob({ kind: 'copy', ...job, rows: [{ kind: 'auto' }] }).warning).toBeUndefined();
  const restore = () => join(runPointJob({ kind: 'restore', ...job, id: pointList(folder, 'home').points[0]!.id }).restored!, 'rehearsal.sqlite');
  const back = look(restore());
  expect(back).toEqual(look(file));
  expect(back).toMatchObject([{ notes: { text: '', n: 2 } }, [{ text: 'длинный дневник' }], library]);
  // Пропавшие книги не останавливают копии.
  edit(file, (campaign, db) => { campaign.name = 'Без книг'; db.prepare('DELETE FROM images WHERE hash=?').run(hash); });
  expect(runPointJob({ kind: 'copy', ...job, rows: [{ kind: 'auto' }] }).warning).toBeUndefined();
  expect(look(restore()).at(-1)).toBeUndefined();
});

/** Кампания с героем и хранилищем рядом: для архива. */
async function archived() {
  const path = database(), { app, hero } = await table({ path });
  await app.close();
  const campaign = lastSave(path), kept = store(path), hash = kept.addBooks(library);
  campaign.sheets![hero]!.saved!.books = hash;
  kept.write('archer', { notes: { text: 'вчера', n: 0 }, 'item:rope': { text: 'от деда', n: 0 } }, at(1, 12));
  kept.write('archer', { notes: { text: '', n: 1 } }, at(2, 12));
  const zip = (from: Campaign = campaign) => exportCampaign(kept.db, from);
  return { ...kept, campaign, hero, hash, zip };
}
const files = (zip: Buffer) => unzipSync(zip), pack = (entries: Record<string, Uint8Array>) => Buffer.from(zipSync(entries, { level: 0 }));
const parse = (bytes: Uint8Array) => JSON.parse(Buffer.from(bytes).toString()), bytes = (value: unknown) => Buffer.from(JSON.stringify(value));

it('ZIP туда и обратно: тексты, прошлые записи и книги, без чужих героев', async () => {
  const from = await archived();
  try {
    from.write('stranger', { notes: { text: 'другой герой', n: 0 } });
    const zip = from.zip(), to = store(), campaign = await importCampaign(zip, to.db);
    expect(zip.includes('другой герой')).toBe(false);
    for (const read of [(s: typeof to) => s.texts('archer'), (s: typeof to) => s.past('archer', 'notes'), (s: typeof to) => s.books(from.hash)]) expect(read(to)).toEqual(read(from));
    expect(to.texts('archer')).toEqual({ notes: { text: '', n: 2 }, 'item:rope': { text: 'от деда', n: 1 } });
    expect(campaign.sheets![from.hero]!.saved!.books).toBe(from.hash);
    // Время записи внутри архива у каждого своё, сравнивается содержимое.
    expect(files(exportCampaign(to.db, campaign))).toEqual(files(zip));
  } finally { from.db.close(); }
});

it('подменённое в архиве не открывается и ничего не пишет, архив без записей героев открывается', async () => {
  const from = await archived();
  try {
    const entries = files(from.zip()), good = parse(entries['heroes.json']!), other = packBooks('{"other":1}');
    const past = good.past.archer.notes[0];
    for (const [title, wrong] of Object.entries({
      'другая книга': { ...good, books: { [from.hash]: other } },
      'лишняя книга': { ...good, books: { ...good.books, [createHash('sha256').update(other).digest('hex')]: other } },
      'книги нет': { ...good, books: {} },
      'чужой герой': { ...good, texts: { stranger: good.texts.archer } },
      'длинная заметка': { ...good, texts: { archer: { 'item:a': { text: 'я'.repeat(maxItemText + 1), n: 1, at: 1 } } } },
      'неизвестный текст': { ...good, texts: { archer: { password: { text: 'я', n: 1, at: 1 } } } },
      'один день дважды': { ...good, past: { archer: { notes: [past, past] } } },
      'другая версия': { ...good, version: 2 },
    })) {
      const to = store();
      await expect(importCampaign(pack({ ...entries, 'heroes.json': bytes(wrong) }), to.db), title).rejects.toThrow('Повреждён архив кампании.');
      expect(to.db.prepare('SELECT (SELECT count(*) FROM images) + (SELECT count(*) FROM texts) AS n').get()!.n).toBe(0);
    }
    // Архив прежней сборки: снимки файлов в нём есть, столу они больше не нужны.
    const former = store();
    await importCampaign(pack({ ...entries, 'heroes.json': bytes({ ...good, files: { archer: [{ id: 'to-home', way: 'out', at: 5, saved: 4, data: null }] } }) }), former.db);
    expect(former.texts('archer')).toEqual(from.texts('archer'));
    const { 'heroes.json': _heroes, ...rest } = entries;
    const old = (await importCampaign(pack(rest), store().db)).sheets![from.hero]!.saved!;
    expect([old.books, old.short]).toEqual([undefined, true]);
  } finally { from.db.close(); }
});

it('пропавшие книги, пустое хранилище и записи из одних запятых не мешают выгрузить кампанию', async () => {
  const from = await archived();
  try {
    // Запятые внутри текста чтение считает тоже, и такой список оно не приняло бы.
    const commas = ','.repeat(200_000), add = from.db.prepare("INSERT INTO texts_past VALUES ('archer', 'notes', ?, 1, ?)");
    for (let i = 1; i <= 4; i++) add.run('2025-01-0' + i, commas);
    const short = store();
    await importCampaign(from.zip(), short.db);
    expect([short.texts('archer'), short.past('archer', 'notes')]).toEqual([from.texts('archer'), []]);

    from.db.exec("DELETE FROM texts_past; DELETE FROM images WHERE data LIKE 'books:%'");
    const lost = store(), { saved } = (await importCampaign(from.zip(), lost.db)).sheets![from.hero]!;
    expect([saved!.books, saved!.short, lost.texts('archer')]).toEqual([undefined, true, from.texts('archer')]);
    from.db.exec('DELETE FROM texts');
    expect(Object.keys(files(from.zip()))).not.toContain('heroes.json');
  } finally { from.db.close(); }
});
