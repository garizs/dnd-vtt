import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { GamePoints, localBackupPath } from '@vtt/server/points.ts';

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

/** No working database or running browser is needed. Read only manifests in
 * a local campaign folder. A failed extraction never replaces an existing
 * folder or falls back to starting a new empty campaign. */
export async function recover(home, path) {
  if (path !== undefined && (typeof path !== 'string' || !localBackupPath(path))) {
    throw Error('Укажите полный локальный путь к папке автоматических копий кампании.');
  }
  const game = path ? basename(resolve(path)) : 'home';
  if (game !== 'home' && !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(game)) {
    throw Error('Выберите папку home или папку с номером кампании, содержащую файлы .point и .asset.');
  }
  const points = new GamePoints(join(home, primary), game);
  if (path) points.folder = resolve(path);
  try {
    if (!lstatSync(points.folder).isDirectory()) throw Error();
  } catch {
    throw Error('Папка автоматических копий недоступна. Укажите другую папку через --from.');
  }
  const list = points.status();
  let skipped = !!list.warning;
  for (const { id, version, time } of list.points) {
    const { restored } = await points.perform({ kind: 'restore', id });
    if (restored) return { restored, game, version, time, skipped };
    skipped = true;
  }
  throw Error('Не удалось восстановить ни одну точку. Проверьте папку, права и место на диске. '
    + 'Исходные данные сохранены. См. «Восстановление» в памятке «Запуск.txt».');
}

// SQLite integrity alone cannot detect a missing row in the game's asset
// store. Do the inexpensive reference checks even on a same-version transfer.
function verifyLatest(db) {
  const row = db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get();
  const saved = row && JSON.parse(row.snapshot);
  if (!saved || typeof saved !== 'object') throw Error('Не удалось прочитать сохранение.');
  const missing = () => Error('Не найдены карты или изображения кампании. Восстановите полный набор баз из одной копии.');
  const images = new Set();
  if (saved.presentation) images.add(saved.presentation.image);
  for (const scene of saved.scenes ?? [saved]) {
    if (scene.map) images.add(scene.map);
    if (scene.asset && !db.prepare('SELECT 1 FROM map_sources WHERE id=? AND length(source)>0 AND length(preview)>0')
      .get(scene.asset)) throw missing();
    for (const token of scene.tokens ?? []) if (token.portrait) images.add(token.portrait);
  }
  for (const hash of images) if (!db.prepare('SELECT 1 FROM images WHERE hash=? AND length(data)>0').get(hash)) throw missing();
}

export function verifyFile(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw Error('Повреждён файл партии.');
    verifyLatest(db);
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
    // game were copied. Probe the latest save in every file without
    // walking all historical pages of the databases on every launch.
    const db = new DatabaseSync(file, { readOnly: true });
    try {
      if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='games'").get()) {
        throw Error('В rehearsal.sqlite нет списка кампаний. См. «Восстановление» в памятке «Запуск.txt».');
      }
      for (const name of companions(db)) {
        if (!existsSync(join(home, name))) throw missingGame(name);
        const other = new DatabaseSync(join(home, name), { readOnly: true });
        try { verifyLatest(other); } finally { other.close(); }
      }
      verifyLatest(db);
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
