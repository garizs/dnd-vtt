import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { crc32 } from 'node:zlib';
import { zipSync } from 'fflate';
import sharp from 'sharp';
import { z } from 'zod';
import { maxTexts, textKey } from '@vtt/shared/table/hero.ts';
import { feetPerCell } from '@vtt/shared/table/movement.ts';
import type { UvttMap } from '@vtt/shared/table/uvtt.ts';
import { assetsOf, bindingFields, campaignFields, portable, sceneFields, tokenFields } from './fields.ts';
import { isBooks, maxPastDays, readBooks, textLimit } from './hero-store.ts';
import { fromFormer, type Campaign } from './locations.ts';
import { MapTiles, maxMapBytes, uvttId } from './map-tiles.ts';
import { validGrid } from './maps.ts';
import { insertRows, schemaVersion, tooNew, tooOld } from './schema.ts';
import { parseCampaign } from './validate-campaign.ts';

export const archiveLimit = 256 * 1024 * 1024;
const jsonLimit = 16 * 1024 * 1024;
const entryLimit = 4096;
const jpeg = 'data:image/jpeg;base64,';
const hex = z.string().regex(/^[0-9a-f]{64}$/);
const manifest = z.strictObject({
  format: z.literal('dnd-vtt'), version: z.int().min(1), campaign: z.unknown(),
  uvtt: z.custom<Record<string, string>>(v => !!v && typeof v === 'object' && !Array.isArray(v)
    && Object.keys(v).length <= entryLimit
    && Object.entries(v).every(([key, value]) => hex.safeParse(key).success && hex.safeParse(value).success)),
});
const sha = (v: string | Uint8Array) => createHash('sha256').update(v).digest('hex');
const imageName = (hash: string) => 'images/' + hash + '.jpg';
const mapName = (hash: string) => 'maps/' + hash;
const geometryName = (hash: string) => 'uvtt/' + hash + '.json';

function check(ok: unknown, message = 'Повреждён архив кампании.'): asserts ok {
  if (!ok) throw Error(message);
}

// Version 1 uses only STORE. Read bounded slices directly from the upload.
// Both headers must describe the same ordinary file in a continuous sequence.
// There is no extraction directory, decompressor or allocation from a ZIP size.
function readZip(data: Buffer) {
  const end = data.length - 22;
  check(end >= 0 && data.length <= archiveLimit && data.readUInt32LE(end) === 0x06054b50
    && !data.readUInt32LE(end + 4) && !data.readUInt16LE(end + 20));
  const count = data.readUInt16LE(end + 10);
  const start = data.readUInt32LE(end + 16);
  check(count && count <= entryLimit && count === data.readUInt16LE(end + 8)
    && start + data.readUInt32LE(end + 12) === end);
  const files = new Map<string, Buffer>();
  let local = 0, central = start;
  for (let i = 0; i < count; i++) {
    check(central + 46 <= end && data.readUInt32LE(central) === 0x02014b50
      && local + 30 <= start && data.readUInt32LE(local) === 0x04034b50);
    const len = data.readUInt16LE(central + 28);
    const size = data.readUInt32LE(central + 24);
    const offset = local + 30 + len;
    check(len <= 80 && central + 46 + len <= end && size > 0 && offset + size <= start
      && data.readUInt32LE(central + 42) === local && data.readUInt32LE(central + 20) === size
      && data.readUInt32LE(central + 4) === 0x00140014 && data.readUInt32LE(central + 8) === 0 // versions, flags and method
      && !data.readUInt32LE(central + 30) && !data.readUInt32LE(central + 34)
      && !data.readUInt32LE(central + 38) // no extras, comments, split disks or attributes
      && data.subarray(central + 6, central + 32).equals(data.subarray(local + 4, local + 30))
      && data.subarray(central + 46, central + 46 + len).equals(data.subarray(local + 30, offset)));
    const name = data.toString('latin1', local + 30, offset);
    check(!files.has(name) && /^(?:(?:campaign|heroes)\.json|images\/[0-9a-f]{64}\.jpg|maps\/[0-9a-f]{64}|uvtt\/[0-9a-f]{64}\.json)$/.test(name));
    const file = data.subarray(offset, offset + size);
    check(size <= (name.startsWith('maps/') ? maxMapBytes : name.endsWith('.jpg') ? 2_625_000 : jsonLimit)
      && crc32(file) === data.readUInt32LE(central + 16));
    files.set(name, file);
    central += 46 + len;
    local = offset + size;
  }
  check(local === start && central === end);
  return files;
}

