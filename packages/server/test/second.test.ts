import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, statfsSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { readdir, stat, statfs } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import { afterEach, expect, it, vi } from 'vitest';
import { colors } from '@vtt/shared/table/protocol.ts';
import type { SaveKind, SavesInfo } from '@vtt/shared/table/saves.ts';
import { loadCampaign } from '../src/locations.ts';
import { defaultLimit, runPointJob, type Job, type Stored } from '../src/point-store.ts';
import { keepLibrary } from '../src/save-rules.ts';
import { disksOf } from '../src/save-second.ts';
import { ask } from '../src/second-disk.ts';
import { createTables } from '../src/schema.ts';
import { ack, database, savesOf, setup } from './table-fixture.ts';

vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, readFileSync: vi.fn(fs.readFileSync), statfsSync: vi.fn(fs.statfsSync), writeFileSync: vi.fn(fs.writeFileSync) };
});
vi.mock('node:fs/promises', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs/promises')>();
  return { ...fs, readdir: vi.fn(fs.readdir), stat: vi.fn(fs.stat), statfs: vi.fn(fs.statfs) };
});
const real = await vi.importActual<typeof import('node:fs')>('node:fs');
const promised = await vi.importActual<typeof import('node:fs/promises')>('node:fs/promises');
vi.setConfig({ testTimeout: 60_000 });
afterEach(() => {
  vi.useRealTimers();
  vi.mocked(readFileSync).mockReset().mockImplementation(real.readFileSync);
  vi.mocked(statfsSync).mockReset().mockImplementation(real.statfsSync);
  vi.mocked(writeFileSync).mockReset().mockImplementation(real.writeFileSync);
  vi.mocked(readdir).mockReset().mockImplementation(promised.readdir);
  vi.mocked(stat).mockReset().mockImplementation(promised.stat);
  vi.mocked(statfs).mockReset().mockImplementation(promised.statfs);
});

const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const second = 60_000, start = Date.parse('2026-12-24T18:00:00Z'), root = 'DndVtt-автокопии';

/** Кампания с копиями в первой папке и работа `mirror` во вторую. */
function world(heavy = 0) {
  const file = database(), home = dirname(file), folder = join(home, 'autosaves', 'home'), to = join(home, 'second', 'home');
  mkdirSync(dirname(to), { recursive: true });
  const campaign = loadCampaign(), db = () => new DatabaseSync(file), first = db();
  createTables(first, true);
  first.close();
  let n = 0;
  /** Новая строка в минуту `at` и её копия. heavy: своя карта такого веса. */
  function copy(at: number, kind: SaveKind = 'auto', more: Partial<Extract<Job, { kind: 'copy' }>> = {}) {
    const base = db();
    n++;
    campaign.rules = 'запись ' + n;
    if (heavy) {
      const source = randomBytes(heavy), id = sha(source);
      base.prepare('INSERT INTO map_sources VALUES (?, 100, 100, NULL, ?, ?)').run(id, randomBytes(100), source);
      Object.assign(campaign.scenes[0]!, { asset: id });
    }
    const time = start + at * second;
    base.prepare('INSERT INTO journal (id, action, snapshot, at) VALUES (?, ?, ?, ?)').run(n, 'edit', JSON.stringify(campaign), time);
    base.prepare('INSERT INTO steps VALUES (?, ?, ?, ?, ?, ?)').run(n, 'edit', time, JSON.stringify({ scene: 'Склеп', heroes: [] }), 0, n * second);
    base.close();
    const { made, warning } = runPointJob({ kind: 'copy', file, folder, game: 'home', rows: [{ kind }], ...more });
    expect(warning).toBeUndefined();
    return made![0]!;
  }
  const mirror = (more: object = {}) => runPointJob({ kind: 'mirror', folder, game: 'home', to, ...more } as Job);
  const files = (at = to) => readdirSync(at).sort().map(name => [name, statSync(join(at, name)).mtimeMs, statSync(join(at, name)).ino]);
  return { file, home, folder, to, copy, mirror, files };
}
const rows = (stored?: Stored[]) => stored!.map(r => [r.row, r.kind]);
const full = (folder: string, id: string) => runPointJob({ kind: 'read', folder, game: 'home', id });
/** Столько свободно, кроме запаса. */
const free = (bytes: () => number) => vi.mocked(statfsSync).mockImplementation(((path: string) =>
  ({ ...real.statfsSync(path, { bigint: true }), bsize: 1n, bavail: BigInt(bytes() + 64 * 1024 ** 2) })) as never);

