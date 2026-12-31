import { existsSync, readFileSync, renameSync, rmSync, statSync, truncateSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { beforeEach, expect, it, vi, type Mock } from 'vitest';
import { goodCopies, rebuild } from '../src/rebuild.ts';
import { defaultGrid } from '@vtt/shared/table/protocol.ts';
import { ack, database, savesOf, setup } from './table-fixture.ts';
import { type Table, create, select, save, spoil, sql, spoilTable, highest, aside, watchman } from './rebuild-fixture.ts';

const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
vi.mock('node:fs', async importOriginal => {
  const real = await importOriginal<typeof import('node:fs')>();
  return { ...real, renameSync: vi.fn(real.renameSync) };
});
const rename = renameSync as unknown as Mock<typeof renameSync>;
beforeEach(() => { rename.mockReset().mockImplementation(fs.renameSync); });

it('целый файл занят другой программой: починка его не трогает', async () => {
  const path = database(), table = await setup(path), id = await create(table, 'Склеп'), file = path + '.' + id + '.sqlite';
  await save(table, 'В склепе');
  await select(table, 'home');
  // Предложение копии осталось на экране с прошлого раза, а кампанию с тех пор играли.
  const [copy] = await goodCopies(path, id);
  await select(table, id);
  ack(await table.gm.send({ type: 'curtain', closed: false }));
  await select(table, 'home');
  const before = highest(file), lock = new DatabaseSync(file);
  try {
    lock.exec('BEGIN IMMEDIATE');
    const refused = await savesOf(table)({ kind: 'repair', of: id, id: copy!.id });
    expect([refused.statusCode, refused.json().message]).toEqual([409, expect.stringContaining('сейчас не открывается')]);
  } finally { lock.close(); }
  expect(existsSync(join(dirname(path), 'damaged'))).toBe(false);
  expect(highest(file)).toEqual(before);
  expect(table.gm.view.campaign!.id).toBe('home');
  // Отпустили — открылась та же игра.
  expect((await savesOf(table)({ kind: 'repair', of: id, id: copy!.id })).json()).toEqual({ opened: id });
  expect(table.gm.view.curtain).toBeFalsy();
});

it.each(['images', 'log'])('копий нет, испорчена таблица %s, начато заново: номера журнала продолжаются', async name => {
  const path = database(), table = await setup(path);
  for (const closed of [false, true, false, true]) ack(await table.gm.send({ type: 'curtain', closed }));
  await table.app.close();
  const before = highest(path);
  spoilTable(path, name);
  rmSync(join(dirname(path), 'autosaves'), { recursive: true });
  await rebuild(path, 'home', '');
  const next = await setup(path);
  ack(await next.gm.send({ type: 'curtain', closed: false }));
  expect(next.gm.view.log!.map(e => e.title)).toEqual(['Кампания начата заново', expect.any(String)]);
  expect(next.gm.view.log![0]!.n).toBeGreaterThan(Number(before.log));
  expect(Number(highest(path).journal)).toBeGreaterThan(Number(before.journal));
});
it('файл держит антивирус: дважды — починка прошла, всё время — отказ и всё на прежних местах', async () => {
  const path = database(), table = await setup(path);
  await save(table, 'Копия');
  await table.app.close();
  spoil(path);
  writeFileSync(path + '-wal', 'хвост');
  const broken = readFileSync(path), busy = () => { throw Object.assign(Error('busy'), { code: 'EBUSY' }); };
  const [copy] = await goodCopies(path, 'home');
  // -wal уже отложен, а сам файл не отпускают.
  rename.mockImplementation((from, to) => from === path ? busy() : fs.renameSync(from, to));
  await expect(rebuild(path, 'home', copy!.id)).rejects.toThrow('держит другая программа');
  expect([readFileSync(path).equals(broken), readFileSync(path + '-wal', 'utf8'), aside(path)]).toEqual([true, 'хвост', []]);
  expect(existsSync(path + '.rebuilt')).toBe(false);
  rename.mockImplementation(fs.renameSync).mockImplementationOnce(busy).mockImplementationOnce(busy);
  await rebuild(path, 'home', copy!.id);
  expect(aside(path)).toContain(basename(path));
  await setup(path);
});


it('база испорчена посреди игры: сторож узнал причину один раз, прежние копии целы', async () => {
  const path = database(), watch = watchman(), table = await setup(path, undefined, watch), { gm } = table;
  await save(table, 'До беды');
  sql(path, db => db.exec('PRAGMA wal_checkpoint(TRUNCATE)'));
  const size = statSync(path).size;
  truncateSync(path, size / 2);
  truncateSync(path, size);
  // Запись может и пройти: тогда порчу находит поток копирования.
  await gm.send({ type: 'curtain', closed: true });
  await savesOf(table)({ kind: 'save', name: 'После' });
  await vi.waitFor(() => expect(watch.broken).toHaveBeenCalled(), 10_000);
  await gm.send({ type: 'curtain', closed: false });
  expect(watch.broken.mock.calls).toEqual([[expect.objectContaining({ kind: 'damaged', game: 'home', file: path, name: expect.any(String),
    message: expect.stringMatching(/^Файл кампании «.+» повреждён\.$/) })]]);
  await table.app.close();
  expect(watch.broken).toHaveBeenCalledTimes(1);
  expect(watch.fall).not.toHaveBeenCalled();
  expect((await goodCopies(path, 'home')).some(row => row.name === 'До беды')).toBe(true);
});

it('диск не отвечает дважды подряд — стол выходит, файл не объявлен испорченным; нет места — не выходит', async () => {
  const watch = watchman(), table = await setup(database(), undefined, watch), { gm } = table;
  const { inspection } = await import('../src/journal.ts'), check = inspection.saving;
  const send = async (errcode?: number) => {
    inspection.saving = errcode === undefined ? check : () => { throw Object.assign(Error('диск'), { code: 'ERR_SQLITE_ERROR', errcode }); };
    return (await gm.send({ type: 'curtain', closed: true })).type;
  };
  try {
    expect([await send(10), await send(), await send(10), await send(13), await send(13)]).toEqual(['reject', 'ack', 'reject', 'reject', 'reject']);
    expect(watch.fall).not.toHaveBeenCalled();
    await send();
    await send(8);
    await send(14);
    expect(watch.fall).toHaveBeenCalledTimes(1);
    expect(watch.broken).not.toHaveBeenCalled();
  } finally { inspection.saving = check; }
});

it('список мобов испорчен, а открыта другая кампания: сторож узнал про первый файл, ГМ читает понятные слова', async () => {
  const path = database(), table = await setup(path), id = await create(table, 'Склеп');
  await table.app.close();
  spoilTable(path, 'gm_library');
  const watch = watchman(), next = await setup(path, undefined, watch), { gm } = next;
  expect(gm.view.campaign!.id).toBe(id);
  const library = () => next.app.inject({ url: '/api/table/library', headers: { authorization: 'Bearer ' + next.key } });
  for (let n = 0; n < 2; n++) expect((await library()).json().message).toMatch(/^Файл кампании.* повреждён\.$/);
  expect(watch.broken.mock.calls).toEqual([[expect.objectContaining({ kind: 'damaged', game: 'home', file: path })]]);
  ack(await gm.send({ type: 'curtain', closed: false }));
  await save(next, 'После');
  expect(watch.broken).toHaveBeenCalledTimes(1);
});

it('список мобов никто не открывал: порчу находит его копия', async () => {
  const path = database(), table = await setup(path);
  await create(table, 'Склеп');
  await table.app.close();
  spoilTable(path, 'gm_library');
  const watch = watchman();
  await setup(path, undefined, watch);
  await vi.waitFor(() => expect(watch.broken).toHaveBeenCalled(), 10_000);
  expect(watch.broken.mock.calls).toEqual([[expect.objectContaining({ kind: 'damaged', game: 'home' })]]);
});

it('рельефы испорчены: виноват первый файл, а не открытая кампания с картой', async () => {
  const path = database(), table = await setup(path), id = await create(table, 'Склеп');
  const upload = (to: Table, payload: Buffer) => to.app.inject({ method: 'POST', url: '/api/table/maps', payload,
    headers: { authorization: 'Bearer ' + to.key, 'content-type': 'application/octet-stream' } });
  const draw = (background: string) => sharp({ create: { width: 320, height: 180, channels: 3, background } }).png().toBuffer();
  const asset = (await upload(table, await draw('#567971'))).json().id;
  ack(await table.gm.send({ type: 'calibrate', context: table.gm.view.locationId, revision: 0, asset, grid: { ...defaultGrid, cellPx: 20 } }));
  await table.app.close();
  // Указатель, по которому рельеф ищут: копия списка мобов его не читает.
  spoilTable(path, 'sqlite_autoindex_gm_relief_1');
  const watch = watchman(), next = await setup(path, undefined, watch), { gm } = next, words = /^Файл кампании.* повреждён\.$/;
  expect(gm.view.campaign!.id).toBe(id);
  const relief = await next.app.inject({ url: '/api/table/library/relief/' + gm.view.art!.id, headers: { authorization: 'Bearer ' + next.key } });
  expect(relief.json().message).toMatch(words);
  expect((await upload(next, await draw('#123456'))).json().message).toMatch(words);
  expect(watch.broken.mock.calls).toEqual([[expect.objectContaining({ kind: 'damaged', game: 'home', file: path })]]);
});
