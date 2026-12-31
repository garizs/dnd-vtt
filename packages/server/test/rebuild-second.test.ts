import { readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { expect, it, vi } from 'vitest';
import { thin } from '../src/journal.ts';
import { findCopies, offersFor, rebuild } from '../src/rebuild.ts';
import type { SavesInfo } from '@vtt/shared/table/saves.ts';
import { battle } from './battle-fixture.ts';
import { ack, database, lastSave, savesOf, setup } from './table-fixture.ts';
import { type Table, act, save, spoil, sql, highest, games } from './rebuild-fixture.ts';

/** Копии есть и на флешке: у стола выбрана вторая папка, проход закончен. */
async function onStick(table: Table, path: string) {
  const call = savesOf(table), stick = join(dirname(path), 'флешка');
  expect((await call({ kind: 'second', path: stick })).statusCode).toBe(200);
  await second(table);
  const { table: own } = JSON.parse(readFileSync(join(dirname(path), 'saves.json'), 'utf8')) as { table: string };
  return { stick, there: join(stick, 'DndVtt-автокопии', own, 'home'), here: join(dirname(path), 'autosaves', 'home') };
}
const second = (table: Table) => vi.waitFor(async () => {
  const info = (await savesOf(table)()).json() as SavesInfo;
  expect(info.second?.state).toBe('ok');
  return info;
}, { timeout: 30_000, interval: 50 });
const points = (folder: string) => readdirSync(folder).filter(name => name.endsWith('.point')).sort();

it('начали заново без флешки: когда она вернулась, прежние копии в списке ниже новых, и на них можно вернуться', async () => {
  const path = database(), game = await battle({ path });
  await game.turn(game.foe);
  ack(await game.strike());
  const old = await save(game, 'До беды'), { round } = game.gm.view.initiative!, entries = game.gm.view.log!.map(entry => entry.id);
  const { stick, there, here } = await onStick(game, path);
  await vi.waitFor(() => expect(points(there)).toContain(old.id + '.point'), 30_000);
  await game.app.close();
  const settings = readFileSync(join(dirname(path), 'saves.json'), 'utf8'), before = highest(path), kept = points(there);
  // Файл пропал целиком: последних номеров не узнать ни из него, ни из копий.
  writeFileSync(path, Buffer.alloc(4096));
  rmSync(here, { recursive: true });
  renameSync(stick, stick + '-нет');
  expect(await findCopies(path, 'home')).toEqual({ copies: [], failed: 'Вторая папка недоступна. Вставьте флешку или проверьте диск.', unseen: ['second'] });
  await rebuild(path, 'home', '');
  const anew = await setup(path);
  for (const closed of [false, true]) ack(await anew.gm.send({ type: 'curtain', closed }));
  const fresh = [await save(anew, 'Новая раз')];
  ack(await anew.gm.send({ type: 'curtain', closed: false }));
  fresh.push(await save(anew, 'Новая два'));
  expect(readFileSync(join(dirname(path), 'saves.json'), 'utf8')).toBe(settings);
  await anew.app.close();
  const now = highest(path);
  expect(Number(now.journal)).toBeGreaterThan(Number(before.journal));
  expect(Number(now.log)).toBeGreaterThan(Number(before.log));

  renameSync(stick + '-нет', stick);
  const next = await setup(path), { rows } = await second(next), order = rows.map(row => row.id);
  // Проход ничего прежнего не вытеснил, а новое легло рядом.
  await vi.waitFor(() => expect(points(there)).toEqual(expect.arrayContaining([...kept, ...fresh.map(row => row.id + '.point')])), 30_000);
  expect(kept.filter(name => !order.includes(name.slice(0, 64)))).toEqual([]);
  const own = rows.filter(row => row.kind === 'own').map(row => row.name);
  expect(own).toEqual(['Новая два', 'Новая раз', 'До беды']);
  expect(order.indexOf(old.id)).toBeGreaterThan(Math.max(...fresh.map(row => order.indexOf(row.id))));
  // Номера двух игр нигде не совпали.
  expect(Math.min(...rows.filter(row => !kept.includes(row.id + '.point')).map(row => row.row)))
    .toBeGreaterThan(Math.max(...rows.filter(row => kept.includes(row.id + '.point')).map(row => row.row)));

  const back = await savesOf(next)({ kind: 'return', id: old.id });
  expect(back.statusCode, back.body).toBe(200);
  expect(next.gm.view.initiative!.round).toBe(round);
  // Журнал той игры вернулся вместе с ней и остаётся после чистки, копия снимается сразу.
  expect(next.gm.view.log!.map(entry => entry.id)).toEqual(expect.arrayContaining(entries));
  const started = performance.now(), after = await save(next, 'После возврата');
  expect(performance.now() - started).toBeLessThan(5000);
  sql(path, db => { while (thin(db)); });
  expect(sql(path, db => db.prepare('SELECT min(id) AS n FROM log').get()!.n)).toBeLessThanOrEqual(Number(before.log));
  // И из новой игры туда и обратно: копии двух игр не путаются.
  expect((await savesOf(next)({ kind: 'return', id: fresh[1]!.id })).statusCode).toBe(200);
  expect(next.gm.view.initiative).toBeUndefined();
  expect((await savesOf(next)({ kind: 'return', id: after.id })).statusCode).toBe(200);
  expect(next.gm.view.initiative!.round).toBe(round);
}, 180_000);

it.each(['описание', 'часть'])('копия есть в обеих папках, в первой испорчено %s: предложена и собрана из второй', async what => {
  const path = database(), table = await setup(path);
  ack(await table.gm.send({ type: 'curtain', closed: true }));
  const { there, here } = await onStick(table, path), row = await save(table, 'До беды');
  await vi.waitFor(() => expect(points(there)).toContain(row.id + '.point'), 30_000);
  await table.app.close();
  spoil(path);
  const whole = JSON.parse(readFileSync(join(here, row.id + '.point'), 'utf8')) as { blobs: { hash: string }[] };
  const file = join(here, what === 'часть' ? whole.blobs[0]!.hash + '.asset' : row.id + '.point');
  for (const name of points(here)) if (name !== row.id + '.point') { rmSync(join(here, name)); rmSync(join(there, name), { force: true }); }
  writeFileSync(file, Buffer.alloc(statSync(file).size));
  const { copies, newer, failed } = await findCopies(path, 'home');
  expect([copies.map(({ id, only }) => [id, only]), newer, failed]).toEqual([[[row.id, 'second']], undefined, undefined]);
  await rebuild(path, 'home', row.id);
  expect((await setup(path)).gm.view.curtain).toBe(true);
});

it('первая папка не отвечает, во второй две копии: сказано, что в первой могут быть новее', async () => {
  const path = database(), table = await setup(path);
  await save(table, 'Раз');
  await save(table, 'Два');
  const { there, here } = await onStick(table, path);
  await vi.waitFor(() => expect(points(there).length).toBeGreaterThan(1), 30_000);
  await table.app.close();
  const last = highest(path);
  spoil(path);
  rmSync(here, { recursive: true });
  writeFileSync(here, '');
  const { copies, newer, failed } = await offersFor(path, 'home');
  expect(copies.length).toBeGreaterThan(1);
  expect([newer, failed]).toEqual(['В основной папке могут быть копии новее: на месте папки лежит файл.', undefined]);
  // Номера тех копий неизвестны: новая игра начинается заведомо после них.
  await rebuild(path, 'home', copies[0]!.id);
  expect(Number(highest(path).journal)).toBeGreaterThan(Number(last.journal) + 1000);
});

it('saves.json из мусора: стол не открылся и не тронул его, причина названа, после «заново» он отложен', async () => {
  const path = database(), settings = join(dirname(path), 'saves.json'), table = await setup(path);
  expect((await act(table, { kind: 'edit', name: 'Склеп', rules: '' })).statusCode).toBe(204);
  await table.app.close();
  spoil(path);
  rmSync(join(dirname(path), 'autosaves', 'home'), { recursive: true, force: true });
  writeFileSync(settings, 'мусор');
  await expect(setup(path)).rejects.toThrow();
  expect(readFileSync(settings, 'utf8')).toBe('мусор');
  expect(await offersFor(path, 'home')).toMatchObject({ copies: [], unseen: ['settings'],
    failed: 'Настройки сохранений не прочитались, и где вторая папка, неизвестно.' });
  await rebuild(path, 'home', '');
  // Страница назвала кампанию по копии библиотеки, и начатая заново зовётся так же.
  expect([games(path)[0], lastSave(path)]).toMatchObject([{ id: 'home', name: 'Склеп' }, { name: 'Склеп' }]);
  const info = (await savesOf(await setup(path))()).json() as SavesInfo;
  expect(info.warning).toContain('Настройки сохранений не прочитались');
  expect(readFileSync(settings + '.broken', 'utf8')).toBe('мусор');
});
