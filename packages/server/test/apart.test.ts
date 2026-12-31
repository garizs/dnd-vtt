import { randomBytes, createHash, randomUUID } from 'node:crypto';
import { cpSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { afterEach, expect, it, onTestFinished, vi } from 'vitest';
import { fillFog, paintFog } from '@vtt/shared/table/fog.ts';
import { colors, defaultGrid, type Grid } from '@vtt/shared/table/protocol.ts';
import type { SaveAnswer } from '@vtt/shared/table/saves.ts';
import { inspection } from '../src/journal.ts';
import { loadCampaign } from '../src/locations.ts';
import { replaceMap } from '../src/maps.ts';
import { runPointJob, type Job } from '../src/point-store.ts';
import { nextName } from '../src/save-apart.ts';
import { createTables } from '../src/schema.ts';
import { copyOf, token } from './battle-fixture.ts';
import { answer, random, table, third, torin } from './return-fixture.ts';
import { ack, connect, database, lastSave, savesOf, setup } from './table-fixture.ts';

vi.mock('node:crypto', async importOriginal => {
  const crypto = await importOriginal<typeof import('node:crypto')>();
  return { ...crypto, randomInt: vi.fn(crypto.randomInt) };
});
vi.setConfig({ testTimeout: 90_000 });
afterEach(() => { random.mockReset(); });

const beside = 'Открыта отдельная кампания, прежняя осталась в списке. ТВ ждёт прежнюю: чтобы показать эту, нажмите «Показ», затем «Открыть ТВ»';
type Opened = Awaited<ReturnType<typeof setup>>;
/** Просьба, которая должна получиться. */
async function done(opened: Opened, payload: object): Promise<SaveAnswer> {
  const answer = await savesOf(opened)(payload);
  expect(answer.statusCode, answer.body).toBe(200);
  return answer.json();
}
async function refusal(opened: Opened, payload: object): Promise<string> {
  const answer = await savesOf(opened)(payload);
  expect(answer.statusCode, answer.body).toBe(409);
  return answer.json().message;
}
const keep = async (opened: Opened, name = 'Точка') => (await done(opened, { kind: 'save', name })).info!.rows.find(r => r.name === name)!.id;
const select = async ({ app, gm, key }: Opened, id: string) => expect((await app.inject({ method: 'POST', url: '/api/table/campaigns', payload: { kind: 'select', id },
  headers: { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version) } })).statusCode).toBe(204);
const fileOf = (path: string, id: string) => path + '.' + id + '.sqlite';
function look<T>(file: string, ask: (db: DatabaseSync) => T) {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return ask(db); } finally { db.close(); }
}
const lastRow = (file: string) => look(file, db => db.prepare('SELECT id, action, snapshot FROM journal ORDER BY id DESC LIMIT 1').get());
const epoch = (file: string) => look(file, db => Number(db.prepare('PRAGMA application_id').get()!.application_id));

