import { createHash, randomInt, randomUUID } from 'node:crypto';
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync,
  rmSync, statfsSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { gunzipSync, gzipSync } from 'node:zlib';
import { dayOf, momentKinds, type FoundCampaign, type Passed, type SaveAbout, type SaveKind, type SaveRow } from '@vtt/shared/table/saves.ts';
import { assetsOf, dropAssets, lostAssets, type Asset } from './fields.ts';
import type { Draft } from './game-log.ts';
import type { Campaign } from './locations.ts';
import { aboutOf } from './moments.ts';
import { fit, keep, keepLibrary, libraryToSecond, toSecond, type Kept } from './save-rules.ts';
import { createTables, insertRows, schemaVersion, tables, versionOf } from './schema.ts';

/* Copies of a campaign in a folder of their own. A copy is a description, *.point, and parts, *.asset, which all copies share.
 * Both are named by the SHA-256 of what is inside. Which copies stay is decided by save-rules.ts. */

/** For one campaign in one folder. The GM can set another one. */
export const defaultLimit = 5 * 1024 ** 3;
/** Left to the working database: a copy must not take the last blocks SQLite needs for the current turn. */
const reserve = 64 * 1024 ** 2;
/** Against a description or a part that is not ours. */
const maxDescription = 16 * 1024 ** 2, maxPart = 1024 ** 3;
/** Records of a table in one part. thin() in journal.ts takes them away by the same number. */
const chunkRows = 500;

const copyError = 'Не удалось записать копию. Проверьте место и доступ к папке.';
const freeSpaceError = 'Для копии мало места. Освободите его, для записи партии нужно ещё 64 МиБ.';
const damaged = 'Сохранение повреждено. Выберите другое';
const restoreError = 'Не удалось восстановить копию. Проверьте место, права и целостность файлов.';
const deleteError = 'Не удалось удалить сохранение. Проверьте доступ к папке с копиями.';
const damagedBase = 'Файл кампании повреждён. Прежние копии целы.';
const occupied = 'Файл с таким именем уже есть. Прежний не изменён.';
const brokenNote = 'Описание одной из прежних копий повреждено. Она отложена, остальные на месте.';
const partsNote = 'Часть прежних копий повреждена. Новые копии пишутся как обычно.';
const rowNote = 'Одной из отмеченных записей в кампании уже нет, копия с неё не снята.';
const pictureNote = 'Одна из картинок или карт кампании повреждена и в копию не попала. Загрузите её заново.';
const roomNote = 'Место для сохранений кончилось, одно из них не записано. Освободите место.';
export const mapsNote = 'Игра сохранена, но карты не поместились. Освободите место.';
export const limitNote = 'Предел заняли свои сохранения и последние копии дней. Увеличьте его или удалите лишние';

const hex = /^[a-f0-9]{64}$/, words = /\b[0-9a-f]{64}\b/g;
const pointName = /^[0-9a-f]{64}\.point$/;
const blobName = /^[0-9a-f]{64}\.asset$/;
const scratchName = /^\.vtt-[a-f0-9-]{36}\.partial$/;
const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const pointFile = (folder: string, id: string) => join(folder, id + '.point');
const blobFile = (folder: string, hash: string) => join(folder, hash + '.asset');

export type Row = Record<string, SQLOutputValue>;
type BlobRef = { hash: string; bytes: number };
type Lost = { id: string; label: string };
type Point = {
  /** Absent in the copies of former builds: one part with all rows, and nothing told about the moment. */
  layout?: 2;
  /** The version of the database the copy was taken from. */
  format: number;
  /** When it was written. at is when the moment itself was. */
  time: string;
  game: string;
  /** journal.id */
  version: number;
  snapshotHash: string;
  /** The state is the first of them. */
  blobs: BlobRef[];
  kind?: SaveKind; name?: string; at?: number; day?: string; about?: SaveAbout; played?: number;
  /** The last entry of the log that belongs to it. */
  log?: number;
  /** Of all parts kept beside the snapshot, see State.apart. */
  apart?: string;
  missing?: Lost[];
};
type MapRecord = { id: string; width: number; height: number; uvtt: string | null; preview: string; source: string };
/** Records with numbers above `from`, up to `from` + 500. refs: pictures and maps their changes name. end: the print of the last
 * record of a full one. A database rebuilt from a copy goes on with the same numbers and other records, and they are told apart by it. */
type Chunk = { from: number; hash: string; full: boolean; refs: string[]; end?: string };
type State = {
  action: string; snapshot: string; at?: number | null; maps: MapRecord[]; images: string[];
  chunks?: Record<string, Chunk[]>;
  /** The table → its part, one for all rows. */
  apart?: Record<string, string>;
  /** Former builds: all rows inside. Copies of the first version name three of the tables separately. */
  rows?: Record<string, Row[]>; receipts?: Row[]; library?: Row[]; relief?: Row[];
};

/** log: the last entry of the log in it. A copy of a former build does not tell. */
export type Stored = SaveRow & Kept & { log?: number };
type Item = Stored & { point: Point };
/** snapshot: brought to the present version. */
export type SavedState = { snapshot: string; log: number; entries: { id: number; event: string; changes: string }[]; missing: Lost[] };
export type Job = { folder: string; game: string; limit?: number } & (
  | { kind: 'list' } | { kind: 'delete'; id: string } | { kind: 'read'; id: string }
  /** No row: the last one. full: check every part, the first time after a launch. */
  | { kind: 'copy'; file: string; rows: { row?: number; kind: SaveKind; name?: string }[]; full?: boolean }
  /** Puts into the database the pictures and the maps of the copy it has not got. */
  | { kind: 'assets'; id: string; file: string }
  /** all: the same campaign repaired. keys: a separate one of this table. none: somebody else's. floor: the last numbers already used. */
  | { kind: 'build'; id: string; target: string; name?: string; keep: 'all' | 'keys' | 'none'; curtain?: true; floor?: { journal: number; log: number };
    /** A spoilt copy gives way to the one before it. */
    earlier?: true }
  | { kind: 'restore'; id: string; empty: string }
  /** Carries the copies over to the folder `to`, which gets the list in the answer. By the rules of the second folder, or all of them
   * from the folder of a former build, or the only one the GM returns to. without: these are not carried, and leave `to`. */
  | { kind: 'mirror'; to: string; all?: true; id?: string; without?: string[] }
  /** Puts in what `mirror` has brought into a folder beside this one, and removes that folder. */
  | { kind: 'take'; from: string }
  /** The library and the list of campaigns out of the first database. */
  | { kind: 'library'; file: string }
  /** The library of the GM and the list of campaigns, as far as the copy has them. */
  | { kind: 'rows'; id: string }
  /** The campaigns whose copies lie in the folder or below it. game: of no use here. */
  | { kind: 'find' }
  /** Adds to the library in the first database `file` what it lacks: out of the library beside this folder, or out of the copy. */
  | { kind: 'borrow'; id: string; file: string });
type Work<K extends Job['kind']> = Extract<Job, { kind: K }>;
/** warning: it has failed. note: done, but not all of it. made: made[i] is the copy of rows[i], null if that row has got none;
 * absent if no row has, and shorter than rows if the job failed on the way. damaged: SQLite has found the working database itself broken.
 * reason: what the disk or the folder has answered, in words that go on a sentence. */
export type JobResult = { stored?: Stored[]; bytes?: number; made?: (string | null)[]; state?: SavedState; restored?: string; rows?: Record<string, Row[]>;
  warning?: string; reason?: string; note?: string; damaged?: true;
  /** `mirror`: copies that are spoilt in the folder they are read from and have not been carried. Without name and time: the description
   * itself is spoilt. unread: the warning is about that folder, something there could not be read just now.
   * `list`: some of the copies there could not be, `reason` tells why, and the others are in `stored`.
   * `read`: the disk has not given the copy, which may be a good one. */
  spoilt?: { name?: string; at?: number }[]; unread?: true;
  found?: FoundCampaign[];
  /** `build`: the copy it was made of. passed: with `earlier`, what later has been passed over. maps: scenes left without their map. pictures: the rest. */
  built?: { at: number; passed?: Passed[]; maps: string[]; pictures: string[] } };

/** An error whose text the GM reads. */
class Told extends Error {}
function check(valid: unknown): asserts valid {
  if (!valid) throw new Told(damaged);
}

// By the kind of a table and not by its name, so a new one cannot be forgotten.
const tablesOf = (...kinds: string[]) => Object.keys(tables).filter(name => kinds.includes(tables[name]!.point));
const chunked = () => tablesOf('rows');
// The list of campaigns is not copied row by row: a restore writes its own. The library of the GM lies in the first campaign.
const whole = () => tablesOf('apart', 'library').filter(name => name !== 'games');
const pictures: Record<string, string[]> = { gm_library: ['image', 'preview'] };
const hasTable = (db: DatabaseSync, name: string) =>
  !!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(name);

