import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, statfsSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { gunzipSync } from 'node:zlib';
import { expect, it, vi } from 'vitest';
import { defaultGrid } from '@vtt/shared/table/protocol.ts';
import type { SaveKind } from '@vtt/shared/table/saves.ts';
import { loadCampaign, type Campaign } from '../src/locations.ts';
import { pointList, runPointJob, type Job, type JobResult } from '../src/point-store.ts';
import { createTables, schemaVersion } from '../src/schema.ts';
import { battle, token } from './battle-fixture.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, statfsSync: vi.fn(fs.statfsSync) };
});
vi.setConfig({ testTimeout: 30_000 });

const sha = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
const start = Date.parse('2026-12-24T18:00:00Z');
// Часы стоят в игровом дне первых записей: копии разных дней хранятся порознь, и тест зависел бы от даты запуска.
vi.useFakeTimers({ now: start + 3600_000, toFake: ['Date'] });
type Rows = Extract<Job, { kind: 'copy' }>['rows'];
const ids = (rows: JobResult['stored']) => rows!.map(r => [r.row, r.kind]);

/** A database written by hand: a minute between the rows, every row with its own entry in the log. */
function world(rows = 1, make: (campaign: Campaign, db: DatabaseSync) => void = () => {}) {
  const file = database(), folder = join(dirname(file), 'autosaves', 'home');
  const edit = <T>(change: (db: DatabaseSync) => T) => { const db = new DatabaseSync(file); try { return change(db); } finally { db.close(); } };
  const campaign = loadCampaign();
  let n = 0;
  function add(db: DatabaseSync, count = 1) {
    for (let i = 0; i < count; i++) {
      n++;
      campaign.rules = 'запись ' + n;
      db.prepare('INSERT INTO journal (id, action, snapshot, at) VALUES (?, ?, ?, ?)').run(n, 'edit', JSON.stringify(campaign), start + n * 60_000);
      db.prepare('INSERT INTO log VALUES (?, ?, ?)').run(n, JSON.stringify({ id: 'entry ' + n }), '[]');
      db.prepare('INSERT INTO steps VALUES (?, ?, ?, ?, ?, ?)')
        .run(n, 'edit', start + n * 60_000, JSON.stringify({ scene: 'Склеп', heroes: [] }), n, n * 60_000);
    }
  }
  edit(db => { createTables(db, true); make(campaign, db); add(db, rows); });
  const run = (job: object) => runPointJob({ folder, game: 'home', ...job } as Job);
  return {
    file, folder, campaign, edit, run, step: (count = 1) => edit(db => add(db, count)),
    copy: (kinds: Rows | SaveKind = 'auto', more: object = {}) =>
      run({ kind: 'copy', file, rows: typeof kinds === 'string' ? [{ kind: kinds }] : kinds, ...more }),
    description: (id: string) => JSON.parse(readFileSync(join(folder, id + '.point'), 'utf8')),
    build: (id: string, more: object = {}) => {
      // In a folder of its own: opened, it makes copies beside itself.
      const place = join(dirname(file), randomUUID()), target = join(place, 'table.sqlite');
      mkdirSync(place);
      return { target, ...run({ kind: 'build', id, target, keep: 'all', ...more }) };
    },
    names: () => readdirSync(folder).sort(),
  };
}
function look<T>(file: string, ask: (db: DatabaseSync) => T) {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return ask(db); } finally { db.close(); }
}
const last = (file: string) => look(file, db => {
  const row = db.prepare('SELECT * FROM journal ORDER BY id DESC LIMIT 1').get()!;
  return { ...row, id: Number(row.id), campaign: JSON.parse(String(row.snapshot)) as Campaign };
});
const state = (folder: string, id: string) => {
  const { blobs } = JSON.parse(readFileSync(join(folder, id + '.point'), 'utf8'));
  return JSON.parse(gunzipSync(readFileSync(join(folder, blobs[0].hash + '.asset'))).toString());
};
/** A map no archive makes smaller, on the shown scene. */
function mapOn(campaign: Campaign, db: DatabaseSync, size: number) {
  const source = randomBytes(size), id = sha(source);
  db.prepare('INSERT INTO map_sources VALUES (?, 100, 100, NULL, ?, ?)').run(id, randomBytes(100), source);
  const scene = campaign.scenes.find(s => s.id === campaign.activeId)!;
  Object.assign(scene, { name: 'Склеп', asset: id, grid: { ...defaultGrid, cellPx: 8 } });
  return id;
}

