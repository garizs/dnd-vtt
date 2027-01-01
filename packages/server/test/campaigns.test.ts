import { createHash, randomInt } from 'node:crypto';
import { readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import Fastify from 'fastify';
import sharp from 'sharp';
import { expect, it, vi, type Mock } from 'vitest';
import { battle, profile } from './battle-fixture.ts';
import { ack, connect, database, mapClosed, setup } from './table-fixture.ts';
import { openGames } from '../src/campaigns.ts';
import { commands } from '../src/commands.ts';
import { openKeys } from '../src/keys.ts';
import { createRunning } from '../src/running.ts';
import { colors, defaultGrid, type Command } from '@vtt/shared/table/protocol.ts';

vi.mock('node:sqlite', async importOriginal => {
  const sqlite = await importOriginal<typeof import('node:sqlite')>();
  return { ...sqlite, backup: vi.fn(sqlite.backup) };
});
vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, renameSync: vi.fn(fs.renameSync) };
});
vi.mock('../src/running.ts', async importOriginal => {
  const running = await importOriginal<typeof import('../src/running.ts')>();
  return { ...running, createRunning: vi.fn(running.createRunning) };
});

// Closing and opening a table waits for its copies, and other lanes may be busy meanwhile.
vi.setConfig({ testTimeout: 30_000 });

const base = '/api/table/campaigns';
const edit = { kind: 'edit', name: 'Тайная башня', rules: 'Тайны мастера' };
type Table = Pick<Awaited<ReturnType<typeof setup>>, 'app' | 'gm' | 'key'>;
const caller = ({ app, gm, key }: Table) =>
  (payload: object | Buffer, suffix = '', authority = key, version = gm.view.campaign!.version) =>
    app.inject({ method: 'POST', url: base + suffix, payload, headers: {
      authorization: 'Bearer ' + authority, 'if-match': String(version),
      'content-type': Buffer.isBuffer(payload) ? 'application/zip' : 'application/json',
    } });
async function open(path = database()) {
  const table = await setup(path);
  return { ...table, path, call: caller(table) };
}
const elsewhere = { type: 'reject', reason: 'campaign' };

it('isolates campaign names, settings and files and rotates codes and screens on switch', async () => {
  const { app, gm, key, tv, player, code, path, call } = await open();
  const guest = await connect(app);
  const { key: owner } = ack(await player.send({ type: 'join', code, color: colors[0], name: 'Туман', speed: 30 }));
  const old = gm.view.displayKey!;
  const original = gm.view.locationId;
  for (const authority of [old, owner, 'anonymous']) {
    expect((await call(edit, '', authority)).statusCode).toBe(403);
    expect((await call({}, '/export', authority)).statusCode).toBe(403);
    expect((await call(Buffer.from('PK'), '/import', authority)).statusCode).toBe(403);
  }
  expect((await call(edit)).statusCode).toBe(204);
  for (const client of [player, tv]) {
    expect(JSON.stringify(client.traffic)).not.toContain(edit.name);
    expect(client.view.campaigns).toBeUndefined();
    expect(client.view.campaign).toBeUndefined();
  }
  expect((await call(edit, '', key, 1)).statusCode).toBe(409);
  expect((await call({ ...edit, kind: 'create' })).statusCode).toBe(409);
  expect((await call({ ...edit, name: 'Вторая', kind: 'create' })).statusCode).toBe(204);
  const created = gm.view.campaign!.id;
  expect(gm.view.campaigns).toHaveLength(2);
  expect(gm.view.curtain).toBe(true);
  expect(gm.view.tokens).toHaveLength(0);
  expect(gm.view.displayKey).not.toBe(old);
  for (const client of [player, tv]) expect(client.traffic.at(-1)).toEqual(elsewhere);
  expect(await guest.send({ type: 'login', key: owner! })).toEqual(elsewhere);
  ack(await gm.send({ type: 'qr', show: true }));
  expect(gm.view.invite?.slice(-4)).not.toBe(code);
  expect((await call({ kind: 'select', id: 'home' })).statusCode).toBe(204);
  expect(gm.view.locationId).toBe(original);
  expect(gm.view.tokens.some(t => t.name === 'Туман')).toBe(true);
  expect(gm.view.campaign?.rules).toBe(edit.rules);
  // Код у каждой кампании свой, и у этой он прежний.
  expect(ack(await (await connect(app)).send({ type: 'returnHero', code, nickname: 'Туман' })).id).toBe(gm.view.tokens.find(t => t.kind === 'hero')!.id);
  expect((await call({ kind: 'select', id: created })).statusCode).toBe(204);
  await app.close();
  const next = await open(path);
  expect(next.gm.view.campaign).toMatchObject({ id: created, name: 'Вторая' });
  expect(next.gm.view.tokens).toHaveLength(0);
  expect(next.gm.view.campaigns).toHaveLength(2);
});