/** None if the folder has never been. One that is there and cannot be read is an error. */
function entries(folder: string) {
  let link: boolean;
  try { link = lstatSync(folder).isSymbolicLink(); } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return [];
    throw error;
  }
  check(!link);
  return readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isFile()).map(entry => entry.name);
}

/** newer: of a newer build. foreign: of another campaign or of a former build. Such a copy is not ours to read, and its parts are not ours to delete.
 * No game: a copy of any campaign will do. */
function parse(data: Uint8Array, name: string, game?: string): Point | 'foreign' | 'newer' | undefined {
  if (sha(data) + '.point' !== name) return;
  try {
    const p = JSON.parse(Buffer.from(data).toString()) as Point;
    if (Number(p.layout) > 2 || p.format > schemaVersion) return 'newer';
    if (p.format < schemaVersion) return 'foreign';
    const count = (n: unknown) => Number.isSafeInteger(n) && Number(n) >= 0;
    const fine = p.format === schemaVersion && Number.isSafeInteger(p.version) && p.version > 0
      && new Date(p.time).toISOString() === p.time && hex.test(p.snapshotHash)
      && p.blobs.length > 0 && p.blobs.every(b => hex.test(b.hash) && Number.isSafeInteger(b.bytes) && b.bytes > 0)
      && (p.layout === undefined || p.layout === 2 && [...momentKinds, 'auto', 'own'].includes(p.kind!) && count(p.at) && count(p.log)
        && Number(p.played) >= 0 && /^\d{4}-\d\d-\d\d$/.test(p.day!) && Array.isArray(p.about?.heroes) && hex.test(p.apart!)
        && (p.missing ?? []).every(m => hex.test(m.id) && typeof m.label === 'string'));
    if (fine) return (game === undefined ? typeof p.game === 'string' : p.game === game) ? p : 'foreign';
  } catch { /* Not a description. */ }
}

/** A copy of a newer build, as far as its description still tells: such a build may name things otherwise. */
type Newer = { game?: string; at?: number };
function newerOf(data: Uint8Array): Newer {
  const { game, at, time } = JSON.parse(Buffer.from(data).toString()) as Record<string, unknown>;
  const moment = typeof at === 'number' ? at : typeof time === 'string' ? Date.parse(time) : NaN;
  return { ...typeof game === 'string' && { game }, ...!Number.isNaN(moment) && { at: moment } };
}

function itemOf(point: Point, id: string, size: number): Item {
  const at = point.at ?? Date.parse(point.time);
  return {
    point, id, size, row: point.version, kind: point.kind ?? 'auto', at, day: point.day ?? dayOf(at), hash: point.snapshotHash, blobs: point.blobs,
    bytes: point.blobs.reduce((sum, b) => sum + b.bytes, size),
    ...point.name !== undefined && { name: point.name }, ...point.about && { about: point.about },
    ...point.apart !== undefined && { apart: point.apart }, ...point.played !== undefined && { played: point.played }, ...point.log !== undefined && { log: point.log },
    ...point.missing?.length && { missing: point.missing.map(m => m.label) },
  };
}
/** After --recover the numbers of an evening that was given up may be higher. */
const byMoment = (a: Item, b: Item) => b.at - a.at || b.row - a.row;
const byTime = (a: Item, b: Item) => b.point.time.localeCompare(a.point.time) || b.row - a.row;
const byRow = (a: Item, b: Item) => b.row - a.row || b.at - a.at || byTime(a, b);
/** The same save, before and after its maps were written. */
const saveOf = ({ row, hash, apart, kind, name, at }: Item) => JSON.stringify([row, hash, apart, kind, name, at]);

/** tidy: put aside what is not a description. Someone else may only be looking, and the folder may be read-only. */
function scan(folder: string, game?: string, tidy = false) {
  const points: Item[] = [], sizes = new Map<string, number>();
  let bytes = 0, foreign = false, note: string | undefined;
  /** Descriptions, by number: spoilt, and those the system has not let us read just now. */
  const broken: string[] = [], stuck: { id: string; error: unknown }[] = [], newer: Newer[] = [];
  for (const name of entries(folder)) {
    if (!pointName.test(name) && !blobName.test(name)) continue;
    const path = join(folder, name), size = lstatSync(path, { throwIfNoEntry: false })?.size;
    // Gone since the folder was read: a copy is being tidied up right now.
    if (size === undefined) continue;
    bytes += size;
    if (blobName.test(name)) { sizes.set(name.slice(0, 64), size); continue; }
    let point: ReturnType<typeof parse>;
    if (size <= maxDescription) {
      let data: Uint8Array;
      try { data = readFileSync(path); } catch (error) {
        if (!existsSync(path)) continue;
        stuck.push({ id: name.slice(0, 64), error });
        // What it refers to is not known, so nothing here may be deleted.
        foreign = true;
        note = brokenNote;
        continue;
      }
      point = parse(data, name, game);
      if (point === 'newer') newer.push(newerOf(data));
    }
    if (point === 'foreign' || point === 'newer') { foreign = true; continue; }
    if (point) { points.push(itemOf(point, name.slice(0, 64), size)); continue; }
    note = brokenNote;
    broken.push(name.slice(0, 64));
    if (!tidy) continue;
    try { renameSync(path, path + '.broken'); bytes -= size; } catch { /* It stays, and is passed over again. */ }
  }
  // Interrupted between the two descriptions of one copy: the one with maps counts.
  const full = new Set(points.filter(p => !p.missing).map(saveOf));
  const spare = points.filter(p => p.missing && full.has(saveOf(p)));
  return { points: points.filter(p => !spare.includes(p)), spare, sizes, bytes, foreign, note, broken, stuck, newer };
}
/** What in the folder is later than this copy, or may be. */
function passedOver({ points, broken, stuck, newer }: ReturnType<typeof scan>, item: Item): Passed[] | undefined {
  const { game } = item.point, passed: Passed[] = [];
  if (points.some(p => p.point.game === game && byMoment(p, item) < 0)) passed.push('last');
  else if (broken.length || stuck.length) passed.push('some');
  if (newer.some(n => (n.game ?? game) === game && (n.at ?? Infinity) > item.at)) passed.push('newer');
  return passed.length ? passed : undefined;
}

export type PointInfo = { id: string; version: number; time: string; bytes: number };
export function pointList(folder: string, game: string) {
  try {
    const { points, sizes, bytes, note } = scan(folder, game);
    points.sort(byTime);
    return {
      bytes, latestHash: points[0]?.hash,
      warning: points.some(p => p.blobs.some(b => sizes.get(b.hash) !== b.bytes)) ? damaged : note,
      // Told after a restart too: the GM must not take the last copy for a full one.
      short: points[0]?.missing ? mapsNote : undefined,
      points: points.map(({ id, row, bytes: own, point }): PointInfo => ({ id, version: row, time: point.time, bytes: own! })),
    };
  } catch {
    return { bytes: 0, points: [], latestHash: undefined, warning: copyError, short: undefined };
  }
}

function list(folder: string, game: string, out: JobResult, tidy: boolean) {
  const { points, bytes, note, stuck } = scan(folder, game, tidy);
  out.stored = points.sort(byRow).map(({ point: _, ...item }) => item);
  out.bytes = bytes;
  if (note) out.note ??= note;
  return stuck;
}

function blob(folder: string, ref: BlobRef) {
  check(hex.test(ref.hash) && ref.bytes <= maxPart);
  const path = blobFile(folder, ref.hash);
  const stat = lstatSync(path, { throwIfNoEntry: false });
  check(stat?.isFile() && stat.size === ref.bytes);
  const bytes = readFileSync(path);
  check(sha(bytes) === ref.hash);
  return bytes;
}
function sound(folder: string, ref: BlobRef) {
  try { blob(folder, ref); return true; } catch { return false; }
}

function freeIn(folder: string) {
  const space = statfsSync(folder, { bigint: true });
  return Number(space.bavail * space.bsize) - reserve;
}
/** What all copies together may take: the disk also has to hold the game. */
function roomIn(folder: string) {
  const used = entries(folder).filter(name => pointName.test(name) || blobName.test(name))
    .reduce((sum, name) => sum + (lstatSync(join(folder, name), { throwIfNoEntry: false })?.size ?? 0), 0);
  return used + freeIn(folder);
}
function checkFreeSpace(folder: string, bytes: number) {
  if (freeIn(folder) < bytes) throw new Told(freeSpaceError);
}

// The only public commit is renaming the checked description on the same
// filesystem. A killed writer can leave ownerless parts, never a torn copy.
function write(folder: string, file: string, data: Uint8Array) {
  checkFreeSpace(folder, data.length);
  const stage = join(folder, '.vtt-' + randomUUID() + '.partial');
  writeFileSync(stage, data, { flag: 'wx', flush: true });
  check(sha(readFileSync(stage)) === sha(data));
  renameSync(stage, file);
}

// Remove only files in our private namespace. Never follow links or guess
// that an unrelated file (e.g. a manually exported ZIP) belongs to rotation.
function sweep(folder: string, points: readonly Item[]) {
  const live = new Set(points.flatMap(p => p.blobs.map(b => b.hash)));
  for (const name of entries(folder)) {
    if (scratchName.test(name) || (blobName.test(name) && !live.has(name.slice(0, 64)))) unlinkSync(join(folder, name));
  }
}
function unlinkPoint(folder: string, id: string) {
  rmSync(pointFile(folder, id), { force: true });
}

