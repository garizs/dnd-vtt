import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, renameSync, rmdirSync, rmSync, statSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { setTimeout as sleep } from 'node:timers/promises';
import type { SaveRow, Trouble } from '@vtt/shared/table/saves.ts';
import { assetsOf } from './fields.ts';
import type { Campaign } from './locations.ts';
import { backgroundPoint, serviceRow, type Job, type JobResult, type Row, type Stored } from './point-store.ts';
import { emptyCampaign } from './points.ts';
import { createTables, insertRows, lastSave, schemaVersion, tables, tooNew, tooOld, transaction, versionOf } from './schema.ts';
import { baseIn, isFolder, watched } from './second-disk.ts';
import { lookSettings } from './settings.ts';

/* A campaign whose file is broken goes on from its last good copy. The broken file is put aside and never deleted.
 * All of it works while the table is down: nothing here needs the server. */

const home = 'home';
const firstName = 'Первая кампания', noName = 'Кампания без названия';
/** An antivirus or a copying program lets a file go within this. */
const patience = 5000, retryEvery = 200;
/** A folder on a network disk may hang. The first folder does not wait for it. */
const secondWait = 10_000;
const held = new Set(['EBUSY', 'EPERM', 'EACCES']);
const campaignId = /^[a-f\d]{8}-(?:[a-f\d]{4}-){3}[a-f\d]{12}$/;

/** What is wrong with the file of a campaign. lost: only pictures or maps are missing, the game itself can be read. */
export class SaveError extends Error {
  readonly trouble: Trouble;
  readonly lost: boolean;
  constructor(trouble: Trouble, options: { cause?: unknown; lost?: boolean } = {}) {
    super(trouble.message, { cause: options.cause });
    this.trouble = trouble;
    this.lost = !!options.lost;
  }
}

const mainOf = (file: string, game: string) => game === home ? file : file.slice(0, -`.${game}.sqlite`.length);
const fileOf = (main: string, game: string) => game === home ? main : `${main}.${game}.sqlite`;

/** Reads a file that may be broken. Never makes a new one. Whatever cannot be read is absent. */
function look<T>(file: string, read: (db: DatabaseSync) => T): T | undefined {
  try {
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
    try { return read(db); } finally { db.close(); }
  } catch { return undefined; }
}
const lastAt = (file: string) => look(file, db => db.prepare('SELECT at FROM journal ORDER BY id DESC LIMIT 1').get()?.at as number | null) ?? undefined;
const lastName = (file: string) => look(file, db => (JSON.parse(String(lastSave(db)!.snapshot)) as Campaign).name);
const nameOf = (main: string, game: string) =>
  look(main, db => db.prepare('SELECT name FROM games WHERE id=?').get(game)?.name as string | undefined) ?? lastName(fileOf(main, game));

const called = (message: string, name: string) => message.replace(/файл кампании(?! «)/i, whose => `${whose} «${name}»`);
/** message: other words than the usual ones. */
export function troubleWith(kind: 'damaged' | 'missing' | 'newer' | 'older', game: string, file: string, message?: string): Trouble {
  const name = nameOf(mainOf(file, game), game), last = kind === 'missing' ? undefined : lastAt(file);
  const whose = 'Файл кампании' + (name ? ` «${name}»` : '');
  return { kind, game, file, ...name && { name }, ...last !== undefined && { last },
    message: message !== undefined ? name ? called(message, name) : message : (kind === 'newer' ? tooNew : kind === 'older' ? tooOld : `${whose} ${kind === 'missing' ? 'не найден' : 'повреждён'}.`) };
}

/** The first file holds its own name and the list, so a broken one cannot tell it. name: from the program or from a copy. */
export const named = (trouble: Trouble, name: string | undefined): Trouble => trouble.name || !name ? trouble
  : { ...trouble, name, message: called(trouble.message, name) };