it.each(['file', ':memory:'])('imports an isolated paused copy in %s, leaves the original active and discards ownership', async mode => {
  const { gm, tv, player, code, call } = await open(mode === 'file' ? database() : mode);
  ack(await player.send({ type: 'join', code, color: colors[0], name: 'Туман', speed: 30 }));
  ack(await gm.send({ type: 'turn', id: player.view.self! }));
  const seat = player.traffic.find(m => m.type === 'ack')!;
  const exported = await call({ kind: 'export' }, '/export');
  expect(exported.statusCode).toBe(200);
  expect(exported.headers['content-type']).toContain('application/zip');
  if (seat.type !== 'ack') throw Error();
  expect(exported.rawPayload.includes(seat.key!)).toBe(false);
  const sizes = [player.traffic.length, tv.traffic.length];
  const bad = await call(Buffer.from('not a zip'), '/import');
  expect(bad.statusCode).toBe(400);
  expect(gm.view.campaigns).toHaveLength(1);
  expect((await call(exported.rawPayload, '/import')).statusCode).toBe(204);
  expect([player.traffic.length, tv.traffic.length]).toEqual(sizes);
  expect(gm.view.campaign?.id).toBe('home');
  expect(gm.view.campaigns).toHaveLength(2);
  const copy = gm.view.campaigns![1]!;
  expect((await call({ kind: 'select', id: copy.id })).statusCode).toBe(204);
  expect(gm.view.turn).toBe(player.view.self);
  expect(gm.view.gmHeroes).toContain(player.view.self);
  expect(gm.view.curtain).toBe(true);
  // The switch of the QR travels along, the code is the copy's own.
  expect(gm.view.qr).toBe(true);
  expect(gm.view.invite?.slice(-4)).not.toBe(code);
  expect(await player.send({ type: 'login', key: seat.key! })).toEqual(elsewhere);
});