it('везёт моменты и одну автокопию на двадцать минут, второй проход ничего не трогает', () => {
  const { copy, mirror, files, to } = world(), one = copy(1), two = copy(3), fight = copy(5, 'fight');
  // За эти двадцать минут там уже есть автокопия: следующая не нужна.
  const { stored, warning, note } = mirror();
  expect([warning, note, rows(stored)]).toEqual([undefined, undefined, [[3, 'fight'], [1, 'auto']]]);
  expect(stored!.map(r => r.id)).toEqual([fight, one]);
  expect(existsSync(join(to, two + '.point'))).toBe(false);
  // Части общие, и в папке нет ничего лишнего.
  const parts = new Set(stored!.flatMap(r => r.blobs.map(b => b.hash)));
  expect(readdirSync(to).filter(name => name.endsWith('.asset'))).toHaveLength(parts.size);
  expect(parts.size).toBeLessThan(stored!.reduce((sum, r) => sum + r.blobs.length, 0));
  for (const id of [fight, one]) expect(full(to, id).warning).toBeUndefined();
  const before = files();
  mirror();
  expect(files()).toEqual(before);
});

it('при малом пределе четыре прохода подряд ничего не меняют', () => {
  const { copy, mirror, files } = world(300_000), limit = 1_000_000;
  for (let n = 0; n < 8; n++) copy(n * 30, n % 3 ? 'auto' : 'fight');
  const { bytes, stored } = mirror({ limit });
  expect(bytes).toBeLessThanOrEqual(limit + 1000);
  expect(stored!.length).toBeGreaterThanOrEqual(3);
  const before = files();
  for (let n = 0; n < 4; n++) mirror({ limit });
  expect(files()).toEqual(before);
});

it('обрыв посреди части: прежние копии целы, следующий проход доделывает и убирает обрывок', () => {
  const { copy, mirror, to } = world(200_000), old = copy(1, 'fight');
  mirror();
  const next = copy(40, 'fight');
  let left = 2;
  vi.mocked(writeFileSync).mockImplementation((path, data, options) => {
    if (String(path).startsWith(to) && !left--) {
      real.writeFileSync(path, (data as Uint8Array).subarray(0, 100), options);
      throw Object.assign(Error('pulled out'), { code: 'EIO' });
    }
    return real.writeFileSync(path, data, options);
  });
  expect(mirror()).toMatchObject({ warning: expect.any(String), reason: 'диск не отвечает' });
  expect(readdirSync(to).some(name => name.endsWith('.partial'))).toBe(true);
  expect(existsSync(join(to, next + '.point'))).toBe(false);
  expect(full(to, old).warning).toBeUndefined();
  vi.mocked(writeFileSync).mockImplementation(real.writeFileSync);
  expect(mirror().stored!.map(r => r.id)).toEqual([next, old]);
  expect(readdirSync(to).some(name => name.endsWith('.partial'))).toBe(false);
  expect(full(to, next).warning).toBeUndefined();
});

it('часть в первой папке не прочиталась: это не «всё скопировано», следующий проход довозит', () => {
  const { copy, mirror, folder, to } = world(), id = copy(1, 'own');
  vi.mocked(readFileSync).mockImplementation(((path: string, options?: never) => {
    if (String(path).startsWith(folder) && String(path).endsWith('.asset')) throw Object.assign(Error('busy'), { code: 'EBUSY' });
    return real.readFileSync(path, options);
  }) as never);
  const result = mirror();
  expect(result).toMatchObject({ warning: expect.any(String), unread: true, stored: [] });
  vi.mocked(readFileSync).mockImplementation(real.readFileSync);
  expect(mirror().warning).toBeUndefined();
  expect(existsSync(join(to, id + '.point'))).toBe(true);
});