it('copies the marked row and not the last one, with the log that belongs to it', () => {
  const { edit, copy, run } = world(9);
  edit(db => db.prepare("INSERT INTO marks (row, kind, name, at) VALUES (5, 'fight', NULL, ?)").run(start + 330_000));
  const { made, stored, warning } = copy([{ row: 5, kind: 'fight' }]);
  expect(warning).toBeUndefined();
  expect(stored).toMatchObject([{ id: made![0], row: 5, kind: 'fight', at: start + 330_000, played: 300_000, about: { scene: 'Склеп' } }]);
  const saved = run({ kind: 'read', id: made![0] }).state!;
  expect(JSON.parse(saved.snapshot).rules).toBe('запись 5');
  expect([saved.log, saved.entries.map(e => e.id), saved.missing]).toEqual([5, [1, 2, 3, 4, 5], []]);
});

it('saves the game without a map over the limit, names it, and opens with the grid in place', async () => {
  let id = '';
  const { copy, build, run, folder } = world(1, (campaign, db) => { id = mapOn(campaign, db, 3_000_000); });
  const { made, stored, note, warning, bytes } = copy('auto', { limit: 1_000_000 });
  expect([warning, note, stored![0]!.missing]).toEqual([undefined, expect.stringContaining('карты'), ['Карта · Склеп']]);
  expect(bytes).toBeLessThan(1_000_000);
  expect(run({ kind: 'read', id: made![0] }).state!.missing).toEqual([{ id, label: 'Карта · Склеп' }]);
  const { target, state } = build(made![0]!);
  expect(state!.missing).toEqual([{ id, label: 'Карта · Склеп' }]);
  const [scene] = last(target).campaign.scenes;
  expect([scene!.asset, scene!.grid]).toEqual([undefined, { ...defaultGrid, cellPx: 8 }]);
  const { gm, app } = await setup(target);
  expect(gm.view.grid).toMatchObject({ cellPx: 8 });
  await app.close();
  expect(run({ kind: 'restore', id: made![0]!, empty: '' }).note).toContain('Карта · Склеп');
  expect(pointList(folder, 'home').short).toContain('карты');
  // The limit has been raised: the same copy gets its map, and there is still one.
  const next = copy();
  expect([next.note, next.stored!.length, next.stored![0]!.missing]).toEqual([undefined, 1, undefined]);
});

it('writes nothing and keeps every copy if the disk has less than the reserve', () => {
  const { copy, step, folder, names } = world();
  copy();
  const before = names();
  step();
  vi.mocked(statfsSync).mockReturnValueOnce({ ...statfsSync(folder, { bigint: true }), bavail: 1n });
  const { warning, stored, made } = copy();
  expect([warning, ids(stored), made]).toEqual([expect.stringContaining('мало места'), [[1, 'auto']], undefined]);
  expect(names()).toEqual(before);
  // Nothing new to write: a full disk is no reason to give the former copies up.
  step();
  copy('fight');
  copy('auto');
  vi.mocked(statfsSync).mockReturnValueOnce({ ...statfsSync(folder, { bigint: true }), bavail: 1n });
  expect(copy('auto').stored).toHaveLength(2);
});

