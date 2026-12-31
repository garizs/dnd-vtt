import { randomInt, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, onTestFinished, vi, type Mock } from 'vitest';
import { colors } from '@vtt/shared/table/protocol.ts';
import { dayOf, type SaveRow, type SavesInfo } from '@vtt/shared/table/saves.ts';
import { limitNote, mapsNote } from '../src/point-store.ts';
import type { GamePoints } from '../src/points.ts';
import { savedWords } from '../src/saves-api.ts';
import { readSettings } from '../src/settings.ts';
import { battle, profile, type Client } from './battle-fixture.ts';
import { ack, database, savesOf, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
vi.setConfig({ testTimeout: 30_000 });

const save = (name?: string) => ({ kind: 'save', ...name && { name } }), gigabyte = 1024 ** 3;
const info = async (call: ReturnType<typeof savesOf>): Promise<SavesInfo> => (await call()).json();
/** Ни сохранений, ни путей, ни падений: только у ГМа. */
function silent(clients: Client[], path: string) {
  const text = JSON.stringify(clients.map(c => c.traffic));
  for (const word of ['"saved":', '"restarted":', 'autosaves', JSON.stringify(dirname(path)).slice(1, -1)]) expect(text).not.toContain(word);
}

it('адреса открыты только ГМу на его компьютере и только для открытой кампании', async () => {
  const path = database(), table = await setup(path), { app, gm, player, tv, key, code } = table;
  const { key: seat } = ack(await player.send({ type: 'join', code, name: 'Мира', speed: 30, color: colors[0] }));
  const ask = (url: string, auth: string, ip = '127.0.0.1') => app.inject({ url: '/api/table/saves' + url, remoteAddress: ip, headers: { authorization: 'Bearer ' + auth } });
  const call = savesOf(table), id = 'a'.repeat(64), reads = ['?game=home', '/steps?game=home', '/preview?game=home&id=' + id];
  for (const who of [seat!, gm.view.displayKey!, 'никто', '']) {
    for (const url of reads) expect((await ask(url, encodeURIComponent(who))).statusCode).toBe(403);
    expect((await call(save(), encodeURIComponent(who))).statusCode).toBe(403);
  }
  for (const url of reads) expect((await ask(url, key, '192.0.2.7')).statusCode).toBe(403);
  expect((await call(save(), key, '192.0.2.7')).statusCode).toBe(403);
  // Другая кампания, и ничего не сделано.
  const other = randomUUID(), message = 'Открыта другая кампания. Откройте список ещё раз';
  for (const url of ['', '?game=' + other, '/steps?game=' + other, '/preview?game=' + other + '&id=' + id]) expect([url, (await ask(url, key)).json()]).toEqual([url, { message }]);
  for (const cmd of [save('Чужое'), { kind: 'limit', gb: 1 }, { kind: 'delete', id }]) {
    const answer = await call(cmd, key, '127.0.0.1', other);
    expect([answer.statusCode, answer.json()]).toEqual([409, { message }]);
  }
  expect(await info(call)).toMatchObject({ game: 'home', today: dayOf(Date.now()), rows: [], limit: 5 * gigabyte, disks: [], free: expect.any(Number) });
  for (const wrong of [{ kind: 'limit', gb: 0 }, { kind: 'delete', id: '../x' }, { kind: 'save', name: 'я'.repeat(61) }]) expect((await call(wrong)).statusCode).toBe(400);
  silent([player, tv], path);
  // У игры в памяти копий не бывает.
  const memory = await setup();
  expect([(await savesOf(memory)()).statusCode, memory.gm.view.saved]).toEqual([409, undefined]);
});

it('посреди вопроса «Щит» сохраняется с названием, а ГМ видит, что сохранено', async () => {
  const path = database(), shield = { ...profile.spells[0]!, id: 'shield', classId: 'wizard', level: 1, economy: 'reaction' as const, save: null };
  const game = await battle({ path, more: { spells: [shield] } }), { gm, player, guest, tv, hero } = game, call = savesOf(game);
  await game.turn(game.foe);
  (randomInt as unknown as Mock<() => number>).mockReturnValueOnce(10);
  ack(await game.strike());
  expect(player.view.prompts).toHaveLength(1);
  const before = Date.now(), answer = await call(save('Перед «Щитом»'));
  expect(answer.statusCode, answer.body).toBe(200);
  const [row] = (answer.json().info as SavesInfo).rows, { hp } = profile;
  expect(row).toMatchObject({ kind: 'own', name: 'Перед «Щитом»', about: { round: gm.view.initiative!.round, heroes: expect.arrayContaining([
    { id: hero, name: profile.name, level: profile.level, hp: { current: hp.current, max: hp.max } }]) } });
  // Части и отпечатки остаются на сервере.
  expect(Object.keys(row!).sort()).toEqual(['about', 'at', 'bytes', 'day', 'id', 'kind', 'name', 'row']);
  await vi.waitFor(() => expect(gm.view.saved).toMatchObject({ n: expect.any(Number), at: expect.any(Number) }), 10_000);
  expect(gm.view.saved!.at).toBeGreaterThanOrEqual(before);
  expect(player.view.prompts).toHaveLength(1);
  // Дважды подряд: две строки, новые сверху.
  await Promise.all([call(save('Раз')), call(save('Два'))]);
  const { rows } = await info(call);
  expect(rows.filter(r => r.kind === 'own').map(r => r.name).sort()).toEqual(['Два', 'Перед «Щитом»', 'Раз']);
  expect(rows.map(r => r.row)).toEqual(rows.map(r => r.row).toSorted((a, b) => b - a));
  silent([player, guest, tv], path);
});

it('своё удаляется насовсем, момент — нет, предел переживает перезапуск', async () => {
  const path = database(), game = await battle({ path }), call = savesOf(game);
  await game.turn(game.foe);
  const { rows } = (await call(save('Лишнее'))).json().info as SavesInfo, own = rows.find(r => r.kind === 'own')!, moment = rows.find(r => r.kind === 'fight')!;
  const kept = await call({ kind: 'delete', id: moment.id });
  expect([kept.statusCode, kept.json()]).toEqual([409, { message: 'Это сохранение стол хранит сам' }]);
  const without = rows.filter(r => r !== own).map(r => r.id);
  expect(((await call({ kind: 'delete', id: own.id })).json().info as SavesInfo).rows.map(r => r.id)).toEqual(without);
  expect((await call({ kind: 'delete', id: own.id })).json()).toEqual({ message: 'Этого сохранения уже нет' });
  expect(existsSync(join(dirname(path), 'autosaves', 'home', own.id + '.point'))).toBe(false);
  expect((await call({ kind: 'limit', gb: 1 })).json().info.limit).toBe(gigabyte);
  await game.app.close();
  const next = await setup(path), list = await info(savesOf(next));
  expect(list.limit).toBe(gigabyte);
  // Сразу после запуска список уже полный.
  expect(list.rows.map(r => r.id)).toEqual(expect.arrayContaining(without));
  expect(list.rows.map(r => r.id)).not.toContain(own.id);
  expect(readSettings(path)).toMatchObject({ limit: gigabyte, gone: [own.id] });
});

it('копия не записалась: ГМ видит причину, а после починки её нет', async () => {
  const path = database(), blocked = join(dirname(path), 'autosaves');
  writeFileSync(blocked, 'занято');
  const table = await setup(path), { gm, player, tv } = table, call = savesOf(table);
  const words = 'Копия не записалась: на месте папки лежит файл. Проверьте место и доступ к папке', refused = await call(save('Рано'));
  expect([refused.statusCode, refused.json()]).toEqual([409, { message: words }]);
  await vi.waitFor(() => expect(gm.view.saved).toMatchObject({ bad: words }), 10_000);
  unlinkSync(blocked);
  expect((await call(save('Теперь'))).statusCode).toBe(200);
  await vi.waitFor(() => expect(gm.view.saved).toMatchObject({ n: expect.any(Number), at: expect.any(Number) }), 10_000);
  silent([player, tv], path);
});

it('действие не записалось в базу: ГМ видит это до первой удачной записи', async () => {
  const path = database(), { gm } = await setup(path), db = new DatabaseSync(path);
  db.exec("CREATE TRIGGER fail AFTER INSERT ON journal BEGIN SELECT RAISE(FAIL,'full'); END");
  expect(await gm.send({ type: 'curtain', closed: true })).toEqual({ type: 'reject', reason: 'save' });
  await vi.waitFor(() => expect(gm.view.saved?.bad).toBe('Последнее действие не записалось. Проверьте место на диске'), 10_000);
  db.exec('DROP TRIGGER fail');
  db.close();
  ack(await gm.send({ type: 'curtain', closed: true }));
  expect(gm.view.saved).not.toHaveProperty('bad');
});

it('испорченный saves.json отложен, стол открылся с новым номером', async () => {
  const path = database(), file = join(dirname(path), 'saves.json');
  await (await setup(path)).app.close();
  const { table } = JSON.parse(readFileSync(file, 'utf8'));
  expect(table).toMatch(/^[0-9a-f]{16}$/);
  writeFileSync(file, '{"table":');
  const next = await setup(path), now = JSON.parse(readFileSync(file, 'utf8'));
  expect(now).toMatchObject({ table: expect.stringMatching(/^[0-9a-f]{16}$/), limit: 5 * gigabyte });
  expect(now.table).not.toBe(table);
  expect(readFileSync(file + '.broken', 'utf8')).toBe('{"table":');
  expect((await info(savesOf(next))).warning).toContain('не прочитались');
  // Не записать и новые: стол всё равно работает, а предел не притворяется новым.
  unlinkSync(file);
  renameSync(file + '.broken', file + '.old');
  expect(readSettings(join(dirname(path), 'нет', 'x.sqlite')).warning).toContain('не записались');
});

it('последние двести действий названы по-русски, служебных среди них нет', async () => {
  const table = await setup(database()), { app, gm, key } = table;
  for (let n = 0; n < 250; n++) ack(await gm.send({ type: 'curtain', closed: n % 2 === 0 }));
  const steps = async (): Promise<SaveRow[]> => (await app.inject({ url: '/api/table/saves/steps?game=home', headers: { authorization: 'Bearer ' + key } })).json();
  const rows = await steps();
  expect(rows).toHaveLength(200);
  for (const row of rows) expect(row).toMatchObject({ id: 's:' + row.row, kind: 'step', title: 'Заставка', day: dayOf(row.at), about: { scene: expect.any(String) } });
  expect(rows.map(r => r.row)).toEqual(rows.map((_, i) => rows[0]!.row - i));
  expect((await app.inject({ method: 'POST', url: '/api/table/campaigns', payload: { kind: 'edit', name: 'Склеп', rules: '' },
    headers: { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version) } })).statusCode).toBe(204);
  expect((await steps())[0]!.title).toBe('Название и правила');
});