it('диск не отдаёт копию: она не пропала и не испорчена', () => {
  const { copy, folder } = world(), id = copy(1, 'own'), job = { folder, game: 'home' };
  const fail = (suffix: string, code: string) => vi.mocked(readFileSync).mockImplementation(((path: string, options?: never) => {
    if (String(path).startsWith(folder) && String(path).endsWith(suffix)) throw Object.assign(Error(code), { code, syscall: 'read' });
    return real.readFileSync(path, options);
  }) as never);
  fail('.point', 'EIO');
  expect(runPointJob({ ...job, kind: 'list' })).toMatchObject({ stored: [], unread: true, reason: 'диск не отвечает' });
  fail('.asset', 'EBUSY');
  expect(runPointJob({ ...job, kind: 'read', id })).toMatchObject({ warning: expect.any(String), unread: true });
  vi.mocked(readFileSync).mockImplementation(real.readFileSync);
  expect(runPointJob({ ...job, kind: 'list' })).not.toHaveProperty('unread');
  for (const name of readdirSync(folder)) if (name.endsWith('.asset')) writeFileSync(join(folder, name), 'порча');
  expect(runPointJob({ ...job, kind: 'read', id })).toEqual({ warning: expect.stringContaining('повреждено'), reason: undefined });
});

it('часть пропала или испорчена в первой папке: называется только то, чего во второй нет', () => {
  const { copy, mirror, folder, to } = world(100_000), one = copy(1, 'own', { rows: [{ kind: 'own', name: 'Раз' }] });
  expect(mirror().spoilt).toBeUndefined();
  // Уже уехавшему порча в первой папке не помеха.
  const [first] = mirror().stored!;
  for (const b of first!.blobs) unlinkSync(join(folder, b.hash + '.asset'));
  expect(mirror()).not.toHaveProperty('spoilt');
  const two = copy(40, 'own', { rows: [{ kind: 'own', name: 'Два' }] });
  const map = runPointJob({ kind: 'list', folder, game: 'home' }).stored!.find(r => r.id === two)!.blobs;
  unlinkSync(join(folder, map.find(b => !first!.blobs.some(a => a.hash === b.hash))!.hash + '.asset'));
  const result = mirror();
  expect([result.warning, result.spoilt?.map(s => s.name)]).toEqual([undefined, ['Два']]);
  expect([one, two].map(id => existsSync(join(to, id + '.point')))).toEqual([true, false]);
});

it('копия прежней сборки не едет никуда и цела, чужое во второй папке не тронуто', () => {
  const { copy, mirror, folder, to } = world(), id = copy(1), path = join(folder, id + '.point');
  // Так выглядит копия версии 3: без описания момента.
  const { layout: _, kind: _k, at: _a, day: _d, about: _b, played: _p, log: _l, apart: _t, ...former } = JSON.parse(readFileSync(path, 'utf8'));
  const text = JSON.stringify({ ...former, format: 3 }), old = sha(text);
  unlinkSync(path);
  writeFileSync(join(folder, old + '.point'), text);
  const next = copy(40);
  mkdirSync(to);
  writeFileSync(join(to, 'отпуск.jpg'), 'чужое');
  const { stored } = mirror();
  expect(stored!.map(r => r.id)).toEqual([next]);
  expect(readdirSync(to)).toContain('отпуск.jpg');
  expect(mirror({ to: join(dirname(to), 'всё'), all: true }).stored!.map(r => r.id)).toEqual([next]);
  expect(existsSync(join(folder, old + '.point'))).toBe(true);
});

it('на полной флешке сначала уходит лишнее, но не последние три целые копии', () => {
  const heavy = 300_000, { copy, mirror, to } = world(heavy), limit = 4.5 * heavy;
  // Каждая — в свои двадцать минут, у каждой своя карта: в предел входят четыре.
  for (let n = 0; n < 4; n++) copy(n * 30, 'fight', { limit: defaultLimit });
  expect(mirror({ limit }).stored).toHaveLength(4);
  const next = copy(4 * 30, 'fight');
  // Места на флешке ровно на то, что там лежит, и ещё чуть-чуть.
  const size = () => readdirSync(to).reduce((sum, name) => sum + statSync(join(to, name)).size, 0), most = size() + 50_000;
  free(() => most - size());
  const { stored, warning } = mirror({ limit });
  expect(warning).toBeUndefined();
  expect(stored!.map(r => r.row)).toEqual([5, 4, 3, 2]);
  expect(stored![0]!.id).toBe(next);
  // Места нет совсем: ничего не отдано впустую, причина названа.
  copy(5 * 30, 'fight');
  free(() => -2 * heavy);
  const refused = mirror({ limit });
  expect([refused.warning, refused.reason]).toEqual([expect.stringContaining('мало места'), 'на диске мало места']);
  expect(refused.stored!.map(r => r.row)).toEqual([5, 4, 3, 2]);
});

