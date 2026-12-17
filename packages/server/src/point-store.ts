import { createHash, randomUUID } from 'node:crypto';
import {
  existsSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, renameSync,
  rmSync, statfsSync, unlinkSync, writeFileSync,
} from 'node:fs';
import { dirname, join } from 'node:path';
import { DatabaseSync, type SQLOutputValue } from 'node:sqlite';
import { Worker, parentPort, workerData } from 'node:worker_threads';
import { gunzipSync, gzipSync } from 'node:zlib';
import { catalogueSchema, journalSchema, receiptSchema } from './journal.ts';
import type { Campaign } from './locations.ts';

export const maxPointBytes = 1024 ** 3;
export const maxPoints = 12;
const hex = /^[a-f0-9]{64}$/;
const sha = (value: string | Uint8Array) => createHash('sha256').update(value).digest('hex');
const quotaError = 'Копия превышает 1 ГиБ на кампанию. Сохраните полный набор баз на другом диске.';
const copyError = 'Не удалось создать резервную копию. Проверьте место и доступ к папке или выберите другую.';
const freeSpaceError = 'Для копии мало места. Освободите место или выберите другую папку. Для записи партии оставьте 64 МиБ.';
const listingError = 'Повреждён список резервных копий. Для новых копий выберите другую папку.';
const damaged = 'Повреждена резервная копия. Выберите предыдущую точку восстановления.';
const restoreError = 'Не удалось восстановить копию. Проверьте место, права и целостность файлов.';
type Row = Record<string, SQLOutputValue>;
type BlobRef = { hash: string; bytes: number };
type Point = {
  format: 1; time: string; game: string; version: number; snapshotHash: string; blobs: BlobRef[];
};
export type PointInfo = { id: string; version: number; time: string; bytes: number };
type Stored = Point & { id: string; size: number };
type MapRecord = { id: string; width: number; height: number; uvtt: string | null; preview: string; source: string };
type State = {
  action: string; snapshot: string; receipts: Row[]; maps: MapRecord[]; images: string[];
  library: Row[]; relief: Row[];
};
type Job = { folder: string; game: string; file: string; limit?: number; count?: number }
  & ({ kind: 'copy' } | { kind: 'restore'; id: string; empty: string });
type JobResult = { restored?: string; warning?: string };
const pointFile = (folder: string, id: string) => join(folder, id + '.point');
const blobFile = (folder: string, hash: string) => join(folder, hash + '.asset');
const pointName = /^[0-9a-f]{64}\.point$/;
const blobName = /^[0-9a-f]{64}\.asset$/;
const scratchName = /^\.vtt-[a-f0-9-]{36}\.partial$/;

function check(valid: unknown): asserts valid {
  if (!valid) throw Error(damaged);
}

function entries(folder: string) {
  if (!existsSync(folder)) return [];
  check(lstatSync(folder).isDirectory());
  return readdirSync(folder, { withFileTypes: true }).filter(entry => entry.isFile()).map(entry => entry.name);
}

function readPoint(folder: string, name: string, game: string): Stored {
  const file = join(folder, name);
  const stat = lstatSync(file);
  check(pointName.test(name) && stat.isFile() && stat.size <= 16 * 1024 ** 2);
  const data = readFileSync(file);
  const id = sha(data);
  check(id + '.point' === name);
  const point = JSON.parse(data.toString()) as Point;
  check(point.format === 1 && point.game === game && Number.isSafeInteger(point.version)
    && point.version > 0 && new Date(point.time).toISOString() === point.time && hex.test(point.snapshotHash)
    && point.blobs.length && point.blobs.every(b => hex.test(b.hash) && Number.isSafeInteger(b.bytes) && b.bytes > 0));
  return { ...point, id, size: data.length };
}

function scan(folder: string, game: string) {
  const names = entries(folder);
  const points: Stored[] = [];
  const sizes = new Map<string, number>();
  let warning: string | undefined;
  let bytes = 0;
  for (const name of names) {
    if (!pointName.test(name) && !blobName.test(name)) continue;
    const size = lstatSync(join(folder, name)).size;
    bytes += size;
    if (blobName.test(name)) sizes.set(name.slice(0, 64), size);
    else {
      try { points.push(readPoint(folder, name, game)); }
      catch { warning = listingError; }
    }
  }
  if (points.some(point => point.blobs.some(b => sizes.get(b.hash) !== b.bytes))) warning ??= damaged;
  points.sort((a, b) => b.time.localeCompare(a.time) || b.version - a.version);
  return { points, bytes, warning };
}