function json(bytes: Buffer): unknown {
  check(bytes.length <= jsonLimit);
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes);
    const separators = /[[{,]/g;
    for (let n = 0; separators.test(text); n++) check(n < 750_000);
    const value: unknown = JSON.parse(text);
    // The writer uses compact JSON. Reject duplicate keys and numeric overflow.
    check(JSON.stringify(value) === text);
    return value;
  } catch {
    throw Error('Повреждён JSON в архиве кампании.');
  }
}

// map_sources retains the parsed, clipped UVTT geometry, not the original
// upload. Validate that representation without cutting walls at doors again.
const coord = z.number().min(-2_000_000).max(2_000_000);
const point = z.strictObject({ x: coord, y: coord });
const span = z.strictObject({ from: point, to: point });
const wall = z.discriminatedUnion('kind', [
  span.extend({ kind: z.literal('wall') }),
  span.extend({ kind: z.enum(['door', 'window']), closed: z.boolean() }),
]).refine(w => w.kind === 'wall' || w.from.x !== w.to.x || w.from.y !== w.to.y);
const color = z.string().regex(/^[0-9A-F]{8}$/);
const light = point.extend({
  range: coord.nonnegative().max(1_000_000), intensity: coord.nonnegative().max(1_000_000),
  color, shadows: z.boolean().optional(),
});
const list = <T>(schema: z.ZodType<T>, max: number) =>
  z.custom<T[]>(v => Array.isArray(v) && v.length <= max && v.every(item => schema.safeParse(item).success));
const dimension = z.number().positive().max(65_536);
const geometry = z.strictObject({
  format: z.literal([0.2, 0.3]),
  grid: z.strictObject({
    type: z.literal('square'), cellPx: dimension.min(1), cols: dimension, rows: dimension,
    origin: point, feetPerCell: z.literal(feetPerCell), offsetX: coord.nonnegative(), offsetY: coord.nonnegative(),
  }),
  walls: list(wall, 52_048).refine(walls => {
    const portals = walls.filter(w => w.kind !== 'wall').length;
    return portals <= 2048 && walls.length - portals <= 50_000;
  }),
  lights: list(light, 4096),
  environment: z.strictObject({ ambientLight: color.optional(), bakedLighting: z.boolean().optional() })
    .transform(({ ambientLight, bakedLighting }) => ({ ambientLight, bakedLighting })),
  warnings: list(z.string().max(256), 4),
});
function readGeometry(bytes: Buffer, width: number, height: number) {
  const result = geometry.safeParse(json(bytes));
  check(result.success, 'Повреждена геометрия Universal VTT.');
  const map: Omit<UvttMap, 'image'> = result.data;
  const { origin, cols, rows, cellPx, offsetX, offsetY } = map.grid;
  check(Math.round(cols * cellPx) === width && Math.round(rows * cellPx) === height
    && Math.abs(origin.x) <= 1_000_000 && Math.abs(origin.y) <= 1_000_000
    && offsetX === (Math.ceil(origin.x) - origin.x) * cellPx
    && offsetY === (Math.ceil(origin.y) - origin.y) * cellPx,
    'Сетка Universal VTT не совпадает с картой.');
}

// The same picture can serve twice. The strictest limit applies. The books of a hero go with heroes.json.
function images(campaign: Campaign) {
  const refs = new Map<string, number>();
  for (const { id, kind, limit, books } of assetsOf(campaign)) if (kind === 'image' && !books) refs.set(id, Math.min(limit, refs.get(id) ?? limit));
  return refs;
}

/* What the table keeps for the heroes of this campaign beside it, see hero-store.ts: the texts of the players, what
 * they were on earlier days, the books by their hash. An archive without any has no such entry. */
