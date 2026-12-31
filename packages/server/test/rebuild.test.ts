import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it } from 'vitest';
import { runPointJob } from '../src/point-store.ts';
import { activeGame, copiedName, goodCopies, inspect, offersFor, openNext, rebuild, SaveError, troubleOf } from '../src/rebuild.ts';
import { createTables, openMain, schemaVersion, tooNew } from '../src/schema.ts';
import { battle } from './battle-fixture.ts';
import { ack, connect, database, lastSave, setup } from './table-fixture.ts';
import { create, select, save, spoil, sql, spoilTable, highest, aside, games } from './rebuild-fixture.ts';

/** Чем SQLite отвечает на этот файл. */
function errorOf(file: string): unknown {
  try {
    const db = new DatabaseSync(file, { readOnly: true });
    try { db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get(); db.prepare('PRAGMA integrity_check').get(); } finally { db.close(); }
  } catch (error) { return error; }
}
const mob = (id: string, image: string | null = null) => ({ id, details: JSON.stringify({ name: id }), search: id, updatedAt: 1, usedAt: null, preview: null, image });
const addMob = (file: string, id: string, image?: string) => sql(file, db => {
  const row = mob(id, image);
  db.prepare('INSERT INTO gm_library (id, details, search, updatedAt, usedAt, preview, image) VALUES (?, ?, ?, ?, ?, ?, ?)').run(...Object.values(row));
});
const mobs = (file: string) => sql(file, db => db.prepare('SELECT id, image FROM gm_library ORDER BY id').all());

it('три кампании, первая испорчена: игра с копии, список и мобы целы, телефон входит сам, старый удар отменяется', async () => {
  const path = database(), picture = 'data:image/png;base64,' + 'A'.repeat(30_000);
  const game = await battle({ path }), { gm, player, app } = game;
  await game.turn(game.foe);
  ack(await game.strike());
  const seat = player.traffic.flatMap(m => m.type === 'ack' && m.key ? [m.key] : [])[0]!;
  const requestId = randomUUID(), roll = { type: 'roll', visibility: 'public', requestId, roll: { kind: 'physical', total: 12, formula: '1d20', mode: 'normal' } } as const;
  ack(await player.send(roll));
  await save(game, 'До беды');
  const second = await create(game, 'Склеп');
  // The fixture inserts a large row directly, unlike the library API it cannot signal libraryChanged.
  // The following real change to the shared list marks this version for copying on close.
  addMob(path, 'Мой моб', picture);
  const third = await create(game, 'Башня');
  expect((await select(game, 'home')).statusCode).toBe(204);
  const entry = gm.view.log!.findLast(e => e.cause === 'battle')!;
  expect(entry).toBeDefined();
  await save(game, 'После моба');
  await app.close();
  const before = { state: lastSave(path), ...highest(path) } as { state: ReturnType<typeof lastSave>; journal: number; log: number }, keys = readFileSync(path + '.keys.json');
  spoil(path);
  writeFileSync(path + '-wal', 'чужой хвост');
  const trouble = troubleOf(errorOf(path), 'home', path)!;
  expect(trouble).toMatchObject({ kind: 'damaged', game: 'home', file: path, message: expect.stringMatching(/^Файл кампании.* повреждён\.$/) });
  await expect(setup(path)).rejects.toMatchObject({ trouble: { kind: 'damaged', game: 'home' } });

  const [copy] = await goodCopies(path, 'home');
  await rebuild(path, 'home', copy!.id);
  expect(aside(path)).toEqual(expect.arrayContaining([basename(path), basename(path) + '-wal']));
  expect(existsSync(path + '-wal') || existsSync(path + '.running') || existsSync(path + '.rebuilt')).toBe(false);
  expect(readFileSync(path + '.keys.json')).toEqual(keys);
  expect(games(path)).toEqual([{ id: 'home', name: expect.any(String), active: 1 }, { id: second, name: 'Склеп', active: 0 }, { id: third, name: 'Башня', active: 0 }]);
  expect(mobs(path)).toEqual([{ id: 'Мой моб', image: picture }]);
  expect(lastSave(path)).toEqual(before.state);
  const after = highest(path);
  expect(Number(after.journal)).toBeGreaterThan(before.journal);
  expect(Number(after.log)).toBeGreaterThan(before.log);

  const next = await setup(path), phone = await connect(next.app);
  ack(await phone.send({ type: 'login', key: seat }));
  expect(phone.view.self).toBe(game.hero);
  // Ответ на прежнюю команду потерялся: она уже выполнена.
  const rolls = highest(path).journal;
  ack(await phone.send(roll));
  expect(highest(path).journal).toBe(rolls);
  expect(next.gm.view.log!.some(e => e.title.startsWith('Продолжено с копии'))).toBe(true);
  ack(await next.gm.send({ type: 'undo', id: entry.id, context: next.gm.view.locationId }));
  expect(next.gm.view.log!.at(-1)!.undoes).toBe(entry.id);
  expect((await select(next, third)).statusCode).toBe(204);
});

