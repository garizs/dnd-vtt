import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, renameSync, statfsSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { afterEach, expect, it, vi } from 'vitest';
import { colors, defaultGrid } from '@vtt/shared/table/protocol.ts';
import type { SaveRow } from '@vtt/shared/table/saves.ts';
import { GameLog } from '../src/game-log.ts';
import { heroStore } from '../src/hero-store.ts';
import { journal } from '../src/journal.ts';
import { loadCampaign, type Campaign } from '../src/locations.ts';
import { createPlayClock } from '../src/play-clock.ts';
import { GamePoints, copyInterval } from '../src/points.ts';
import { backgroundPoint, defaultLimit, pointList, runPointJob, type Job, type SavedState } from '../src/point-store.ts';
import { openMain, openSchema } from '../src/schema.ts';
import { ack, connect, database, edit, restore, savesOf, setup } from './table-fixture.ts';

vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, statfsSync: vi.fn(fs.statfsSync) };
});
vi.mock('../src/point-store.ts', async importOriginal => {
  const store = await importOriginal<typeof import('../src/point-store.ts')>();
  return { ...store, backgroundPoint: vi.fn(store.backgroundPoint) };
});
const { backgroundPoint: real } = await vi.importActual<typeof import('../src/point-store.ts')>('../src/point-store.ts');

vi.setConfig({ testTimeout: 30_000 });

const listed = async (table: Awaited<ReturnType<typeof setup>>): Promise<SaveRow[]> => (await savesOf(table)()).json().rows;
function read(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    expect(db.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok');
    return db.prepare('SELECT id, action, snapshot FROM journal ORDER BY id DESC LIMIT 1').get()!;
  } finally { db.close(); }
}
const hero = { name: 'Игрок', speed: 30, color: colors[0] };
const copy = { kind: 'save' };
const campaign = (name: string) => ({ kind: 'create', name, rules: 'Секретный план' });

it('keeps point management on the local GM desktop, aborts failed writes and scopes replays by seat and payload', async () => {
  const file = database();
  const table = await setup(file);
  const { app, gm, key, tv, code, player } = table;
  const { key: owner } = ack(await player.send({ type: 'join', code, ...hero }));
  const call = savesOf(table);
  for (const payload of [undefined, copy, { kind: 'second', path: dirname(file) }]) {
    for (const who of [gm.view.displayKey!, owner!, 'anonymous']) expect((await call(payload, who)).statusCode).toBe(403);
    expect((await call(payload, key, '192.0.2.7')).statusCode).toBe(403);
    expect((await call(payload, key, '127.0.0.1', randomUUID())).statusCode).toBe(409);
  }
  for (const path of ['../elsewhere', '\\\\host\\share', '//host/share', 'D:relative']) {
    expect((await call({ kind: 'second', path })).statusCode).toBe(409);
  }
  expect((await call({ kind: 'return', id: '../foreign' })).statusCode).toBe(400);
  const requestId = randomUUID();
  const roll = { type: 'roll', visibility: 'public', requestId, roll: { kind: 'physical', total: 12, formula: '1d20', mode: 'normal' } } as const;
  const before = read(file);
  const db = new DatabaseSync(file);
  try {
    db.exec("CREATE TRIGGER fail AFTER INSERT ON journal BEGIN SELECT RAISE(FAIL,'full'); END");
    expect(await player.send(roll)).toEqual({ type: 'reject', reason: 'save' });
    expect(read(file)).toEqual(before);
    expect(db.prepare('SELECT count(*) AS n FROM receipts').get()?.n).toBe(0);
    db.exec('DROP TRIGGER fail');
    db.exec("CREATE TRIGGER fail AFTER INSERT ON receipts BEGIN SELECT RAISE(FAIL,'full'); END");
    expect(await player.send(roll)).toEqual({ type: 'reject', reason: 'save' });
    expect(read(file)).toEqual(before);
    expect(db.prepare('SELECT count(*) AS n FROM receipts').get()?.n).toBe(0);
    db.exec('DROP TRIGGER fail');
  } finally { db.close(); }
  ack(await player.send(roll));
  ack(await player.send(roll));
  expect(await player.send({ ...roll, roll: { ...roll.roll, total: 13 } })).toMatchObject({ reason: 'invalid' });
  expect(Number(read(file).id)).toBe(Number(before.id) + 1);
  const other = await connect(app);
  ack(await other.send({ type: 'join', ...hero, code }));
  ack(await other.send(roll));
  ack(await gm.send(roll));
  expect(Number(read(file).id)).toBe(Number(before.id) + 4);
  const result = await call(copy);
  expect(result.statusCode, result.body).toBe(200);
  expect(result.headers['cache-control']).toBe('no-store');
  for (const client of [player, other, tv]) {
    const traffic = JSON.stringify(client.traffic);
    for (const field of [requestId, 'autosaves', 'receipts', result.json().info.rows[0].id, key]) {
      expect(traffic).not.toContain(field);
    }
  }
});

