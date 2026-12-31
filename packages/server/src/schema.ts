import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';

/** One number for the database, the campaign ZIP and a backup point. A program
 * refuses any other number, newer or older, and leaves the file as it is: saves of
 * former builds are not carried over. Raise it with every change that another build would misread. */
export const schemaVersion = 9;

export const tooNew = 'Кампания создана в более новой версии программы. Запустите новую версию.';
export const tooOld = 'Кампания создана в прежней версии программы, эта версия её не открывает. Файл не изменён. Начните новую кампанию.';

/** Every table with the way it reaches a backup point: `state` is written by
 * hand, `rows` copies all rows, `assets` only what the last save refers to,
 * `apart` all rows, but a return on the spot leaves them as they are now,
 * `library` belongs to the GM and not to a campaign, `none` never leaves the file.
 * `main` tables exist once, in the file that also holds the list of campaigns. */
export const tables: Record<string, { sql: string; point: 'state' | 'rows' | 'assets' | 'apart' | 'library' | 'none'; main?: true }> = {
  journal: { point: 'state', sql: '(id INTEGER PRIMARY KEY, action TEXT, snapshot TEXT, at INTEGER)' },
  images: { point: 'assets', sql: '(hash TEXT PRIMARY KEY, data TEXT)' },
  receipts: { point: 'rows', sql: '(key TEXT PRIMARY KEY, digest TEXT NOT NULL, result TEXT)' },
  map_sources: { point: 'assets', sql: `(id TEXT PRIMARY KEY, width INTEGER NOT NULL, height INTEGER NOT NULL,
    uvtt TEXT, preview BLOB NOT NULL, source BLOB NOT NULL)` },
  games: { point: 'library', main: true, sql: '(id TEXT PRIMARY KEY, name TEXT NOT NULL, active INTEGER NOT NULL)' },
  gm_library: { point: 'library', main: true, sql: `(id TEXT PRIMARY KEY, details TEXT NOT NULL, search TEXT NOT NULL,
    updatedAt INTEGER NOT NULL, usedAt INTEGER, preview TEXT, image TEXT)` },
  gm_relief: { point: 'library', main: true, sql: '(asset TEXT PRIMARY KEY, grid TEXT NOT NULL, relief TEXT NOT NULL)' },
  log: { point: 'rows', sql: '(id INTEGER PRIMARY KEY, event TEXT NOT NULL, changes TEXT NOT NULL)' },
  // steps tells what a row of the journal is, id is the same. marks are the saves to make copies of.
  steps: { point: 'none', sql: '(id INTEGER PRIMARY KEY, action TEXT, at INTEGER, about TEXT, log INTEGER, played INTEGER)' },
  marks: { point: 'none', sql: '(id INTEGER PRIMARY KEY, row INTEGER NOT NULL, kind TEXT NOT NULL, name TEXT, at INTEGER NOT NULL)' },
  // See hero-store.ts. hero is the characterId. data is text and not a BLOB: a copy puts rows into JSON.
  texts: { point: 'apart', sql: '(hero TEXT, key TEXT, text TEXT NOT NULL, n INTEGER NOT NULL, at INTEGER NOT NULL, PRIMARY KEY (hero, key))' },
  texts_past: { point: 'apart', sql: '(hero TEXT, key TEXT, day TEXT, at INTEGER NOT NULL, text TEXT NOT NULL, PRIMARY KEY (hero, key, day))' },
};
const create = (name: string) => `CREATE TABLE IF NOT EXISTS ${name} ${tables[name]!.sql};`;

const hasTable = (db: DatabaseSync, name: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);
const columns = (db: DatabaseSync, table: string) =>
  db.prepare('SELECT name FROM pragma_table_info(?)').all(table).map(row => String(row.name));

export const versionOf = (db: DatabaseSync) => Number(db.prepare('PRAGMA user_version').get()!.user_version);

/** main: the first file, which also holds the library and the list of campaigns. */
export function createTables(db: DatabaseSync, main = false) {
  db.exec(Object.keys(tables).filter(name => main || !tables[name]!.main).map(create).join(''));
  db.exec('PRAGMA user_version=' + schemaVersion);
}

/** Copy rows by column name, ignoring what this version of the table lacks. */
export function insertRows(db: DatabaseSync, table: string, rows: Record<string, SQLOutputValue>[]) {
  const known = columns(db, table);
  for (const row of rows) {
    const names = Object.keys(row).filter(name => known.includes(name));
    db.prepare(`INSERT INTO ${table} (${names.join()}) VALUES (${names.map(() => '?').join()})`)
      .run(...names.map(name => row[name]!));
  }
}

/** The last state of the campaign. */
export const lastSave = (db: DatabaseSync) => db.prepare('SELECT id, action, snapshot FROM journal ORDER BY id DESC LIMIT 1').get();

export function transaction<T>(db: DatabaseSync, run: () => T): T {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = run();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

/** A file of another build is refused before anything is written to it. The very first builds left the number at zero. */
export function openSchema(db: DatabaseSync) {
  const found = versionOf(db), fresh = !hasTable(db, 'journal');
  if (found > schemaVersion) throw Error(tooNew);
  if (!fresh && found < schemaVersion) throw Error(tooOld);
  db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;');
  if (fresh) transaction(db, () => createTables(db));
}

/** One table for a database that is not a campaign, such as a private copy of a map. */
export const createTable = (db: DatabaseSync, name: string) => db.exec(create(name));

/** Library, relief and the list of campaigns, in the first file only. */
export function openMain(db: DatabaseSync) {
  db.exec(Object.keys(tables).filter(name => tables[name]!.main).map(create).join(''));
}