const heroes = 'heroes.json';
const natural = z.int().nonnegative();
const byHero = <T extends z.ZodType>(rows: T) => z.record(z.string(), rows);
const day = z.strictObject({ day: z.string().regex(/^\d{4}-\d\d-\d\d$/), at: natural, text: z.string().min(1) });
const heroFiles = z.strictObject({
  version: z.literal(1),
  texts: byHero(z.record(textKey, z.strictObject({ text: z.string(), n: natural.min(1), at: natural }))),
  past: byHero(z.record(textKey, z.array(day).max(maxPastDays))),
  // Of version 6. The table keeps no files any more.
  files: z.unknown().optional(),
  books: z.record(hex, z.string()),
});
type HeroFiles = z.infer<typeof heroFiles>;
const sheetsOf = (campaign: Campaign) => Object.values(campaign.sheets ?? {});
const heroesOf = (campaign: Campaign) => [...new Set(sheetsOf(campaign).map(s => s.profile.characterId))];
const once = (values: string[]) => new Set(values).size === values.length;
const soundBooks = (hash: string, data: string) => sha(data) === hash && isBooks(readBooks(data) ?? '');
function readHeroes(bytes: Buffer, campaign: Campaign): HeroFiles {
  const parsed = heroFiles.safeParse(json(bytes));
  check(parsed.success);
  const { texts, past, books } = parsed.data;
  const known = new Set(heroesOf(campaign));
  check([texts, past].every(part => Object.keys(part).every(hero => known.has(hero))));
  for (const own of Object.values(texts)) {
    const rows = Object.entries(own);
    check(rows.every(([key, { text }]) => text.length <= textLimit(key)) && rows.reduce((sum, [, { text }]) => sum + text.length, 0) <= maxTexts);
  }
  for (const own of Object.values(past)) for (const [key, days] of Object.entries(own)) {
    check(once(days.map(d => d.day)) && days.every(d => d.text.length <= textLimit(key)));
  }
  const named = new Set(sheetsOf(campaign).flatMap(({ saved }) => saved?.books ?? []));
  const own = Object.entries(books);
  check(own.length === named.size && own.every(([hash, data]) => named.has(hash) && soundBooks(hash, data)));
  return parsed.data;
}
/** Without its books the hero plays on, and only a new level needs them. */
function leaveBooks(saved: NonNullable<ReturnType<typeof sheetsOf>[number]['saved']>) {
  delete saved.books;
  saved.short = true;
}
/** Also takes the lost books out of the sheets of this campaign, or its own archive would not open. */
function writeHeroes(db: DatabaseSync, campaign: Campaign): Buffer | undefined {
  const books: HeroFiles['books'] = {}, image = db.prepare('SELECT data FROM images WHERE hash=?');
  for (const { saved } of sheetsOf(campaign)) {
    if (!saved?.books || Object.hasOwn(books, saved.books)) continue;
    const data = image.get(saved.books)?.data;
    if (typeof data === 'string' && soundBooks(saved.books, data)) books[saved.books] = data;
    else leaveBooks(saved);
  }
  const collect = (sql: string) => {
    const rows = db.prepare(sql);
    return heroesOf(campaign).flatMap(hero => {
      const own = rows.all(hero);
      return own.length ? [[hero, own] as const] : [];
    });
  };
  const texts = Object.fromEntries(collect('SELECT key, text, n, at FROM texts WHERE hero=? ORDER BY key')
    .map(([hero, rows]) => [hero, Object.fromEntries(rows.map(({ key, ...row }) => [key, row]))]));
  const past = Object.fromEntries(collect('SELECT key, day, at, text FROM texts_past WHERE hero=? ORDER BY key, day DESC').map(([hero, rows]) => {
    const keys = new Map<string, object[]>();
    for (const { key, ...row } of rows) keys.set(String(key), [...keys.get(String(key)) ?? [], row]);
    return [hero, Object.fromEntries(keys)];
  }));
  if (![texts, past, books].some(part => Object.keys(part).length)) return;
  const whole = { version: 1, texts, past, books }, bytes = (part: object) => Buffer.from(JSON.stringify(part));
  // The campaign has to leave even with a full history. What can be missed most easily stays behind first.
  try {
    const data = bytes(whole);
    readHeroes(data, campaign);
    return data;
  } catch { /* Without the earlier days it is shorter. */ }
  const least = bytes({ ...whole, past: {} });
  readHeroes(least, campaign);
  return least;
}
function insertHeroes(db: DatabaseSync, { texts, past, books }: HeroFiles) {
  for (const [hero, own] of Object.entries(texts)) {
    insertRows(db, 'texts', Object.entries(own).map(([key, row]) => ({ hero, key, ...row })));
  }
  for (const [hero, own] of Object.entries(past)) for (const [key, days] of Object.entries(own)) {
    insertRows(db, 'texts_past', days.map(row => ({ hero, key, ...row })));
  }
  insertRows(db, 'images', Object.entries(books).map(([hash, data]) => ({ hash, data })));
}