/** What the next copy takes over from the last one, so neither maps nor the old part of the log are read again. */
type Known = {
  /** Parts that are in the folder → their size. */
  parts: Map<string, number>;
  maps: Map<string, MapRecord>;
  chunks: Record<string, Chunk[]>;
  played: number;
};
type MapPart = { id: string; label: string; refs: BlobRef[] };
/** point has no maps yet: whether they fit is decided later. loads: every part it may have to write. marked: `at` is the time of
 * a mark, and not of the row. torn: a picture or a map in the database is not what its number says. */
type Plan = { point: Point; maps: MapPart[]; loads: Map<string, () => Uint8Array>; marked: boolean; torn: boolean };

const pack = (value: unknown) => gzipSync(JSON.stringify(value));
const unzip = (data: Uint8Array) => gunzipSync(data, { maxOutputLength: maxPart });
function unpack<T>(data: Uint8Array): T {
  return JSON.parse(unzip(data).toString()) as T;
}

/** The rows of a table that only grows, up to the number `top`. */
function cut(db: DatabaseSync, table: string, top: number, known: Known, save: (data: Uint8Array) => string): Chunk[] {
  const { first, last } = db.prepare(`SELECT min(rowid) AS first, max(rowid) AS last FROM ${table}`).get()!;
  if (first === null) return [];
  const chunks: Chunk[] = [], end = Math.min(top, Number(last));
  const one = db.prepare(`SELECT * FROM ${table} WHERE rowid=?`);
  const some = db.prepare(`SELECT * FROM ${table} WHERE rowid>? AND rowid<=? ORDER BY rowid`);
  const next = db.prepare(`SELECT min(rowid) AS n FROM ${table} WHERE rowid>?`);
  for (let from = Math.floor((Number(first) - 1) / chunkRows) * chunkRows; from < end; from += chunkRows) {
    const full = end >= from + chunkRows, closing = full && one.get(from + chunkRows);
    const print = closing ? sha(JSON.stringify(closing)) : undefined;
    const ready = print && known.chunks[table]?.findLast(c => c.from === from && c.full && c.end === print);
    if (ready && known.parts.has(ready.hash)) { chunks.push(ready); continue; }
    const rows = some.all(from, Math.min(end, from + chunkRows));
    if (!rows.length) {
      // After a repair the numbers may go on from millions ahead.
      const n = Number(next.get(from)!.n ?? Infinity);
      if (n > end) break;
      from = Math.floor((n - 1) / chunkRows) * chunkRows - chunkRows;
      continue;
    }
    const refs = [...new Set(rows.flatMap(row => String(row.changes ?? '').match(words) ?? []))]
      .filter(id => numberOf(db, 'images', id) !== undefined || numberOf(db, 'map_sources', id) !== undefined);
    const made = { from, hash: save(pack(rows)), full, refs, ...print && { end: print } };
    chunks.push(made);
    if (full) (known.chunks[table] ??= []).push(made);
  }
  return chunks;
}
/** The place of a picture or a map in its table, without touching what is inside. */
function numberOf(db: DatabaseSync, table: 'images' | 'map_sources', id: string) {
  const row = db.prepare(`SELECT rowid AS n FROM ${table} WHERE ${table === 'images' ? 'hash' : 'id'}=?`).get(id);
  return row && Number(row.n);
}

function imageOf(db: DatabaseSync, id: string) {
  const data = db.prepare('SELECT data FROM images WHERE hash=?').get(id)?.data;
  return typeof data === 'string' && sha(data) === id ? Buffer.from(data) : undefined;
}
function mapOf(db: DatabaseSync, id: string): { record: MapRecord; refs: BlobRef[] } | undefined {
  const tile = db.prepare('SELECT width, height, uvtt, preview, source FROM map_sources WHERE id=?').get(id);
  if (!(tile?.source instanceof Uint8Array) || !(tile.preview instanceof Uint8Array)) return;
  const { source, preview } = tile, refs = [source, preview].map(data => ({ hash: sha(data), bytes: data.length }));
  // UVTT IDs also cover geometry, sometimes the original export.
  if (tile.uvtt === null && refs[0]!.hash !== id) return;
  return { refs, record: { id, width: Number(tile.width), height: Number(tile.height), uvtt: tile.uvtt as string | null,
    source: refs[0]!.hash, preview: refs[1]!.hash } };
}
const mapPart = (db: DatabaseSync, id: string, part: 'source' | 'preview') =>
  db.prepare(`SELECT ${part} AS data FROM map_sources WHERE id=?`).get(id)?.data as Uint8Array;

/** What a copy of the row holds. Nothing is written here. */
function prepare(db: DatabaseSync, game: string, want: Work<'copy'>['rows'][number], known: Known): Plan | undefined {
  const row = want.row === undefined ? db.prepare('SELECT * FROM journal ORDER BY id DESC LIMIT 1').get()
    : db.prepare('SELECT * FROM journal WHERE id=?').get(want.row);
  if (!row) return;
  const format = versionOf(db), version = Number(row.id), snapshot = String(row.snapshot);
  let campaign: Campaign;
  try { campaign = JSON.parse(snapshot) as Campaign; }
  catch { throw Object.assign(new Told(damagedBase), { errcode: 11 }); }

  // Rows of a database that has just been put together are not described.
  const step = hasTable(db, 'steps') ? db.prepare('SELECT * FROM steps WHERE id=?').get(version) : undefined;
  const earlier = hasTable(db, 'steps') ? db.prepare('SELECT played FROM steps WHERE id<? ORDER BY id DESC LIMIT 1').get(version) : undefined;
  const log = Number(step ? step.log : hasTable(db, 'log') ? db.prepare('SELECT max(id) AS n FROM log').get()!.n : 0);
  const about = step?.about ? JSON.parse(String(step.about)) as SaveAbout : aboutOf(campaign);
  const mark = hasTable(db, 'marks')
    ? db.prepare('SELECT at FROM marks WHERE row=? AND kind=? AND name IS ? ORDER BY id DESC LIMIT 1').get(version, want.kind, want.name ?? null) : undefined;
  const at = Number(mark?.at ?? step?.at ?? row.at ?? Date.now());

  const loads: Plan['loads'] = new Map(), refs = new Map<string, BlobRef>();
  const add = (hash: string, bytes: number, load: () => Uint8Array) => {
    refs.set(hash, { hash, bytes });
    loads.set(hash, load);
    return hash;
  };
  const save = (data: Uint8Array) => add(sha(data), data.length, () => data);

  const chunks: Record<string, Chunk[]> = {}, apart: Record<string, string> = {};
  for (const table of chunked()) if (hasTable(db, table)) chunks[table] = cut(db, table, table === 'log' ? log : Infinity, known, save);
  // A part taken over from the last copy has nothing to load.
  for (const { hash } of Object.values(chunks).flat()) if (!refs.has(hash)) refs.set(hash, { hash, bytes: known.parts.get(hash)! });
  for (const table of whole()) {
    if (!hasTable(db, table)) continue;
    const rows = db.prepare('SELECT * FROM ' + table).all();
    for (const item of rows) for (const key of pictures[table] ?? []) if (item[key]) item[key] = save(Buffer.from(String(item[key])));
    apart[table] = save(pack(rows));
  }

  // Every word that names a picture or a map, whatever field it is in: a list of fields would forget the next one.
  const named = [...new Set([...snapshot.match(words) ?? [], ...Object.values(chunks).flat().flatMap(c => c.refs)])];
  const inOrder = (table: 'images' | 'map_sources') => named.map(id => ({ id, n: numberOf(db, table, id) }))
    .filter((r): r is { id: string; n: number } => r.n !== undefined).sort((a, b) => a.n - b.n).map(r => r.id);
  let torn = false;
  const images = inOrder('images').filter(id => {
    const bytes = known.parts.get(id) ?? imageOf(db, id)?.length;
    // A spoilt picture must not end the copies: the game goes on without it too.
    if (!bytes) { torn = true; return false; }
    add(id, bytes, () => imageOf(db, id)!);
    return true;
  });
  const maps: MapRecord[] = [], parts = new Map<string, BlobRef[]>();
  for (const id of inOrder('map_sources')) {
    let record = known.maps.get(id), own: BlobRef[] | undefined;
    if (record) {
      const { source, preview } = record, sizes = [source, preview].map(hash => known.parts.get(hash));
      if (sizes.every(size => size !== undefined)) own = [{ hash: source, bytes: sizes[0]! }, { hash: preview, bytes: sizes[1]! }];
      else {
        // length() of a BLOB reads the header of the row, not the map.
        const tile = db.prepare('SELECT length(source) AS a, length(preview) AS b FROM map_sources WHERE id=?').get(id)!;
        own = [{ hash: source, bytes: Number(tile.a) }, { hash: preview, bytes: Number(tile.b) }];
      }
    } else {
      const tile = mapOf(db, id);
      if (!tile) { torn = true; continue; }
      ({ record, refs: own } = tile);
      known.maps.set(id, record);
    }
    maps.push(record);
    parts.set(id, own);
    loads.set(record.source, () => mapPart(db, id, 'source'));
    loads.set(record.preview, () => mapPart(db, id, 'preview'));
  }
  const labels = new Map([...assetsOf(campaign)].filter(a => a.kind === 'map').map(a => [a.id, a.label]));
  const shown = campaign.scenes?.find(s => s.id === campaign.activeId)?.asset;
  const order = [...new Set([shown, ...labels.keys(), ...parts.keys()])].filter((id): id is string => !!id && parts.has(id));

  const state: State = { action: String(row.action), snapshot, at: row.at as number | null, maps, images, chunks, apart };
  const first = save(pack(state));
  return {
    loads, marked: !!mark, torn, maps: order.map(id => ({ id, label: labels.get(id) ?? 'Карта из журнала', refs: parts.get(id)! })),
    point: {
      layout: 2, format, time: new Date().toISOString(), game, version, snapshotHash: sha(snapshot),
      blobs: [refs.get(first)!, ...[...refs.values()].filter(b => b.hash !== first)],
      kind: want.kind, name: want.name, at, day: dayOf(at), about, played: Number(step?.played ?? earlier?.played ?? known.played), log,
      apart: sha(JSON.stringify(apart)),
    },
  };
}