it('первая копия испорчена — взята следующая, без копий — пустая первая, соседние на месте', async () => {
  const path = database(), table = await setup(path);
  const one = await save(table, 'Раз');
  ack(await table.gm.send({ type: 'curtain', closed: true }));
  const two = await save(table, 'Два'), second = await create(table, 'Склеп');
  await select(table, 'home');
  await table.app.close();
  const folder = join(dirname(path), 'autosaves', 'home');
  const rows = await goodCopies(path, 'home'), at = rows.findIndex(row => row.id === two.id);
  // Всё новее «Раз»: описания целы, а части нет.
  const kept = new Set<string>(JSON.parse(readFileSync(join(folder, one.id + '.point'), 'utf8')).blobs.map((b: { hash: string }) => b.hash));
  for (const row of rows.slice(0, at + 1)) {
    const [state] = JSON.parse(readFileSync(join(folder, row.id + '.point'), 'utf8')).blobs;
    if (!kept.has(state.hash)) writeFileSync(join(folder, state.hash + '.asset'), Buffer.alloc(state.bytes, 1));
  }
  expect((await goodCopies(path, 'home'))[0]!.id).toBe(one.id);

  spoil(path);
  // Негодную выбрать нельзя: отказ, файл на месте.
  const broken = readFileSync(path);
  await expect(rebuild(path, 'home', two.id)).rejects.toThrow('Сохранение повреждено');
  expect([readFileSync(path).equals(broken), aside(path)]).toEqual([true, []]);
  rmSync(folder, { recursive: true });
  expect(await goodCopies(path, 'home')).toEqual([]);
  await rebuild(path, 'home', '');
  expect(aside(path)).toContain(basename(path));
  expect(games(path)).toMatchObject([{ id: 'home', name: 'Первая кампания' }, { id: second, name: 'Склеп' }]);
  expect(lastSave(path)).toMatchObject({ curtain: true, name: 'Первая кампания' });
  const next = await setup(path);
  if (next.gm.view.campaign!.id !== second) expect((await select(next, second)).statusCode).toBe(204);
  expect(next.gm.view.campaign!.name).toBe('Склеп');
});

it('список не читается совсем: кампании найдены на диске, открыта та же, мобы — из копии', async () => {
  const path = database(), table = await setup(path);
  addMob(path, 'Из копии', 'data:image/png;base64,AAAA');
  await save(table, 'С мобом');
  const second = await create(table, 'Склеп'), third = await create(table, 'Башня');
  await select(table, second);
  await table.app.close();
  // Созданная и не начатая: программу убили до первой строки.
  sql(path + '.' + randomUUID() + '.sqlite', db => createTables(db));
  writeFileSync(path, 'не база '.repeat(20));
  const [copy] = await goodCopies(path, 'home');
  await rebuild(path, 'home', copy!.id);
  expect(games(path).toSorted((a, b) => String(a.name).localeCompare(String(b.name)))).toEqual([
    { id: third, name: 'Башня', active: 0 }, { id: 'home', name: 'Первая кампания', active: 0 }, { id: second, name: 'Склеп', active: 1 }]);
  expect(mobs(path)).toEqual([{ id: 'Из копии', image: 'data:image/png;base64,AAAA' }]);
  expect((await setup(path)).gm.view.campaign!.id).toBe(second);
});

it('у библиотеки есть своя копия — она новее той, что в копии кампании', async () => {
  const path = database(), table = await setup(path);
  await save(table, 'Без моба');
  await table.app.close();
  const [copy] = await goodCopies(path, 'home');
  // Моб появился после последней копии кампании.
  addMob(path, 'Своя копия', 'data:image/png;base64,BBBB');
  expect(runPointJob({ kind: 'library', file: path, folder: join(dirname(path), 'autosaves', 'library'), game: 'library' }).made).toHaveLength(1);
  writeFileSync(path, 'не база '.repeat(20));
  await rebuild(path, 'home', copy!.id);
  expect(mobs(path)).toEqual([{ id: 'Своя копия', image: 'data:image/png;base64,BBBB' }]);
});