it('puts aside what is not a description, and touches nothing beside the copies of a newer program', () => {
  const { copy, step, folder, names, run, description } = world();
  const { made } = copy();
  const trash = 'e'.repeat(64) + '.point';
  writeFileSync(join(folder, trash), 'мусор');
  writeFileSync(join(folder, 'карты.zip'), 'чужое');
  step();
  const second = copy();
  expect([second.note, ids(second.stored)]).toEqual([expect.stringContaining('отложена'), [[2, 'auto'], [1, 'auto']]]);
  expect(names()).toEqual(expect.arrayContaining([trash + '.broken', 'карты.zip']));

  const newer = JSON.stringify({ ...description(made![0]!), format: schemaVersion + 1, version: 90 }), name = sha(newer) + '.point';
  writeFileSync(join(folder, name), newer);
  const orphan = 'd'.repeat(64) + '.asset';
  writeFileSync(join(folder, orphan), 'часть новой программы');
  step();
  const third = copy();
  expect([third.warning, ids(third.stored)]).toEqual([undefined, [[3, 'auto'], [2, 'auto'], [1, 'auto']]]);
  expect(run({ kind: 'delete', id: third.made![0] }).stored).toHaveLength(2);
  expect(names()).toEqual(expect.arrayContaining([name, orphan]));
});

it('does not read the maps, nor the old part of the log, for the next copy', () => {
  const { copy, step, folder } = world(1200, (campaign, db) => { mapOn(campaign, db, 50_000); });
  const first = state(folder, copy().made![0]!);
  step();
  const asked: string[] = [], prepare = DatabaseSync.prototype.prepare;
  const spy = vi.spyOn(DatabaseSync.prototype, 'prepare').mockImplementation(function (this: DatabaseSync, sql: string) {
    asked.push(sql);
    return prepare.call(this, sql);
  });
  let second;
  try { second = state(folder, copy().made![0]!); } finally { spy.mockRestore(); }
  expect(asked.filter(sql => /map_sources/.test(sql) && /\b(source|preview|\*)/.test(sql))).toEqual([]);
  const log = (s: typeof first) => s.chunks.log.map((c: { from: number; hash: string; full: boolean }) => [c.from, c.full, c.hash]);
  expect(log(first).map(([from, full]: unknown[]) => [from, full])).toEqual([[0, true], [500, true], [1000, false]]);
  expect(log(second).slice(0, 2)).toEqual(log(first).slice(0, 2));
  expect(log(second)[2][2]).not.toBe(log(first)[2][2]);
// Two busy lanes on Windows need more than half a minute.
}, 90_000);

it('does not take the entries of another past for its own: a file put together from an early copy goes on with the same numbers', () => {
  const { copy, step, build, run } = world(100);
  const early = copy('own').made![0]!;
  step(900);
  copy('own');
  const { target } = build(early);
  const db = new DatabaseSync(target);
  const { campaign } = last(target);
  for (let n = 101; n <= 700; n++) {
    db.prepare('INSERT INTO log VALUES (?, ?, ?)').run(n, JSON.stringify({ id: 'other ' + n }), '[]');
    db.prepare('INSERT INTO journal (id, action, snapshot, at) VALUES (?, ?, ?, ?)').run(n, 'edit', JSON.stringify(campaign), start);
  }
  db.close();
  const { made } = copy('own', { file: target });
  const { entries } = run({ kind: 'read', id: made![0] }).state!;
  expect(entries).toHaveLength(700);
  expect(entries.map(e => JSON.parse(e.event).id)).toEqual(Array.from({ length: 700 }, (_, i) => (i < 100 ? 'entry ' : 'other ') + (i + 1)));
});

