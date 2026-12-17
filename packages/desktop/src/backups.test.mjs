import { copyFileSync, mkdirSync, mkdtempDisposableSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, onTestFinished } from 'vitest';
import { loadCampaign } from '@vtt/server/locations.ts';
import { catalogueSchema, journalSchema } from '@vtt/server/journal.ts';
import { GamePoints } from '@vtt/server/points.ts';
import { beforeUpdate, markStarted, recover, verifyFile } from './backups.mjs';

const main = 'rehearsal.sqlite';
const companion = main + '.966b5a82-91b3-412b-b7b5-353150ac0cc7.sqlite';

function profile() {
  const dir = mkdtempDisposableSync(join(tmpdir(), 'Копия стола '));
  onTestFinished(() => dir.remove());
  return dir.path;
}

it('allows first launch and ignores unrelated files, runtime and nested test profiles', async () => {
  const home = profile();
  await expect(beforeUpdate(join(home, 'DndVtt'))).resolves.toBeUndefined();
  await expect(beforeUpdate(home)).resolves.toBeUndefined();
  mkdirSync(join(home, 'runtime'));
  mkdirSync(join(home, 'browser-test'));
  writeFileSync(join(home, 'browser-test', companion), 'test');
  for (const name of ['test.sqlite', main + '.bak', companion + '.zip', 'http-port.txt']) {
    writeFileSync(join(home, name), 'test');
  }
  const before = readdirSync(home);
  await expect(beforeUpdate(home)).resolves.toBeUndefined();
  expect(readdirSync(home)).toEqual(before);
});

it.each([companion, companion.toUpperCase(), main + '-wal', main + '-shm', main + '-journal',
  companion + '-wal', companion + '-shm'])('preserves %s and refuses to start without the catalogue', async name => {
  const home = profile();
  const path = join(home, name);
  writeFileSync(path, 'keep');
  // The guard must also run on relaunch of the very same build.
  for (const current of [false, true]) {
    if (current) markStarted(home);
    const before = readdirSync(home);
    await expect(beforeUpdate(home)).rejects.toThrow(/rehearsal\.sqlite.*Восстановление/);
    expect(readdirSync(home)).toEqual(before);
    expect(readFileSync(path, 'utf8')).toBe('keep');
  }
});

it('still backs up an existing catalogue including committed data in its WAL', async () => {
  const home = profile();
  const db = new DatabaseSync(join(home, main));
  try {
    db.exec(`PRAGMA journal_mode=WAL;
      CREATE TABLE journal(id INTEGER PRIMARY KEY, snapshot TEXT);
      INSERT INTO journal(snapshot) VALUES ('{"round":7}');`);
    expect(readdirSync(home)).toContain(main + '-wal');
    const copy = join(await beforeUpdate(home), main);
    expect(verifyFile(copy)).toEqual([]);
    const saved = new DatabaseSync(copy, { readOnly: true });
    try { expect(saved.prepare('SELECT snapshot FROM journal').get().snapshot).toBe('{"round":7}'); }
    finally { saved.close(); }
  } finally { db.close(); }
});

it('refuses an empty or missing catalogue even when only the prior build marker survives', async () => {
  const home = profile();
  markStarted(home);
  await expect(beforeUpdate(home)).rejects.toThrow(/rehearsal\.sqlite.*Восстановление/);
  writeFileSync(join(home, main), '');
  await expect(beforeUpdate(home)).rejects.toThrow(/нет списка кампаний/);
  expect(readFileSync(join(home, main))).toHaveLength(0);
});

it('rejects a missing inactive game before opening a copied profile of the same version', async () => {
  const home = profile();
  const db = new DatabaseSync(join(home, main));
  try {
    db.exec("CREATE TABLE games (id TEXT PRIMARY KEY, active INTEGER); INSERT INTO games VALUES ('home', 1)");
    db.prepare('INSERT INTO games VALUES (?, 0)').run(companion.slice(main.length + 1, -7));
  } finally { db.close(); }
  markStarted(home);
  const before = readdirSync(home);
  await expect(beforeUpdate(home)).rejects.toThrow(/Не найден файл кампании.*Восстановление/);
  expect(readdirSync(home)).toEqual(before);
});

const otherGame = companion.slice(main.length + 1, -7);
function seed(home, name = main) {
  const db = new DatabaseSync(join(home, name));
  try {
    db.exec(journalSchema + 'CREATE TABLE map_sources(id TEXT, width INTEGER, height INTEGER, uvtt TEXT, preview BLOB, source BLOB)');
    if (name === main) db.exec(catalogueSchema + "; INSERT INTO games VALUES ('home','Дом',1)");
    const campaign = { ...loadCampaign(), name: name === main ? 'Дом' : 'Другая' };
    db.prepare("INSERT INTO journal (action,snapshot) VALUES ('start',?)").run(JSON.stringify(campaign));
  } finally { db.close(); }
}

function snapshot(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return db.prepare('SELECT id,snapshot FROM journal ORDER BY id DESC LIMIT 1').get(); }
  finally { db.close(); }
}

