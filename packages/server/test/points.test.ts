import { randomUUID } from 'node:crypto';
import { readFileSync, readdirSync, statfsSync, writeFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';
import { colors, defaultGrid } from '@vtt/shared/table/protocol.ts';
import { GamePoints, copyInterval } from '../src/points.ts';
import { runPointJob, maxPointBytes, maxPoints, pointList } from '../src/point-store.ts';
import { ack, connect, database, setup } from './table-fixture.ts';

vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, statfsSync: vi.fn(fs.statfsSync) };
});

const endpoint = '/api/table/campaigns/backups';
type Table = Awaited<ReturnType<typeof setup>>;
function api({ app, key, gm }: Table) {
  return (payload?: object, auth = key, ip = '127.0.0.1', version = gm.view.campaign!.version) =>
    app.inject({ method: payload ? 'POST' : 'GET', url: endpoint, remoteAddress: ip, payload,
      headers: { authorization: 'Bearer ' + auth, 'if-match': String(version) } });
}
function read(file: string) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    expect(db.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok');
    return db.prepare('SELECT id, action, snapshot FROM journal ORDER BY id DESC LIMIT 1').get()!;
  } finally { db.close(); }
}
const hero = { name: 'Игрок', speed: 30, color: colors[0] };
const copy = { kind: 'copy' };
const campaign = (name: string) => ({ kind: 'create', name, rules: 'Секретный план' });

it('keeps point management on the local GM desktop, aborts failed writes and scopes replays by seat and payload', async () => {
  const file = database();
  const table = await setup(file);
  const { app, gm, key, tv, code, player } = table;
  const { key: owner } = ack(await player.send({ type: 'join', code, ...hero }));
  const call = api(table);
  for (const payload of [undefined, copy, { kind: 'folder', path: dirname(file) }]) {
    for (const who of [gm.view.displayKey!, owner!, 'anonymous']) expect((await call(payload, who)).statusCode).toBe(403);
    expect((await call(payload, key, '192.0.2.7')).statusCode).toBe(403);
    expect((await call(payload, key, '127.0.0.1', 99)).statusCode).toBe(409);
  }
  for (const path of ['../elsewhere', '\\\\host\\share', '//host/share', 'D:relative']) {
    expect((await call({ kind: 'folder', path })).statusCode).toBe(409);
  }
  expect((await call({ kind: 'restore', id: '../foreign' })).statusCode).toBe(400);
  const requestId = randomUUID();
  const roll = { type: 'roll', visibility: 'public', requestId, roll: { kind: 'physical', total: 12 } } as const;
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
    for (const field of [requestId, 'autosaves', 'receipts', result.json().points[0].id, key]) {
      expect(traffic).not.toContain(field);
    }
  }
});