it('keeps one copy of one state, and an own one beside a moment in any order', () => {
  const twice = world();
  expect(twice.copy().made).toEqual(twice.copy().made);
  expect(ids(twice.copy('own').stored)).toEqual([[1, 'own']]);
  for (const order of [['fight', 'own'], ['own', 'fight']] as const) {
    const { copy, names } = world();
    copy(order[0]);
    const both = copy(order[1]).stored!;
    expect(both.map(r => r.kind).sort()).toEqual(['fight', 'own']);
    const before = names(), again = copy('auto');
    expect([again.stored!.length, names()]).toEqual([2, before]);
    expect(both.map(r => r.id)).toContain(again.made![0]);
  }
  // «Перед возвратом» has to appear in the list, so the later moment stays, and two own ones are two.
  const { copy } = world();
  copy('left');
  expect(ids(copy('return').stored)).toEqual([[1, 'return']]);
  expect(copy([{ kind: 'own', name: 'А' }, { kind: 'own', name: 'Б' }]).stored!.map(r => r.name)).toEqual(['Б', 'А', undefined]);
});

it('writes the same marked save once, even if the program was killed before it crossed the mark out', () => {
  const { copy, edit } = world();
  edit(db => db.prepare("INSERT INTO marks (row, kind, name, at) VALUES (1, 'own', 'Мост', ?)").run(start + 90_000));
  const rows: Rows = [{ row: 1, kind: 'own', name: 'Мост' }];
  expect([copy(rows).stored!.length, copy(rows).stored!.length]).toEqual([1, 1]);
  const gone = copy([{ row: 77, kind: 'fight' }, { kind: 'auto' }]);
  expect([gone.warning, gone.note, gone.made]).toEqual([undefined, expect.stringContaining('уже нет'), [null, expect.any(String)]]);
});

it('tells which row has got no copy', () => {
  const { copy } = world(3);
  const { made, stored } = copy([{ row: 77, kind: 'fight' }, { row: 2, kind: 'own', name: 'Мост' }]);
  expect(made).toHaveLength(2);
  expect(made![0]).toBeFalsy();
  expect(made![1]).toBe(stored![0]!.id);
});

it('writes a spoilt part anew from the database, whichever part it is', () => {
  const { copy, folder, description, run } = world(600, (campaign, db) => {
    mapOn(campaign, db, 20_000);
    const image = 'data:image/png;base64,AAAA';
    db.prepare('INSERT INTO images VALUES (?, ?)').run(sha(image), image);
    campaign.scenes[0]!.tokens[0]!.portrait = sha(image);
  });
  const [id] = copy().made!;
  const { blobs } = description(id!) as { blobs: { hash: string; bytes: number }[] };
  // The state, two parts of the log, receipts have none, five tables, a picture and two parts of the map.
  expect(blobs.length).toBeGreaterThan(6);
  for (const { hash, bytes } of blobs) {
    writeFileSync(join(folder, hash + '.asset'), Buffer.alloc(bytes, 1));
    expect(run({ kind: 'read', id }).warning).toContain('Сохранение повреждено');
    expect(copy('auto', { full: true })).toMatchObject({ made: [id] });
    expect(run({ kind: 'read', id }).state!.entries).toHaveLength(600);
  }
});

it('has the game saved before the maps are written, and writes them the next time', () => {
  let id = '';
  const { copy, folder, names, run } = world(1, (campaign, db) => { id = mapOn(campaign, db, 200_000); });
  copy('fight', { limit: 100_000 });
  // As if killed in the middle of the map: the description without it is there, and an unfinished file.
  const partial = '.vtt-' + randomUUID() + '.partial';
  writeFileSync(join(folder, partial), 'половина карты');
  expect(run({ kind: 'list' }).stored).toMatchObject([{ kind: 'fight', missing: ['Карта · Склеп'] }]);
  const { stored, note } = copy('fight');
  expect([ids(stored), stored![0]!.missing, note]).toEqual([[[1, 'fight']], undefined, undefined]);
  expect(names()).not.toContain(partial);
  expect(names()).toContain(id + '.asset');
});

it('gives the map to the earlier copies once it has found its place', () => {
  const { copy, step } = world(1, (campaign, db) => { mapOn(campaign, db, 200_000); });
  copy('fight', { limit: 100_000 });
  step();
  expect(copy('fight').stored!.map(r => [r.row, r.missing])).toEqual([[2, undefined], [1, undefined]]);
});