/** The low byte of the code of SQLite, whatever extended code it has given. */
export const sqliteCode = (error: unknown) => {
  const { errcode } = (error ?? {}) as { errcode?: number };
  return errcode === undefined ? undefined : errcode & 255;
};
/** SQLITE_READONLY, SQLITE_IOERR and SQLITE_CANTOPEN: the disk or the access, often an antivirus. The file may be whole. */
const unanswered: Readonly<Record<number, string>> = {
  8: 'Файл кампании нельзя изменить. Проверьте права доступа к папке приложения.', 10: 'Диск не отдаёт файл кампании.',
  14: 'Файл кампании не открывается. Проверьте права доступа к папке приложения.',
};
export const noAnswer = (error: unknown) => (sqliteCode(error) ?? 0) in unanswered;
/** Not there indeed. Without access to the folder nobody can tell. */
function absent(file: string) {
  try { statSync(file); } catch (error) { return ['ENOENT', 'ENOTDIR'].includes((error as NodeJS.ErrnoException).code ?? ''); }
  return false;
}
/** What has happened to this file, or nothing if the error is not about it: the disk is full, the access is denied.
 * opening: a file that does not open stops the table like a broken one, only it may be whole. */
export function troubleOf(error: unknown, game: string, file: string, opening = false): Trouble | undefined {
  if (error instanceof SaveError) return error.trouble;
  if (file === ':memory:') return;
  const code = sqliteCode(error);
  // SQLITE_CORRUPT and SQLITE_NOTADB. The copy before an update fails in words of its own, with the answer of SQLite as the cause.
  if ([code, sqliteCode((error as Error | null)?.cause)].some(n => n === 11 || n === 26)) return troubleWith('damaged', game, file);
  if ((error as Error | null)?.message === tooNew) return troubleWith('newer', game, file);
  if ((error as Error | null)?.message === tooOld) return troubleWith('older', game, file);
  if ((code === 14 || (error as NodeJS.ErrnoException | null)?.code === 'ENOENT') && absent(file)) return troubleWith('missing', game, file);
  if (opening && code !== undefined && code in unanswered) return { ...troubleWith('damaged', game, file, unanswered[code]), maybeWhole: true };
}

const checks = {
  image: 'SELECT 1 FROM images WHERE hash=? AND length(data)>0',
  map: 'SELECT 1 FROM map_sources WHERE id=? AND length(source)>0 AND length(preview)>0',
};
/** SQLite alone cannot tell a missing row from one that has never been there. Cheap enough for every launch.
 * alone: pictures and maps may be missing. */
export function verifyLatest(db: DatabaseSync, game: string, file: string, alone = false): void {
  const refuse = (kind: 'damaged' | 'newer' | 'older', message?: string, options?: ConstructorParameters<typeof SaveError>[1]): never => {
    throw new SaveError(troubleWith(kind, game, file, message), options);
  };
  if (versionOf(db) > schemaVersion) refuse('newer');
  if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='journal'").get()) refuse('damaged');
  if (versionOf(db) < schemaVersion) refuse('older');
  const row = db.prepare('SELECT snapshot FROM journal ORDER BY id DESC LIMIT 1').get();
  let saved: Campaign | undefined;
  try { saved = row && JSON.parse(String(row.snapshot)) as Campaign; } catch (cause) { refuse('damaged', undefined, { cause }); }
  if (!saved || typeof saved !== 'object') return refuse('damaged');
  if (alone) return;
  // Without the books a hero only cannot take a level.
  for (const { id, kind, books } of assetsOf(saved)) if (!books && !db.prepare(checks[kind]).get(id)) {
    refuse('damaged', 'Не найдены карты или изображения кампании. Восстановите полный набор баз из одной копии.', { lost: true });
  }
}
/** The same for a file that is not open. Every trouble of the file is a SaveError.
 * whole: every page is read, for damage away from the last save. On a big file that takes seconds. */