function describe(point: Point, maps: readonly MapPart[], left: ReadonlySet<string>) {
  const blobs = new Map([...point.blobs, ...maps.filter(m => !left.has(m.id)).flatMap(m => m.refs)].map(b => [b.hash, b]));
  const next: Point = { ...point, blobs: [...blobs.values()], missing: maps.filter(m => left.has(m.id)).map(({ id, label }) => ({ id, label })) };
  if (!next.missing!.length) delete next.missing;
  const data = Buffer.from(JSON.stringify(next));
  return { data, item: itemOf(next, sha(data), data.length) };
}

const weigh = (items: readonly Item[]) => {
  const parts = new Map(items.flatMap(r => r.blobs.map(b => [b.hash, b.bytes])));
  return [...parts.values()].reduce((sum, bytes) => sum + bytes, items.reduce((sum, r) => sum + r.size, 0));
};

function copy(job: Work<'copy'>, out: JobResult) {
  const { folder, game, limit = defaultLimit } = job;
  mkdirSync(folder, { recursive: true });
  const found = scan(folder, game, true), tidy = !found.foreign;
  let points = found.points;
  if (found.note) out.note = found.note;
  const known: Known = { parts: new Map(), maps: new Map(), chunks: {}, played: 0 };
  for (const { blobs } of points) for (const b of blobs) if (found.sizes.get(b.hash) === b.bytes) known.parts.set(b.hash, b.bytes);
  const spoilt = new Map<string, number>();
  if (job.full) for (const [hash, bytes] of [...known.parts]) if (!sound(folder, { hash, bytes })) {
    known.parts.delete(hash);
    spoilt.set(hash, bytes);
  }
  const drop = (gone: readonly Item[]) => {
    for (const item of gone) {
      unlinkPoint(folder, item.id);
      points = points.filter(p => p !== item);
    }
  };
  /** Writes a part unless it is there. A file nobody refers to may be left by an interrupted copy, so it is read first. */
  function put(ref: BlobRef, load?: () => Uint8Array) {
    if (known.parts.has(ref.hash)) return;
    if (spoilt.has(ref.hash) || !sound(folder, ref)) {
      const data = load?.();
      check(data && data.length === ref.bytes && sha(data) === ref.hash);
      write(folder, blobFile(folder, ref.hash), data);
      spoilt.delete(ref.hash);
    }
    known.parts.set(ref.hash, ref.bytes);
  }

  if (tidy) {
    for (const { id } of found.spare) unlinkPoint(folder, id);
    sweep(folder, points);
  }
  const db = new DatabaseSync(job.file, { readOnly: true, timeout: 5000 });
  try {
    // This transaction pins one WAL snapshot. The game can continue writing
    // while this worker reads the log and referenced assets.
    db.exec('BEGIN');
    // The state of the last copy knows the maps and the full chunks. A spoilt one is passed over.
    for (const { point, played = 0 } of [...points].sort(byTime)) {
      const [first] = point.blobs;
      if (!known.parts.has(first!.hash)) continue;
      try {
        const state = unpack<State>(blob(folder, first!));
        for (const map of state.maps) known.maps.set(map.id, map);
        known.chunks = state.chunks ?? {};
        known.played = played;
        break;
      } catch { known.parts.delete(first!.hash); spoilt.set(first!.hash, first!.bytes); }
    }
    for (const [hash, bytes] of [...spoilt]) {
      const map = [...known.maps.values()].find(m => m.source === hash || m.preview === hash);
      const data = map ? mapPart(db, map.id, map.source === hash ? 'source' : 'preview') : imageOf(db, hash);
      // Space may be short. The part stays as it is, and the copy that needs it tells about it.
      if (data && data.length === bytes && sha(data) === hash) try { put({ hash, bytes }, () => data); } catch { /* See above. */ }
    }
    const made: (string | null)[] = [];
    for (const want of job.rows) {
      const plan = prepare(db, game, want, known);
      if (!plan) { out.note = rowNote; made.push(null); continue; }
      if (plan.torn) out.note = pictureNote;
      const id = keepRow(plan, want.kind);
      made.push(id ?? null);
      if (id) out.made = made;
    }
    // A map that has found its place in a new copy is there for the earlier ones too.
    for (const old of points.filter(p => p.missing)) {
      const maps = old.point.missing!.map(({ id, label }): MapPart | undefined => {
        const map = known.maps.get(id), sizes = map && [map.source, map.preview].map(hash => ({ hash, bytes: known.parts.get(hash)! }));
        return sizes?.every(b => b.bytes) ? { id, label, refs: sizes } : undefined;
      });
      // It can wait for the next time.
      if (maps.every(m => m !== undefined)) try { publish(describe(old.point, maps, new Set()), old); } catch { break; }
    }
  } finally {
    db.close();
    // Parts of what is not published any more. A failure above never frees the parts of a live copy.
    if (tidy) sweep(folder, points);
  }
  if (points.some(p => p.blobs.some(b => spoilt.has(b.hash)))) out.note ??= partsNote;

  /** First the new description, then the old one goes. */
  function publish({ data, item }: ReturnType<typeof describe>, former?: Item) {
    if (item.id === former?.id) return former;
    write(folder, pointFile(folder, item.id), data);
    points = [...points, item];
    if (former) drop([former]);
    return item;
  }
  /** Returns the number of the copy, or nothing if the rules or the room have no place for it. */
  function keepRow({ point, maps, loads, marked }: Plan, kind: SaveKind) {
    // A part nobody can write anew makes the copy useless, so it does not count as made.
    const same = points.filter(p => p.row === point.version && p.hash === point.snapshotHash && p.apart === point.apart
      && p.blobs.every(b => known.parts.has(b.hash) || loads.has(b.hash)));
    // An own one is written every time. The very same mark comes twice if the program was killed before it was crossed out.
    const ready = kind === 'own' ? marked ? same.find(p => p.kind === kind && p.at === point.at && p.name === point.name) : undefined
      : same.find(p => p.kind === kind) ?? (kind === 'auto' ? same.find(p => !p.missing) ?? same[0] : undefined);
    // Without a mark the copy has the time of the row, and the row may have had one already. What is written now is the later one.
    const latest = Math.max(...points.filter(p => p.row === point.version).map(p => p.at));
    if (!marked && point.at! <= latest) {
      point.at = Math.max(Date.now(), latest + 1);
      point.day = dayOf(point.at);
    }
    let now = ready;
    const lost = new Set(now?.point.missing?.map(m => m.id));
    let left = new Set(maps.filter(m => now ? lost.has(m.id) : !m.refs.every(b => known.parts.has(b.hash))).map(m => m.id));
    const others = now ? points.filter(p => p !== now) : points, base = now?.point ?? point;
    const fresh = (item: Item) => item.blobs.reduce((sum, b) => sum + (known.parts.has(b.hash) ? 0 : b.bytes), 0);
    // Nothing new to write: a disk filled by somebody else is no reason to give up the former copies.
    const disk = fresh(describe(base, maps, new Set()).item) ? roomIn(folder) : Infinity, most = Math.min(limit, disk);
    function fits(without: ReadonlySet<string>) {
      const { item } = describe(base, maps, without), all = [...others, item];
      const ids = tidy ? fit(all, most) : new Set(all.map(p => p.id)), stay = all.filter(p => ids.has(p.id));
      return { stay, item, held: ids.has(item.id), used: weigh(stay) };
    }
    const bare = fits(left);
    if (!now && !bare.held) {
      if (keep([...others, bare.item]).has(bare.item.id)) out.note = roomNote;
      return;
    }
    // Too little even with everything gone that may go. Nothing has been touched yet.
    if (fresh(bare.item) && bare.used > disk) throw new Told(freeSpaceError);

    // The maps that fit, the shown scene first. One too heavy does not keep out a lighter one.
    let final = bare, wanted = left;
    for (const { id } of maps.filter(m => left.has(m.id))) {
      const without = new Set(wanted);
      without.delete(id);
      const next = fits(without);
      if (next.held && next.used <= most) { final = next; wanted = without; }
      else out.note = mapsNote;
    }
    const writes = fresh(final.item) > 0;
    if (tidy && fresh(final.item) + final.item.size > freeIn(folder)) {
      drop(others.filter(p => !final.stay.includes(p)));
      const live = [...points, final.item], parts = new Set(live.flatMap(p => p.blobs.map(b => b.hash)));
      sweep(folder, live);
      for (const hash of [...known.parts.keys()]) if (!parts.has(hash)) known.parts.delete(hash);
    }
    for (const b of base.blobs) put(b, loads.get(b.hash));
    if (!now) now = publish(describe(base, maps, left));
    for (const { id, refs } of maps.filter(m => left.has(m.id) && !wanted.has(m.id))) {
      try { for (const ref of refs) put(ref, loads.get(ref.hash)); }
      catch { out.note = mapsNote; continue; }
      left = new Set([...left].filter(other => other !== id));
    }
    const { id } = publish(describe(base, maps, left), now);
    if (tidy) {
      const stay = fit(points, writes ? most : limit);
      drop(points.filter(p => !stay.has(p.id)));
    }
    if (weigh(points) > limit) out.note ??= limitNote;
    return id;
  }
}

