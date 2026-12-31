import { createHash } from 'node:crypto';
import { copyFileSync, cpSync, existsSync, mkdirSync, mkdtempDisposableSync, readdirSync, readFileSync, utimesSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, onTestFinished, vi } from 'vitest';
import { loadCampaign } from '@vtt/server/locations.ts';
import { createTables, schemaVersion } from '@vtt/server/schema.ts';
import { runPointJob } from '@vtt/server/point-store.ts';
import { beforeUpdate, markStarted, recover, tidyBackups, verifyFile } from './backups.mjs';

// Every copy is read by a thread of its own, and other lanes may be busy meanwhile.
vi.setConfig({ testTimeout: 30_000 });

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

/** The refusal of a missing first file. Its name is known only to the copies, see table.mjs. */
const lost = home => ({ message: 'Файл кампании не найден.', trouble: { kind: 'missing', game: 'home', file: join(home, main) } });

it.each([companion, companion.toUpperCase(), main + '-wal', main + '-shm', main + '-journal',
  companion + '-wal', companion + '-shm'])('preserves %s and refuses to start without the catalogue', async name => {
  const home = profile();
  const path = join(home, name);
  writeFileSync(path, 'keep');
  // The guard must also run on relaunch of the very same build.
  for (const current of [false, true]) {
    if (current) markStarted(home);
    const before = readdirSync(home);
    await expect(beforeUpdate(home)).rejects.toMatchObject(lost(home));
    expect(readdirSync(home)).toEqual(before);
    expect(readFileSync(path, 'utf8')).toBe('keep');
  }
});

it('still backs up an existing catalogue including committed data in its WAL', async () => {
  const home = profile();
  const db = new DatabaseSync(join(home, main));
  try {
    db.exec('PRAGMA journal_mode=WAL');
    createTables(db, schemaVersion, true);
    db.exec("INSERT INTO games VALUES ('home','Дом',1)");
    db.prepare("INSERT INTO journal (action,snapshot) VALUES ('start',?)").run(JSON.stringify({ ...loadCampaign(), name: 'Из журнала' }));
    expect(readdirSync(home)).toContain(main + '-wal');
    const copy = join(await beforeUpdate(home), main);
    expect(verifyFile(copy)).toEqual([]);
    const saved = new DatabaseSync(copy, { readOnly: true });
    try { expect(JSON.parse(saved.prepare('SELECT snapshot FROM journal').get().snapshot).name).toBe('Из журнала'); }
    finally { saved.close(); }
  } finally { db.close(); }
});

it('refuses an empty or missing catalogue even when only the prior build marker survives', async () => {
  const home = profile();
  markStarted(home);
  await expect(beforeUpdate(home)).rejects.toMatchObject(lost(home));
  writeFileSync(join(home, main), '');
  await expect(beforeUpdate(home)).rejects.toMatchObject({ message: 'Файл кампании повреждён.',
    trouble: { kind: 'damaged', game: 'home', file: join(home, main) } });
  expect(readFileSync(join(home, main))).toHaveLength(0);
});

const otherGame = companion.slice(main.length + 1, -7);
function seed(home, name = main) {
  const db = new DatabaseSync(join(home, name));
  try {
    createTables(db, schemaVersion, name === main);
    if (name === main) db.exec("INSERT INTO games VALUES ('home','Дом',1)");
    const campaign = { ...loadCampaign(), name: name === main ? 'Дом' : 'Другая' };
    db.prepare("INSERT INTO journal (action,snapshot) VALUES ('start',?)").run(JSON.stringify(campaign));
  } finally { db.close(); }
}

/** The second campaign in the list, active or not. */
function list(home, active = false) {
  const db = new DatabaseSync(join(home, main));
  try {
    db.prepare("INSERT INTO games VALUES (?, 'Склеп', ?)").run(otherGame, Number(active));
    if (active) db.exec("UPDATE games SET active=0 WHERE id='home'");
  } finally { db.close(); }
}
/** Everything but the first page, which names the tables. */
const spoil = file => writeFileSync(file, readFileSync(file).fill(0, 4096));
function warnings() {
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
  onTestFinished(() => warn.mockRestore());
  return () => warn.mock.calls.splice(0).map(([line]) => line);
}
const mended = 'Кампания «Склеп» повреждена, её можно починить в списке кампаний.';

it('starts without a missing game that is not open and tells about it, but not without the open one', async () => {
  const said = warnings();
  for (const active of [false, true]) {
    const home = profile();
    seed(home);
    list(home, active);
    for (const current of [false, true]) {
      if (current) markStarted(home);
      if (active) {
        await expect(beforeUpdate(home)).rejects.toMatchObject({ message: 'Файл кампании «Склеп» не найден.',
          trouble: { kind: 'missing', game: otherGame, name: 'Склеп', file: join(home, companion) } });
        expect(said()).toEqual([]);
        continue;
      }
      const saved = await beforeUpdate(home);
      expect(said()).toEqual([mended]);
      if (!current) expect(readdirSync(saved)).toEqual([main]);
    }
    // SQLite has not made an empty one in its place.
    expect(existsSync(join(home, companion))).toBe(false);
  }
});