export function inspect(file: string, game: string, { alone = false, whole = false } = {}): void {
  if (absent(file)) throw new SaveError(troubleWith('missing', game, file));
  try {
    const db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
    try {
      // First of all: of missing pictures the GM hears another word than of damage. A newer file is refused below as it is.
      if (whole && versionOf(db) <= schemaVersion && db.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') {
        throw new SaveError(troubleWith('damaged', game, file));
      }
      verifyLatest(db, game, file, alone);
    } finally { db.close(); }
  } catch (error) {
    const trouble = !(error instanceof SaveError) && troubleOf(error, game, file, true);
    throw trouble ? new SaveError(trouble, { cause: error }) : error;
  }
}

/* ── Copies ── */
/** folders: where it lies, the first one before the other. */
type Copy = Stored & { folders: string[]; only?: 'second' };
/** Where there may be copies nobody has seen. settings: nobody knows where the second folder is. */
export type Unseen = 'first' | 'second' | 'settings';
type Unread = { where: Unseen; why?: string };
function foldersOf(main: string, game: string) {
  const { second, table } = lookSettings(main).known ?? {};
  const base = second && table ? baseIn(second) : undefined;
  return { first: join(dirname(main), 'autosaves', game), base, second: base && join(base, table!, game) };
}
const jobIn = (folder: string, game: string, job: { kind: 'list' } | { kind: 'read' | 'rows'; id: string }) => backgroundPoint({ ...job, folder, game });
const secondAway = 'Вторая папка недоступна. Вставьте флешку или проверьте диск.';
const unknownSecond = 'настройки сохранений не прочитались, и где вторая папка, неизвестно';
const capital = (words: string) => words[0]!.toUpperCase() + words.slice(1);
/** Why copies that may be there are not seen, in words for the GM. */
const failedWords = ({ where, why }: Unread) => where === 'settings' ? capital(unknownSecond) + '.'
  : where === 'second' ? why ? `Вторая папка: ${why}.` : secondAway
  : why ? capital(why) + '.' : 'Папка не прочиталась. Проверьте диск и доступ к ней.';
/** The same beside a copy that has been found. */
const newerWords = ({ where, why }: Unread) => where === 'settings' ? `Могут быть и копии новее: ${unknownSecond}.`
  : where === 'second' ? `Во второй папке могут быть копии новее: ${why ?? 'она недоступна'}.`
  : `В основной папке могут быть копии новее: ${why ?? 'она не прочиталась'}.`;
/** Nothing if all of it has been read, or it has never been. */
const unreadIn = (where: Unseen, { warning, reason, unread }: Pick<JobResult, 'warning' | 'reason' | 'unread'>): Unread[] =>
  warning || unread ? [{ where, why: reason }] : [];
/** Of both folders, the latest moment first: after --recover the numbers of an evening that was given up may be higher.
 * unread: why there may be others. */
async function copiesOf(main: string, game: string): Promise<{ copies: Copy[]; unread: Unread[] }> {
  const { first, base, second } = foldersOf(main, game), late = new AbortController();
  const none: JobResult = {}, away: JobResult = { warning: secondAway };
  /** The folder of this campaign may not be there yet. Without the one above it the disk itself is away. */
  const far = async () => await isFolder(base!, secondWait) ? jobIn(second!, game, { kind: 'list' }) : away;
  const [here, there] = await Promise.all([jobIn(first, game, { kind: 'list' }), second === undefined ? none
    : Promise.race([far(), sleep(secondWait, away, { signal: late.signal }).catch(() => none)])]);
  late.abort();
  const both = new Set((there.stored ?? []).map(row => row.id)), known = new Set((here.stored ?? []).map(row => row.id));
  const own = (here.stored ?? []).map((row): Copy => ({ ...row, folders: both.has(row.id) ? [first, second!] : [first] }));
  const more = (there.stored ?? []).filter(row => !known.has(row.id)).map((row): Copy => ({ ...row, folders: [second!], only: 'second' }));
  return { copies: [...own, ...more].sort((a, b) => b.at - a.at || b.row - a.row),
    unread: [...unreadIn('first', here), ...unreadIn('second', there), ...lookSettings(main).spoilt ? [{ where: 'settings' as const }] : []] };
}
/** A copy out of the second folder: that disk may go or hang in the middle of it. */
async function fromSecond(job: Job, base: string): Promise<JobResult> {
  const result = await watched(job, base);
  return result.warning && !result.unread && !await isFolder(base) ? { ...result, unread: true } : result;
}
type Found = { copies: SaveRow[]; failed?: string; unseen?: Unseen[]; newer?: string };
/** The copies of a campaign that is not open, the newest first. That one has been read from the first byte to the last.
 * failed: none has been found, but not every folder could be read, so nobody may say there are none. It tells why, and unseen tells where.
 * newer: there may be later ones than the first, and why they are not here. */