it('имя пропавшей кампании берётся из копий, и то, что первой дала программа', async () => {
  const path = database(), table = await setup(path);
  const id = await create(table, 'Склеп');
  await select(table, 'home');
  await save(table, 'Перед пропажей');
  await table.app.close();
  for (const name of [path, `${path}.${id}.sqlite`]) for (const part of ['', '-wal', '-shm']) rmSync(name + part, { force: true });
  expect([await copiedName(path, 'home'), await copiedName(path, id)]).toEqual(['Первая кампания', 'Склеп']);
});

it('причина названа точно', () => {
  const path = database();
  writeFileSync(path, 'x'.repeat(100));
  expect(errorOf(path)).toMatchObject({ errcode: 26 });
  expect(troubleOf(errorOf(path), 'home', path)).toEqual({ kind: 'damaged', game: 'home', file: path, message: 'Файл кампании повреждён.' });
  const lost = path + '.' + randomUUID() + '.sqlite', id = lost.slice(path.length + 1, -7);
  expect(troubleOf(errorOf(lost), id, lost)).toEqual({ kind: 'missing', game: id, file: lost, message: 'Файл кампании не найден.' });
  expect(existsSync(lost)).toBe(false);
  // Файл на месте, но не открывается: он может быть цел.
  rmSync(path);
  mkdirSync(path);
  const refusal = (() => { try { inspect(path, 'home'); } catch (error) { return error; } })();
  expect(refusal).toMatchObject({ trouble: { kind: 'damaged', maybeWhole: true, message: expect.stringMatching(/^(?:Диск не отдаёт файл кампании|Файл кампании не открывается)\./) } });
  rmSync(path, { recursive: true });
  sql(path, db => {
    createTables(db, true);
    db.prepare("INSERT INTO journal (action, snapshot, at) VALUES ('start', ?, 7)").run(JSON.stringify({ name: 'Склеп' }));
    db.exec('PRAGMA user_version=' + (schemaVersion + 1));
  });
  expect(() => inspect(path, 'home')).toThrow(SaveError);
  expect(troubleOf(Error(tooNew), 'home', path)).toEqual({ kind: 'newer', game: 'home', name: 'Склеп', file: path, last: 7, message: tooNew });
  // Место, права и чужие ошибки — не порча. Только если файл так и не открылся.
  for (const errcode of [8, 10, 14, 13]) expect(troubleOf({ errcode }, 'home', path)).toBeUndefined();
  expect(troubleOf({ errcode: 10 | 3 << 8 }, 'home', path, true)).toMatchObject({ kind: 'damaged', maybeWhole: true });
  expect(troubleOf({ errcode: 13 }, 'home', path, true)).toBeUndefined();
  expect(troubleOf(Error('другое'), 'home', path)).toBeUndefined();
  sql(path, db => db.exec(`PRAGMA user_version=${schemaVersion}; UPDATE journal SET snapshot='{"name":'`));
  expect(() => inspect(path, 'home')).toThrow('повреждён');
  sql(path, db => { db.exec('DROP TABLE journal'); openMain(db); });
  expect(() => inspect(path, 'home')).toThrow('повреждён');
});

it('страница починки: испорчен первый файл, остальные кампании названы, выбранная откроется', async () => {
  const path = database(), table = await setup(path), one = await save(table, 'Раз');
  const second = await create(table, 'Склеп'), third = await create(table, 'Башня');
  await table.app.close();
  expect(activeGame(path)).toMatchObject({ id: third, name: 'Башня' });
  // Открытая тоже не цела: пока список читается, она названа вместе с причиной. Без списка узнать её не по чему.
  const tower = `${path}.${third}.sqlite`, whole = readFileSync(tower);
  writeFileSync(tower, Buffer.alloc(whole.length));
  expect((await offersFor(path, 'home')).open).toEqual({ id: third, name: 'Башня', trouble: expect.stringMatching(/^Файл кампании.* повреждён\.$/) });
  spoilTable(path, 'games');
  expect((await offersFor(path, 'home')).open).toBeUndefined();
  writeFileSync(tower, whole);
  const { copies, others, open } = await offersFor(path, 'home');
  expect(copies.map(row => row.id)).toContain(one.id);
  // Последняя открытая сверху. Имена взяты из самих файлов: список не читается.
  expect(others).toEqual([{ id: third, name: 'Башня', at: expect.any(Number) }, { id: second, name: 'Склеп', at: expect.any(Number) }]);
  expect(open).toEqual({ id: third, name: 'Башня' });
  await rebuild(path, 'home', copies[0]!.id);
  expect(() => openNext(path, randomUUID())).toThrow('Этой кампании в списке нет.');
  openNext(path, second);
  expect(games(path).filter(row => row.active).map(row => row.id)).toEqual([second]);
  expect((await setup(path)).gm.view.campaign!.name).toBe('Склеп');
});