/** size: what the database out of it will take, about. */
type Opened = { point: Point; state: State; size: number; rows: Record<string, Row[]>; get: (hash: string) => Buffer; has: (asset: Pick<Asset, 'id' | 'kind'>) => boolean };
/** Everything a copy holds. Rows of the library still name their pictures by number. */
function open(folder: string, game: string, id: string): Opened {
  check(hex.test(id));
  const file = pointFile(folder, id), stat = lstatSync(file, { throwIfNoEntry: false });
  check(stat?.isFile() && stat.size <= maxDescription);
  const point = parse(readFileSync(file), id + '.point', game);
  check(typeof point === 'object');
  const refs = new Map(point.blobs.map(b => [b.hash, b]));
  const get = (hash: string) => {
    const ref = refs.get(hash);
    check(ref);
    return blob(folder, ref);
  };
  let size = point.blobs.reduce((sum, b) => sum + b.bytes, 0);
  const take = <T>(hash: string) => {
    const data = unzip(get(hash));
    size += data.length;
    return JSON.parse(data.toString()) as T;
  };
  const state = take<State>(point.blobs[0]!.hash);
  check(sha(state.snapshot) === point.snapshotHash);
  const { chunks, apart, receipts = [], library = [], relief = [] } = state;
  const rows: Record<string, Row[]> = chunks ? Object.fromEntries(Object.entries(chunks)
    .map(([table, parts]) => [table, parts.flatMap(c => take<Row[]>(c.hash))]))
    : state.rows ?? { receipts, gm_library: library, gm_relief: relief };
  for (const [table, hash] of Object.entries(apart ?? {})) rows[table] = take<Row[]>(hash);
  state.maps = state.maps.filter(m => refs.has(m.source) && refs.has(m.preview));
  const images = new Set(state.images), maps = new Set(state.maps.map(m => m.id));
  return { point, state, size, rows, get, has: ({ id: asset, kind }) => (kind === 'map' ? maps : images).has(asset) };
}

function savedState({ point, rows }: Opened, campaign: Campaign, missing: Lost[]): SavedState {
  const log = (rows.log ?? []).map(({ id, event, changes }) => ({ id: Number(id), event: String(event), changes: String(changes) }));
  return { snapshot: JSON.stringify(campaign), log: point.log ?? log.at(-1)?.id ?? 0, entries: log, missing };
}

/** The rows of a table, each with its own pictures and not their numbers. */
function withPictures(table: string, { rows, get }: Pick<Opened, 'rows' | 'get'>): Row[] {
  return (rows[table] ?? []).map(row => {
    const own = { ...row };
    for (const key of pictures[table] ?? []) if (own[key]) own[key] = get(String(own[key])).toString();
    return own;
  });
}
function libraryRows({ folder, game, id }: Work<'rows'>) {
  const saved = open(folder, game, id);
  return Object.fromEntries(tablesOf('library').filter(table => saved.rows[table]).map(table => [table, withPictures(table, saved)]));
}

function read({ folder, game, id }: Work<'read'>): SavedState {
  const saved = open(folder, game, id);
  for (const ref of saved.point.blobs) blob(folder, ref);
  const campaign = JSON.parse(saved.state.snapshot) as Campaign;
  return savedState(saved, campaign, lostAssets(campaign, saved.has));
}

function assets({ folder, game, id, file }: Work<'assets'>) {
  const { state, get } = open(folder, game, id);
  // SQLite would make a new file.
  if (!existsSync(file)) throw Error('No database');
  const db = new DatabaseSync(file, { timeout: 5000 });
  try {
    // One row at a time: the game writes to the same file.
    const image = db.prepare('INSERT OR IGNORE INTO images (hash, data) VALUES (?, ?)');
    for (const hash of state.images) if (numberOf(db, 'images', hash) === undefined) image.run(hash, get(hash).toString());
    const map = db.prepare('INSERT OR IGNORE INTO map_sources (id, width, height, uvtt, preview, source) VALUES (?, ?, ?, ?, ?, ?)');
    for (const m of state.maps) {
      if (numberOf(db, 'map_sources', m.id) === undefined) map.run(m.id, m.width, m.height, m.uvtt, get(m.preview), get(m.source));
    }
  } finally { db.close(); }
}

/** A database out of a copy. saved: absent for an empty one. catalogue: the first file also has the list of campaigns and the library. */
function fill(file: string, { journal, saved, catalogue }: {
  journal: { id?: number; action: string; snapshot: string; at: number | null };
  saved?: Opened; catalogue?: { id: string; name: string; active: number }[];
}) {
  const db = new DatabaseSync(file);
  try {
    db.exec('BEGIN');
    createTables(db, !!catalogue);
    if (catalogue) insertRows(db, 'games', catalogue);
    insertRows(db, 'journal', [journal]);
    if (saved) {
      const { state, rows, get } = saved;
      const image = db.prepare('INSERT INTO images VALUES (?, ?)');
      for (const hash of state.images) image.run(hash, get(hash).toString());
      const insert = db.prepare('INSERT INTO map_sources VALUES (?, ?, ?, ?, ?, ?)');
      for (const m of state.maps) insert.run(m.id, m.width, m.height, m.uvtt, get(m.preview), get(m.source));
      for (const table of [...chunked(), ...whole()]) {
        if (!rows[table] || tables[table]!.main && !catalogue) continue;
        insertRows(db, table, withPictures(table, saved));
      }
    }
    db.exec('COMMIT');
    // The counters of this file may have gone back. A phone that remembers the former ones sees another number and starts anew.
    db.exec('PRAGMA application_id=' + randomInt(1, 2 ** 31));
    check(db.prepare('PRAGMA integrity_check').get()?.integrity_check === 'ok');
  } finally { db.close(); }
}
/** The entry a file put together goes on from. No command has made it. */
export function serviceRow(id: number, words: Required<Pick<Draft['head'], 'title' | 'label' | 'locked' | 'back'>>) {
  const head: Omit<Draft['head'], 'cause'> & { cause: 'return' } = {
    id: randomUUID(), at: Date.now(), kind: 'scene', cause: 'return', by: 'gm', touched: [], ...words };
  return { id, event: JSON.stringify(head), changes: '[]' };
}
function build(job: Work<'build'>, out: JobResult) {
  const { folder, game, target, name, floor } = job, saved = open(folder, game, job.id);
  const { point, state, rows } = saved, all = job.keep === 'all';
  if (['', '-wal', '-shm', '-journal'].some(suffix => existsSync(target + suffix))) throw new Told(occupied);
  checkFreeSpace(dirname(target), saved.size);
  const campaign = JSON.parse(state.snapshot) as Campaign;
  const boards = campaign.scenes.map(({ name, map, asset }) => ({ name, ids: [map, asset] })), missing = dropAssets(campaign, saved.has);
  const result = savedState(saved, campaign, missing);
  if (name !== undefined) campaign.name = name;
  if (job.curtain) campaign.curtain = true;
  if (job.keep === 'none') campaign.owners = {};
  if (!all) delete rows.receipts;
  if (floor) {
    const at = point.at ?? Date.parse(point.time);
    const clock = new Date(at).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
    rows.log = [...rows.log ?? [], serviceRow(Math.max(floor.log, result.log) + 1, { title: 'Продолжено с копии · ' + clock,
      label: 'возврат к копии', locked: 'Другой момент игры откройте в сохранениях.', back: result.log })];
  }
  const stage = target + '.partial';
  const clear = () => ['', '-journal', '-wal', '-shm'].forEach(suffix => rmSync(stage + suffix, { force: true }));
  clear();
  try {
    fill(stage, {
      saved,
      journal: { action: state.action, snapshot: JSON.stringify(campaign), ...floor
        ? { id: Math.max(floor.journal, point.version) + 1, at: Date.now() } : { id: point.version, at: state.at ?? null } },
      // Repaired, the first campaign is again the file with the list and the library. A separate one never is.
      ...all && game === 'home' && { catalogue: [{ id: game, name: campaign.name ?? 'Первая кампания', active: 1 }] },
    });
    renameSync(stage, target);
  } catch (error) { clear(); throw error; }
  out.state = { ...result, snapshot: JSON.stringify(campaign) };
  const lost = new Set(missing.map(m => m.id)), bare = boards.filter(({ ids }) => ids.some(id => id && lost.has(id))), theirs = new Set(bare.flatMap(b => b.ids));
  out.built = { at: point.at ?? Date.parse(point.time), maps: [...new Set(bare.map(b => b.name))],
    pictures: [...new Set(missing.filter(m => !theirs.has(m.id)).map(m => m.label))] };
}
/** What the copy holds is to blame, and not the place where the campaign is put together. */
const unreadable = (error: unknown) => error instanceof Told ? error.message === damaged : [undefined, 'EIO'].includes((error as NodeJS.ErrnoException).code);
function buildEarlier(job: Work<'build'>, out: JobResult) {
  const seen = scan(job.folder, job.game), all = seen.points.sort(byMoment), from = all.findIndex(p => p.id === job.id);
  check(from >= 0);
  for (const item of all.slice(from)) try {
    build({ ...job, id: item.id }, out);
    out.built!.passed = passedOver(seen, item);
    return;
  } catch (error) { if (!unreadable(error)) throw error; }
  throw new Told(damaged);
}