it('отдельная из точки раунда 3: открыта под занавесом, телефоны и там, и там по одному ключу, прежняя не меняется', async () => {
  const game = await table(), { gm, path, foe, a, b } = game;
  await third(game);
  const point = await keep(game), title = gm.view.campaign!.name;
  for (let n = 0; n < 2; n++) ack(await gm.send({ type: 'answerPrompt', id: gm.view.prompts![0]!.to, prompt: gm.view.prompts![0]!.id, choice: n ? 'roll' : 'pass', context: gm.view.locationId }));
  await game.round(7);
  const before = lastRow(path), mine = JSON.stringify(game.save().owners), keys = [a, b].map(one => one.client.traffic.filter(m => m.type === 'ack').length);

  const { opened, note } = await done(game, { kind: 'apart', id: point });
  expect(note).toBe(beside);
  expect(gm.view.campaign).toMatchObject({ id: opened, name: expect.stringMatching(new RegExp(`^${title} · \\d{1,2} \\p{L}+, \\d\\d:\\d\\d$`, 'u')) });
  expect(gm.view.campaigns).toHaveLength(2);
  expect([gm.view.initiative!.round, gm.view.curtain]).toEqual([3, true]);
  expect(gm.view.prompts).toMatchObject([{ kind: 'reaction', to: a.id }]);
  expect(lastRow(path)).toEqual(before);
  const file = fileOf(path, opened!);
  expect(existsSync(file + '.partial')).toBe(false);
  expect(epoch(path)).toBe(0);
  expect(epoch(file)).not.toBe(0);
  // Квитанции не едут, отпечатки ключей те же.
  expect(look(file, db => db.prepare('SELECT count(*) AS n FROM receipts').get()!.n)).toBe(0);
  expect(JSON.stringify(lastSave(file).owners)).toBe(mine);

  // Телефоны уже за столом, и ни один ничего не посылал.
  for (const { id, client } of [a, b]) expect(client.view.self).toBe(id);
  ack(await gm.send({ type: 'curtain', closed: false }));
  expect(a.client.view.initiative!.round).toBe(3);
  // Перед новой командой завершаем ожидающий ответ в отдельной копии.
  ack(await answer(gm, gm.view.prompts![0]!.id));
  ack(await answer(gm, gm.view.prompts![0]!.id, 'roll'));
  await game.damage(foe, 3);
  const apart = token(gm, foe).health!.current;
  await select(game, 'home');
  expect(gm.view.initiative!.round).toBe(7);
  expect(token(gm, foe).health!.current).not.toBe(apart);
  const now = lastRow(path)!;
  expect([now.id, now.action, now.snapshot]).toEqual([Number(before!.id) + 1, 'select', before!.snapshot]);
  for (const { id, client } of [a, b]) expect(client.view.self).toBe(id);
  expect([a, b].map(one => one.client.traffic.filter(m => m.type === 'ack').length)).toEqual(keys);
  // Та же точка ещё раз: название занято.
  await done(game, { kind: 'apart', id: point });
  expect(gm.view.campaign!.name).toMatch(/ \(копия\)$/);
});

it('действие отдельной кампанией не открывается, удалённого сохранения нет, обе просьбы ничего не меняют', async () => {
  const opened = await setup(database()), { gm } = opened;
  ack(await gm.send({ type: 'curtain', closed: true }));
  expect(await refusal(opened, { kind: 'apart', id: 's:2' })).toContain('Отдельной кампанией открывается только сохранение');
  expect(await refusal(opened, { kind: 'apart', id: 'a'.repeat(64) })).toBe('Этого сохранения уже нет');
  expect(gm.view.campaigns).toHaveLength(1);
});

it('две просьбы сразу: одна кампания открыта, второй файл убран', async () => {
  const path = database(), opened = await setup(path), id = await keep(opened);
  const answers = await Promise.all([1, 2].map(() => savesOf(opened)({ kind: 'apart', id })));
  expect(answers.map(a => a.statusCode).sort()).toEqual([200, 409]);
  expect(opened.gm.view.campaigns).toHaveLength(2);
  expect(readdirSync(dirname(path)).filter(name => /^[^.]+\.sqlite\..{36}\.sqlite$/.test(name))).toHaveLength(1);
});

it('обрывок прошлого запуска убран, файлы кампаний целы', async () => {
  const path = database(), stage = fileOf(path, randomUUID()) + '.partial', near = [path + '.моё.partial', fileOf(path, randomUUID())];
  for (const file of [stage, stage + '-journal', ...near]) writeFileSync(file, 'x');
  const { gm } = await setup(path);
  expect([stage, stage + '-journal', ...near].map(file => existsSync(file))).toEqual([false, false, true, true]);
  expect(gm.view.campaigns).toHaveLength(1);
});