it('opens both maps and their tiles, portrait, turn and receipts from a previous point after corrupting the latest', async () => {
  const file = database();
  const table = await setup(file);
  const { app, gm, player, key, code } = table;
  const call = savesOf(table);
  const headers = { authorization: 'Bearer ' + key };
  const original = gm.view.locationId!;
  const grid = { ...defaultGrid, cellPx: 8 };
  const image = (background: string) => sharp({ create: { width: 128, height: 72, channels: 3, background } });
  const portrait = 'data:image/jpeg;base64,' + (await image('red').jpeg().toBuffer()).toString('base64');
  const owner = ack(await player.send({ type: 'join', ...hero, code, portrait }));
  const scenes = new Map<string, string>();
  for (const background of ['green', 'blue']) {
    if (scenes.size) ack(await gm.send({ type: 'createScene', name: 'Лес', music: null }));
    const uploaded = await app.inject({ method: 'POST', url: '/api/table/maps', payload: await image(background).png().toBuffer(),
      headers: { ...headers, 'content-type': 'application/octet-stream' } });
    expect(uploaded.statusCode).toBe(200);
    const { id, preview } = uploaded.json();
    ack(await gm.send({ type: 'calibrate', context: gm.view.locationId, asset: id, grid, revision: gm.view.mapRevision! }));
    scenes.set(gm.view.locationId!, preview);
  }
  ack(await gm.send({ type: 'selectScene', id: original }));
  ack(await gm.send({ type: 'turn', id: owner.id! }));
  const move = { type: 'move', id: owner.id!, turn: owner.id!, from: { x: 2, y: 4 }, at: { x: 4, y: 4 },
    requestId: randomUUID() } as const;
  ack(await player.send(move));
  const snapshot = read(file);
  const first = (await call(copy)).json().info;
  // Beside it stands the state before the fight, which the table has marked by itself.
  expect(first).toMatchObject({ rows: [{ row: snapshot.id, kind: 'own' }, { row: Number(snapshot.id) - 2, kind: 'fight' }] });
  // An own save is written every time, and shares every part with the former one.
  const same = (await call(copy)).json().info;
  expect(same.rows.map((r: { row: number }) => r.row)).toEqual([snapshot.id, snapshot.id, Number(snapshot.id) - 2]);
  expect(same.rows.slice(1)).toEqual(first.rows);
  expect(same.bytes - first.bytes).toBeLessThan(10_000);
  ack(await gm.send({ type: 'advance', id: owner.id!, revision: gm.view.initiative!.revision }));
  const second = (await call(copy)).json().info;
  expect(second.rows).toHaveLength(4);
  expect(second.bytes).toBeLessThan(same.bytes + second.rows[0].bytes);
  const live = read(file);
  const folder = join(dirname(file), 'autosaves', 'home');
  const manifest = JSON.parse(readFileSync(join(folder, second.rows[0].id + '.point'), 'utf8'));
  writeFileSync(join(folder, manifest.blobs[0].hash + '.asset'), 'damaged');
  expect(restore(file, second.rows[0].id).warning).toContain('Сохранение повреждено');
  expect(pointList(folder, 'home').warning).toContain('Сохранение повреждено');
  const restored = restore(file, first.rows[0].id);
  expect(restored.warning).toBeUndefined();
  const path = restored.path!;
  expect(path).not.toBe(file);
  expect(read(path)).toEqual(snapshot);
  const reopened = await setup(path);
  ack(await reopened.player.send({ type: 'login', key: owner.key! }));
  ack(await reopened.player.send(move));
  expect(read(path)).toEqual(snapshot);
  expect(reopened.gm.view.turn).toBe(owner.id);
  expect(reopened.player.traffic).toContainEqual(expect.objectContaining({ type: 'image', data: portrait }));
  for (const [id, preview] of scenes) {
    if (id !== reopened.gm.view.locationId) ack(await reopened.gm.send({ type: 'selectScene', id }));
    const headers = { authorization: 'Bearer ' + reopened.key };
    const map = await reopened.app.inject({ url: '/api/table/maps/current', headers });
    expect(map.json().preview).toBe(preview);
    const tile = await reopened.app.inject({ url: '/api/table/tiles/' + reopened.gm.view.art!.id + '/0/0/0', headers });
    expect(tile.statusCode).toBe(200);
    expect((await sharp(tile.rawPayload).metadata()).format).toBe('webp');
  }
  expect(read(file)).toEqual(live);
});