it('publishes the description without the map first', () => {
  const { copy, folder, edit } = world(1, (campaign, db) => { mapOn(campaign, db, 200_000); });
  const real = statfsSync(folder.replace(/autosaves.*/, ''), { bigint: true }), free = (bytes: number) => ({ ...real, bsize: 1n, bavail: BigInt(64 * 1024 ** 2 + bytes) });
  // The disk is filled by somebody else after the count: there was room for the map, now there is only for the game.
  const calls = [free(1e9), free(1e9)];
  vi.mocked(statfsSync).mockImplementation((() => calls.shift() ?? free(150_000)) as never);
  let out: JobResult;
  try { out = copy(); } finally { vi.mocked(statfsSync).mockReset().mockImplementation((() => real) as never); }
  expect([out.warning, out.note, out.stored]).toMatchObject([undefined, expect.stringContaining('карты'), [{ missing: ['Карта · Склеп'] }]]);
  edit(db => db.exec('DELETE FROM map_sources'));
  // The map is gone from the campaign itself: the game is still copied.
  expect(copy('own').warning).toBeUndefined();
});

it('makes a new copy of the same state when the diary of a hero has changed', () => {
  const { copy, edit } = world();
  const write = (text: string) => edit(db => db.prepare("INSERT OR REPLACE INTO texts VALUES ('lia', 'notes', ?, 1, 1)").run(text));
  write('утро');
  const first = copy().stored![0]!;
  write('вечер');
  const [now, before, ...more] = copy().stored!;
  expect([now!.hash, now!.row, before!.id, more]).toEqual([first.hash, 1, first.id, []]);
  expect(now!.apart).not.toBe(first.apart);
  expect(now!.at).toBeGreaterThan(before!.at);
});

it('builds the same campaign, a separate one and somebody else\'s, each with its own keys and answers', async () => {
  const path = database(), { app, gm, login, hero } = await battle({ path });
  const request = { type: 'health', id: hero, revision: token(gm, hero).healthRevision ?? 0, change: { kind: 'damage', amount: 5 }, requestId: randomUUID() } as const;
  ack(await gm.send(request));
  await app.close();
  const folder = join(dirname(path), 'copies', 'home'), job = { folder, game: 'home' };
  const { made } = runPointJob({ ...job, kind: 'copy', file: path, rows: [{ kind: 'own' }] });
  const seen: Record<string, unknown> = {};
  for (const keep of ['all', 'keys', 'none'] as const) {
    const target = join(dirname(path), keep + '.sqlite');
    expect(runPointJob({ ...job, kind: 'build', id: made![0]!, target, keep, curtain: true, name: 'Склеп' }).warning).toBeUndefined();
    expect(readdirSync(dirname(target)).filter(n => n.includes('.partial'))).toEqual([]);
    const [epoch, receipts] = look(target, db => [db.prepare('PRAGMA application_id').get()!.application_id, db.prepare('SELECT count(*) AS n FROM receipts').get()!.n]);
    expect(epoch).toBeGreaterThan(0);
    expect(last(target).campaign).toMatchObject({ name: 'Склеп', curtain: true });
    const next = await setup(target);
    const phone = await connect(next.app), repeated = await next.gm.send(request);
    seen[keep] = [(await phone.send({ type: 'login', key: login.key! })).type, repeated.type, Number(receipts) > 0];
    await next.app.close();
  }
  expect(seen).toEqual({ all: ['ack', 'ack', true], keys: ['ack', 'reject', false], none: ['reject', 'reject', false] });
  const busy = runPointJob({ ...job, kind: 'build', id: made![0]!, target: path, keep: 'all' });
  expect(busy.warning).toContain('уже есть');
});