/** The last whole copy of the library: they lie beside those of the campaigns. */
function lastLibrary(beside: string): Opened | undefined {
  const folder = join(beside, libraryGame);
  try {
    for (const { id } of scan(folder, libraryGame).points.sort(byRow)) try {
      const last = open(folder, libraryGame, id);
      for (const ref of last.point.blobs) blob(folder, ref);
      return last;
    } catch { /* Spoilt: the one before it. */ }
  } catch { /* The copy of the campaign has a library too. */ }
}
/** The first campaign rebuilt gets the library as it was last, not as it was at that moment. */
function withLibrary(saved: Opened, beside: string): Opened {
  const last = lastLibrary(beside);
  if (!last) return saved;
  const own = new Set(last.point.blobs.map(b => b.hash));
  const rows = Object.fromEntries(tablesOf('library').filter(name => name !== 'games').map(name => [name, last.rows[name] ?? []]));
  return { ...saved, rows: { ...saved.rows, ...rows }, size: saved.size + last.size, get: hash => own.has(hash) ? last.get(hash) : saved.get(hash) };
}
const libraryKeys = { gm_library: 'id', gm_relief: 'asset' };
/** What the GM has already stays as it is. */
function borrow({ folder, game, id, file }: Work<'borrow'>) {
  const { rows, get } = lastLibrary(dirname(folder)) ?? open(folder, game, id);
  // SQLite would make a new file.
  if (!existsSync(file)) throw Error('No database');
  const db = new DatabaseSync(file, { timeout: 5000 });
  try {
    // One row at a time: the game writes to the same file.
    for (const [table, key] of Object.entries(libraryKeys)) {
      const known = db.prepare(`SELECT 1 FROM ${table} WHERE ${key}=?`);
      for (const row of rows[table] ?? []) {
        if (!known.get(row[key]!)) insertRows(db, table, withPictures(table, { rows: { [table]: [row] }, get }));
      }
    }
  } finally { db.close(); }
}

function restore(job: Work<'restore'>) {
  const { game, folder, id } = job, base = dirname(folder), home = game === 'home', found = open(folder, game, id);
  const saved = home ? withLibrary(found, base) : found, { point, state } = saved;
  checkFreeSpace(base, saved.size);
  const campaign = JSON.parse(state.snapshot) as Campaign, missing = dropAssets(campaign, saved.has);
  const name = campaign.name ?? 'Первая кампания';
  // An empty companion is new.
  const own = { saved, journal: { id: point.version, action: state.action, at: state.at ?? null,
    snapshot: missing.length ? JSON.stringify(campaign) : state.snapshot } };
  const stage = mkdtempSync(join(base, '.restore-'));
  const owned = lstatSync(stage, { bigint: true });
  const dest = join(base, 'Восстановлено-' + point.time.replaceAll(':', '-') + '-' + stage.slice(-6));
  const primary = join(stage, 'rehearsal.sqlite');
  try {
    if (home) fill(primary, { ...own, catalogue: [{ id: game, name, active: 1 }] });
    else {
      fill(primary, { journal: { action: 'start', snapshot: job.empty, at: Date.now() },
        catalogue: [{ id: game, name, active: 1 }, { id: 'home', name: 'Пустая кампания', active: 0 }] });
      fill(primary + '.' + game + '.sqlite', own);
    }
    renameSync(stage, dest);
    return { restored: dest, ...missing.length && { note: `В копии не хватает: ${missing.map(m => m.label).join(', ')}. Загрузите это заново.` } };
  } catch (error) {
    const current = lstatSync(stage, { bigint: true, throwIfNoEntry: false });
    if (current?.isDirectory() && current.dev === owned.dev && current.ino === owned.ino && dirname(stage) === base) {
      rmSync(stage, { force: true, recursive: true });
    }
    throw error;
  }
}

function remove({ folder, game, id }: Work<'delete'>) {
  check(hex.test(id));
  unlinkPoint(folder, id);
  const { points, foreign } = scan(folder, game);
  if (!foreign) sweep(folder, points);
}

/** The first folder could not be read. The other one is not to blame. */
class Unread extends Error {}
function reading<T>(read: () => T): T {
  try { return read(); } catch (cause) { throw new Unread('', { cause }); }
}
/** The system has not let us read, and next time it may. What we have refused ourselves stays spoilt. */
const passing = (error: unknown): error is Unread => error instanceof Unread && !!error.cause && !(error.cause instanceof Told);
const isFull = (error: unknown) => error instanceof Told && error.message === freeSpaceError
  || ['ENOSPC', 'EDQUOT'].includes((error as NodeJS.ErrnoException).code ?? '');