it('keeps the copies of the evening, gives way by size without touching a ZIP, and still writes the last state over the limit', async () => {
  expect(defaultLimit).toBe(5 * 1024 ** 3);
  const file = database();
  const { gm } = await setup(file);
  const folder = join(dirname(file), 'limited');
  const game = 'home';
  const save = (limit?: number) => runPointJob({ kind: 'copy', file, game, folder, limit, rows: [{ kind: 'auto' }] });
  expect(save().warning).toBeUndefined();
  writeFileSync(join(folder, 'manual.zip'), 'archive');
  for (let n = 1; n <= 14; n++) {
    ack(await gm.send({ type: 'edit', id: gm.view.tokens[0]!.id, ...hero, name: 'Имя ' + n }));
    expect(save()).toMatchObject({ made: [expect.any(String)] });
  }
  const old = pointList(folder, game);
  expect(old.points).toHaveLength(15);
  ack(await gm.send({ type: 'edit', id: gm.view.tokens[0]!.id, ...hero }));
  const budget = Math.floor(old.bytes / 2);
  expect(save(budget).warning).toBeUndefined();
  const current = pointList(folder, game);
  expect(current.bytes).toBeLessThanOrEqual(budget);
  expect(current.points.length).toBeGreaterThan(3);
  expect(current.points.length).toBeLessThan(15);
  ack(await gm.send({ type: 'curtain', closed: true }));
  const over = save(1);
  expect([over.warning, over.note]).toEqual([undefined, expect.stringContaining('Предел')]);
  // The last three stay whatever the limit is.
  expect(pointList(folder, game).points.map(p => p.version)).toEqual([0, 1, 2].map(n => Number(read(file).id) - n));
  expect(readFileSync(join(folder, 'manual.zip'), 'utf8')).toBe('archive');
  const used = new Set(over.stored!.flatMap(p => p.blobs.map(b => b.hash + '.asset')));
  expect(readdirSync(folder).filter(n => n.endsWith('.asset')).sort()).toEqual([...used].sort());
});

it('leaves room for live writes and puts aside a description that cannot be read', async () => {
  const file = database();
  const { gm } = await setup(file);
  const folder = join(dirname(file), 'full');
  const job: Extract<Job, { kind: 'copy' }> = { kind: 'copy', file, game: 'home', folder, rows: [{ kind: 'auto' }] };
  expect(runPointJob(job).warning).toBeUndefined();
  const before = readdirSync(folder);
  ack(await gm.send({ type: 'curtain', closed: true }));
  const real = statfsSync(folder, { bigint: true });
  vi.mocked(statfsSync).mockReturnValueOnce({ ...real, bavail: 1n });
  expect(runPointJob(job).warning).toContain('мало места');
  expect(readdirSync(folder)).toEqual(before);
  const broken = 'f'.repeat(64) + '.point';
  writeFileSync(join(folder, broken), 'incomplete');
  expect(pointList(folder, 'home').warning).toContain('Описание');
  const next = runPointJob(job);
  expect([next.warning, next.note, next.stored!.length]).toEqual([undefined, expect.stringContaining('отложена'), 2]);
  expect(readdirSync(folder)).toEqual(expect.arrayContaining([...before, broken + '.broken']));
  expect(readdirSync(folder)).not.toContain(broken);
});