it('копии библиотеки: последние три и последняя за каждый из десяти дней', () => {
  const list = Array.from({ length: 30 }, (_, n): Stored => ({ id: String(n).padStart(64, '0'), row: n + 1, kind: 'auto', hash: '', at: n, day: `2026-12-${10 + Math.floor(n / 2)}`, blobs: [], size: 1 }));
  expect([...keepLibrary(list)].map(id => Number(id)).sort((a, b) => b - a)).toEqual([29, 28, 27, 25, 23, 21, 19, 17, 15, 13, 11]);
});

const info = async (call: ReturnType<typeof savesOf>): Promise<SavesInfo> => (await call()).json();
const reached = (call: ReturnType<typeof savesOf>, state: string) =>
  vi.waitFor(async () => { const now = await info(call); expect(now.second?.state).toBe(state); return now; }, { timeout: 30_000, interval: 50 });
const save = (name: string) => ({ kind: 'save', name });
const tableOf = (path: string): string => JSON.parse(readFileSync(join(dirname(path), 'saves.json'), 'utf8')).table;

it('флешку вынули и вернули: игра идёт, ГМ предупреждён, недостающее докопировано', async () => {
  vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
  const path = database(), stick = join(dirname(path), 'флешка'), table = await setup(path), { gm } = table, call = savesOf(table);
  expect((await info(call)).second).toBeUndefined();
  const chosen = await call({ kind: 'second', path: stick });
  expect([chosen.statusCode, chosen.json().info.second.path]).toEqual([200, stick]);
  await call(save('Раз'));
  const place = join(stick, root, tableOf(path), 'home');
  // «ok» без времени — нести ещё нечего.
  const ready = await vi.waitFor(async () => {
    const list = await info(call);
    expect(list.second).toEqual({ path: stick, state: 'ok', at: expect.any(Number) });
    return list;
  }, 30_000);
  await vi.waitFor(() => expect(readdirSync(place).filter(name => name.endsWith('.point'))).toContain(ready.rows[0]!.id + '.point'), 30_000);
  expect(existsSync(join(stick, root, tableOf(path), 'library'))).toBe(true);

  renameSync(stick, stick + '-нет');
  for (const name of ['Два', 'Три']) expect((await call(save(name))).statusCode).toBe(200);
  ack(await gm.send({ type: 'curtain', closed: true }));
  const lost = await reached(call, 'lost');
  expect(lost.rows.filter(r => r.kind === 'own').map(r => r.name)).toEqual(['Три', 'Два', 'Раз']);
  await vi.waitFor(() => expect(gm.view.saved?.bad).toBe('Вторая папка недоступна. Вставьте флешку или выберите другую'), 10_000);
  expect(existsSync(stick)).toBe(false);

  renameSync(stick + '-нет', stick);
  await vi.advanceTimersByTimeAsync(60_000);
  await reached(call, 'ok');
  for (const { id } of lost.rows) expect(existsSync(join(place, id + '.point'))).toBe(true);
  await vi.waitFor(() => expect(gm.view.saved).not.toHaveProperty('bad'), 10_000);
  // «Не нужно»: папка остаётся, стол её больше не ищет.
  expect((await call({ kind: 'second', path: null })).json().info).not.toHaveProperty('second');
  expect(existsSync(place)).toBe(true);
});

it('часть испорчена в первой папке: ГМ не видит «Всё скопировано», а читает, какое сохранение не уехало', async () => {
  const path = database(), stick = join(dirname(path), 'флешка'), table = await setup(path), call = savesOf(table);
  await call(save('Раз'));
  const first = join(dirname(path), 'autosaves', 'home');
  const [point] = await vi.waitFor(() => {
    const { stored } = runPointJob({ kind: 'list', folder: first, game: 'home' });
    expect(stored!.map(r => r.name)).toContain('Раз');
    return stored!.filter(r => r.name === 'Раз');
  }, 30_000);
  const part = join(first, point!.blobs[0]!.hash + '.asset');
  writeFileSync(part, Buffer.alloc(statSync(part).size));
  await call({ kind: 'second', path: stick });
  const now = await vi.waitFor(async () => {
    const answer = await info(call);
    expect(answer.second?.note).toBeDefined();
    return answer;
  }, { timeout: 30_000, interval: 50 });
  expect(now.second).toMatchObject({ state: 'late', note: 'Сохранение «Раз» повреждено на этом компьютере и во вторую папку не скопировано' });
  expect(existsSync(join(stick, root, tableOf(path), 'home', point!.id + '.point'))).toBe(false);
  // Удалили испорченное: копировать больше нечего.
  expect((await call({ kind: 'delete', id: point!.id })).statusCode).toBe(200);
  expect((await reached(call, 'ok')).second).not.toHaveProperty('note');
});