/** The very same files: the parts, then the description, the newest copy first. Pulled out halfway, a stick holds nothing torn. */
function mirror(job: Work<'mirror'>, out: JobResult) {
  const { folder, game, to, all, id: only, without = [], limit = defaultLimit } = job, every = !!all || only !== undefined;
  // A disk that is not there is no empty folder.
  if (every) lstatSync(folder);
  // And never the whole path: the disk may have gone just now.
  for (const path of [dirname(to), to]) if (!existsSync(path)) mkdirSync(path);
  const source = reading(() => scan(folder, game)), target = scan(to, game, true), tidy = !target.foreign, banned = new Set(without);
  let points = target.points;
  /** Parts that are there and whole. */
  const good = new Set<string>();
  for (const b of points.flatMap(p => p.blobs)) if (target.sizes.get(b.hash) === b.bytes) good.add(b.hash);
  const drop = (gone: readonly Item[]) => {
    for (const { id } of gone) unlinkPoint(to, id);
    points = points.filter(p => !gone.includes(p));
  };
  const clean = (live: readonly Item[]) => {
    if (!tidy) return;
    sweep(to, live);
    const parts = new Set(live.flatMap(p => p.blobs.map(b => b.hash)));
    for (const hash of [...good]) if (!parts.has(hash)) good.delete(hash);
  };
  drop(points.filter(p => banned.has(p.id)));
  if (tidy) for (const { id } of target.spare) unlinkPoint(to, id);

  // Copies of former builds hold the keys of the phones themselves: they stay on this computer.
  const fits = (p: Item) => only !== undefined ? p.id === only : all || p.point.layout === 2;
  const fitting = source.points.filter(p => fits(p) && !banned.has(p.id));
  const whole = (p: Item) => p.blobs.every(b => source.sizes.get(b.hash) === b.bytes);
  const ours = fitting.filter(whole), lost = new Set(fitting.filter(p => !whole(p)));
  if (only !== undefined) check(ours.length);
  const choose = (main: readonly Item[], room: number) => game === libraryGame ? libraryToSecond(main, points) : toSecond(main, points, room);
  const ids = new Map([...ours, ...points].map(p => [p.id, p])), there = new Set(points.map(p => p.id));
  const wanted = every ? { copy: ours.filter(p => !there.has(p.id)).sort(byRow).map(p => p.id), drop: [] } : choose(ours, Math.min(limit, roomIn(to)));
  const plan = wanted.copy.map(id => ids.get(id)!), spare = wanted.drop.map(id => ids.get(id)!).sort(byRow).reverse();
  clean([...points, ...plan]);
  // Left by a pass that was interrupted.
  for (const b of plan.flatMap(p => p.blobs)) if (!good.has(b.hash) && target.sizes.has(b.hash) && sound(to, b)) good.add(b.hash);

  function put(ref: BlobRef) {
    if (good.has(ref.hash)) return;
    write(to, blobFile(to, ref.hash), reading(() => blob(folder, ref)));
    good.add(ref.hash);
  }
  /** A full disk: what is to go leaves before the new one comes, but the last three whole copies wait for it. */
  function makeRoom(item: Item) {
    const need = item.blobs.reduce((sum, b) => sum + (good.has(b.hash) ? 0 : b.bytes), item.size);
    const last = points.filter(p => p.blobs.every(b => good.has(b.hash))).sort(byRow).slice(0, 3);
    const may = tidy ? spare.filter(p => points.includes(p) && !last.includes(p)) : [];
    const live = new Set([...points.filter(p => !may.includes(p)), ...plan].flatMap(p => p.blobs.map(b => b.hash)));
    const parts = new Map(may.flatMap(p => p.blobs).filter(b => good.has(b.hash) && !live.has(b.hash)).map(b => [b.hash, b.bytes]));
    const gain = [...parts.values()].reduce((sum, bytes) => sum + bytes, may.reduce((sum, p) => sum + p.size, 0));
    // Too little even without all of them: then nothing is given up for it.
    checkFreeSpace(to, need - gain);
    for (const old of may) {
      if (need <= freeIn(to)) break;
      drop([old]);
      clean([...points, ...plan]);
    }
    checkFreeSpace(to, need);
  }
  const failed = new Set<Item>();
  let trouble: unknown, unread: unknown;
  /** Gone from the first folder meanwhile: then there is nothing to carry. */
  const stillThere = (item: Item) => existsSync(pointFile(folder, item.id));
  for (const item of plan) try {
    makeRoom(item);
    for (const ref of item.blobs) put(ref);
    const data = reading(() => readFileSync(pointFile(folder, item.id)));
    if (sha(data) !== item.id) throw new Unread();
    write(to, pointFile(to, item.id), data);
    points = [...points, item];
  } catch (error) {
    failed.add(item);
    // A lighter one may still fit.
    if (isFull(error)) trouble ??= error;
    else if (!(error instanceof Unread)) throw error;
    // The GM waits for this very copy.
    else if (only !== undefined) trouble = error.cause ?? new Told(damaged);
    else if (stillThere(item)) {
      if (passing(error)) unread ??= error.cause;
      else lost.add(item);
    }
  }
  if (!every && tidy) {
    // Nothing has been written: a disk filled by somebody else is no reason to give up the former copies.
    const { drop: rest } = failed.size < plan.length ? choose(ours.filter(p => !failed.has(p)), Math.min(limit, roomIn(to))) : choose([], limit);
    const leave = new Set(rest);
    drop(points.filter(p => leave.has(p.id)));
  }
  // Parts somebody has deleted there.
  for (const item of points) for (const b of item.blobs) {
    if (good.has(b.hash)) continue;
    const origin = source.points.find(p => p.id === item.id);
    if (source.sizes.get(b.hash) !== b.bytes) { if (origin) lost.add(origin); continue; }
    try { put(b); } catch (error) {
      if (!(error instanceof Unread)) trouble ??= error;
      else if (passing(error)) unread ??= error.cause;
      else if (origin) lost.add(origin);
    }
  }
  clean(points);
  // What is spoilt counts only if it was to go: an automatic copy for twenty minutes that have one already is not missed.
  const has = new Set(points.map(p => p.id)), missed = [...lost].filter(stillThere);
  const due = new Set(every ? missed.map(p => p.id) : choose(missed, Math.min(limit, roomIn(to))).copy);
  // One that is there already counts only if it is torn there: whole, it does not care what has become of the first one.
  const short = (p: Item) => has.has(p.id) ? !p.blobs.every(b => good.has(b.hash)) : due.has(p.id);
  const spoilt: NonNullable<JobResult['spoilt']> = missed.filter(short).map(({ name, at }) => ({ name, at }));
  // A description that cannot be read tells nothing about the copy, so it is missed unless it is there already.
  const wantedId = (id: string) => !has.has(id) && !banned.has(id) && (only === undefined || id === only);
  spoilt.push(...source.broken.filter(wantedId).map(() => ({})));
  unread ??= source.stuck.find(({ id }) => wantedId(id))?.error;
  if (spoilt.length) out.spoilt = spoilt;
  if (trouble) throw trouble;
  if (unread) throw new Unread('', { cause: unread });
}

/** The parts have been checked on their way here, so there is nothing to do but rename. */
function take({ folder, game, from }: Work<'take'>) {
  mkdirSync(folder, { recursive: true });
  try {
    const { points, sizes } = scan(from, game), has = (b: BlobRef) => sizes.get(b.hash) === b.bytes;
    const whole = points.filter(p => p.blobs.every(has));
    for (const ref of new Map(whole.flatMap(p => p.blobs).map(b => [b.hash, b])).values()) {
      // Windows does not replace a file that is being read. Then it is there already.
      try { renameSync(blobFile(from, ref.hash), blobFile(folder, ref.hash)); } catch (error) { if (!sound(folder, ref)) throw error; }
    }
    for (const { id } of whole) renameSync(pointFile(from, id), pointFile(folder, id));
  } finally { rmSync(from, { recursive: true, force: true }); }
}

export const libraryGame = 'library';
/** A copy like the others, only without a campaign in it. Its number is the time. */
function library({ folder, file }: Work<'library'>, out: JobResult) {
  mkdirSync(folder, { recursive: true });
  const { points, sizes, foreign } = scan(folder, libraryGame, true), refs = new Map<string, BlobRef>();
  const save = (data: Uint8Array) => {
    const hash = sha(data);
    if (!refs.has(hash) && sizes.get(hash) !== data.length) write(folder, blobFile(folder, hash), data);
    refs.set(hash, { hash, bytes: data.length });
    return hash;
  };
  const apart: Record<string, string> = {}, db = new DatabaseSync(file, { readOnly: true, timeout: 5000 });
  try {
    db.exec('BEGIN');
    for (const table of tablesOf('library')) {
      if (!hasTable(db, table)) continue;
      const rows: Row[] = [];
      // One at a time: all pictures together may be hundreds of megabytes.
      for (const row of db.prepare('SELECT * FROM ' + table).iterate()) {
        for (const key of pictures[table] ?? []) if (row[key]) row[key] = save(Buffer.from(String(row[key])));
        rows.push(row);
      }
      apart[table] = save(pack(rows));
    }
  } finally { db.close(); }
  const print = sha(JSON.stringify(apart)), last = points.sort(byRow)[0];
  let all = points;
  if (last?.point.apart !== print || sizes.get(last.blobs[0]!.hash) !== last.blobs[0]!.bytes) {
    const now = Math.max(Date.now(), (last?.row ?? 0) + 1), snapshot = '{}';
    const state: State = { action: libraryGame, snapshot, maps: [], images: [], chunks: {}, apart }, first = save(pack(state));
    const { data, item } = describe({
      layout: 2, format: schemaVersion, time: new Date(now).toISOString(), game: libraryGame, version: now, snapshotHash: sha(snapshot),
      blobs: [refs.get(first)!, ...[...refs.values()].filter(b => b.hash !== first)],
      kind: 'auto', at: now, day: dayOf(now), about: { scene: '', heroes: [] }, played: 0, log: 0, apart: print,
    }, [], new Set());
    write(folder, pointFile(folder, item.id), data);
    out.made = [item.id];
    all = [...points, item];
  }
  if (foreign) return;
  const stay = keepLibrary(all);
  for (const { id } of all) if (!stay.has(id)) unlinkPoint(folder, id);
  sweep(folder, all.filter(p => stay.has(p.id)));
}