it('starts with a broken game that is not open, keeps it as it is and copies the rest', async () => {
  const home = profile(), said = warnings();
  seed(home);
  seed(home, companion);
  list(home);
  spoil(join(home, companion));
  const before = readFileSync(join(home, companion));
  const saved = await beforeUpdate(home);
  expect(readdirSync(saved)).toEqual([main]);
  markStarted(home);
  await beforeUpdate(home);
  expect(said()).toEqual([mended, mended]);
  expect(readFileSync(join(home, companion))).toEqual(before);
});

it('names the broken first game with the time of its last row', async () => {
  const home = profile(), file = join(home, main);
  seed(home);
  spoil(file);
  for (const current of [false, true]) {
    if (current) markStarted(home);
    await expect(beforeUpdate(home)).rejects.toMatchObject({ trouble: { kind: 'damaged', game: 'home', file } });
  }
  expect(readdirSync(join(home, 'backups')).filter(name => !name.startsWith('partial-'))).toEqual([]);
});

it('leaves three full copies and whatever it does not know', () => {
  const home = profile(), out = join(home, 'backups'), full = [1, 2, 3, 4, 5].map(n => `2026-12-0${n}T18-00-00.000Z-abcde${n}`);
  const old = new Date(Date.now() - 2 * 24 * 60 * 60_000), alien = ['version-3-0123456789ab', 'partial-AAAAAA', 'Моя копия', '2026-12-01'];
  for (const name of [...full, ...alien, 'partial-BBBBBB']) {
    mkdirSync(join(out, name), { recursive: true });
    writeFileSync(join(out, name, main), 'test');
  }
  utimesSync(join(out, 'partial-BBBBBB'), old, old);
  utimesSync(join(out, 'version-3-0123456789ab'), old, old);
  tidyBackups(home);
  expect(readdirSync(out).sort()).toEqual([...full.slice(2), ...alien].sort());
});

/** What the table leaves beside its database. */
function copied(file, game) {
  const folder = join(dirname(file), 'autosaves', game), run = job => runPointJob({ folder, game, ...job });
  return { folder, list: () => run({ kind: 'list' }).stored,
    copy() { const { warning, stored } = run({ kind: 'copy', file, rows: [{ kind: 'auto' }] }); expect(warning).toBeUndefined(); return stored; } };
}

function snapshot(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try { return db.prepare('SELECT id,snapshot FROM journal ORDER BY id DESC LIMIT 1').get(); }
  finally { db.close(); }
}

it('starts with the books of a hero in the image store, on a new build and on the same one', async () => {
  const home = profile(), file = join(home, main), books = 'books:' + Buffer.from('{}').toString('base64');
  const hash = createHash('sha256').update(books).digest('hex');
  seed(home);
  const db = new DatabaseSync(file);
  try {
    const campaign = JSON.parse(snapshot(file).snapshot);
    campaign.sheets = { hero: { profile: { name: 'Лия' }, revision: 0, saved: { exportedAt: 1, character: 'x', books: hash } } };
    db.prepare("INSERT INTO journal (action,snapshot) VALUES ('hero',?)").run(JSON.stringify(campaign));
    db.prepare('INSERT INTO images VALUES (?,?)').run(hash, books);
  } finally { db.close(); }
  expect(existsSync(join(await beforeUpdate(home), main))).toBe(true);
  markStarted(home);
  await expect(beforeUpdate(home)).resolves.toBeUndefined();
  // Without the books the hero still plays, only the next level has to wait.
  const less = new DatabaseSync(file);
  try { less.exec('DELETE FROM images'); } finally { less.close(); }
  await expect(beforeUpdate(home)).resolves.toBeUndefined();
  writeFileSync(join(home, 'current-build.txt'), 'previous');
  expect(existsSync(join(await beforeUpdate(home), main))).toBe(true);
});