export function pointList(folder: string, game: string) {
  try {
    const { points, bytes, warning } = scan(folder, game);
    return {
      bytes, warning, latestHash: points[0]?.snapshotHash,
      points: points.map(({ id, version, time, size, blobs }): PointInfo =>
        ({ id, version, time, bytes: blobs.reduce((n, b) => n + b.bytes, size) })),
    };
  } catch {
    return { bytes: 0, points: [], latestHash: undefined, warning: copyError };
  }
}

function blob(folder: string, ref: BlobRef) {
  check(hex.test(ref.hash) && ref.bytes <= maxPointBytes);
  const path = blobFile(folder, ref.hash);
  const stat = lstatSync(path);
  check(stat.isFile() && stat.size === ref.bytes);
  const bytes = readFileSync(path);
  check(sha(bytes) === ref.hash);
  return bytes;
}

function checkFreeSpace(folder: string, bytes: number) {
  // Running out of space for an optional point must not consume the last
  // writable blocks needed by SQLite for current turns.
  const space = statfsSync(folder, { bigint: true });
  if (space.bavail * space.bsize < BigInt(bytes + 64 * 1024 ** 2)) throw Error(freeSpaceError);
}

// The only public commit is renaming the checked manifest on the same
// filesystem. A killed writer can leave unreferenced objects, never a torn point.
function write(folder: string, file: string, data: Uint8Array) {
  checkFreeSpace(folder, data.length);
  const stage = join(folder, '.vtt-' + randomUUID() + '.partial');
  writeFileSync(stage, data, { flag: 'wx', flush: true });
  check(sha(readFileSync(stage)) === sha(data));
  renameSync(stage, file);
}

function references(snapshot: string) {
  const campaign = JSON.parse(snapshot) as Campaign;
  const maps = new Set<string>();
  const images = new Set<string>();
  check(campaign.scenes.some(s => s.id === campaign.activeId) && campaign.scenes.some(s => s.id === campaign.selectedId));
  if (campaign.presentation) images.add(campaign.presentation.image);
  for (const scene of campaign.scenes) {
    if (scene.map) images.add(scene.map);
    if (scene.asset) maps.add(scene.asset);
    for (const token of scene.tokens) if (token.portrait) images.add(token.portrait);
  }
  return { maps, images, name: campaign.name ?? 'Первая кампания' };
}

function collect(job: Job, save: (data: Uint8Array) => string) {
  const db = new DatabaseSync(job.file, { readOnly: true });
  try {
    // This transaction pins one WAL snapshot. The game can continue writing
    // while this worker reads the receipt ledger and referenced assets.
    db.exec('BEGIN');
    const row = db.prepare('SELECT id, action, snapshot FROM journal ORDER BY id DESC LIMIT 1').get();
    check(row && typeof row.snapshot === 'string');
    const snapshot = row.snapshot;
    const refs = references(snapshot);
    const maps: MapRecord[] = [];
    const image = db.prepare('SELECT data FROM images WHERE hash=?');
    for (const id of refs.images) {
      const data = image.get(id)?.data;
      check(typeof data === 'string' && sha(data) === id);
      save(Buffer.from(data));
    }
    const map = db.prepare('SELECT width, height, uvtt, preview, source FROM map_sources WHERE id=?');
    for (const id of refs.maps) {
      const tile = map.get(id);
      check(tile?.source instanceof Uint8Array && tile.preview instanceof Uint8Array);
      // UVTT IDs also cover geometry, sometimes the original export.
      if (tile.uvtt === null) check(sha(tile.source) === id);
      else JSON.parse(String(tile.uvtt));
      maps.push({ id, width: Number(tile.width), height: Number(tile.height),
        uvtt: tile.uvtt as string | null, source: save(tile.source), preview: save(tile.preview) });
    }
    const rows = (table: string) => db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name=?").get(table)
      ? db.prepare('SELECT * FROM ' + table).all() : [];
    const library = rows('gm_library');
    for (const item of library) {
      for (const key of ['image', 'preview']) if (item[key]) item[key] = save(Buffer.from(String(item[key])));
    }
    const state: State = {
      action: String(row.action), snapshot, receipts: rows('receipts'),
      maps, images: [...refs.images], library, relief: rows('gm_relief'),
    };
    return { version: Number(row.id), snapshotHash: sha(snapshot), content: gzipSync(JSON.stringify(state)) };
  } finally { db.close(); }
}