// Different UVTT variants can share one raster in the ZIP. SQLite keeps a
// separate source and preview per variant. Bound both the copies and decode work.
function mapBudget() {
  let pixels = 0, bytes = 0;
  return (width: number, height: number, length: number) => {
    pixels += width * height;
    bytes += length;
    check(pixels <= 2 ** 31 && bytes <= archiveLimit, 'Суммарный размер карт превышает лимит.');
  };
}

/** What leaves with the archive, checked by the rules of a stranger's file. */
export function portableCampaign(campaign: Campaign) {
  const scenes = campaign.scenes.map(scene => ({ ...portable(scene, sceneFields),
    tokens: scene.tokens.map(token => portable(token, tokenFields)) }));
  const sheets = campaign.sheets && Object.fromEntries(
    Object.entries(campaign.sheets).map(([id, binding]) => [id, portable(binding, bindingFields)]));
  const saved = { ...portable(campaign, campaignFields), curtain: true, scenes, sheets };
  return parseCampaign(json(Buffer.from(JSON.stringify(saved))));
}

export function exportCampaign(db: DatabaseSync, campaign: Campaign): Buffer {
  const saved = portableCampaign(campaign);
  const files = new Map<string, Buffer>();
  let size = 22;
  function add(name: string, data: Buffer) {
    if (files.has(name)) return;
    size += 76 + name.length * 2 + data.length;
    check(size <= archiveLimit && files.size < entryLimit, 'Кампания превышает лимит архива.');
    files.set(name, data);
  }
  const own = writeHeroes(db, saved);
  if (own) add(heroes, own);
  const image = db.prepare('SELECT data FROM images WHERE hash=?');
  for (const [id, limit] of images(saved)) {
    const data = image.get(id)?.data;
    check(typeof data === 'string' && data.length <= limit && data.startsWith(jpeg + '/9j/') && sha(data) === id,
      'Не найдено или повреждено изображение кампании.');
    const bytes = Buffer.from(data.slice(jpeg.length), 'base64');
    check(jpeg + bytes.toString('base64') === data);
    add(imageName(id), bytes);
  }
  const source = db.prepare('SELECT width, height, uvtt, source FROM map_sources WHERE id=?');
  const remap = new Map<string, string>();
  const uvtt: Record<string, string> = {};
  const account = mapBudget();
  for (const scene of saved.scenes) {
    const id = scene.asset;
    if (!id) continue;
    if (!remap.has(id)) {
      const row = source.get(id);
      check(row && row.source instanceof Uint8Array && row.source.length <= maxMapBytes, 'Не найдена карта кампании.');
      account(Number(row.width), Number(row.height), row.source.length);
      const raster = Buffer.from(row.source.buffer, row.source.byteOffset, row.source.byteLength);
      const hash = sha(raster);
      add(mapName(hash), raster);
      if (row.uvtt === null) {
        check(hash === id, 'Повреждена карта кампании.');
        remap.set(id, hash);
      } else {
        const bytes = Buffer.from(String(row.uvtt));
        readGeometry(bytes, Number(row.width), Number(row.height));
        const key = uvttId(hash, bytes);
        add(geometryName(key), bytes);
        uvtt[key] = hash;
        remap.set(id, key);
      }
    }
    scene.asset = remap.get(id)!;
  }
  const { owners, ...state } = saved;
  const meta = Buffer.from(JSON.stringify({ format: 'dnd-vtt', version: schemaVersion, campaign: state, uvtt }));
  json(meta);
  add('campaign.json', meta);
  const out = zipSync(Object.fromEntries(files), { level: 0 });
  return Buffer.from(out.buffer, out.byteOffset, out.byteLength);
}

/** Only a fresh, private database is a valid destination. The caller supplies
 * the schema and persists the returned state in a new journal after success. */