/** Стол с героем, картинкой моба и копией во второй папке. */
async function away() {
  const game = await table(), { app, key, gm, path } = game, usb = join(dirname(path), 'usb');
  mkdirSync(usb);
  const profile = { ...torin, inventory: [], money: { cp: 0, sp: 0, ep: 0, gp: 5, pp: 0 }, xp: 10 }, phone = await connect(app);
  const hero = { id: ack(await phone.send({ type: 'join', code: game.code, name: 'Торин', speed: 30, color: colors[1], profile, source: copyOf(profile, 'Сова') })).id! };
  const image = 'data:image/jpeg;base64,'
    + (await sharp({ create: { width: 32, height: 32, channels: 3, background: 'red' } }).jpeg().toBuffer()).toString('base64');
  const auth = { authorization: 'Bearer ' + key };
  expect((await app.inject({ method: 'POST', url: '/api/table/library', headers: auth, payload: { kind: 'portrait', name: 'Страж', note: '', image } })).statusCode).toBe(200);
  expect((await app.inject({ method: 'POST', url: '/api/table/campaigns', headers: { ...auth, 'if-match': String(gm.view.campaign!.version) },
    payload: { kind: 'edit', name: 'Склеп', rules: '' } })).statusCode).toBe(204);
  await keep(game, 'Первая');
  ack(await gm.send({ type: 'move', id: hero.id, turn: gm.view.turn, relocate: true, from: { x: token(gm, hero.id).x, y: token(gm, hero.id).y }, at: { x: 7, y: 7 } }));
  await keep(game, 'Вторая');
  await done(game, { kind: 'second', path: usb });
  await app.close();
  const base = join(usb, 'DndVtt-автокопии'), [name] = readdirSync(base);
  return { ...game, usb, base, own: join(base, name!), hero, image };
}
const files = (folder: string) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter(e => e.isFile())
  .map(e => join(e.parentPath, e.name)).sort().map(file => [file, statSync(file).mtimeMs, createHash('sha256').update(readFileSync(file)).digest('hex')]);

it('папка с копиями в чистой программе: одна находка с любого места, герои, журнал и свой моб на месте', async () => {
  const { usb, base, own, hero, a, image, save, path: from } = await away(), old = save(), was = files(usb);
  const path = database(), next = await setup(path), { gm, app, key } = next;
  const find = async (at: string) => (await done(next, { kind: 'find', path: at })).found!;
  const found = await find(usb), [one] = found;
  expect(found).toEqual([{ path: join(own, 'home'), game: 'home', name: 'Склеп', id: expect.any(String), at: expect.any(Number), count: expect.any(Number),
    about: expect.objectContaining({ heroes: expect.arrayContaining([expect.objectContaining({ name: 'Торин' })]) }) }]);
  for (const at of [base, own, join(own, 'home')]) expect(await find(at)).toEqual(found);
  expect(gm.view.saved!.fresh).toBe(true);
  const [theirs] = look(from, db => db.prepare('SELECT id FROM gm_library').all());

  const { opened, note } = await done(next, { kind: 'apart', id: one!.id, path: one!.path });
  expect([note, gm.view.campaign!.name, gm.view.curtain, gm.view.saved!.fresh]).toEqual([undefined, 'Склеп', true, undefined]);
  expect(gm.view.campaign!.id).toBe(opened);
  const now = lastSave(fileOf(path, opened!));
  expect(now.owners).toEqual({});
  expect(now.scenes).toEqual(old.scenes);
  expect(gm.view.log!.length).toBeGreaterThan(0);
  const mobs = await app.inject({ url: '/api/table/library', headers: { authorization: 'Bearer ' + key } });
  expect(mobs.json()).toMatchObject([{ id: theirs!.id, name: 'Страж' }]);
  expect((await app.inject({ url: '/api/table/library/' + theirs!.id, headers: { authorization: 'Bearer ' + key } })).json().image).toBe(image);
  // Прежний ключ никуда не ведёт, а герой ждёт хозяина.
  const phone = await connect(app);
  expect(await phone.send({ type: 'login', key: a.key })).toEqual({ type: 'reject', reason: 'login' });
  expect(token(gm, hero.id)).toMatchObject({ name: 'Торин', x: 7, y: 7 });
  // Ник сажает его за стол.
  ack(await gm.send({ type: 'qr', show: true }));
  ack(await phone.send({ type: 'returnHero', code: gm.view.invite!.slice(-4), nickname: 'Сова' }));
  expect(phone.view.self).toBe(hero.id);
  // В чужой папке ничего не записано.
  expect(files(usb)).toEqual(was);

  // Моб с тем же номером здесь уже другой: он остаётся как есть, а название занято.
  const db = new DatabaseSync(path);
  db.prepare("UPDATE gm_library SET search='моё'").run();
  db.close();
  await done(next, { kind: 'apart', id: one!.id, path: one!.path });
  expect(gm.view.campaign!.name).toBe('Склеп (копия)');
  expect(look(path, db => db.prepare('SELECT search FROM gm_library').all())).toEqual([{ search: 'моё' }]);
});

