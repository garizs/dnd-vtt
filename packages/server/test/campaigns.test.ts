import { readdirSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { expect, it, vi } from 'vitest';
import { ack, connect, database, setup } from './table-fixture.ts';
import { colors, defaultGrid } from '@vtt/shared/table/protocol.ts';

vi.mock('node:sqlite', async importOriginal => {
  const sqlite = await importOriginal<typeof import('node:sqlite')>();
  return { ...sqlite, backup: vi.fn(sqlite.backup) };
});
vi.mock('node:fs', async importOriginal => {
  const fs = await importOriginal<typeof import('node:fs')>();
  return { ...fs, renameSync: vi.fn(fs.renameSync) };
});

const base = '/api/table/campaigns';
const edit = { kind: 'edit', name: 'Тайная башня', rules: 'Тайны мастера' };
async function open(path = database()) {
  const table = await setup(path);
  const { app, gm, key } = table;
  const call = (payload: object | Buffer, suffix = '', authority = key, version = gm.view.campaign!.version) =>
    app.inject({ method: 'POST', url: base + suffix, payload, headers: {
      authorization: 'Bearer ' + authority, 'if-match': String(version),
      'content-type': Buffer.isBuffer(payload) ? 'application/zip' : 'application/json',
    } });
  return { ...table, path, call };
}

it('isolates campaign names, settings and files and rotates codes and screens on switch', async () => {
  const { app, gm, key, tv, player, code, path, call } = await open();
  const guest = await connect(app);
  const { key: owner } = ack(await player.send({ type: 'join', code, color: colors[0], name: 'Туман', speed: 30 }));
  const old = gm.view.displayKey!;
  const pin = ack(await guest.send({ type: 'recover' })).pin!;
  const original = gm.view.locationId;
  for (const authority of [old, owner, 'anonymous']) {
    expect((await call(edit, '', authority)).statusCode).toBe(403);
    expect((await call({}, '/export', authority)).statusCode).toBe(403);
    expect((await call(Buffer.from('PK'), '/import', authority)).statusCode).toBe(403);
  }
  expect((await call(edit)).statusCode).toBe(204);
  for (const client of [player, tv]) {
    expect(JSON.stringify(client.traffic)).not.toContain(edit.name);
    expect(client.view.campaigns).toBeUndefined();
    expect(client.view.campaign).toBeUndefined();
  }
  expect((await call(edit, '', key, 1)).statusCode).toBe(409);
  expect((await call({ ...edit, kind: 'create' })).statusCode).toBe(409);
  expect((await call({ ...edit, name: 'Вторая', kind: 'create' })).statusCode).toBe(204);
  const created = gm.view.campaign!.id;
  expect(gm.view.campaigns).toHaveLength(2);
  expect(gm.view.curtain).toBe(true);
  expect(gm.view.tokens).toHaveLength(0);
  expect(gm.view.displayKey).not.toBe(old);
  for (const client of [player, tv]) expect(client.traffic.at(-1)).toEqual({ type: 'reject', reason: 'login' });
  expect(await guest.send({ type: 'login', key: owner! })).toEqual({ type: 'reject', reason: 'login' });
  ack(await gm.send({ type: 'invite', open: true }));
  expect(gm.view.invite?.slice(-4)).not.toBe(code);
  expect((await call({ kind: 'select', id: 'home' })).statusCode).toBe(204);
  expect(gm.view.locationId).toBe(original);
  expect(gm.view.tokens.some(t => t.name === 'Туман')).toBe(true);
  expect(gm.view.campaign?.rules).toBe(edit.rules);
  const id = gm.view.tokens.find(t => t.kind === 'hero')!.id;
  expect(await gm.send({ type: 'transfer', id, pin })).toEqual({ type: 'reject', reason: 'pin' });
  expect((await call({ kind: 'select', id: created })).statusCode).toBe(204);
  await app.close();
  const next = await open(path);
  expect(next.gm.view.campaign).toMatchObject({ id: created, name: 'Вторая' });
  expect(next.gm.view.tokens).toHaveLength(0);
  expect(next.gm.view.campaigns).toHaveLength(2);
});

it.each(['file', ':memory:'])('imports an isolated paused copy in %s, leaves the original active and discards ownership', async mode => {
  const { gm, tv, player, code, call } = await open(mode === 'file' ? database() : mode);
  ack(await player.send({ type: 'join', code, color: colors[0], name: 'Туман', speed: 30 }));
  ack(await gm.send({ type: 'turn', id: player.view.self! }));
  const seat = player.traffic.find(m => m.type === 'ack')!;
  const exported = await call({ kind: 'export' }, '/export');
  expect(exported.statusCode).toBe(200);
  expect(exported.headers['content-type']).toContain('application/zip');
  if (seat.type !== 'ack') throw Error();
  expect(exported.rawPayload.includes(seat.key!)).toBe(false);
  const sizes = [player.traffic.length, tv.traffic.length];
  const bad = await call(Buffer.from('not a zip'), '/import');
  expect(bad.statusCode).toBe(400);
  expect(gm.view.campaigns).toHaveLength(1);
  expect((await call(exported.rawPayload, '/import')).statusCode).toBe(204);
  expect([player.traffic.length, tv.traffic.length]).toEqual(sizes);
  expect(gm.view.campaign?.id).toBe('home');
  expect(gm.view.campaigns).toHaveLength(2);
  const copy = gm.view.campaigns![1]!;
  expect((await call({ kind: 'select', id: copy.id })).statusCode).toBe(204);
  expect(gm.view.turn).toBe(player.view.self);
  expect(gm.view.gmHeroes).toContain(player.view.self);
  expect(gm.view.curtain).toBe(true);
  expect(gm.view.invite).toBeUndefined();
  expect(await player.send({ type: 'login', key: seat.key! })).toEqual({ type: 'reject', reason: 'login' });
});

it('rolls back failed registration, preserves the current game and GM library, then retries and reopens', async () => {
  const { gm, app, key, call, path, player, code } = await open();
  const entry = await app.inject({
    method: 'POST', url: '/api/table/library', headers: { authorization: 'Bearer ' + key },
    payload: { kind: 'mob', name: 'Часовой', note: 'Секрет', image: null, speed: 30, reach: 5, ac: 14, hp: 8, color: colors[0] },
  });
  expect(entry.statusCode).toBe(200);
  const original = gm.view.locationId;
  const raster = sharp({ create: { width: 128, height: 72, channels: 3, background: '#009999' } });
  const png = await raster.png().toBuffer();
  const portrait = 'data:image/jpeg;base64,' + (await raster.jpeg().toBuffer()).toString('base64');
  const map = await app.inject({
    method: 'POST', url: '/api/table/maps', payload: png,
    headers: { authorization: 'Bearer ' + key, 'content-type': 'application/octet-stream' },
  });
  ack(await gm.send({ type: 'calibrate', context: original!, asset: map.json().id,
    grid: { ...defaultGrid, cellPx: 8 }, revision: gm.view.mapRevision! }));
  ack(await player.send({ type: 'join', code, color: colors[0], name: 'Туман', speed: 30, portrait }));
  ack(await gm.send({ type: 'turn', id: gm.view.tokens[0]!.id }));
  const turn = gm.view.turn;
  const archive = await call({}, '/export');
  expect(archive.statusCode).toBe(200);
  expect((await call({ ...edit, kind: 'create' })).statusCode).toBe(204);
  const active = gm.view.campaign!;
  const scene = gm.view.locationId;
  const files = readdirSync(dirname(path));
  const catalog = new DatabaseSync(path);
  try {
    // FAIL intentionally leaves an inserted row inside the transaction.
    catalog.exec("CREATE TRIGGER reject_import AFTER INSERT ON games BEGIN SELECT RAISE(FAIL, 'no space'); END");
    expect((await call(archive.rawPayload, '/import')).statusCode).toBe(400);
    expect(catalog.prepare('SELECT count(*) AS n FROM games').get()?.n).toBe(2);
    expect(readdirSync(dirname(path))).toEqual(files);
    expect(gm.view.campaign).toEqual(active);
    expect(gm.view.locationId).toBe(scene);
    expect(gm.view.campaigns).toHaveLength(2);
    catalog.exec('DROP TRIGGER reject_import');
  } finally { catalog.close(); }
  expect((await call(archive.rawPayload, '/import')).statusCode).toBe(204);
  expect(gm.view.campaign?.id).toBe(active.id);
  const copy = gm.view.campaigns![2]!;
  await app.close();
  const saved = new DatabaseSync(path + '.' + copy.id + '.sqlite', { readOnly: true });
  try {
    expect(saved.prepare("SELECT name FROM sqlite_schema WHERE type='table' ORDER BY name").all()
      .map(row => row.name)).toEqual(['images', 'journal', 'map_sources']);
    expect(saved.prepare('SELECT action FROM journal').all()).toEqual([{ action: 'start' }]);
    expect(saved.prepare('SELECT data FROM images').all()).toEqual([{ data: portrait }]);
    expect(saved.prepare('SELECT source FROM map_sources').get()?.source).toEqual(new Uint8Array(png));
    expect(saved.prepare('PRAGMA integrity_check').get()?.integrity_check).toBe('ok');
  } finally { saved.close(); }
  const next = await open(path);
  expect(next.gm.view.campaign?.id).toBe(active.id);
  expect(next.gm.view.locationId).toBe(scene);
  const library = await next.app.inject({ url: '/api/table/library', headers: { authorization: 'Bearer ' + next.key } });
  expect(library.json()).toEqual([entry.json()]);
  for (const id of [copy.id, 'home']) {
    expect((await next.call({ kind: 'select', id })).statusCode).toBe(204);
    expect(next.gm.view.locationId).toBe(original);
    expect(next.gm.view.turn).toBe(turn);
  }
});

it.each(['disk full', 'rename failure', 'missing file', 'changed catalogue'])('cleans up only this import after %s', async fault => {
  const { gm, call, path } = await open();
  const archive = await call({}, '/export');
  const directory = dirname(path);
  const other = join(directory, '.vtt-import-unrelated');
  writeFileSync(other, 'keep');
  const before = readdirSync(directory);
  const initial = gm.view.campaign;
  const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
  if (fault === 'disk full') {
    vi.mocked(backup).mockImplementationOnce(async (_source, target) => {
      writeFileSync(target, 'unfinished');
      throw Object.assign(Error('disk full'), { code: 'ENOSPC' });
    });
  } else if (fault === 'changed catalogue') {
    const sqlite = await vi.importActual<typeof import('node:sqlite')>('node:sqlite');
    vi.mocked(backup).mockImplementationOnce(async (...args) => {
      const pages = await sqlite.backup(...args);
      await call(edit);
      return pages;
    });
  } else {
    vi.mocked(renameSync).mockImplementationOnce((source, target) => {
      if (fault === 'rename failure') throw Error('rename failed');
      fs.renameSync(source, target);
      unlinkSync(target);
    });
  }
  expect((await call(archive.rawPayload, '/import')).statusCode).toBe(fault === 'changed catalogue' ? 409 : 400);
  expect(gm.view.campaigns).toHaveLength(1);
  if (fault !== 'changed catalogue') expect(gm.view.campaign).toEqual(initial);
  expect(readdirSync(directory)).toEqual(before);
  expect(readFileSync(other, 'utf8')).toBe('keep');
  expect((await call(archive.rawPayload, '/import')).statusCode).toBe(204);
  expect(gm.view.campaigns).toHaveLength(2);
});

it('does not unlink a replacement belonging to another process', async () => {
  const { gm, call, path } = await open();
  const archive = await call({}, '/export');
  const fs = await vi.importActual<typeof import('node:fs')>('node:fs');
  const replacement = path + '.another';
  writeFileSync(replacement, 'other game');
  let target = '';
  vi.mocked(renameSync).mockImplementationOnce((_source, dest) => {
    target = String(dest);
    fs.renameSync(replacement, dest);
    throw Error('file replaced');
  });
  expect((await call(archive.rawPayload, '/import')).statusCode).toBe(400);
  expect(gm.view.campaigns).toHaveLength(1);
  expect(readFileSync(target, 'utf8')).toBe('other game');
});
