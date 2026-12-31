import { existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { backup, DatabaseSync } from 'node:sqlite';
import { backgroundPoint } from '@vtt/server/point-store.ts';
import { emptyCampaign, localBackupPath } from '@vtt/server/points.ts';
import { inspect, SaveError, sqliteCode, troubleOf, troubleWith, verifyLatest } from '@vtt/server/rebuild.ts';

// A freshly repaired copy of the same payload is still the same release.
const tag = basename(import.meta.dirname).replace(/^([a-f0-9]{24})-[A-Za-z0-9]{6}$/, '$1');
const marker = 'current-build.txt';
const primary = 'rehearsal.sqlite';

function campaignFile(name) {
  const base = name.toLowerCase().replace(/-(?:wal|shm|journal)$/, '');
  return base === primary || (base.startsWith(primary + '.') && /^[a-f\d-]{36}\.sqlite$/.test(base.slice(primary.length + 1)));
}

/** The other campaigns of the list. active: the one the table is about to open. */
function companions(db, file) {
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='games'").get()) return [];
  return db.prepare("SELECT * FROM games WHERE id!='home'").all().map(({ id, name, active }) => {
    if (!/^[a-f\d-]{36}$/.test(id)) throw refused('damaged', file);
    return { id, name, active: active === 1, file: primary + '.' + id + '.sqlite' };
  });
}
const refused = (kind, file) => new SaveError(troubleWith(kind, 'home', file));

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
  const folder = path ? resolve(path) : join(home, 'autosaves', game);
  try {
    if (!lstatSync(folder).isDirectory()) throw Error();
  } catch {
    throw Error('Папка автоматических копий недоступна. Укажите другую папку через --from.');
  }
  const { stored = [], warning, note } = await backgroundPoint({ kind: 'list', folder, game });
  let skipped = !!(warning || note);
  // By time: after an earlier recovery the numbers of the lost evening may be higher than those of the last one.
  const empty = emptyCampaign();
  for (const { id, row, at } of stored.toSorted((a, b) => b.at - a.at || b.row - a.row)) {
    const { restored } = await backgroundPoint({ kind: 'restore', id, empty, folder, game });
    if (restored) return { restored, game, version: row, time: new Date(at).toISOString(), skipped };
    skipped = true;
  }
  throw Error('Не удалось восстановить ни одной копии. Проверьте папку, права и место на диске. '
    + 'Исходные данные сохранены. См. «Восстановление» в памятке «Запуск.txt».');
}

/** The whole file, its last save and everything the save refers to. */
function verifyWhole(file, game) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    if (db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw new SaveError(troubleWith('damaged', game, file));
    verifyLatest(db, game, file);
    return game === 'home' ? companions(db, file) : [];
  } finally { db.close(); }
}
export function verifyFile(file) {
  return verifyWhole(file, basename(file).match(/\.([a-f\d-]{36})\.sqlite$/)?.[1] ?? 'home').map(other => other.file);
}

/** A campaign the table is not about to open stops nobody. A full disk does. */
function spare({ active, name }, error) {
  if (active || sqliteCode(error) === 13 || error.code === 'ENOSPC') return false;
  if (!(error instanceof SaveError) && error.code !== 'ERR_SQLITE_ERROR') return false;
  const whose = 'Кампания ' + (name ? `«${name}» ` : '');
  console.warn(error.trouble?.kind === 'newer' ? whose + 'создана в более новой версии программы и в этой не откроется.'
    : whose + 'повреждена, её можно починить в списке кампаний.');
  return true;
}
/** The trouble names the file in the folder of the game, and not the copy that has been checked. */
function told(error, game, file) {
  const trouble = troubleOf(error, game, file, true);
  return trouble ? new SaveError({ ...trouble, file }, { cause: error, lost: error.lost }) : error;
}

/** Runs under the per-user launcher lock, before any migrations. A completed
 * directory has all databases that can be read, even if a previous run ended with an open WAL. */
export async function beforeUpdate(home) {
  const file = join(home, primary);
  const stamp = join(home, marker);
  if (!existsSync(file)) {
    // SQLite would create a new catalogue, hiding the other games and
    // potentially consuming journal files left by the missing database.
    if (existsSync(stamp) || (existsSync(home) && readdirSync(home).some(campaignFile))) {
      throw refused('missing', file);
    }
    return;
  }
  if (existsSync(stamp) && readFileSync(stamp, 'utf8').trim() === tag) {
    // A copied build marker is not evidence that the catalogue and every
    // game were copied. Probe the latest save in every file without
    // walking all historical pages of the databases on every launch.
    let others;
    try {
      const db = new DatabaseSync(file, { readOnly: true });
      try {
        if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='games'").get()) {
          throw refused('damaged', file);
        }
        others = companions(db, file);
        verifyLatest(db, 'home', file);
      } finally { db.close(); }
    } catch (error) { throw told(error, 'home', file); }
    for (const other of others) {
      try { inspect(join(home, other.file), other.id); }
      catch (error) { if (!spare(other, error)) throw error; }
    }
    return;
  }
  const out = join(home, 'backups');
  mkdirSync(out, { recursive: true });
  const stage = mkdtempSync(join(out, 'partial-'));
  /** A copy of one file, checked. The original is only read. */
  async function keep(name, game) {
    const source = join(home, name), copy = join(stage, name);
    if (!existsSync(source)) throw new SaveError(troubleWith('missing', game, source));
    try {
      const db = new DatabaseSync(source, { readOnly: true });
      try { await backup(db, copy); }
      finally { db.close(); }
      return verifyWhole(copy, game);
    } catch (error) { throw told(error, game, source); }
  }
  for (const other of await keep(primary, 'home')) {
    try { await keep(other.file, other.id); }
    catch (error) {
      if (!spare(other, error)) throw error;
      // Without its pictures the game can still be read, so its copy stays. A broken file is no copy.
      if (!error.lost) rmSync(join(stage, other.file), { force: true });
    }
  }
  const date = new Date().toISOString().replaceAll(':', '-');
  const dest = join(out, date + '-' + stage.slice(-6));
  renameSync(stage, dest);
  return dest;
}

const fullCopy = /^\d{4}-\d\d-\d\dT\d\d-\d\d-\d\d\.\d{3}Z-[A-Za-z0-9]{6}$/, keptCopies = 3;
const unfinished = /^partial-[A-Za-z0-9]{6}$/, day = 24 * 60 * 60_000;
/** After a good start: of the full copies made before updates the last three stay. An unfinished one of today may still be
 * written by another program. Everything else in the folder is not ours to delete. */
export function tidyBackups(home) {
  const out = join(home, 'backups');
  if (!existsSync(out)) return;
  try {
    const folders = readdirSync(out, { withFileTypes: true }).filter(entry => entry.isDirectory()).map(entry => entry.name);
    const spent = folders.filter(name => unfinished.test(name) && Date.now() - lstatSync(join(out, name)).mtimeMs > day);
    for (const name of [...folders.filter(name => fullCopy.test(name)).sort().slice(0, -keptCopies), ...spent]) {
      rmSync(join(out, name), { recursive: true, force: true });
    }
  } catch (error) { console.warn('Не удалось убрать старые полные копии.', error.message); }
}

export function markStarted(home) {
  const file = join(home, marker);
  writeFileSync(file + '.next', tag);
  renameSync(file + '.next', file);
}
