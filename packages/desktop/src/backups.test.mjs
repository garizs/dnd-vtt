import { mkdirSync, mkdtempDisposableSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, it, onTestFinished } from 'vitest';
import { beforeUpdate, markStarted, verifyFile } from './backups.mjs';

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