it('recovers an earlier point without opening or overwriting the broken primary, even in a chosen folder', async () => {
  const home = profile();
  seed(home);
  const file = join(home, main);
  const points = copied(file, 'home');
  const before = snapshot(file);
  points.copy();
  const db = new DatabaseSync(file);
  try {
    const campaign = { ...JSON.parse(before.snapshot), rules: 'изменения' };
    db.prepare("INSERT INTO journal (action,snapshot) VALUES ('settings',?)").run(JSON.stringify(campaign));
  } finally { db.close(); }
  const { folder } = points, list = points.copy();
  expect(list.map(p => p.row)).toEqual([2, 1]);
  const manifest = JSON.parse(readFileSync(join(folder, list[0].id + '.point'), 'utf8'));
  const payload = manifest.blobs[0];
  // Equal-size corruption must fail a content checksum, not just a size test.
  writeFileSync(join(folder, payload.hash + '.asset'), Buffer.alloc(payload.bytes, 1));
  writeFileSync(file, 'broken');
  const result = await recover(home);
  expect(result).toMatchObject({ version: 1, time: new Date(list[1].at).toISOString(), game: 'home', skipped: true });
  expect(verifyFile(join(result.restored, main))).toEqual([]);
  expect(snapshot(join(result.restored, main))).toEqual(before);
  expect(readFileSync(file, 'utf8')).toBe('broken');
  const chosen = join(profile(), 'Другой диск', 'home');
  cpSync(folder, chosen, { recursive: true });
  const other = await recover(home, chosen);
  expect(dirname(other.restored)).toBe(dirname(chosen));
  expect([result, other].map(({ restored }) => snapshot(join(restored, main)))).toEqual([before, before]);
});

it('takes the state the game was in last, and not the highest number of an evening that was given up', async () => {
  const home = profile(), points = copied(join(home, main), 'home');
  seed(home);
  const write = (id, at) => {
    const db = new DatabaseSync(join(home, main));
    try {
      const { snapshot: state } = db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get();
      db.prepare('DELETE FROM journal WHERE id>=?').run(id);
      db.prepare("INSERT INTO journal VALUES (?, 'settings', ?, ?)").run(id, JSON.stringify({ ...JSON.parse(state), rules: 'строка ' + id }), at);
    } finally { db.close(); }
    points.copy();
  };
  write(9, Date.parse('2026-12-20T18:00:00Z'));
  write(4, Date.parse('2026-12-24T18:00:00Z'));
  expect(points.list().map(p => p.row)).toEqual([9, 4]);
  expect(await recover(home)).toMatchObject({ version: 4, skipped: false });
});

it('recovers a selected companion independent of its original catalogue with no new data in the live profile', async () => {
  const source = profile();
  const fresh = profile();
  seed(source, companion);
  const file = join(source, companion);
  const points = copied(file, otherGame);
  points.copy();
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
  const points = copied(file, 'home'), original = points.copy();
  writeFileSync(join(home, 'current-build.txt'), 'previous');
  const previous = await beforeUpdate(home);
  expect(verifyFile(join(previous, main))).toEqual([companion]);
  expect(verifyFile(join(previous, companion))).toEqual([]);
  markStarted(home);
  await expect(beforeUpdate(home)).resolves.toBeUndefined();
  expect(points.list()).toEqual(original);
  const rollback = profile();
  for (const name of [main, companion]) {
    copyFileSync(join(previous, name), join(rollback, name));
    expect(snapshot(join(rollback, name))).toEqual(snapshot(join(home, name)));
  }
  expect(snapshot(join((await recover(home)).restored, main))).toEqual(snapshot(file));
  expect(points.list()).toEqual(original);
});

it('refuses a transferred table with a missing map in the open campaign even if its build marker matches, and only warns about another', async () => {
  const said = warnings();
  for (const active of [false, true]) {
    const home = profile();
    seed(home);
    seed(home, companion);
    list(home, active);
    const other = new DatabaseSync(join(home, companion));
    try {
      const game = loadCampaign();
      game.scenes[0].asset = '0'.repeat(64);
      other.prepare('UPDATE journal SET snapshot=?').run(JSON.stringify(game));
    } finally { other.close(); }
    const before = [main, companion].map(name => readFileSync(join(home, name)));
    for (const current of [false, true]) {
      if (current) markStarted(home);
      if (active) await expect(beforeUpdate(home)).rejects.toThrow(/карты или изображения/);
      else {
        const saved = await beforeUpdate(home);
        expect(said()).toEqual([mended]);
        // The game itself can be read, so it is in the full copy.
        if (!current) expect(readdirSync(saved).sort()).toEqual([main, companion].sort());
      }
      expect([main, companion].map(name => readFileSync(join(home, name)))).toEqual(before);
    }
  }
});

it('refuses the first game without the portrait of a hero', async () => {
  const home = profile(), file = join(home, main);
  seed(home);
  const db = new DatabaseSync(file);
  try {
    const campaign = JSON.parse(snapshot(file).snapshot);
    campaign.scenes[0].tokens[0].portrait = '0'.repeat(64);
    db.prepare("INSERT INTO journal (action,snapshot) VALUES ('hero',?)").run(JSON.stringify(campaign));
  } finally { db.close(); }
  await expect(beforeUpdate(home)).rejects.toMatchObject({ lost: true, trouble: { kind: 'damaged', game: 'home', file } });
});