it('opens both maps and their tiles, portrait, turn and receipts from a previous point after corrupting the latest', async () => {
  const file = database();
  const table = await setup(file);
  const { app, gm, player, key, code } = table;
  const call = api(table);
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
  const first = (await call(copy)).json();
  expect(first).toMatchObject({ pending: false, busy: false, points: [{ version: snapshot.id }] });
  expect((await call(copy)).json()).toEqual(first);
  ack(await gm.send({ type: 'advance', id: owner.id!, revision: gm.view.initiative!.revision }));
  const second = (await call(copy)).json();
  expect(second.points).toHaveLength(2);
  expect(second.bytes).toBeLessThan(first.bytes + second.points[0].bytes);
  const live = read(file);
  const manifest = JSON.parse(readFileSync(join(first.folder, second.points[0].id + '.point'), 'utf8'));
  writeFileSync(join(first.folder, manifest.blobs[0].hash + '.asset'), 'damaged');
  expect((await call({ kind: 'restore', id: second.points[0].id })).statusCode).toBe(409);
  expect((await call()).json().warning).toContain('Повреждена');
  const restored = await call({ kind: 'restore', id: first.points[0].id });
  expect(restored.statusCode, restored.body).toBe(200);
  const path = join(restored.json().restored, 'rehearsal.sqlite');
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

it('rotates by count and size without touching a ZIP, keeps the last good point if a new one exceeds quota', async () => {
  expect(maxPoints).toBe(12);
  expect(maxPointBytes).toBe(1024 ** 3);
  const file = database();
  const { gm } = await setup(file);
  const folder = join(dirname(file), 'limited');
  const game = 'home';
  const save = (limit?: number) => runPointJob({ kind: 'copy', file, game, folder, limit });
  expect(save()).toEqual({});
  writeFileSync(join(folder, 'manual.zip'), 'archive');
  for (let n = 1; n <= maxPoints + 2; n++) {
    ack(await gm.send({ type: 'edit', id: gm.view.tokens[0]!.id, ...hero, name: 'Имя ' + n }));
    expect(save()).toEqual({});
  }
  const old = pointList(folder, game);
  expect(old.points).toHaveLength(12);
  expect(old.points.at(-1)!.version).toBe(4);
  ack(await gm.send({ type: 'edit', id: gm.view.tokens[0]!.id, ...hero }));
  const budget = Math.floor(old.bytes / 3);
  expect(save(budget)).toEqual({});
  const current = pointList(folder, game);
  expect(current.bytes).toBeLessThanOrEqual(budget);
  expect(current.points.length).toBeGreaterThan(1);
  expect(current.points.length).toBeLessThan(12);
  ack(await gm.send({ type: 'curtain', closed: true }));
  expect(save(1).warning).toContain('1 ГиБ');
  expect(pointList(folder, game)).toEqual(current);
  expect(readFileSync(join(folder, 'manual.zip'), 'utf8')).toBe('archive');
  expect(readdirSync(folder).filter(n => n.endsWith('.asset'))).toHaveLength(current.points.length);
});

it('leaves room for live writes and never collects assets if another manifest cannot be read', async () => {
  const file = database();
  const { gm } = await setup(file);
  const folder = join(dirname(file), 'full');
  const job = { kind: 'copy', file, game: 'home', folder } as const;
  expect(runPointJob(job)).toEqual({});
  const before = readdirSync(folder);
  ack(await gm.send({ type: 'curtain', closed: true }));
  const real = statfsSync(folder, { bigint: true });
  vi.mocked(statfsSync).mockReturnValueOnce({ ...real, bavail: 1n });
  expect(runPointJob(job).warning).toContain('мало места');
  expect(readdirSync(folder)).toEqual(before);
  const broken = 'f'.repeat(64) + '.point';
  writeFileSync(join(folder, broken), 'incomplete');
  expect(runPointJob(job).warning).toContain('список');
  expect(readdirSync(folder).sort()).toEqual([...before, broken].sort());
});

it('can change disk on write failure, restores the original companion id and flushes shutdown exactly once', async () => {
  const file = database();
  const table = await setup(file);
  const { app, key, gm } = table;
  const create = await app.inject({ method: 'POST', url: '/api/table/campaigns', payload: campaign('Вторая'),
    headers: { authorization: 'Bearer ' + key, 'if-match': String(gm.view.campaign!.version) } });
  expect(create.statusCode).toBe(204);
  const game = gm.view.campaign!.id;
  const call = api(table);
  const blocked = join(dirname(file), 'blocked');
  writeFileSync(blocked, 'occupied');
  const bad = await call({ kind: 'folder', path: blocked });
  expect(bad.statusCode).toBe(409);
  expect((await call()).json().warning).toContain('место');
  const result = (await call({ kind: 'folder', path: dirname(file) })).json();
  expect(result.warning).toBeUndefined();
  expect(result.folder).toContain('DndVtt-автокопии');
  const initial = result.points[0];
  ack(await gm.send({ type: 'curtain', closed: false }));
  const live = read(file + '.' + game + '.sqlite');
  await app.close();
  const next = await setup(file);
  const list = (await api(next)()).json();
  expect(list.folder).toBe(result.folder);
  expect(list.points).toHaveLength(2);
  expect(list.points[0].version).toBe(live.id);
  expect(list.pending).toBe(false);
  const restored = (await api(next)({ kind: 'restore', id: initial.id })).json();
  const reopened = await setup(join(restored.restored, 'rehearsal.sqlite'));
  expect(reopened.gm.view.campaign).toMatchObject({ id: game, name: 'Вторая' });
  expect(reopened.gm.view.curtain).toBe(true);
  expect(next.gm.view.curtain).toBeFalsy();
  await next.app.close();
  expect(pointList(list.folder, game).points).toEqual(list.points);
});

it('anchors the default timer to the first write, even during continuous changes, then stays idle', async () => {
  expect(copyInterval).toBeLessThanOrEqual(5 * 60_000);
  const file = database();
  const table = await setup(file);
  await table.app.close();
  const points = new GamePoints(file, 'home');
  const run = vi.spyOn(points, 'perform').mockResolvedValue({ restored: undefined, message: undefined });
  vi.useFakeTimers();
  try {
    for (let n = 0; n < 8; n++) {
      points.changed();
      await vi.advanceTimersByTimeAsync(copyInterval / 8);
    }
    expect(run).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(20 * copyInterval);
    expect(run).toHaveBeenCalledTimes(1);
    points.changed('finishSession');
    expect(run).toHaveBeenCalledTimes(2);
  } finally { vi.useRealTimers(); }
});

it('includes an independent GM template edit with artwork even when no game command follows it', async () => {
  const file = database();
  const table = await setup(file);
  const call = api(table);
  const first = (await call(copy)).json();
  const jpeg = await sharp({ create: { width: 48, height: 48, channels: 3, background: 'tomato' } }).jpeg().toBuffer();
  const image = 'data:image/jpeg;base64,' + jpeg.toString('base64');
  const entry = await table.app.inject({ method: 'POST', url: '/api/table/library',
    headers: { authorization: 'Bearer ' + table.key },
    payload: { kind: 'mob', ...hero, image, note: 'Секретный шаблон', reach: 5, ac: 12, hp: 3 } });
  expect(entry.statusCode).toBe(200);
  expect((await call()).json().pending).toBe(true);
  await table.app.close();
  const next = await setup(file);
  const latest = (await api(next)()).json();
  expect(latest.points).toHaveLength(2);
  expect(latest.points[0].version).toBe(first.points[0].version);
  const restored = (await api(next)({ kind: 'restore', id: latest.points[0].id })).json();
  const recovered = await setup(join(restored.restored, 'rehearsal.sqlite'));
  const info = await recovered.app.inject({ url: '/api/table/library/' + entry.json().id,
    headers: { authorization: 'Bearer ' + recovered.key } });
  expect(info.json()).toMatchObject({ image, note: 'Секретный шаблон' });
});