it('keeps its folder whatever the former setting says, restores the original companion id and flushes shutdown exactly once', async () => {
  const file = database();
  writeFileSync(file + '.points-dir', join(dirname(file), 'elsewhere', 'home'));
  const table = await setup(file);
  const { app, key, gm } = table;
  const create = await app.inject({ method: 'POST', url: '/api/table/campaigns', payload: campaign('Вторая'),
    headers: { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version) } });
  expect(create.statusCode).toBe(204);
  const game = gm.view.campaign!.id;
  const call = savesOf(table);
  const folder = join(dirname(file), 'autosaves', game), result = (await call(copy)).json().info, initial = result.rows[0];
  expect(result).not.toHaveProperty('warning');
  expect(existsSync(join(folder, initial.id + '.point'))).toBe(true);
  ack(await gm.send({ type: 'curtain', closed: false }));
  const live = read(file + '.' + game + '.sqlite');
  await app.close();
  const next = await setup(file);
  const list = await listed(next);
  expect(list).toHaveLength(2);
  expect(list[0]!.row).toBe(live.id);
  const reopened = await setup(restore(file, initial.id, game).path);
  expect(reopened.gm.view.campaign).toMatchObject({ id: game, name: 'Вторая' });
  expect(reopened.gm.view.curtain).toBe(true);
  expect(next.gm.view.curtain).toBeFalsy();
  await next.app.close();
  expect(pointList(folder, game).points.map(p => p.id)).toEqual(list.map(r => r.id));
  expect(readFileSync(file + '.points-dir', 'utf8')).toContain('elsewhere');
});

it('anchors the default timer to the first write, even during continuous changes, then stays idle', async () => {
  expect(copyInterval).toBeLessThanOrEqual(5 * 60_000);
  const { points, write, mark, close } = await alone();
  await points.flush();
  const run = copies();
  // The pause before a job is a real one, and the job itself is a thread.
  const idle = () => vi.waitFor(() => expect(points.busy).toBe(false), 20_000);
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    for (let n = 0; n < 8; n++) {
      write();
      expect(run()).toBe(0);
      await vi.advanceTimersByTimeAsync(copyInterval / 8);
    }
    vi.useRealTimers();
    await vi.waitFor(() => expect(run()).toBe(1), 20_000);
    await idle();
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await vi.advanceTimersByTimeAsync(20 * copyInterval);
    vi.useRealTimers();
    await points.flush();
    expect(run()).toBe(1);
    mark('left');
    await vi.waitFor(() => expect(run()).toBe(2), 20_000);
  } finally { vi.useRealTimers(); }
  await close();
});

/** How many copies have been asked for since. */
function copies() {
  const count = () => vi.mocked(backgroundPoint).mock.calls.filter(([job]) => job.kind === 'copy').length, before = count();
  return () => count() - before;
}
const open = new Set<DatabaseSync>();
afterEach(() => {
  for (const db of open) if (db.isOpen) db.close();
  open.clear();
});
/** The queue without the table around it: one database, opened as often as wanted. */
async function alone(file = database(), updated = false) {
  const db = new DatabaseSync(file, { timeout: 5000 });
  open.add(db);
  openSchema(db);
  openMain(db);
  const points = new GamePoints(file, 'home'), state = loadCampaign();
  const save = journal(db, new GameLog(db), undefined, createPlayClock(0), () => points.changed());
  let n = Number(db.prepare('SELECT max(id) AS n FROM journal').get()!.n);
  const write = (more: Parameters<typeof save.run>[4] = undefined) => save.run('edit', { ...state, rules: 'запись ' + ++n }, undefined, undefined, more);
  if (!n) write();
  points.resume(db, updated);
  return {
    file, db, points, write, mark: save.mark,
    marks: () => Number(db.prepare('SELECT count(*) AS n FROM marks').get()!.n),
    kinds: () => points.list().map(s => [s.row, s.kind]),
    rules: async (id: string) => JSON.parse((await points.read(id) as SavedState).snapshot).rules as string,
    async close() { await points.close(); db.close(); },
  };
}

it('copies the state before a fight begins', async () => {
  const file = database(), { gm } = await setup(file);
  const crypt = ack(await gm.send({ type: 'createScene', name: 'Склеп', music: null })).id!;
  ack(await gm.send({ type: 'startScene', id: crypt }));
  expect(gm.view.initiativeCall).toBeDefined();
  const points = new GamePoints(file, 'home');
  await vi.waitFor(async () => {
    const { stored } = await points.run({ kind: 'list' });
    const fight = stored!.find(s => s.kind === 'fight')!;
    expect(fight.row).toBe(Number(read(file).id) - 1);
    const campaign: Campaign = JSON.parse((await points.read(fight.id) as SavedState).snapshot);
    expect(campaign.scenes.some(s => s.initiative || s.initiativeCall)).toBe(false);
  }, 20_000);
});

