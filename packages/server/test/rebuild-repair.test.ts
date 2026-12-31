import { randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, rmSync, rmdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { expect, it } from 'vitest';
import { goodCopies } from '../src/rebuild.ts';
import { ack, database, lastSave, savesOf, setup } from './table-fixture.ts';
import { create, select, save, spoil, sql, spoilTable, highest, aside, watchman } from './rebuild-fixture.ts';

it('неоткрытая испорчена или пропала: игра идёт, выбор предлагает копию, после починки играется', async () => {
  const path = database(), table = await setup(path), id = await create(table, 'Склеп'), file = path + '.' + id + '.sqlite';
  ack(await table.gm.send({ type: 'curtain', closed: false }));
  await save(table, 'В склепе');
  await select(table, 'home');
  await table.app.close();
  spoil(file);
  const next = await setup(path), { gm } = next, call = savesOf(next);
  expect(gm.view.campaign!.id).toBe('home');
  const refused = await select(next, id), [copy] = await goodCopies(path, id);
  expect(refused.statusCode).toBe(409);
  expect(refused.json()).toEqual({ message: expect.stringMatching(/^Файл кампании «Склеп» повреждён\. Есть копия от .*\d\d:\d\d\.$/),
    repair: { of: id, name: 'Склеп', id: copy!.id, at: copy!.at } });
  // Нынешняя игра не прервалась.
  ack(await gm.send({ type: 'curtain', closed: true }));
  const wrong = await call({ kind: 'repair', of: id, id: 'a'.repeat(64) });
  expect([wrong.statusCode, wrong.json().message]).toEqual([409, 'Не удалось собрать копию. Этого сохранения уже нет. Выберите другое.']);
  expect((await call({ kind: 'repair', of: randomUUID(), id: copy!.id })).statusCode).toBe(409);
  // Два нажатия подряд: чинится один раз.
  const [done, twice] = await Promise.all([call({ kind: 'repair', of: id, id: copy!.id }), call({ kind: 'repair', of: id, id: copy!.id })]);
  expect([done.statusCode, done.json()], done.body).toEqual([200, { opened: id }]);
  expect(twice.statusCode).toBe(409);
  expect(aside(path).filter(name => name === basename(file))).toHaveLength(1);
  expect(gm.view.campaign).toMatchObject({ id, name: 'Склеп' });
  ack(await gm.send({ type: 'curtain', closed: true }));
  // Целую кампанию копия не заменяет: она просто открылась.
  await select(next, 'home');
  const { journal } = highest(file);
  expect((await call({ kind: 'repair', of: id, id: copy!.id })).json()).toEqual({ opened: id });
  expect(Number(highest(file).journal)).toBeGreaterThan(Number(journal));
  expect(aside(path).filter(name => name === basename(file))).toHaveLength(1);
  await select(next, 'home');
  await next.app.close();
  for (const suffix of ['', '-wal', '-shm']) rmSync(file + suffix, { force: true });
  const third = await setup(path), missing = await select(third, id);
  expect([missing.statusCode, missing.json()]).toEqual([409, { message: expect.stringContaining('не найден. Есть копия от'), repair: expect.objectContaining({ of: id }) }]);
  // Файл на месте, но не открывается: сначала ещё одна попытка, копия — запасной путь.
  mkdirSync(file);
  expect((await select(third, id)).json()).toEqual({ message: expect.stringMatching(/^(?:Диск не отдаёт файл кампании «Склеп»|Файл кампании «Склеп» не открывается\. Проверьте права доступа к папке приложения)\. Файл может быть цел: сначала попробуйте открыть кампанию ещё раз\. Есть копия от /), repair: expect.objectContaining({ of: id, maybeWhole: true }) });
  rmdirSync(file);
  rmSync(join(dirname(path), 'autosaves', id), { recursive: true });
  expect((await select(third, id)).json()).toEqual({ message: 'Файл кампании «Склеп» не найден. Копий этой кампании нет.' });
  // Папка есть, но не читается: копии в ней могут лежать.
  writeFileSync(join(dirname(path), 'autosaves', id), '');
  expect((await select(third, id)).json()).toEqual({ message: 'Файл кампании «Склеп» не найден. Не удалось прочитать копии. На месте папки лежит файл.' });
  expect(existsSync(file)).toBe(false);
});

it.each(['receipts', 'images'])('неоткрытая испорчена в стороне от последней записи, таблица %s: копию предлагают, а не открывают порчу', async name => {
  const path = database(), table = await setup(path), id = await create(table, 'Склеп'), file = path + '.' + id + '.sqlite';
  await save(table, 'В склепе');
  await select(table, 'home');
  await table.app.close();
  const size = spoilTable(file, name);
  // Последнее сохранение читается, как ни в чём не бывало.
  expect(lastSave(file)).toBeDefined();
  const watch = watchman(), next = await setup(path, undefined, watch), { gm } = next, refused = await select(next, id);
  expect(refused.statusCode).toBe(409);
  expect(refused.json().repair).toMatchObject({ of: id, name: 'Склеп' });
  expect(watch.long).toHaveBeenCalledWith(size);
  expect(gm.view.campaign!.id).toBe('home');
  ack(await gm.send({ type: 'curtain', closed: false }));
  expect(aside(path)).toEqual([]);
  // Починка тоже видит порчу: ставит копию, а не открывает файл как есть.
  const done = await savesOf(next)({ kind: 'repair', of: id, id: refused.json().repair.id });
  expect([done.statusCode, done.json()], done.body).toEqual([200, { opened: id }]);
  expect(aside(path)).toContain(basename(file));
  expect(gm.view.campaign).toMatchObject({ id, name: 'Склеп' });
  ack(await gm.send({ type: 'curtain', closed: true }));
  expect(sql(file, db => db.prepare('PRAGMA integrity_check').get()!.integrity_check)).toBe('ok');
  expect(watch.broken).not.toHaveBeenCalled();
});

it('файла открытой кампании нет: запуск называет её и причину, пустой файл не появляется', async () => {
  const path = database(), table = await setup(path), id = await create(table, 'Башня');
  await table.app.close();
  const file = path + '.' + id + '.sqlite';
  rmSync(file);
  await expect(setup(path)).rejects.toMatchObject({ message: 'Файл кампании «Башня» не найден.', trouble: { kind: 'missing', game: id, name: 'Башня', file } });
  expect(existsSync(file)).toBe(false);
});