export async function findCopies(main: string, game: string): Promise<Found> {
  const { copies, unread } = await copiesOf(main, game), { first, base } = foldersOf(main, game);
  const gone = new Set(lookSettings(main).known?.gone), rows = copies.filter(row => !gone.has(row.id));
  let doubt = unread.some(({ where }) => where === 'first');
  /** The folder that gives this copy whole. */
  async function wholeIn({ folders, id }: Copy) {
    for (const folder of folders) {
      const own = folder === first, job = { kind: 'read' as const, id, folder, game };
      const state = own ? await backgroundPoint(job) : await fromSecond(job, base!);
      if (!state.warning) return folder;
      // Not a spoilt one: the disk has not given it.
      if (state.unread) unread.push(...unreadIn(own ? 'first' : 'second', state));
    }
  }
  for (; rows.length; rows.shift()) {
    const row = rows[0]!, before = unread.length, folder = await wholeIn(row);
    if (folder !== undefined) {
      // Given by the other folder, it is not missed in the first one.
      unread.length = before;
      if (folder !== first) row.only = 'second';
      break;
    }
    doubt = true;
  }
  const words = (say: (one: Unread) => string) => [...new Set(unread.map(say))].join(' ');
  if (!rows.length && unread.length) return { copies: [], failed: words(failedWords), unseen: [...new Set(unread.map(({ where }) => where))] };
  return { ...rows.length && doubt && unread.length && { newer: words(newerWords) },
    copies: rows.map(({ id, row, kind, name, at, day, about, bytes, missing, only }) => ({ id, row, kind, name, at, day, about, bytes, missing, only })) };
}
export const goodCopies = async (main: string, game: string): Promise<SaveRow[]> => (await findCopies(main, game)).copies;

/* ── The first file: the list of campaigns and the library ── */
/** A zeroed page may read as text. */
const sound = (row: Row) => Object.values(row).every(value => typeof value !== 'string' || !value.includes('\0'));
/** The rows that can still be read, from both ends. all: nothing is lost. */
function salvage(file: string, table: string): { rows: Row[]; all: boolean } {
  const rows = new Map<number, Row>();
  let all = false;
  look(file, db => {
    for (const order of ['ASC', 'DESC']) {
      try {
        let spoilt = false;
        for (const { n_, ...row } of db.prepare(`SELECT rowid AS n_, * FROM ${table} ORDER BY rowid ${order}`).iterate()) {
          if (sound(row)) rows.set(Number(n_), row);
          else spoilt = true;
        }
        all = !spoilt;
        break;
      } catch { /* Up to here from this end. */ }
    }
  });
  return { rows: [...rows].sort(([a], [b]) => a - b).map(([, row]) => row), all };
}
/** What the copies know of the library: a copy of its own, or the last one of the first campaign. */
async function copiedLibrary(main: string, first: readonly Copy[]): Promise<Record<string, Row[]>> {
  for (const game of ['library', home]) for (const { folders, id } of game === home ? first : (await copiesOf(main, game)).copies) {
    for (const folder of folders) {
      const { rows } = await jobIn(folder, game, { kind: 'rows', id });
      if (rows) return rows;
    }
  }
  return {};
}
/** Which campaign was open, by what is left of the list. */
const markedOpen = (rows: readonly Row[], listed: ReadonlyMap<string, string>) =>
  rows.find(row => row.active === 1 && listed.has(String(row.id)))?.id as string | undefined;