it('finishes the marks of a killed table, and keeps the state it has fallen with', async () => {
  const first = await alone();
  await first.points.flush();
  // The process is killed before a single copy: nothing after this line reaches the folder.
  vi.mocked(backgroundPoint).mockImplementation(() => new Promise(() => {}));
  const row = first.write({ kind: 'fight' }) - 1;
  for (let n = 0; n < 250; n++) first.write();
  first.db.close();
  vi.mocked(backgroundPoint).mockImplementation(real);
  const next = await alone(first.file);
  await next.points.flush();
  expect(next.kinds()).toEqual([[row + 251, 'auto'], [row, 'fight']]);
  expect(await next.rules(next.points.list()[1]!.id)).toBe('запись ' + row);
  expect(next.marks()).toBe(0);
  expect(next.points.unsaved).toBe(false);
  await next.close();
});

it('puts two own saves of one state into the queue behind the automatic one, with no refusal', async () => {
  const { points, write, kinds, marks, close } = await alone();
  const row = write();
  // A copy is over in milliseconds: the saves come in as soon as it begins.
  const begun = new Promise<void>(resolve => { points.changedList = () => { if (points.busy) resolve(); }; });
  const auto = points.flush();
  await begun;
  const [a, b] = await Promise.all([points.mark('own', 'А'), points.mark('own', 'Б')]);
  await auto;
  expect([a.warning, b.warning, a.id === b.id]).toEqual([undefined, undefined, false]);
  const own = points.list().filter(s => s.kind === 'own');
  expect(own.map(s => [s.row, s.name])).toEqual(expect.arrayContaining([[row, 'А'], [row, 'Б']]));
  expect(own[0]!.blobs).toEqual(own[1]!.blobs);
  expect([own.length, kinds().every(([, kind]) => kind === 'own' || kind === 'auto'), marks()]).toEqual([2, true, 0]);
  await close();
});

it('reads for the GM and saves the state before a return ahead of the others', async () => {
  const { points, mark, close } = await alone();
  await points.flush();
  const { id } = points.list()[0]!, order: string[] = [];
  const note = (name: string) => () => { order.push(name); };
  mark('own', 'Первая');
  await Promise.all([points.run({ kind: 'list' }).then(note('list')), points.mark('own').then(note('own')),
    points.mark('return').then(note('return')), points.read(id).then(note('read'))]);
  expect(order).toEqual(['read', 'return', 'own', 'list']);
  await close();
});

it('keeps the mark while the folder cannot be written, and copies it when it can', async () => {
  const { points, write, kinds, marks, close } = await alone();
  await points.flush();
  const seen: (string | undefined)[] = [];
  points.changedList = () => seen.push(points.warning);
  const away = points.folder + '.away';
  renameSync(points.folder, away);
  writeFileSync(points.folder, 'занято');
  const row = write({ kind: 'rest' }) - 1;
  await vi.waitFor(() => expect(points.warning).toContain('Не удалось'), 20_000);
  expect([marks(), points.unsaved]).toEqual([1, true]);
  expect((await points.mark('own')).warning).toContain('Не удалось');
  unlinkSync(points.folder);
  renameSync(away, points.folder);
  write();
  await points.flush();
  expect([points.warning, marks(), points.unsaved]).toEqual([undefined, 0, false]);
  expect(kinds()).toEqual([[row + 2, 'auto'], [row + 1, 'own'], [row, 'rest']]);
  expect(seen).toContainEqual(expect.stringContaining('Не удалось'));
  expect(seen.at(-1)).toBeUndefined();
  await close();
});

it('closes with a save of the last state, and adds nothing when there was no play', async () => {
  const first = await alone();
  const row = first.write();
  await first.close();
  expect(first.kinds()[0]).toEqual([row, 'closed']);
  expect(await first.points.mark('own')).toEqual({ warning: expect.stringContaining('закрывается') });
  for (const updated of [false, true]) {
    const again = await alone(first.file, updated);
    await again.close();
    expect(again.points.list()).toEqual(first.points.list());
  }
});