it('rolls back failed registration, preserves the current game and GM library, then retries and reopens', async () => {
  const { gm, app, key, call, path, player, code } = await open();
  const entry = await app.inject({
    method: 'POST', url: '/api/table/library', headers: { authorization: 'Bearer ' + key },
    payload: { kind: 'mob', name: 'Часовой', note: 'Секрет', image: null, speed: 30, reach: 5, ac: 14, hp: 8, color: colors[0] },
  });
  expect(entry.statusCode).toBe(200);
  const original = gm.view.locationId;
  const raster = sharp({ create: { width: 128, height: 72, channels: 3, background: '#009999' } });
  const png = await raster.png().toBuffer();
  const portrait = 'data:image/jpeg;base64,' + (await raster.jpeg().toBuffer()).toString('base64');
  const map = await app.inject({
    method: 'POST', url: '/api/table/maps', payload: png,
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/octet-stream' },
  });
  ack(await gm.send({ type: 'calibrate', context: original!, asset: map.json().id,
    grid: { ...defaultGrid, cellPx: 8 }, revision: gm.view.mapRevision! }));
  ack(await player.send({ type: 'join', code, color: colors[0], name: 'Туман', speed: 30, portrait }));
  ack(await gm.send({ type: 'turn', id: gm.view.tokens[0]!.id }));
  const turn = gm.view.turn;
  const archive = await call({}, '/export');
  expect(archive.statusCode).toBe(200);
  expect((await call({ ...edit, kind: 'create' })).statusCode).toBe(204);
  const active = gm.view.campaign!;
  const scene = gm.view.locationId;
  const files = readdirSync(dirname(path));
  const catalog = new DatabaseSync(path);
  try {
    // FAIL intentionally leaves an inserted row inside the transaction.
    catalog.exec("CREATE TRIGGER reject_import AFTER INSERT ON games BEGIN SELECT RAISE(FAIL, 'no space'); END");
    expect((await call(archive.rawPayload, '/import')).statusCode).toBe(400);
    expect(catalog.prepare('SELECT count(*) AS n FROM games').get()?.n).toBe(2);
    expect(readdirSync(dirname(path))).toEqual(files);
    expect(gm.view.campaign).toEqual(active);
    expect(gm.view.locationId).toBe(scene);
    expect(gm.view.campaigns).toHaveLength(2);
    catalog.exec('DROP TRIGGER reject_import');
  } finally { catalog.close(); }
  expect((await call(archive.rawPayload, '/import')).statusCode).toBe(204);
  expect(gm.view.campaign?.id).toBe(active.id);
  const copy = gm.view.campaigns![2]!;
  await app.close();
  const saved = new DatabaseSync(path + '.' + copy.id + '.sqlite', { readOnly: true });
  try {
    expect(saved.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all()
      .map(row => row.name)).toEqual(['images', 'journal', 'log', 'map_sources', 'marks', 'receipts', 'steps', 'texts', 'texts_past']);
    expect(saved.prepare('SELECT action FROM journal').all()).toEqual([{ action: 'start' }]);
    expect(saved.prepare('SELECT data FROM images').all()).toEqual([{ data: portrait }]);
    expect(saved.prepare('SELECT source FROM map_sources').get()?.source).toEqual(new Uint8Array(png));
    expect(saved.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok');
  } finally { saved.close(); }
  const next = await open(path);
  expect(next.gm.view.campaign?.id).toBe(active.id);
  expect(next.gm.view.locationId).toBe(scene);
  const library = await next.app.inject({ url: '/api/table/library', headers: { authorization: 'Bearer ' + next.key } });
  expect(library.json()).toEqual([entry.json()]);
  for (const id of [copy.id, 'home']) {
    expect((await next.call({ kind: 'select', id })).statusCode).toBe(204);
    expect(next.gm.view.locationId).toBe(original);
    expect(next.gm.view.turn).toBe(turn);
  }
});

it.each(['disk full', 'rename failure', 'missing file', 'changed catalogue'])('cleans up only this import after %s', async fault => {
  const { gm, call, path } = await open();
  const archive = await call({}, '/export');
  const directory = dirname(path);
  const other = join(directory, '.vtt-import-unrelated');
  writeFileSync(other, 'keep');
  // The first copy of the campaign makes its own folder in the meantime.
  const files = () => readdirSync(directory).filter(name => name !== 'autosaves');
  const before = files();
  const initial = gm.view.campaign;
  const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
  if (fault === 'disk full') {
    vi.mocked(backup).mockImplementationOnce(async (_source, target) => {
      writeFileSync(target, 'unfinished');
      throw Object.assign(Error('disk full'), { code: 'ENOSPC' });
    });
  } else if (fault === 'changed catalogue') {
    const sqlite = await vi.importActual<typeof import('node:sqlite')>('node:sqlite');
    vi.mocked(backup).mockImplementationOnce(async (...args) => {
      const pages = await sqlite.backup(...args);
      await call(edit);
      return pages;
    });
  } else {
    vi.mocked(renameSync).mockImplementationOnce((source, target) => {
      if (fault === 'rename failure') throw Error('rename failed');
      fs.renameSync(source, target);
      unlinkSync(target);
    });
  }
  expect((await call(archive.rawPayload, '/import')).statusCode).toBe(fault === 'changed catalogue' ? 409 : 400);
  expect(gm.view.campaigns).toHaveLength(1);
  if (fault !== 'changed catalogue') expect(gm.view.campaign).toEqual(initial);
  expect(files()).toEqual(before);
  expect(readFileSync(other, 'utf8')).toBe('keep');
  expect((await call(archive.rawPayload, '/import')).statusCode).toBe(204);
  expect(gm.view.campaigns).toHaveLength(2);
});

it('does not unlink a replacement belonging to another process', async () => {
  const { gm, call, path } = await open();
  const archive = await call({}, '/export');
  const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
  const replacement = path + '.another';
  writeFileSync(replacement, 'other game');
  let target = '';
  vi.mocked(renameSync).mockImplementationOnce((_source, dest) => {
    target = String(dest);
    fs.renameSync(replacement, dest);
    throw Error('file replaced');
  });
  expect((await call(archive.rawPayload, '/import')).statusCode).toBe(400);
  expect(gm.view.campaigns).toHaveLength(1);
  expect(readFileSync(target, 'utf8')).toBe('other game');
});

/** Бой со «Щитом» на экране игрока и вторая кампания. */
async function twoGames(path = database()) {
  const shield = { ...profile.spells[0]!, id: 'shield', classId: 'wizard', level: 1, economy: 'reaction' as const, save: null };
  const game = await battle({ path, more: { spells: [shield] } });
  await game.turn(game.foe);
  // На к20 десять: гоблин попадает, «Щит» ещё может спасти.
  (randomInt as unknown as Mock<() => number>).mockReturnValueOnce(10);
  ack(await game.strike());
  expect(game.player.view.prompts).toHaveLength(1);
  const call = caller(game);
  const select = async (id: string) => expect((await call({ kind: 'select', id })).statusCode).toBe(204);
  return { ...game, path, call, select,
    create: async (name = 'Вторая') => {
      expect((await call({ ...edit, kind: 'create', name })).statusCode).toBe(204);
      return gm(game).campaign!.id;
    } };
}
const gm = (game: Table) => game.gm.view;
const pick = ({ self, turn, prompts, initiative, invite, tokens }: Table['gm']['view']) => ({ self, turn, prompts, initiative, invite, tokens });

it('другая кампания и обратно: телефон и ТВ ждут и продолжают с того же вопроса без единой команды', async () => {
  const { gm, tv, player, guest, code, create, select } = await twoGames();
  const before = [player, guest, tv].map(client => pick(client.view)), door = gm.view.displayKey;
  await create();
  for (const client of [player, guest, tv]) expect(client.traffic.at(-1)).toEqual(elsewhere);
  expect(gm.view).toMatchObject({ curtain: true, displays: 0, online: [] });
  expect(gm.view.displayKey).not.toBe(door);
  const sizes = [player, guest, tv].map(client => client.traffic.length);
  ack(await gm.send({ type: 'curtain', closed: false }));
  // Чужой стол до них не доходит, а запоздалое нажатие слышит то же самое.
  expect([player, guest, tv].map(client => client.traffic.length)).toEqual(sizes);
  expect(await player.send({ type: 'signal', points: [{ x: 1, y: 1 }], context: player.view.locationId })).toEqual(elsewhere);
  await select('home');
  expect([player, guest, tv].map(client => pick(client.view))).toEqual(before);
  for (const client of [player, guest, tv]) expect(client.traffic.at(-1)!.type).toBe('view');
  expect(gm.view).toMatchObject({ displayKey: door, displays: 1 });
  expect(gm.view.curtain).toBeUndefined();
  expect(gm.view.invite?.slice(-4)).toBe(code);
  const [question] = player.view.prompts!;
  ack(await player.send({ type: 'answerPrompt', id: question!.to, prompt: question!.id, choice: 'pass', context: player.view.locationId }));
});

it('занавес возвращается таким, каким был', async () => {
  const { gm, tv, player, create, select } = await twoGames(), asked = player.view.prompts;
  ack(await gm.send({ type: 'curtain', closed: true }));
  const second = await create();
  ack(await gm.send({ type: 'curtain', closed: false }));
  await select('home');
  expect(gm.view.curtain).toBe(true);
  // Вопрос герою ждал в этой кампании и ждёт.
  expect(asked).toHaveLength(1);
  mapClosed(player, { curtain: true }, asked);
  expect(tv.view).toMatchObject({ curtain: true, paused: true, tokens: [] });
  await select(second);
  expect(gm.view.curtain).toBeUndefined();
});

it('пока открыта вторая: телефон первой ждёт её, незнакомый ключ — нет, база первой цела, перезапуск ничего не меняет', async () => {
  const { app, gm, path, login, player, create, select } = await twoGames();
  const second = await create();
  await select('home');
  const door = gm.view.displayKey!;
  await select(second);
  await player.close();
  const late = await connect(app);
  expect(await late.send({ type: 'login', key: login.key! })).toEqual(elsewhere);
  await select('home');
  expect(late.view.self).toBe(login.id);
  await select(second);
  await app.close();

  const bytes = readFileSync(path);
  const next = await setup(path);
  expect(next.gm.view.campaign?.id).toBe(second);
  const [phone, tv] = [next.player, await connect(next.app)];
  expect(await phone.send({ type: 'login', key: 'f'.repeat(48) })).toEqual({ type: 'reject', reason: 'login' });
  expect(await phone.send({ type: 'login', key: login.key! })).toEqual(elsewhere);
  expect(await tv.send({ type: 'login', key: door })).toEqual(elsewhere);
  expect(readFileSync(path).equals(bytes)).toBe(true);
  expect((await caller(next)({ kind: 'select', id: 'home' })).statusCode).toBe(204);
  expect(phone.view.self).toBe(login.id);
  expect(tv.view.tokens.length).toBeGreaterThan(0);
  expect(next.gm.view.displays).toBe(1);
});

it('читает места закрытой кампании, которая не главная, и не меняет её файл; ключ узнаётся и по отпечатку SHA-256', async () => {
  const { gm, app, path, call } = await open();
  expect((await call({ ...edit, kind: 'create', name: 'Вторая' })).statusCode).toBe(204);
  const second = gm.view.campaign!.id, file = path + '.' + second + '.sqlite';
  ack(await gm.send({ type: 'curtain', closed: false }));
  ack(await gm.send({ type: 'qr', show: true }));
  const phone = await connect(app);
  const { key } = ack(await phone.send({ type: 'join', code: gm.view.invite!.slice(-4), color: colors[0], name: 'Туман', speed: 30 }));
  await app.close();
  const db = new DatabaseSync(file);
  const { id, snapshot } = db.prepare('SELECT id, snapshot FROM journal ORDER BY id DESC LIMIT 1').get()!;
  const rewrite = (from: string, to: string) => db.prepare('UPDATE journal SET snapshot=? WHERE id=?').run(String(snapshot).replaceAll(from, to), id!);
  const print = createHash('sha256').update(key!).digest('hex');
  for (const saved of [key!, print]) {
    rewrite(key!, saved);
    const catalog = new DatabaseSync(path);
    catalog.exec("UPDATE games SET active=(id='home')");
    catalog.close();
    db.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    const bytes = readFileSync(file);
    const next = await setup(path);
    expect(next.gm.view.campaign?.id).toBe('home');
    expect(await next.player.send({ type: 'login', key: key! })).toEqual(elsewhere);
    expect(await next.player.send({ type: 'login', key: print.slice(0, 48) })).toEqual({ type: 'reject', reason: 'login' });
    expect(readFileSync(file).equals(bytes)).toBe(true);
    await next.app.close();
  }
  db.close();
});

it('код другой кампании назван своим именем, но подбирать его нельзя', async () => {
  const { gm, app, code, create } = await twoGames();
  await create();
  const guest = await connect(app);
  const hero = { type: 'join', name: 'Гость', speed: 30, color: colors[2] } as const;
  // Новая кампания ещё за занавесом: ошибки считаются и там.
  for (let i = 0; i < 9; i++) expect(await guest.send({ ...hero, code })).toEqual(elsewhere);
  expect(await guest.send({ type: 'returnHero', nickname: 'Гость', code })).toEqual(elsewhere);
  expect(await guest.send({ ...hero, code })).toEqual({ type: 'reject', reason: 'code' });
  expect(gm.view.tokens).toEqual([]);
});

it('ждущий сокет может закрыться или войти в открытую кампанию вторым ключом', async () => {
  const { app, gm, player, guest, tv, hero, friend, create, select } = await twoGames();
  const second = await create();
  ack(await gm.send({ type: 'curtain', closed: false }));
  ack(await gm.send({ type: 'qr', show: true }));
  const joined = ack(await guest.send({ type: 'join', code: gm.view.invite!.slice(-4), name: 'Ивар второй', speed: 30, color: colors[1] }));
  expect(guest.view.self).toBe(joined.id);
  await select('home');
  expect(guest.traffic.at(-1)).toEqual(elsewhere);
  await select(second);
  expect(guest.view.self).toBe(joined.id);
  // Та же вкладка ТВ: ключ первой кампании, затем второй.
  const screen = await connect(app);
  expect(await screen.send({ type: 'login', key: 'e'.repeat(48) })).toEqual({ type: 'reject', reason: 'login' });
  ack(await screen.send({ type: 'login', key: gm.view.displayKey! }));
  await player.close();
  await tv.close();
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    await select('home');
    expect(gm.view.displays).toBe(0);
    // Обрывом это считается ещё десять секунд.
    vi.advanceTimersByTime(10_000);
    await new Promise(resolve => setImmediate(resolve));
    expect(gm.view.online).toEqual([]);
    expect(gm.view.tokens.map(t => t.id)).toEqual(expect.arrayContaining([hero, friend]));
  } finally { vi.useRealTimers(); }
});