/** The same without the list: whoever opens a campaign writes a row into it. */
function lastPlayed(times: ReadonlyMap<string, number>) {
  let active = home, latest = times.get(home) ?? 0;
  // The save of the campaign the GM leaves is marked a moment after the row in the other one.
  for (const [game, at] of times) if (game !== home && at && at > latest - (active === home ? 1000 : 0)) [active, latest] = [game, at];
  return active;
}
/** The campaigns of these rows, then those on the disk that the list does not name. */
async function campaignsOf(main: string, rows: readonly Row[]): Promise<Map<string, string>> {
  const listed = new Map(rows.filter(({ id, name }) => typeof id === 'string' && (id === home || campaignId.test(id)) && typeof name === 'string')
    .map(({ id, name }) => [id as string, name as string]));
  const prefix = basename(main) + '.', suffix = '.sqlite', folder = dirname(main);
  const files = readdirSync(folder).filter(name => name.startsWith(prefix) && name.endsWith(suffix)).map(name => name.slice(prefix.length, -suffix.length))
    .filter(id => campaignId.test(id) && !listed.has(id)).map(id => ({ id, born: statSync(fileOf(main, id)).birthtimeMs })).sort((a, b) => a.born - b.born);
  for (const { id } of files) {
    // Made and never begun: the program was killed before the first row.
    if (look(fileOf(main, id), db => !lastSave(db))) continue;
    listed.set(id, lastName(fileOf(main, id)) ?? await copiedName(main, id) ?? noName);
  }
  return listed;
}
/** Puts the list and the library into the new first file. copies: of the first campaign. */
async function furnish(main: string, target: string, copies: readonly Copy[]) {
  const library = Object.keys(tables).filter(name => tables[name]!.point === 'library');
  const found = Object.fromEntries(library.map(name => [name, salvage(main, name)]));
  const copied = library.every(name => found[name]!.all) ? {} : await copiedLibrary(main, copies);
  const contents = Object.fromEntries(library.map(name => {
    const { rows, all } = found[name]!, key = name === 'gm_relief' ? 'asset' : 'id', known = new Set(rows.map(row => row[key]));
    return [name, all ? rows : [...rows, ...(copied[name] ?? []).filter(row => !known.has(row[key]!))]];
  }));
  const listed = await campaignsOf(main, contents.games!);
  const active = markedOpen(found.games!.rows, listed);
  const db = new DatabaseSync(target);
  try {
    const own = String(db.prepare("SELECT name FROM games WHERE id='home'").get()?.name ?? firstName);
    const times = new Map([...listed.keys()].filter(id => id !== home).map(id => [id, lastAt(fileOf(main, id)) ?? 0]));
    if (active === undefined) times.set(home, Math.max(lastAt(main) ?? 0, ...copies.map(row => row.at)));
    const open = active ?? lastPlayed(times);
    contents.games = [...new Map([[home, listed.get(home) ?? own], ...listed])].map(([id, name]) => ({ id, name, active: Number(id === open) }));
    transaction(db, () => {
      for (const name of library) {
        db.exec('DELETE FROM ' + name);
        for (const row of contents[name]!) try { insertRows(db, name, [row]); }
        // A row that breaks the rules of its table comes from a broken page.
        catch (error) { if (sqliteCode(error) !== 19) throw error; }
      }
    });
  } finally { db.close(); }
}
/** What the copies call this campaign. The name of a new program for the first one is only in the list, until the GM edits it. */
export async function copiedName(main: string, game: string) {
  const [last] = await goodCopies(main, game);
  const { state } = last ? await jobIn(foldersOf(main, game)[last.only ? 'second' : 'first']!, game, { kind: 'read', id: last.id }) : {};
  const name = state && (JSON.parse(state.snapshot) as Partial<Campaign>).name;
  return name ?? (await copiedLibrary(main, (await copiesOf(main, home)).copies)).games?.find(row => row.id === game)?.name as string | undefined;
}