it('не та папка: отказ словами, прежний выбор цел', async () => {
  const path = database(), good = join(dirname(path), 'копии'), table = await setup(path), call = savesOf(table);
  await call({ kind: 'second', path: good });
  const file = join(dirname(path), 'файл');
  writeFileSync(file, '');
  for (const wrong of ['..', '\\\\host\\share', '//host/share', 'D:rel']) {
    const answer = await call({ kind: 'second', path: wrong });
    expect([answer.statusCode, answer.json()]).toEqual([409, { message: 'Укажите полный путь к папке на этом компьютере' }]);
  }
  // Суперпользователю запрет на запись не помеха, а внутри файла папку не создаст никто.
  for (const wrong of [file, join(file, 'внутри')]) {
    const answer = await call({ kind: 'second', path: wrong });
    expect([answer.statusCode, answer.json()]).toEqual([409, { message: 'В эту папку нельзя записать' }]);
  }
  expect((await info(call)).second!.path).toBe(good);
});

it('удалённое без флешки исчезает и с неё, а копия только с флешки возвращается в первую папку', async () => {
  const path = database(), stick = join(dirname(path), 'флешка'), table = await setup(path), call = savesOf(table);
  await call({ kind: 'second', path: stick });
  await call(save('Лишнее'));
  await call(save('Нужное'));
  const { rows } = await reached(call, 'ok'), place = join(stick, root, tableOf(path), 'home'), first = join(dirname(path), 'autosaves', 'home');
  const [gone, kept] = ['Лишнее', 'Нужное'].map(name => rows.find(r => r.name === name)!.id);
  await vi.waitFor(() => { for (const id of [gone, kept]) expect(existsSync(join(place, id + '.point'))).toBe(true); }, 30_000);
  renameSync(stick, stick + '-нет');
  expect((await call({ kind: 'delete', id: gone })).json().info.rows.map((r: { id: string }) => r.id)).not.toContain(gone);
  await table.app.close();

  // Первую папку за это время почистили, флешку вставили.
  unlinkSync(join(first, kept + '.point'));
  renameSync(stick + '-нет', stick);
  const next = await setup(path), again = savesOf(next), list = await reached(again, 'ok');
  expect(existsSync(join(place, gone + '.point'))).toBe(false);
  expect(list.rows.map(r => r.id)).not.toContain(gone);
  expect(list.rows.find(r => r.id === kept)).toMatchObject({ name: 'Нужное', only: 'second' });

  const { GamePoints } = await import('../src/points.ts'), points = new GamePoints(path, 'home');
  points.limits = { limit: defaultLimit, table: tableOf(path), second: stick };
  const saved = await points.read(kept!);
  expect(saved).toHaveProperty('snapshot');
  expect(existsSync(join(first, kept + '.point'))).toBe(true);
  expect(readdirSync(dirname(first)).filter(name => name.startsWith('.take-'))).toEqual([]);
  // Своё только с флешки тоже удаляется.
  expect((await again({ kind: 'delete', id: kept })).statusCode).toBe(200);
  await vi.waitFor(() => expect(existsSync(join(place, kept + '.point'))).toBe(false), 30_000);
});