it('names the first copy after an update, and only if the last state has none', async () => {
  const first = await alone();
  await first.points.flush();
  vi.mocked(backgroundPoint).mockImplementation(() => new Promise(() => {}));
  const row = first.write();
  first.db.close();
  vi.mocked(backgroundPoint).mockImplementation(real);
  const next = await alone(first.file, true);
  await next.points.flush();
  expect(next.kinds()[0]).toEqual([row, 'update']);
  await next.close();
  expect(next.kinds()[0]).toEqual([row, 'update']);
});

it('copies the notes alone: the same row, other texts', async () => {
  const { points, db, write, close } = await alone();
  write();
  await points.flush();
  const { row, apart } = points.list()[0]!;
  heroStore(() => db, () => points.changed()).write('hero', { notes: { text: 'дневник', n: 0 } });
  expect(points.unsaved).toBe(true);
  await points.flush();
  expect(points.list()[0]!.row).toBe(row);
  expect(points.list()[0]!.apart).not.toBe(apart);
  await close();
});

it('finishes the copy of the campaign the GM has left, closes its file and opens it again', async () => {
  const file = database(), table = await setup(file), { app, gm, key } = table;
  const call = (payload: object) => app.inject({ method: 'POST', url: '/api/table/campaigns', payload,
    headers: { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version) } });
  expect((await call(campaign('Вторая'))).statusCode).toBe(204);
  const { id } = gm.view.campaign!, second = file + '.' + id + '.sqlite', folder = join(dirname(file), 'autosaves', id);
  const saved = savesOf(table)(copy);
  expect((await call({ kind: 'select', id: 'home' })).statusCode).toBe(204);
  const { id: row } = read(second);
  await saved;
  await vi.waitFor(() => {
    expect(runPointJob({ kind: 'list', folder, game: id }).stored![0]).toMatchObject({ row, kind: 'switched' });
    // SQLite takes its log away with the last connection.
    expect(existsSync(second + '-wal')).toBe(false);
  }, 20_000);
  expect((await call({ kind: 'select', id })).statusCode).toBe(204);
  ack(await gm.send({ type: 'curtain', closed: false }));
  expect(gm.view.campaign!.name).toBe('Вторая');
  await app.close();
  expect(runPointJob({ kind: 'list', folder, game: id }).stored![0]).toMatchObject({ row: read(second).id, kind: 'closed' });
});

it('answers the phones while a heavy map is being copied', async () => {
  const file = database(), before = await setup(file);
  await before.app.close();
  edit(file, (campaign, db) => {
    const source = randomBytes(20 * 1024 ** 2), asset = createHash('sha256').update(source).digest('hex');
    db.prepare('INSERT INTO map_sources VALUES (?, 100, 100, NULL, ?, ?)').run(asset, randomBytes(100), source);
    Object.assign(campaign.scenes[0]!, { asset, grid: { ...defaultGrid, cellPx: 8 } });
  });
  const table = await setup(file), { gm } = table;
  let done = false, answers = 0;
  const saved = savesOf(table)(copy).finally(() => { done = true; });
  while (!done) {
    ack(await gm.send({ type: 'curtain', closed: answers % 2 === 0 }));
    if (!done) answers++;
  }
  expect((await saved).statusCode).toBe(200);
  expect(answers).toBeGreaterThan(5);
});

it('includes an independent GM template edit with artwork even when no game command follows it', async () => {
  const file = database();
  const table = await setup(file);
  const call = savesOf(table);
  const first = (await call(copy)).json().info;
  const jpeg = await sharp({ create: { width: 48, height: 48, channels: 3, background: 'tomato' } }).jpeg().toBuffer();
  const image = 'data:image/jpeg;base64,' + jpeg.toString('base64');
  const entry = await table.app.inject({ method: 'POST', url: '/api/table/library',
    headers: { authorization: 'Bearer ' + table.key },
    payload: { kind: 'mob', ...hero, image, note: 'Секретный шаблон', reach: 5, ac: 12, hp: 3 } });
  expect(entry.statusCode).toBe(200);
  await table.app.close();
  const next = await setup(file);
  const latest = await listed(next);
  // The library has copies of its own: the list of the campaign gets no second save of the same moment.
  expect(latest).toEqual(first.rows);
  const recovered = await setup(restore(file, latest[0]!.id).path);
  const info = await recovered.app.inject({ url: '/api/table/library/' + entry.json().id,
    headers: { authorization: 'Bearer ' + recovered.key } });
  expect(info.json()).toMatchObject({ image, note: 'Секретный шаблон' });
});