function unpack(folder: string, point: Point) {
  const refs = new Map(point.blobs.map(b => [b.hash, b]));
  const get = (hash: string) => {
    const ref = refs.get(hash);
    check(ref);
    return blob(folder, ref);
  };
  const data = blob(folder, point.blobs[0]!);
  const expanded = gunzipSync(data, { maxOutputLength: maxPointBytes });
  const state = JSON.parse(expanded.toString()) as State;
  check(sha(state.snapshot) === point.snapshotHash);
  const { images, maps, name } = references(state.snapshot);
  for (const id of maps) check(state.maps.some(m => m.id === id));
  for (const id of images) check(state.images.includes(id));
  return { state, name, get, expandedBytes: expanded.length };
}

// Remove only files in our private namespace. Never follow links or guess
// that an unrelated file (e.g. a manually exported ZIP) belongs to rotation.
function sweep(folder: string, keep: Stored[]) {
  const live = new Set(keep.flatMap(p => p.blobs.map(b => b.hash)));
  for (const name of entries(folder)) {
    if (scratchName.test(name) || (blobName.test(name) && !live.has(name.slice(0, 64)))) unlinkSync(join(folder, name));
  }
}

function copy(job: Job) {
  const { folder, game, limit = maxPointBytes, count = maxPoints } = job;
  mkdirSync(folder, { recursive: true });
  const before = scan(folder, game);
  // Without a readable manifest we cannot know which shared objects are
  // still in use. Preserve that folder rather than grow past its quota.
  if (before.warning === listingError) throw Error(listingError);
  sweep(folder, before.points);
  const refs = new Map<string, BlobRef>();
  let total = 0;
  function save(data: Uint8Array) {
    const hash = sha(data);
    if (refs.has(hash)) return hash;
    total += data.length;
    if (total > limit) throw Error(quotaError);
    const ref = { hash, bytes: data.length };
    refs.set(hash, ref);
    try { blob(folder, ref); }
    catch {
      const path = blobFile(folder, hash);
      write(folder, path, data);
      blob(folder, ref);
    }
    return hash;
  }
  try {
    const time = new Date().toISOString();
    const { version, snapshotHash, content } = collect(job, save);
    const hash = save(content);
    const blobs = [refs.get(hash)!, ...[...refs.values()].filter(b => b.hash !== hash)];
    const point: Point = { format: 1, game, time, version, snapshotHash, blobs };
    const data = Buffer.from(JSON.stringify(point));
    total += data.length;
    if (total > limit) throw Error(quotaError);
    unpack(folder, point);
    const previous = before.points[0];
    const same = previous?.blobs[0]?.hash === hash && previous.version === version;
    if (!same) write(folder, pointFile(folder, sha(data)), data);
    // First publish, then rotate. Never sacrifice the last good copy to
    // make room for another one that may fail to finish.
    let kept = 1;
    for (const old of before.points) {
      if (same && old === previous) continue;
      const extra = old.blobs.filter(b => !refs.has(b.hash));
      const bytes = extra.reduce((n, b) => n + b.bytes, old.size);
      if (kept >= count || total + bytes > limit) {
        unlinkSync(pointFile(folder, old.id));
      } else {
        kept++;
        total += bytes;
        for (const b of extra) refs.set(b.hash, b);
      }
    }
  } finally {
    // Only collect after re-reading published manifests. A failed rotation
    // or interruption must never free shared assets owned by a live point.
    const current = scan(folder, game);
    if (current.warning !== listingError) sweep(folder, current.points);
  }
}