it('правка моба через минуту лежит в копии библиотеки вместе с картинкой', async () => {
  const path = database(), { app, key } = await setup(path), library = join(dirname(path), 'autosaves', 'library');
  const points = () => existsSync(library) ? readdirSync(library).filter(name => name.endsWith('.point')) : [];
  await vi.waitFor(() => expect(points()).toHaveLength(1), 30_000);
  const sharp = (await import('sharp')).default;
  const image = 'data:image/jpeg;base64,' + (await sharp({ create: { width: 32, height: 32, channels: 3, background: 'red' } }).jpeg().toBuffer()).toString('base64');
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  const answer = await app.inject({ method: 'POST', url: '/api/table/library', headers: { authorization: 'Bearer ' + key },
    payload: { kind: 'portrait', name: 'Гоблин', note: '', image } });
  expect(answer.statusCode, answer.body).toBe(200);
  await vi.advanceTimersByTimeAsync(59_000);
  expect(points()).toHaveLength(1);
  await vi.advanceTimersByTimeAsync(2000);
  vi.useRealTimers();
  await vi.waitFor(() => expect(points()).toHaveLength(2), 30_000);
  const { stored } = runPointJob({ kind: 'list', folder: library, game: 'library' }), [last] = stored!;
  const part = (hash: string) => readFileSync(join(library, hash + '.asset')), state = JSON.parse(gunzipSync(part(last!.blobs[0]!.hash)).toString());
  const [mob] = JSON.parse(gunzipSync(part(state.apart.gm_library)).toString());
  expect(part(mob.image).toString()).toBe(image);
  expect(JSON.parse(gunzipSync(part(state.apart.games)).toString())).toMatchObject([{ id: 'home' }]);
  // Ничего не изменилось: закрыли, открыли — новой копии нет.
  await app.close();
  const before = readdirSync(library).sort();
  await (await setup(path)).app.close();
  expect(readdirSync(library).sort()).toEqual(before);
});

it('прежние папки двух кампаний переехали в списки, сами целы, вторая папка — корень первой', async () => {
  const path = database(), home = dirname(path), table = await setup(path), { app, gm, key } = table;
  await savesOf(table)(save('Старое в первой'));
  expect((await app.inject({ method: 'POST', url: '/api/table/campaigns', payload: { kind: 'create', name: 'Вторая', rules: '' },
    headers: { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version) } })).statusCode).toBe(204);
  const other = gm.view.campaign!.id;
  await savesOf(table)(save('Старое во второй'));
  await app.close();
  // Так копии лежали у прежней программы: только в выбранной папке, у каждой кампании в своей.
  const roots = [join(home, 'диск-1'), join(home, 'диск-2')], games = ['home', other];
  const places = games.map((game, i) => join(roots[i]!, root, 'abcdef0123456789', game)), was: string[][] = [];
  games.forEach((game, i) => {
    mkdirSync(dirname(places[i]!), { recursive: true });
    renameSync(join(home, 'autosaves', game), places[i]!);
    was.push(readdirSync(places[i]!).sort());
    writeFileSync((i ? path + '.' + other + '.sqlite' : path) + '.points-dir', places[i]!);
  });
  const settings = JSON.parse(readFileSync(join(home, 'saves.json'), 'utf8'));
  expect(settings).not.toHaveProperty('second');
  const next = await setup(path), list = await reached(savesOf(next), 'ok');
  expect(list.rows.find(r => r.name === 'Старое во второй')).toBeDefined();
  expect(list.second!.path).toBe(roots[0]);
  games.forEach((game, i) => {
    const { stored } = runPointJob({ kind: 'list', folder: join(home, 'autosaves', game), game });
    const names = was[i]!.filter(name => name.endsWith('.point')).map(name => name.slice(0, 64));
    expect(stored!.map(r => r.id)).toEqual(expect.arrayContaining(names));
    expect(readdirSync(places[i]!).sort()).toEqual(was[i]);
  });
  expect(readdirSync(home).filter(name => name.endsWith('.points-dir'))).toEqual([]);
  expect(readdirSync(join(home, 'autosaves')).filter(name => name.startsWith('.take-'))).toEqual([]);
});

it('ни ключей, ни кода во второй папке нет', async () => {
  const path = database(), stick = join(dirname(path), 'облако'), table = await setup(path), { gm, player, key, code } = table, call = savesOf(table);
  const { key: seat } = ack(await player.send({ type: 'join', code, name: 'Мира', speed: 30, color: colors[0] }));
  const roll = { type: 'roll', visibility: 'public', requestId: randomUUID(), roll: { kind: 'physical', total: 12, formula: '1d20', mode: 'normal' } } as const;
  ack(await player.send(roll));
  const { displayKey, invite } = gm.view;
  await call({ kind: 'second', path: stick });
  await call(save('Общая папка'));
  await reached(call, 'ok');
  await table.app.close();
  const all = readdirSync(stick, { recursive: true, withFileTypes: true }).filter(entry => entry.isFile());
  expect(all.length).toBeGreaterThan(5);
  const text = all.map(({ parentPath, name }) => {
    const data = readFileSync(join(parentPath, name));
    return name + (data[0] === 0x1f && data[1] === 0x8b ? gunzipSync(data) : data).toString();
  }).join('\n');
  expect(text).toContain('Мира');
  for (const secret of [seat!, key, displayKey!, invite!]) expect(text).not.toContain(secret);
  expect(text).not.toMatch(new RegExp(`"(?:code|invite)":"?${code}`));
});