it('открытая форма кампании переживает перезапуск, а правка, новая кампания и смена её отменяют', async () => {
  const first = await open(), version = first.gm.view.campaign!.version;
  await first.app.close();
  const { gm, call } = await open(first.path);
  expect(gm.view.campaign!.version).toBe(version);
  const seen = [version];
  for (const payload of [edit, { ...edit, kind: 'create', name: 'Вторая' }, { kind: 'select', id: 'home' }]) {
    expect((await call(payload)).statusCode).toBe(204);
    expect(seen).not.toContain(gm.view.campaign!.version);
    expect((await call(payload, '', undefined, version)).statusCode).toBe(409);
    seen.push(gm.view.campaign!.version);
  }
});

it('команда, на которой стол падает, пропущена и не записана, ГМ видит чья она, следующая проходит', async () => {
  const running: ReturnType<typeof createRunning> & { skipped?: { what: string; at: number } } = { begin: vi.fn(() => undefined), end: vi.fn(), close() {} };
  vi.mocked(createRunning).mockReturnValueOnce(running);
  const { app, gm, player, code, path } = await open();
  const { key } = ack(await player.send({ type: 'join', code, color: colors[0], name: 'Туман', speed: 30 }));
  const roll = { type: 'roll', visibility: 'public', requestId: 'b0000000-0000-4000-8000-000000000001',
    roll: { kind: 'physical', total: 12, formula: '1d20', mode: 'normal' } } as const;
  const db = new DatabaseSync(path, { readOnly: true });
  const rows = () => db.prepare('SELECT count(*) AS n FROM journal').get()!.n;
  const before = rows();
  vi.mocked(running.begin).mockClear().mockImplementationOnce((_, what) => {
    running.skipped = { what, at: Date.now() };
    return 'skipped';
  });
  expect(await player.send(roll)).toEqual({ type: 'reject', reason: 'skipped' });
  expect(rows()).toBe(before);
  expect(gm.view.restarted).toEqual({ at: running.skipped!.at, skipped: 'Туман · Бросок' });
  ack(await player.send(roll));
  expect(rows()).toBe(Number(before) + 1);
  // У повтора тот же ключ. Выполненная команда и вход под подозрение не попадают.
  ack(await player.send(roll));
  ack(await (await connect(app)).send({ type: 'login', key: key! }));
  const keys = vi.mocked(running.begin).mock.calls.map(([key]) => key);
  expect([keys.length, new Set(keys).size]).toEqual([2, 1]);
  db.close();
});