it('называет одну беду за раз и говорит, что сделать', () => {
  // День стола кончается в шесть утра: ночью у «сегодня в 21:39» была бы дата.
  vi.useFakeTimers({ toFake: ['Date'], now: new Date(2026, 11, 24, 22) });
  onTestFinished(() => { vi.useRealTimers(); });
  const limits = { limit: gigabyte }, at = new Date().setHours(21, 39, 0, 0), points = (more: object) => ({ at, bytes: 0, limits, list: () => [], ...more }) as unknown as GamePoints;
  const words = (more: object, rest: Partial<Parameters<typeof savedWords>[0]> = {}) => savedWords({ points: points(more), unwritten: false, free: 10 * gigabyte, disk: 'C:', ...rest });
  expect(words({})).toEqual({});
  expect(words({ warning: 'x', reason: 'на диске нет места' }, { free: 1 }).bad).toBe('Копия не записалась: на диске нет места. Последняя — 21:39. Проверьте место и доступ к папке');
  expect(words({ warning: 'Файл кампании повреждён. Прежние копии целы.', damaged: true }).bad).toBe('Файл кампании повреждён. Прежние копии целы.');
  expect(words({}, { free: 800 * 1024 ** 2 })).toEqual({ bad: 'Осталось 800 МБ. Освободите место на диске C:' });
  expect(words({}, { free: null, second: { path: 'E:\\', state: 'lost' } })).toEqual({ bad: 'Вторая папка недоступна. Вставьте флешку или выберите другую' });
  expect(words({ note: mapsNote, list: () => [{ missing: ['Склеп', 'Башня'] }] })).toEqual({ note: 'Карты не поместились в предел: Склеп, Башня. Игра сохранена' });
  const full = { note: limitNote, bytes: 2 * gigabyte };
  expect(words(full)).toEqual({ note: 'Предел заняли свои сохранения и последние копии дней. Увеличьте его или удалите лишние' });
  // Предел увеличили: ждать следующей копии незачем.
  expect(words({ ...full, limits: { limit: 3 * gigabyte } })).toEqual({});
});