/** So deep the copies may lie below the folder: the root of a disk, our folder, the table, the campaign. */
const deepest = 3, mostFolders = 2000, mostNamed = 3;
const ourFolder = /^(?:DndVtt|autosaves$)/i;
/** Folders that hold copies. Ours are looked through first: a whole disk may have more folders than we look at. Links are not followed. */
function foldersIn(root: string): string[] {
  const found: string[] = [], ours = [{ path: root, depth: 0 }], rest: typeof ours = [];
  for (let n = 0; n < mostFolders; n++) {
    const known = ours.length > 0, next = ours.shift() ?? rest.shift();
    if (!next) break;
    let inside;
    try { inside = readdirSync(next.path, { withFileTypes: true }); }
    catch (error) { if (next.depth) continue; throw error; }
    if (inside.some(entry => entry.isFile() && pointName.test(entry.name))) found.push(next.path);
    if (next.depth < deepest) for (const entry of inside) if (entry.isDirectory()) {
      (known && next.depth > 0 || ourFolder.test(entry.name) ? ours : rest).push({ path: join(next.path, entry.name), depth: next.depth + 1 });
    }
  }
  return found;
}
/** What the campaign of the copy is called. The copy is good as far as can be told without reading the maps. */
function nameIn(folder: string, { point, blobs }: Item, sizes: ReadonlyMap<string, number>): string | undefined {
  try {
    check(blobs.every(b => sizes.get(b.hash) === b.bytes));
    const { snapshot } = unpack<State>(blob(folder, blobs[0]!));
    check(sha(snapshot) === point.snapshotHash);
    return (JSON.parse(snapshot) as Campaign).name ?? 'Первая кампания';
  } catch { return; }
}
/** Somebody else's folder: nothing is written there, spoilt descriptions stay where they are. */
function find({ folder }: Work<'find'>, out: JobResult) {
  const found = new Map<string, FoundCampaign>();
  /** Folders with copies, though not a campaign to show from them. */
  const newer: string[] = [], spoilt: string[] = [];
  for (const path of foldersIn(folder)) {
    let seen: ReturnType<typeof scan>;
    try { seen = scan(path); } catch { spoilt.push(path); continue; }
    let some = false, lost = false;
    for (const game of new Set(seen.points.map(p => p.point.game))) {
      if (game === libraryGame) continue;
      const points = seen.points.filter(p => p.point.game === game).sort(byMoment);
      let campaign: FoundCampaign | undefined;
      for (const item of points) {
        const name = nameIn(path, item, seen.sizes);
        if (name === undefined) continue;
        const passed = passedOver(seen, item);
        campaign = { path, game, name, id: item.id, at: item.at, ...item.about && { about: item.about }, count: points.length, ...passed && { passed } };
        break;
      }
      if (!campaign) { lost = true; continue; }
      some = true;
      // The first and the second folder of one table may both lie there. The one that knows of a later copy must not be hidden by the other.
      const key = game + campaign.id, same = found.get(key);
      if (!same || (!!campaign.passed === !!same.passed ? same.count < campaign.count : campaign.passed)) found.set(key, campaign);
    }
    if (lost || !some && (seen.broken.length || seen.stuck.length)) spoilt.push(path);
    if (!some && seen.newer.length) newer.push(path);
  }
  if (!found.size) throw new Told(newer.length ? 'Копии в этой папке сделаны более новой версией программы. Запустите новую версию.'
    : spoilt.length ? 'Копии в этой папке повреждены или не читаются. Выберите другую папку.' : 'В этой папке копий не нашлось.');
  out.found = [...found.values()].sort((a, b) => b.at - a.at);
  // The library lies beside the campaigns and is not one of them.
  const places = (paths: string[]) => {
    const own = paths.filter(path => basename(path) !== libraryGame), more = own.length - mostNamed;
    return own.length ? own.slice(0, mostNamed).join(', ') + (more > 0 ? ` и ещё ${more}` : '') : undefined;
  };
  const later = places(newer), bad = places(spoilt);
  const note = [later && `Не показаны копии более новой версии программы. Чтобы открыть их, запустите новую версию: ${later}`,
    bad && `Не показаны копии, которые повреждены или не читаются: ${bad}`].filter(Boolean).join('. ');
  if (note) out.note = note;
}

const failures: Record<Job['kind'], string> = {
  list: copyError, copy: copyError, delete: deleteError, read: damaged, assets: restoreError, build: restoreError, restore: restoreError, rows: damaged,
  mirror: copyError, take: restoreError, library: copyError, borrow: copyError,
  find: 'Папка не прочиталась. Проверьте диск и доступ к ней.',
};
const refusals: Readonly<Record<string, string>> = {
  ENOSPC: 'на диске нет места', EDQUOT: 'на диске нет места', EACCES: 'нет доступа к папке', EPERM: 'нет доступа к папке', EROFS: 'диск не даёт писать',
  EEXIST: 'на месте папки лежит файл', ENOTDIR: 'на месте папки лежит файл', ENOENT: 'папка недоступна', ENXIO: 'папка недоступна', EIO: 'диск не отвечает',
};
function reasonOf(error: unknown) {
  if (error instanceof Told) return error.message === freeSpaceError ? 'на диске мало места' : undefined;
  const { code } = error as NodeJS.ErrnoException;
  return code && Object.hasOwn(refusals, code) ? refusals[code] : undefined;
}
export function runPointJob(job: Job): JobResult {
  const out: JobResult = {}, { folder, game } = job;
  const listed = ['list', 'copy', 'delete', 'mirror', 'take', 'library'].includes(job.kind);
  try {
    switch (job.kind) {
      case 'list': break;
      case 'copy': copy(job, out); break;
      case 'delete': remove(job); break;
      case 'read': out.state = read(job); break;
      case 'assets': assets(job); break;
      case 'build': if (job.earlier) buildEarlier(job, out); else build(job, out); break;
      case 'restore': Object.assign(out, restore(job)); break;
      case 'mirror': mirror(job, out); break;
      case 'take': take(job); break;
      case 'library': library(job, out); break;
      case 'rows': out.rows = libraryRows(job); break;
      case 'find': find(job, out); break;
      case 'borrow': borrow(job); break;
    }
  } catch (err) {
    // SQLITE_CORRUPT and SQLITE_NOTADB, with any extended code. Only these jobs open the working database.
    const code = (err as { errcode?: number }).errcode;
    if (['copy', 'assets', 'library', 'borrow'].includes(job.kind) && code !== undefined && [11, 26].includes(code & 255)) {
      out.damaged = true;
      out.warning = damagedBase;
    } else {
      const cause = err instanceof Unread ? err.cause : err;
      if (err instanceof Unread || job.kind === 'read' && cause instanceof Error && 'syscall' in cause) out.unread = true;
      out.warning = cause instanceof Told ? cause.message : failures[job.kind];
      out.reason = reasonOf(cause);
    }
  }
  // Also after a failure: some of the rows may have been copied.
  if (listed) try {
    const [stuck] = list(job.kind === 'mirror' ? job.to : folder, game, out, true);
    if (job.kind === 'list' && stuck) {
      out.unread = true;
      out.reason = reasonOf(stuck.error);
    }
  } catch (error) {
    if (!out.warning) {
      out.warning = copyError;
      out.reason = reasonOf(error);
    }
  }
  return out;
}

// Hashing, compression and potentially large SQLite blobs stay off the
// server's event loop. Use the same module in the unpacked Windows runtime.
const port = parentPort;
type Done = { result: JobResult; grown: boolean };
if (workerData?.vttPoints && port) port.on('message', (job: Job) => {
  const result = runPointJob(job), { heapTotal, external } = process.memoryUsage();
  port.postMessage({ result, grown: heapTotal + external > 128 * 1024 ** 2 } satisfies Done);
});

/** A copy takes milliseconds, loading the modules of its thread a hundred times longer. A thread that has done
 * its work waits a little for the next one. One that has failed, has read big maps, or is not needed any more, ends
 * at once: whatever it held is let go with it. */
const idleFor = 10_000;
let idle: { worker: Worker; timer: NodeJS.Timeout } | undefined;
function takeThread(): Worker {
  if (idle) {
    const { worker, timer } = idle;
    idle = undefined;
    clearTimeout(timer);
    worker.ref();
    return worker;
  }
  const worker = new Worker(new URL(import.meta.url), { workerData: { vttPoints: true }, execArgv: [] });
  const gone = () => {
    if (idle?.worker !== worker) return;
    clearTimeout(idle.timer);
    idle = undefined;
  };
  // Without a listener an error of a waiting thread would end the whole table.
  worker.on('error', gone);
  worker.on('exit', gone);
  return worker;
}
function keepThread(worker: Worker) {
  if (idle) return void worker.terminate();
  // It must not keep a closed program from ending.
  worker.unref();
  const timer = setTimeout(() => { idle = undefined; void worker.terminate(); }, idleFor);
  timer.unref();
  idle = { worker, timer };
}

/** stop: nobody waits for it any more, though a disk that hangs may keep the thread for a while. */
export function backgroundPoint(job: Job, stop?: AbortSignal): Promise<JobResult> {
  if (stop?.aborted) return Promise.resolve({ warning: failures[job.kind] });
  return new Promise<JobResult>((resolve) => {
    const worker = takeThread();
    const failed = () => resolve({ warning: failures[job.kind] });
    const end = () => { failed(); void worker.terminate(); };
    worker.once('error', failed);
    worker.once('exit', failed);
    worker.once('message', ({ result, grown }: Done) => {
      // The thread may be doing the next work by the time this one is called off.
      stop?.removeEventListener('abort', end);
      worker.off('error', failed);
      worker.off('exit', failed);
      if (grown || stop?.aborted || result.warning || result.unread) void worker.terminate();
      else keepThread(worker);
      resolve(result);
    });
    // A slow stick must not keep a closed program from ending: the next pass goes on from the same place.
    // Only here: a thread is held again as soon as somebody listens to its answers.
    if (job.kind === 'mirror') worker.unref();
    stop?.addEventListener('abort', end, { once: true });
    try { worker.postMessage(job); } catch (error) { console.error(error); end(); }
  }).catch(() => ({ warning: failures[job.kind] }));
}