// Диск здесь ненастоящий, а Windows спрашивает о буквах.
it.skipIf(process.platform === 'win32')('флешку сменили под той же буквой: пропавший, но подключённый диск выбирают кнопкой', async () => {
  const path = database(), stick = join(dirname(path), 'x'), first = await setup(path);
  await first.app.close();
  const file = join(dirname(path), 'saves.json');
  writeFileSync(file, JSON.stringify({ ...JSON.parse(readFileSync(file, 'utf8')), second: stick }));
  // Другая флешка на прежнем месте: диск есть, папки с копиями на нём нет.
  mkdirSync(stick);
  const lists: Record<string, string[]> = { '/mnt': ['..' + stick], '/media': [], '/run/media': [] };
  vi.mocked(readdir).mockImplementation((async (at: string, ...rest: never[]) => lists[at] ?? promised.readdir(at, ...rest)) as never);
  vi.mocked(stat).mockImplementation((async (at: string, ...rest: never[]) => at === stick ? { isDirectory: () => true, dev: -5 } : promised.stat(at, ...rest)) as never);
  vi.mocked(statfs).mockImplementation((async (at: string, ...rest: never[]) => at === stick ? { bavail: 9e9, bsize: 1 } : promised.statfs(at, ...rest)) as never);
  const call = savesOf(await setup(path)), paths = ({ disks }: SavesInfo) => disks.map(d => d.path);
  await reached(call, 'lost');
  await vi.waitFor(async () => expect(paths(await info(call))).toEqual([stick]), 10_000);

  const chosen = await call({ kind: 'second', path: stick });
  expect([chosen.statusCode, chosen.json().info.second.state, paths(chosen.json().info)]).toEqual([200, 'late', []]);
  expect(paths(await reached(call, 'ok'))).toEqual([]);

  // Вынули совсем: диск не предлагают, хотя минуту назад он был.
  lists['/mnt'] = [];
  renameSync(stick, stick + '-нет');
  await call(save('Без флешки'));
  expect(paths(await reached(call, 'lost'))).toEqual([]);
});

it('находит диски: буквы Windows и подключённое в Linux, без диска программы и без тесных', async () => {
  const gigabyte = 1024 ** 3, room: Record<string, number> = { 'D:\\': 5, 'E:\\': 0.5, 'C:\\': 90, '/media/usb': 7, '/media/mira/STICK': 3, '/mnt/data': 9 };
  vi.mocked(statfs).mockImplementation((async (path: string) => ({ bavail: (room[path] ?? 100) * gigabyte, bsize: 1 })) as never);
  vi.mocked(readdir).mockImplementation((async (path: string) => {
    if (['C:\\', 'D:\\', 'E:\\'].includes(path)) return [];
    const known: Record<string, string[]> = { '/media': ['usb', 'mira'], '/media/usb': ['фото'], '/media/mira': ['STICK'], '/mnt': ['data', 'пусто'] };
    if (known[path]) return known[path];
    throw Error('ENOENT');
  }) as never);
  const device: Record<string, number> = { '/media/usb': 2, '/media/usb/фото': 2, '/media/mira/STICK': 3, '/mnt/data': 4 };
  vi.mocked(stat).mockImplementation((async (path: string) => ({ isDirectory: () => true, dev: device[path] ?? 1 })) as never);
  expect(await disksOf('win32', 'C:\\Стол\\rehearsal.sqlite')).toEqual([{ path: 'D:\\', free: 5 * gigabyte }]);
  // Пути Linux собирает сама система.
  if (process.platform !== 'win32') expect(await disksOf('linux', '/srv/rehearsal.sqlite')).toEqual(
    [['/media/usb', 7], ['/mnt/data', 9], ['/media/mira/STICK', 3]].map(([path, free]) => ({ path, free: Number(free) * gigabyte })));
});

it('зависший диск держит один вопрос, а не новый каждый раз', async () => {
  const hang = vi.fn(() => new Promise<never>(() => {}));
  for (let n = 0; n < 3; n++) await expect(ask('сеть', hang, 20)).rejects.toThrow('No answer');
  expect(hang).toHaveBeenCalledTimes(1);
});