function restore(job: Job & { kind: 'restore' }) {
  const { game, folder, id } = job;
  check(hex.test(id));
  const point = readPoint(folder, id + '.point', game);
  const { state, get, name, expandedBytes } = unpack(folder, point);
  const base = dirname(folder);
  checkFreeSpace(base, point.blobs.slice(1).reduce((bytes, ref) => bytes + ref.bytes, expandedBytes));
  const stage = mkdtempSync(join(base, '.restore-'));
  const owned = lstatSync(stage, { bigint: true });
  const dest = join(base, 'Восстановлено-' + point.time.replaceAll(':', '-') + '-' + stage.slice(-6));
  const primary = join(stage, 'rehearsal.sqlite');
  function fill(file: string, main: boolean, selected: boolean) {
    const db = new DatabaseSync(file);
    try {
      db.exec('BEGIN;' + journalSchema);
      if (main) {
        db.exec(catalogueSchema);
        db.prepare('INSERT INTO games VALUES (?, ?, 1)').run(game, name);
        if (!selected) db.exec("INSERT INTO games VALUES ('home', 'Пустая кампания', 0)");
      }
      if (selected) {
        db.prepare('INSERT INTO journal VALUES (?, ?, ?)').run(point.version, state.action, state.snapshot);
        db.exec(receiptSchema);
        const receipt = db.prepare('INSERT INTO receipts VALUES (?, ?)');
        for (const r of state.receipts) receipt.run(r.key!, r.digest!);
        const image = db.prepare('INSERT INTO images VALUES (?, ?)');
        for (const hash of state.images) image.run(hash, get(hash).toString());
        db.exec('CREATE TABLE map_sources (id TEXT PRIMARY KEY, width INTEGER NOT NULL, height INTEGER NOT NULL, '
          + 'uvtt TEXT, preview BLOB NOT NULL, source BLOB NOT NULL)');
        const insert = db.prepare('INSERT INTO map_sources VALUES (?, ?, ?, ?, ?, ?)');
        for (const m of state.maps) insert.run(m.id, m.width, m.height, m.uvtt, get(m.preview), get(m.source));
        if (main) {
          db.exec('CREATE TABLE gm_library (id TEXT PRIMARY KEY, details TEXT NOT NULL, search TEXT NOT NULL, '
            + 'updatedAt INTEGER NOT NULL, usedAt INTEGER, preview TEXT, image TEXT); '
            + 'CREATE TABLE gm_relief (asset TEXT PRIMARY KEY, grid TEXT NOT NULL, relief TEXT NOT NULL)');
          const library = db.prepare('INSERT INTO gm_library VALUES (?, ?, ?, ?, ?, ?, ?)');
          const picture = (v?: SQLOutputValue) => v ? get(String(v)).toString() : null;
          for (const r of state.library) library.run(r.id!, r.details!, r.search!, r.updatedAt!, r.usedAt!,
            picture(r.preview), picture(r.image));
          const relief = db.prepare('INSERT INTO gm_relief VALUES (?, ?, ?)');
          for (const r of state.relief) relief.run(r.asset!, r.grid!, r.relief!);
        }
      } else db.prepare("INSERT INTO journal (action, snapshot) VALUES ('start', ?)").run(job.empty);
      db.exec('COMMIT');
      check(db.prepare('PRAGMA integrity_check').get()?.integrity_check === 'ok');
    } finally { db.close(); }
  }
  try {
    fill(primary, true, game === 'home');
    if (game !== 'home') fill(primary + '.' + game + '.sqlite', false, true);
    renameSync(stage, dest);
    return dest;
  } catch (error) {
    const current = lstatSync(stage, { bigint: true, throwIfNoEntry: false });
    if (current?.isDirectory() && current.dev === owned.dev && current.ino === owned.ino && dirname(stage) === base) {
      rmSync(stage, { force: true, recursive: true });
    }
    throw error;
  }
}

export function runPointJob(job: Job): JobResult {
  try {
    if (job.kind === 'restore') return { restored: restore(job) };
    copy(job);
    return {};
  } catch (err) {
    if (err instanceof Error && [quotaError, damaged, freeSpaceError, listingError].includes(err.message)) {
      return { warning: err.message };
    }
    return { warning: job.kind === 'restore' ? restoreError : copyError };
  }
}

// Hashing, compression and potentially large SQLite blobs stay off the
// server's event loop. Use the same module in the unpacked Windows runtime.
if (workerData?.vttPoint && parentPort) parentPort.postMessage(runPointJob(workerData.vttPoint));

export function backgroundPoint(job: Job): Promise<JobResult> {
  return new Promise<JobResult>((resolve) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { vttPoint: job }, execArgv: [] });
    const failed = () => resolve({ warning: job.kind === 'restore' ? restoreError : copyError });
    worker.once('message', resolve);
    worker.once('error', failed);
    worker.once('exit', failed);
  }).catch(() => ({ warning: copyError }));
}