it('recovers an earlier point without opening or overwriting the broken primary, even in a chosen folder', async () => {
  const home = profile();
  seed(home);
  const file = join(home, main);
  const points = new GamePoints(file, 'home');
  const before = snapshot(file);
  await points.perform({ kind: 'folder', path: home });
  const db = new DatabaseSync(file);
  try {
    const campaign = { ...JSON.parse(before.snapshot), rules: 'изменения' };
    db.prepare("INSERT INTO journal (action,snapshot) VALUES ('settings',?)").run(JSON.stringify(campaign));
  } finally { db.close(); }
  await points.perform({ kind: 'copy' });
  const { folder, points: list } = points.status();
  expect(list.length).toBe(2);
  const manifest = JSON.parse(readFileSync(join(folder, list[0].id + '.point'), 'utf8'));
  const payload = manifest.blobs[0];
  // Equal-size corruption must fail a content checksum, not just a size test.
  writeFileSync(join(folder, payload.hash + '.asset'), Buffer.alloc(payload.bytes, 1));
  writeFileSync(file, 'broken');
  const result = await recover(home);
  expect(result).toMatchObject({ version: 1, time: list[1].time, game: 'home', skipped: true });
  expect(verifyFile(join(result.restored, main))).toEqual([]);
  expect(snapshot(join(result.restored, main))).toEqual(before);
  expect(readFileSync(file, 'utf8')).toBe('broken');
  expect((await recover(home, folder)).restored).not.toBe(result.restored);
  expect(snapshot(join(result.restored, main))).toEqual(before);
});

it('recovers a selected companion independent of its original catalogue with no new data in the live profile', async () => {
  const source = profile();
  const fresh = profile();
  seed(source, companion);
  const file = join(source, companion);
  const points = new GamePoints(file, otherGame);
  await points.perform({ kind: 'copy' });
  const result = await recover(fresh, points.folder);
  expect(result).toMatchObject({ game: otherGame, version: 1, skipped: false });
  expect(verifyFile(join(result.restored, main))).toEqual([companion]);
  expect(snapshot(join(result.restored, companion))).toEqual(snapshot(file));
  expect(readdirSync(fresh)).toHaveLength(0);
});

it('rejects a relative, remote, missing, unrelated or incomplete rescue source without creating a game', async () => {
  const home = profile();
  for (const path of ['../home', '//server/share/home', home, join(home, 'home')]) {
    await expect(recover(home, path)).rejects.toThrow(/папк|путь/);
  }
  const source = join(home, 'autosaves', 'home');
  mkdirSync(source, { recursive: true });
  writeFileSync(join(source, 'a'.repeat(64) + '.point'), 'incomplete');
  await expect(recover(home)).rejects.toThrow(/Исходные данные сохранены/);
  expect(readdirSync(home)).toEqual(['autosaves']);
});

it('keeps automatic points visible across an update, verifies pre-update backups and rolls back a complete set', async () => {
  const home = profile();
  seed(home);
  seed(home, companion);
  const file = join(home, main);
  const db = new DatabaseSync(file);
  try { db.prepare("INSERT INTO games VALUES (?, 'Другая', 0)").run(otherGame); }
  finally { db.close(); }
  const points = new GamePoints(file, 'home');
  await points.perform({ kind: 'copy' });
  const original = points.status().points;
  writeFileSync(join(home, 'current-build.txt'), 'previous');
  const previous = await beforeUpdate(home);
  expect(verifyFile(join(previous, main))).toEqual([companion]);
  expect(verifyFile(join(previous, companion))).toEqual([]);
  markStarted(home);
  await expect(beforeUpdate(home)).resolves.toBeUndefined();
  expect(new GamePoints(file, 'home').status().points).toEqual(original);
  const rollback = profile();
  for (const name of [main, companion]) {
    copyFileSync(join(previous, name), join(rollback, name));
    expect(snapshot(join(rollback, name))).toEqual(snapshot(join(home, name)));
  }
  expect(snapshot(join((await recover(home)).restored, main))).toEqual(snapshot(file));
  expect(new GamePoints(file, 'home').status().points).toEqual(original);
});

it('refuses a transferred table with a missing map in an inactive campaign even if its build marker matches', async () => {
  const home = profile();
  seed(home);
  seed(home, companion);
  const db = new DatabaseSync(join(home, main));
  try { db.prepare("INSERT INTO games VALUES (?, 'Другая', 0)").run(otherGame); }
  finally { db.close(); }
  const other = new DatabaseSync(join(home, companion));
  try {
    const game = loadCampaign();
    game.scenes[0].asset = '0'.repeat(64);
    other.prepare('UPDATE journal SET snapshot=?').run(JSON.stringify(game));
  } finally { other.close(); }
  const before = [main, companion].map(name => readFileSync(join(home, name)));
  for (const current of [false, true]) {
    if (current) markStarted(home);
    await expect(beforeUpdate(home)).rejects.toThrow(/карты или изображения/);
    expect([main, companion].map(name => readFileSync(join(home, name)))).toEqual(before);
  }
});