/* ── What the GM can do while the table is down ── */
export type OtherCampaign = { id: string; name: string; at?: number };
/** Which campaign the program opens, if the list can still tell. */
export const activeGame = (main: string): { id: string; name: string } | undefined =>
  look(main, db => db.prepare('SELECT id, name FROM games WHERE active=1').get() as { id: string; name: string } | undefined);
/** The campaign that was open when another file broke. trouble: why it will not open either. */
export type OpenCampaign = { id: string; name: string; trouble?: string };
function troubleIn(main: string, game: string): string | undefined {
  try { inspect(fileOf(main, game), game); }
  catch (error) { return error instanceof SaveError ? error.message : 'Её файл проверить не удалось.'; }
}
type Offers = Found & { others: OtherCampaign[]; open?: OpenCampaign };
/** The copies of this campaign, the newest first, and all the others with the time of their last action: the one that was open,
 * then the last played. The rest is as in findCopies. */
export async function offersFor(main: string, game: string): Promise<Offers> {
  const found = await findCopies(main, game), { rows, all } = salvage(main, 'games'), known = new Set(rows.map(row => row.id));
  const more = all ? [] : (await copiedLibrary(main, (await copiesOf(main, home)).copies)).games ?? [];
  const listed = await campaignsOf(main, [...rows, ...more.filter(row => !known.has(row.id!))]);
  const others = [...listed].filter(([id]) => id !== game).map(([id, name]): OtherCampaign => {
    const at = lastAt(fileOf(main, id));
    return { id, name, ...at !== undefined && { at } };
  });
  const times = new Map(others.map(({ id, at }) => [id, at ?? 0]));
  times.set(game, Math.max(lastAt(fileOf(main, game)) ?? 0, ...found.copies.map(row => row.at)));
  // A campaign whose time cannot be read may have been the last one. Then nobody knows, and nothing is told.
  const last = markedOpen(rows, listed) ?? (!found.failed && others.every(({ at }) => at !== undefined) ? lastPlayed(times) : undefined);
  const open = others.find(({ id }) => id === last), trouble = open && troubleIn(main, open.id);
  others.sort((a, b) => Number(b === open) - Number(a === open) || (b.at ?? 0) - (a.at ?? 0));
  return { ...found, others, ...open && { open: { id: open.id, name: open.name, ...trouble && { trouble } } } };
}
/** The program will open this campaign. The table must not be running. */
export function openNext(main: string, game: string): void {
  const db = new DatabaseSync(main, { timeout: patience });
  try {
    if (!db.prepare('SELECT 1 FROM games WHERE id=?').get(game)) throw Error('Этой кампании в списке нет.');
    db.prepare('UPDATE games SET active=(id=?)').run(game);
  } finally { db.close(); }
}

/* ── The new file ── */
/** The highest number a table has given out, as far as it can be read. */
const highest = (file: string, table: 'journal' | 'log') => {
  const n = Number(look(file, db => db.prepare(`SELECT max(id) AS n FROM ${table}`).get()!.n) ?? 0);
  // A broken page may hold any number.
  return Number.isSafeInteger(n) && n > 0 && n < 2 ** 40 ? n : 0;
};
function startAnew(target: string, game: string, name: string, after: { journal: number; log: number }) {
  const db = new DatabaseSync(target);
  try {
    transaction(db, () => {
      createTables(db, game === home);
      db.prepare("INSERT INTO journal (id, action, snapshot, at) VALUES (?, 'start', ?, ?)")
        .run(after.journal + 1, JSON.stringify({ ...JSON.parse(emptyCampaign()), name }), Date.now());
      // The next entry gets the number after the last one there is, and a former number never comes back.
      insertRows(db, 'log', [serviceRow(after.log + 1, { title: 'Кампания начата заново', label: 'начало заново', locked: 'Отменять нечего.', back: 0 })]);
      if (game === home) db.prepare("INSERT INTO games VALUES ('home', ?, 1)").run(name);
    });
    db.exec('PRAGMA application_id=' + randomInt(1, 2 ** 31));
  } finally { db.close(); }
}
/** In Windows a file somebody holds is not renamed. */
async function move(from: string, to: string, until: number) {
  for (;;) {
    try { return renameSync(from, to); }
    catch (error) {
      if (!held.has((error as NodeJS.ErrnoException).code ?? '') || performance.now() >= until) throw error;
    }
    await sleep(retryEvery);
  }
}
const parts = ['-wal', '-shm', '-journal', ''];
const clear = (file: string) => { for (const part of parts) rmSync(file + part, { force: true }); };

