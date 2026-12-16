import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';

// A freshly repaired copy of the same payload is still the same release.
const tag = basename(import.meta.dirname).replace(/^([a-f0-9]{24})-[A-Za-z0-9]{6}$/, '$1');
const marker = 'current-build.txt';
const primary = 'rehearsal.sqlite';

function campaignFile(name) {
  const base = name.toLowerCase().replace(/-(?:wal|shm|journal)$/, '');
  return base === primary || (base.startsWith(primary + '.') && /^[a-f\d-]{36}\.sqlite$/.test(base.slice(primary.length + 1)));
}

function companions(db) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='games'").get()) return [];
  return db.prepare("SELECT id FROM games WHERE id!='home'").all().map(({ id }) => {
    if (!/^[a-f\d-]{36}$/.test(id)) throw Error('Повреждён список кампаний.');
    return primary + '.' + id + '.sqlite';
  });
}

function missingGame(name) {
  return Error('Не найден файл кампании ' + name + '. Восстановите все базы из одной копии. '
    + 'См. «Восстановление» в памятке «Запуск.txt».');
}

export function verifyFile(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw Error('Повреждён файл партии.');
    const row = db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get();
    if (!row || !JSON.parse(row.snapshot)) throw Error('Не удалось прочитать партию из резервной копии.');
    return companions(db);
  } finally { db.close(); }
}

/** Runs under the per-user launcher lock, before any migrations. A completed
 * directory has all databases, even if a previous run ended with an open WAL. */
export async function beforeUpdate(home) {
  const file = join(home, primary);
  const stamp = join(home, marker);
  if (!existsSync(file)) {
    // SQLite would create a new catalogue, hiding the other games and
    // potentially consuming journal files left by the missing database.
    if (existsSync(stamp) || (existsSync(home) && readdirSync(home).some(campaignFile))) {
      throw Error('Не найден основной файл rehearsal.sqlite. В %LOCALAPPDATA%\\DndVtt остались файлы предыдущего запуска. '
        + 'Сохраните эту папку целиком и восстановите полный набор баз из одной копии в пустую папку DndVtt. '
        + 'См. «Восстановление» в памятке «Запуск.txt».');
    }
    return;
  }
  if (existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === tag) {
    // A copied build marker is not evidence that the catalogue and every
    // game were copied. Probe just the index on a same-version restart.
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='games'").get()) {
        throw Error('В rehearsal.sqlite нет списка кампаний. См. «Восстановление» в памятке «Запуск.txt».');
      }
      for (const name of companions(db)) {
        if (!existsSync(join(home, name))) throw missingGame(name);
      }
    } finally { db.close(); }
    return;
  }
  const out = join(home, 'backups');
  mkdirSync(out, { recursive: true });
  const stage = mkdtempSync(join(out, 'partial-'));
  const names = [primary];
  for (const name of names) {
    if (name !== primary && !existsSync(join(home, name))) throw missingGame(name);
    const db = new DatabaseSync(join(home, name), { readOnly: true });
    try { await backup(db, join(stage, name)); }
    finally { db.close(); }
    const others = verifyFile(join(stage, name));
    if (name === primary) names.push(...others);
  }
  const date = new Date().toISOString().replaceAll(':', '-');
  const dest = join(out, date + '-' + stage.slice(-6));
  renameSync(stage, dest);
  return dest;
}

export function markStarted(home) {
  const file = join(home, marker);
  writeFileSync(file + '.next', tag);
  renameSync(file + '.next', file);
}