export async function importCampaign(data: Buffer, db: DatabaseSync): Promise<Campaign> {
  check(!db.prepare('SELECT 1 FROM images LIMIT 1').get() && !db.prepare('SELECT 1 FROM map_sources LIMIT 1').get(),
    'Для восстановления нужна пустая база.');
  const files = readZip(data);
  function take(name: string) {
    const bytes = files.get(name);
    check(bytes, 'В архиве не хватает файла кампании.');
    files.delete(name);
    return bytes;
  }
  const parsed = manifest.safeParse(json(take('campaign.json')));
  check(parsed.success, 'Неподдерживаемый формат архива кампании.');
  const { uvtt, version } = parsed.data;
  if (version !== schemaVersion) throw Error(version > schemaVersion ? tooNew : tooOld);
  const saved = parseCampaign(fromFormer(parsed.data.campaign));
  saved.owners = {};
  saved.curtain = true;
  const own = files.has(heroes) ? readHeroes(take(heroes), saved) : undefined;
  if (!own) for (const { saved: copy } of sheetsOf(saved)) if (copy?.books) leaveBooks(copy);
  const ids = new Set(saved.scenes.flatMap(s => s.asset ? [s.asset] : []));
  const rasters = new Map<string, string[]>();
  for (const id of ids) {
    const hash = uvtt[id] ?? id;
    const variants = rasters.get(hash) ?? [];
    variants.push(id);
    rasters.set(hash, variants);
  }
  check(Object.keys(uvtt).every(id => ids.has(id) && !rasters.has(id)));
  const refs = images(saved);
  check(files.size === refs.size + rasters.size + Object.keys(uvtt).length, 'Неверный набор файлов кампании.');
  const maps = new MapTiles(db);
  db.exec('SAVEPOINT archive');
  try {
    const insert = db.prepare('INSERT INTO images (hash, data) VALUES (?, ?)');
    let pixels = 0;
    for (const [id, limit] of refs) {
      const bytes = take(imageName(id));
      const url = jpeg + bytes.toString('base64');
      check(url.length <= limit && url.startsWith(jpeg + '/9j/') && sha(url) === id);
      const image = sharp(bytes, { limitInputPixels: 16_384 ** 2 }).timeout({ seconds: 30 });
      const info = await image.metadata();
      pixels += info.width * info.height;
      check(info.format === 'jpeg' && info.width <= 16_384 && info.height <= 16_384 && pixels <= 2 ** 29);
      await image.resize(1, 1).raw().toBuffer();
      insert.run(id, url);
    }
    const account = mapBudget();
    const attach = db.prepare('UPDATE map_sources SET id=?, uvtt=? WHERE id=?');
    const copy = db.prepare(`INSERT INTO map_sources (id, width, height, uvtt, preview, source)
      SELECT ?, width, height, ?, preview, source FROM map_sources WHERE id=?`);
    for (const [hash, variants] of rasters) {
      const raster = take(mapName(hash));
      check(sha(raster) === hash);
      const { width, height } = await maps.import(raster, false);
      const plain = ids.has(hash);
      if (!plain || variants.length > 1) {
        const meta = await sharp(raster, { limitInputPixels: 16_384 ** 2 }).metadata();
        check((meta.orientation ?? 1) === 1);
      }
      for (const id of variants) {
        account(width, height, raster.length);
        if (id === hash) continue;
        const bytes = take(geometryName(id));
        check(uvttId(hash, bytes) === id);
        readGeometry(bytes, width, height);
        // Reuse the decoded row when there is no separate plain map.
        const save = !plain && id === variants.at(-1) ? attach : copy;
        save.run(id, bytes.toString('utf8'), hash);
      }
    }
    check(!files.size, 'В архиве есть лишние файлы.');
    if (own) insertHeroes(db, own);
    // A UVTT raster permits exactly one alignment. Avoid reparsing all its
    // geometry once for each copy of a scene.
    const alignments = new Map<string, string>();
    for (const { asset, grid } of saved.scenes) {
      if (!asset || !grid) continue;
      const alignment = [grid.cols, grid.rows, grid.cellPx, grid.offsetX, grid.offsetY].join('/');
      const known = alignments.get(asset);
      check(known ? known === alignment : validGrid(maps, asset, grid), 'Сетка сцены не совпадает с картой.');
      if (uvtt[asset]) alignments.set(asset, alignment);
    }
    db.exec('RELEASE archive');
    return saved;
  } catch {
    db.exec('ROLLBACK TO archive; RELEASE archive');
    throw Error('Не удалось восстановить изображения или карты кампании. Проверьте архив.');
  }
}