/** Puts the campaign together from the copy with this number, or from nothing if the number is ''. The table must not have the
 * file open. An error tells the reason in words for the GM, and then every file is where it was. */
export async function rebuild(main: string, game: string, id: string): Promise<void> {
  const file = fileOf(main, game), target = file + '.rebuilt';
  if (look(file, versionOf)! > schemaVersion) throw Error(tooNew);
  clear(target);
  try {
    const { copies, unread } = await copiesOf(main, game);
    // A copy of a former build does not tell the number of its last entry. There is never more than one entry to a row.
    // The same holds for a file whose log cannot be read.
    const journal = highest(file, 'journal');
    // A folder nobody can read now may hold later numbers. Its copies come back into the list, and one number never means two moments,
    // nor may the former game look newer than this one. Nobody acts more often than once a second, so the clock is ahead of them all.
    const unseen = unread.length ? Math.floor(Date.now() / 1000) : 0;
    const floor = { journal: Math.max(journal, unseen, ...copies.map(row => row.row)),
      log: Math.max(highest(file, 'log') || journal, unseen, ...copies.map(row => row.log ?? row.row)) };
    if (id) {
      const { first, base, second } = foldersOf(main, game);
      let warning: string | undefined;
      for (const folder of [first, second]) {
        if (folder === undefined || !existsSync(join(folder, id + '.point'))) continue;
        const job = { kind: 'build', folder, game, id, target, keep: 'all', floor } as const;
        ({ warning } = await (folder === first ? backgroundPoint(job) : fromSecond(job, base!)));
        if (!warning) break;
      }
      if (!existsSync(target)) throw Error(warning ?? 'Этого сохранения уже нет. Выберите другое.');
    // The page has told the name by the copies as well, and the campaign begins anew under it.
    } else startAnew(target, game, nameOf(main, game) ?? await copiedName(main, game) ?? (game === home ? firstName : noName), floor);
    if (game === home) await furnish(main, target, copies);
    await replace(file, target);
  } finally { clear(target); }
  // The action that was running belongs to the file that has gone.
  try { rmSync(file + '.running', { force: true }); } catch { /* Then it is only skipped once more. */ }
}

/** The broken file goes with its -wal and -shm: the new one must not meet somebody else's. */
async function replace(file: string, target: string) {
  const aside = join(dirname(file), 'damaged', new Date().toISOString().replaceAll(':', '-')), moved: string[] = [];
  const placeOf = (part: string) => join(aside, basename(file) + part);
  try {
    const until = performance.now() + patience;
    mkdirSync(aside, { recursive: true });
    for (const part of parts) if (existsSync(file + part)) {
      await move(file + part, placeOf(part), until);
      moved.push(part);
    }
    await move(target, file, until);
  } catch (cause) {
    try {
      for (const part of moved.toReversed()) await move(placeOf(part), file + part, performance.now() + patience);
    } catch (error) { throw Error(`Файл кампании остался в папке ${aside}. Верните его на место.`, { cause: error }); }
    try { for (const folder of [aside, dirname(aside)]) rmdirSync(folder); } catch { /* It holds what an earlier repair has put there. */ }
    throw Error(held.has((cause as NodeJS.ErrnoException).code ?? '') ? 'Файл кампании держит другая программа. Закройте её и повторите.'
      : 'Файл кампании не удалось заменить. Проверьте место и доступ к папке.', { cause });
  }
}