it('последняя копия в папке испорчена: открыта предыдущая, и ГМ это читает', async () => {
  const { usb, own, hero } = await away(), folder = join(own, 'home');
  const next = await setup(database()), { gm } = next;
  const [one] = (await done(next, { kind: 'find', path: usb })).found!;
  // Портится то, чего нет в предыдущей: журнал последней копии.
  const parts = (id: string): { hash: string }[] => JSON.parse(readFileSync(join(folder, id + '.point'), 'utf8')).blobs;
  const others = new Set(readdirSync(folder).filter(n => n.endsWith('.point') && n !== one!.id + '.point').flatMap(n => parts(n.slice(0, 64)).map(b => b.hash)));
  const last = parts(one!.id).slice(1).find(b => !others.has(b.hash))!, broken = join(folder, last.hash + '.asset'), was = readFileSync(broken);
  writeFileSync(broken, Buffer.alloc(was.length));
  const { note } = await done(next, { kind: 'apart', id: one!.id, path: folder });
  expect(note).toMatch(/^Последняя копия повреждена, открыта предыдущая: \d{1,2} \p{L}+, \d\d:\d\d$/u);
  expect(gm.view.campaign!.name).toBe('Склеп');
  expect(token(gm, hero.id).name).toBe('Торин');
  // Части нет совсем: находится сразу предыдущая.
  writeFileSync(broken, '');
  const [early] = (await done(next, { kind: 'find', path: usb })).found!;
  expect([early!.id === one!.id, early!.at <= one!.at, early!.passed]).toEqual([false, true, ['last']]);
});

it('описание копии повреждено или от новой версии: ГМ читает это у находки и после открытия', async () => {
  const { usb, own } = await away(), folder = join(own, 'home');
  const next = await setup(database()), find = async (path = usb) => (await done(next, { kind: 'find', path }));
  const [one] = (await find()).found!, text = readFileSync(join(folder, one!.id + '.point'), 'utf8');
  expect([one!.passed, (await find()).unread]).toEqual([undefined, undefined]);
  const open = async (id: string) => (await done(next, { kind: 'apart', id, path: folder })).note;
  /** Описание той же копии, какой её записала бы новая версия. */
  const newer = (to: string, more: object) => {
    const later = JSON.stringify({ ...JSON.parse(text), format: 99, ...more });
    writeFileSync(join(to, createHash('sha256').update(later).digest('hex') + '.point'), later);
  };
  const upgrade = 'В папке есть копии более новой версии программы. Чтобы открыть их, запустите новую версию';

  // Более ранняя или из другой кампании открытой не касается.
  newer(folder, { at: one!.at - 1 });
  newer(folder, { at: one!.at + 1, game: randomUUID() });
  expect((await find()).found).toEqual([one]);
  newer(folder, { at: one!.at + 1 });
  expect((await find()).found).toEqual([{ ...one, passed: ['newer'] }]);
  expect(await open(one!.id)).toBe(upgrade);

  writeFileSync(join(folder, one!.id + '.point'), '{');
  const was = files(usb), [early] = (await find()).found!;
  expect([early!.id === one!.id, early!.passed]).toEqual([false, ['some', 'newer']]);
  const note = await open(early!.id);
  expect(note).toMatch(/^Одна из копий в папке повреждена, открыта последняя целая: \d{1,2} \p{L}+, \d\d:\d\d\. В папке есть/u);
  expect(note).toContain(upgrade);
  expect(files(usb)).toEqual(was);

  // Кампании, из которых показать нечего, лежат рядом с читаемой.
  const [bad, late] = ['bad', 'late'].map(name => join(own, name)) as [string, string];
  for (const path of [bad, late]) mkdirSync(path);
  writeFileSync(join(bad, 'a'.repeat(64) + '.point'), '{');
  newer(late, {});
  const { found, unread } = await find();
  expect(found).toEqual([early]);
  expect(unread).toBe(`Не показаны копии более новой версии программы. Чтобы открыть их, запустите новую версию: ${late}. `
    + `Не показаны копии, которые повреждены или не читаются: ${bad}`);
});