it('ГМ читает по-русски и о пропущенном действии, которое не попадает в журнал', async () => {
  let skipped: { what: string; at: number } | undefined, falls = false;
  vi.mocked(createRunning).mockReturnValueOnce({
    begin(_, what) {
      if (!falls) return;
      skipped = { what, at: Date.now() };
      return 'skipped';
    },
    end() {}, close() {},
    get skipped() { return skipped; },
  });
  const { gm, player, code } = await setup();
  const hero = ack(await player.send({ type: 'join', code, color: colors[0], name: 'Мира', speed: 30 })).id!;
  const id = '00000000-0000-4000-8000-000000000001', at = { x: 0, y: 0 };
  const asked: Command[] = [
    { type: 'checkRoute', id, at, waypoints: [], revision: 0, initiativeRevision: 0, preview: { path: [at], cost: 0 } },
    { type: 'drag', id: null }, { type: 'signal', points: [at] }, { type: 'selectAddress', origin: 'http://192.168.1.10:8080' },
    { type: 'qr', show: true }, { type: 'selectScene', id }, { type: 'undo', id },
    { type: 'habit', id, chase: 'ask' },
    { type: 'battlePreview', id, context: id, card: 'укус', query: 'q', revision: 0, initiativeRevision: null, pick: {} },
    { type: 'answerPreview', id, context: id, prompt: id, point: at, query: 'q' },
  ];
  // Вход не проверяют: он сюда не доходит.
  expect(asked.map(cmd => cmd.type).sort()).toEqual(Object.entries(commands)
    .filter(([type, { entry }]) => !entry && type !== 'login').map(([type]) => type).sort());
  falls = true;
  const read = async (from: typeof gm, cmd: Command) => {
    skipped = undefined;
    const answer = await from.send(cmd);
    expect(answer).toEqual(cmd.type === 'battlePreview' || cmd.type === 'answerPreview'
      ? { type: 'ack', forecast: { query: 'q', legal: false, costs: [], targets: [] } }
      : { type: 'reject', reason: 'skipped' });
    await vi.waitFor(() => expect(gm.view.restarted?.skipped).toBe(skipped!.what));
    return skipped!.what;
  };
  const words: Record<string, string> = {};
  for (const cmd of asked) words[cmd.type] = await read(gm, cmd);
  for (const said of Object.values(words)) expect(said).toMatch(/^Мастер · [А-ЯЁ][А-ЯЁа-яё ]+$/);
  expect(words).toMatchObject({ undo: 'Мастер · Отмена' });
  expect(await read(player, { type: 'habit', id: hero, chase: 'ask' })).toBe('Мира · Настройки героя');
});