it('goes on after the numbers already used, and an old strike can still be undone', async () => {
  const path = database(), { app, gm, health, hero } = await battle({ path });
  const hp = token(gm, hero).health!.current;
  ack(await health(hero, { kind: 'damage', amount: 7 }));
  const strike = gm.view.log!.at(-1)!;
  await app.close();
  const folder = join(dirname(path), 'copies', 'home'), target = join(dirname(path), 'next.sqlite');
  const { made, stored } = runPointJob({ folder, game: 'home', kind: 'copy', file: path, rows: [{ kind: 'auto' }] });
  const { state } = runPointJob({ folder, game: 'home', kind: 'build', id: made![0]!, target, keep: 'all', floor: { journal: 5000, log: 7000 } });
  expect(last(target).id).toBe(5001);
  const entry = look(target, db => db.prepare('SELECT id, event FROM log ORDER BY id DESC LIMIT 1').get()!);
  expect([entry.id, JSON.parse(String(entry.event))]).toMatchObject([7001,
    { cause: 'return', back: state!.log, title: expect.stringMatching(/^Продолжено с копии · \d\d:\d\d$/), locked: expect.any(String) }]);
  expect(stored![0]!.row).toBeLessThan(5001);
  const next = await setup(target);
  expect(token(next.gm, hero).health!.current).toBe(hp! - 7);
  ack(await next.gm.send({ type: 'undo', id: strike.id }));
  expect(token(next.gm, hero).health!.current).toBe(hp);
  await next.app.close();
  expect(look(target, db => [db.prepare('SELECT max(id) AS n FROM journal').get()!.n, db.prepare('SELECT max(id) AS n FROM log').get()!.n])).toEqual([5002, 7002]);
});

type Cell = SQLOutputValue | { base64: string };
it('tells a broken database from a copy that has not come out', () => {
  const { file, copy, step, edit, run } = world(200);
  copy();
  step();
  edit(db => db.exec('PRAGMA wal_checkpoint(TRUNCATE)'));
  const data = readFileSync(file), half = Math.floor(data.length / 2);
  writeFileSync(file, Buffer.concat([data.subarray(0, half), Buffer.alloc(data.length - half)]));
  expect(copy()).toMatchObject({ damaged: true, warning: expect.stringContaining('повреждён'), stored: [{ row: 200 }] });
  writeFileSync(file, 'это не база');
  expect(copy()).toMatchObject({ damaged: true });
  unlinkSync(file);
  const missing = copy();
  expect([missing.damaged, missing.warning]).toEqual([undefined, expect.any(String)]);
  expect(run({ kind: 'read', id: missing.stored![0]!.id }).state).toBeDefined();
});

it('puts into the database only what it has not got', () => {
  let id = '';
  const { file, copy, edit, run } = world(1, (campaign, db) => { id = mapOn(campaign, db, 20_000); });
  const [point] = copy().made!;
  const kept = look(file, db => db.prepare('SELECT * FROM map_sources').all());
  edit(db => db.exec('DELETE FROM map_sources'));
  expect(run({ kind: 'assets', id: point, file })).toEqual({});
  expect(look(file, db => db.prepare('SELECT * FROM map_sources').all())).toEqual(kept);
  expect(run({ kind: 'assets', id: point, file })).toEqual({});
  expect(kept[0]!.id).toBe(id);
  const nowhere = file + '.none';
  expect(run({ kind: 'assets', id: point, file: nowhere }).warning).toBeDefined();
  expect(existsSync(nowhere)).toBe(false);
});

it('deletes one save with its own parts and leaves the shared ones', () => {
  const { copy, step, run, folder, names } = world(1, (campaign, db) => { mapOn(campaign, db, 20_000); });
  copy('own');
  step();
  const [second] = copy('own').made!, map = names().filter(n => statSync(join(folder, n)).size === 20_000);
  const { stored, warning } = run({ kind: 'delete', id: second });
  expect([warning, ids(stored)]).toEqual([undefined, [[1, 'own']]]);
  expect([map.length, names()]).toEqual([1, expect.arrayContaining(map)]);
  expect(run({ kind: 'read', id: stored![0]!.id }).state).toBeDefined();
  expect(pointList(folder, 'home')).toMatchObject({ warning: undefined, points: [{ version: 1 }] });
});