it('мусор, пустая папка, не тот путь и чужая новая версия: внятный отказ, список прежний', async () => {
  const path = database(), next = await setup(path), place = join(dirname(path), 'папка'), junk = join(place, 'мусор');
  mkdirSync(junk, { recursive: true });
  expect(await refusal(next, { kind: 'find', path: place })).toBe('В этой папке копий не нашлось.');
  writeFileSync(join(junk, 'a'.repeat(64) + '.point'), '{');
  expect(await refusal(next, { kind: 'find', path: place })).toContain('повреждены');
  expect(readdirSync(junk)).toEqual(['a'.repeat(64) + '.point']);
  const text = JSON.stringify({ layout: 3 }), newer = join(place, 'новее');
  mkdirSync(newer);
  writeFileSync(join(newer, createHash('sha256').update(text).digest('hex') + '.point'), text);
  expect(await refusal(next, { kind: 'find', path: newer })).toContain('более новой версией');
  for (const wrong of ['..', 'папка', '//server/share']) expect(await refusal(next, { kind: 'find', path: wrong })).toBe('Укажите полный путь к папке на этом компьютере');
  expect(await refusal(next, { kind: 'find', path: join(place, 'нет') })).toContain('Такой папки нет');
  expect(await refusal(next, { kind: 'apart', id: 'a'.repeat(64), path: join(place, 'нет') })).toContain('Такой папки нет');
  // Глубже четырёх уровней не ищем.
  const deep = join(place, '1', '2', '3', '4');
  mkdirSync(deep, { recursive: true });
  cpSync(junk, deep, { recursive: true });
  expect(await refusal(next, { kind: 'find', path: join(place, '1', '2') })).toContain('повреждены');
  expect(await refusal(next, { kind: 'find', path: join(place, '1', '2', '3', '4', '..', '..', '..', '..', '1') })).toContain('повреждены');
  expect(next.gm.view.campaigns).toHaveLength(1);
});

/** Открыты или закрашены клетки от (1, 1) до (4, 3). */
const room = (board: Grid) => paintFog(fillFog(board, false), board, { kind: 'rect', radius: 0, points: [{ x: 1, y: 1 }, { x: 4, y: 3 }] }, true);

it('карта не поместилась в копию: в отдельной кампании сетка и стены на месте, места названы', async () => {
  // Отдельная кампания собирается только из копии: карта, которая есть в нынешней, в неё не попадает.
  const path = database(), db = new DatabaseSync(path), campaign = loadCampaign(), source = randomBytes(3_000_000), asset = createHash('sha256').update(source).digest('hex');
  const walls = [{ kind: 'wall', from: { x: 1, y: 1 }, to: { x: 4, y: 1 } }];
  const grid = { ...defaultGrid, cellPx: 8 }, mask = room(grid), drawn = {
    terrain: { walls, difficult: mask, relief: { heights: { '5,5': 10 }, edges: {} } }, fog: mask, entry: mask, cover: mask,
    lighting: { ambient: 'dim', sources: [{ at: { x: 2, y: 2 }, bright: 20, dim: 40 }], darkvision: {} },
    marks: [{ x: 2, y: 2, kind: 'trap', label: 'Плита', note: '', revealed: true }],
  };
  createTables(db, true);
  db.prepare('INSERT INTO map_sources VALUES (?, 100, 100, NULL, ?, ?)').run(asset, randomBytes(100), source);
  Object.assign(campaign.scenes[0]!, { name: 'Склеп', asset, grid, ...drawn });
  db.prepare("INSERT INTO journal (action, snapshot, at) VALUES ('start', ?, 1)").run(JSON.stringify(campaign));
  db.close();
  const { made } = runPointJob({ kind: 'copy', file: path, folder: join(dirname(path), 'autosaves', 'home'), game: 'home', limit: 1_000_000, rows: [{ kind: 'own', name: 'Без карты' }] } as Job);
  // Проверка записей требует к сетке карту, как архив. Стол без неё играет.
  const { saving } = inspection;
  delete inspection.saving;
  onTestFinished(() => { inspection.saving = saving; });
  const opened = await setup(path), { gm } = opened, { note } = await done(opened, { kind: 'apart', id: made![0] });
  expect(note).toBe(beside + '. Карты не было в копии: Склеп. Загрузите её заново, сетка и стены на месте');
  const sceneNow = () => lastSave(fileOf(path, gm.view.campaign!.id)).scenes[0]!;
  expect(sceneNow()).toMatchObject({ grid: { cellPx: 8 }, terrain: { walls } });
  expect(sceneNow()).not.toHaveProperty('asset');
  // Пустой фон, а не картинка первого экрана.
  expect(gm.view).toMatchObject({ map: null, blank: true });

  ack(await gm.send({ type: 'place', context: gm.view.locationId!, revision: gm.view.fieldRevision!,
    change: { kind: 'put', what: { preset: 'lava' }, cells: [{ x: 6, y: 6 }] } }));
  const { field } = sceneNow();
  expect(field).toHaveLength(1);
  const load = async (background: string) => {
    const png = await sharp({ create: { width: 128, height: 72, channels: 3, background } }).png().toBuffer();
    const map = await opened.app.inject({ method: 'POST', url: '/api/table/maps', payload: png,
      headers: { authorization: 'Bearer ' + opened.key, 'content-type': 'application/octet-stream' } });
    ack(await gm.send({ type: 'calibrate', context: gm.view.locationId!, asset: map.json().id, grid, revision: gm.view.mapRevision! }));
    expect(sceneNow().asset).toBe(map.json().id);
    return sceneNow();
  };
  // Загружена заново: ложится под нарисованное.
  expect(await load('#009999')).toMatchObject({ ...drawn, field });
  // Обычная замена: у другой картинки свои стены, туман закрыт.
  const other = await load('#990000');
  expect(other).toMatchObject({ fog: fillFog(grid, false), marks: [{ revealed: false }] });
  for (const key of ['terrain', 'entry', 'cover', 'field', 'lighting']) expect(other).not.toHaveProperty(key);
});