it('пока идёт возврат, кампанию не трогают и второй возврат не начинается, потом всё как было', async () => {
  const file = database(), app = Fastify(), keys = openKeys(file);
  const games = openGames(app, file, keys), change = vi.fn();
  games.register(() => games.initial, change, () => undefined);
  const ask = (payload: object | Buffer, suffix = '') => app.inject({ method: 'POST', url: base + suffix, payload, headers: {
    authorization: 'Bearer ' + keys.gm, 'if-match': String(games.view(games.initial).campaign.version),
    'content-type': Buffer.isBuffer(payload) ? 'application/zip' : 'application/json' } });
  let finish!: () => void;
  const back = games.alone(() => new Promise<void>(resolve => { finish = resolve; }));
  expect(games.returning).toBe(true);
  const message = 'Дождитесь конца возврата';
  for (const answer of [await ask(edit), await ask({ ...edit, kind: 'create' }), await ask({ kind: 'select', id: 'home' }), await ask({}, '/export'), await ask(Buffer.from('PK'), '/import')]) {
    expect([answer.statusCode, answer.json()]).toEqual([409, { message }]);
  }
  await expect(games.alone(async () => {})).rejects.toThrow(message);
  expect(games.returning).toBe(true);
  // До этого стол мог показать и готовую копию.
  change.mockClear();
  finish();
  await back;
  // Стол сам продолжает то, что ждало.
  expect(change).toHaveBeenCalledOnce();
  await expect(games.alone(async () => { throw Error('нет места'); })).rejects.toThrow('нет места');
  expect(games.returning).toBe(false);
  expect((await ask(edit)).statusCode).toBe(204);
  await app.close();
});