it('карта вместо пропавшей с другим числом клеток: маски и стены подогнаны, новые клетки в тумане', () => {
  const lost = (fog = room(defaultGrid)) => {
    const [scene] = loadCampaign().scenes, mask = room(defaultGrid);
    return Object.assign(scene!, { tokens: [], map: null, grid: defaultGrid, fog, entry: mask, cover: mask,
      terrain: { walls: [{ kind: 'wall', from: { x: 1, y: 1 }, to: { x: 4, y: 1 } }], difficult: mask } });
  };
  for (const board of [{ ...defaultGrid, cols: 20, rows: 12 }, { ...defaultGrid, cols: 7, rows: 5 }]) {
    const scene = lost(), { walls } = scene.terrain, mask = room(board);
    expect(replaceMap(scene, null, board, 'map')).toBeUndefined();
    expect(scene).toMatchObject({ asset: 'map', grid: board, fog: mask, entry: mask, cover: mask, terrain: { walls, difficult: mask } });
  }
  const small = { ...defaultGrid, cols: 7, rows: 5 }, far = paintFog(fillFog(defaultGrid, false), defaultGrid, { kind: 'brush', radius: 0, points: [{ x: 9, y: 6 }] }, true);
  const dark = lost(far);
  expect(replaceMap(dark, null, small, 'map')).toBeUndefined();
  expect(dark.fog).toBe(fillFog(small, false));
  // Стена за краем: карта не ложится, как и при смене сетки.
  expect(replaceMap(lost(), null, { ...defaultGrid, cols: 3, rows: 3 }, 'map')).toBe('fit');
});

it('пустая программа предлагает папку с копиями до первого действия, и после перезапуска тоже', async () => {
  const path = database(), first = await setup(path);
  expect(first.gm.view.saved!.fresh).toBe(true);
  expect(first.tv.view).not.toHaveProperty('saved');
  await first.app.close();
  const next = await setup(path);
  expect(next.gm.view.saved!.fresh).toBe(true);
  ack(await next.gm.send({ type: 'curtain', closed: true }));
  expect(next.gm.view.saved).not.toHaveProperty('fresh');
});

it('занятое название получает номер и не длиннее восьмидесяти знаков', () => {
  expect(nextName('Склеп', [{ name: 'склеп (КОПИЯ)' }])).toBe('Склеп (копия 2)');
  expect(nextName('я'.repeat(80), [])).toHaveLength(80);
});
