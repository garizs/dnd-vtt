import { createHash } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { setImmediate } from 'node:timers/promises';
import sharp from 'sharp';
import { defaultGrid, maxAxis, type Grid } from '@vtt/shared/table/protocol.ts';
import { maxUvttBytes, parseUvtt, type UvttMap } from '@vtt/shared/table/uvtt.ts';
import { buildLevels } from '@vtt/shared/tiles/pyramid.ts';
import { createTable } from './schema.ts';

export class MapInputError extends Error {}

export const maxMapBytes = maxUvttBytes;
const maxSide = 16_384;
export const tileSize = 1024;
const legacyWidth = defaultGrid.cols * defaultGrid.cellPx;
const legacyHeight = defaultGrid.rows * defaultGrid.cellPx;
const legacyFrame = {
  width: legacyWidth, height: legacyHeight,
  crop: { left: 0, top: 0, width: legacyWidth, height: legacyHeight },
};
const jpegPrefix = 'data:image/jpeg;base64,';
/** Maps of the list of scenes kept small. */
const maxThumbs = 64;
const cacheBytes = 64 * 1024 * 1024;
const hash = (data: string | Uint8Array) => createHash('sha256').update(data).digest('hex');
export const uvttId = (raster: string, geometry: string | Uint8Array) => hash('uvtt-v1:' + raster + ':' + hash(geometry));
const url = (bytes: Uint8Array) => 'data:image/webp;base64,' + Buffer.from(bytes).toString('base64');
const decode = (bytes: Uint8Array) => sharp(bytes, { limitInputPixels: maxSide ** 2 }).timeout({ seconds: 30 });
type MapInfo = { width: number; height: number; uvtt?: Omit<UvttMap, 'image'> };

// Check the signature before passing input to any decoder. Some PNG decoders
// silently show just the first frame of APNG, so also check the chunk headers.
function staticFormat(data: Buffer) {
  if (data.subarray(0, 3).toString('hex') === 'ffd8ff') return 'jpeg';
  if (data.toString('latin1', 0, 4) === 'RIFF' && data.toString('latin1', 8, 12) === 'WEBP') {
    if (data.toString('latin1', 12, 16) === 'VP8X' && (data[20]! & 2)) return;
    return 'webp';
  }
  if (data.subarray(0, 8).toString('hex') !== '89504e470d0a1a0a') return;
  for (let i = 8, n = 0; i + 12 <= data.length && n < 65_536; i += data.readUInt32BE(i) + 12, n++) {
    const chunk = data.toString('latin1', i + 4, i + 8);
    if (chunk === 'acTL') return;
    if (chunk === 'IDAT') return 'png';
  }
}

async function inspect(source: Buffer, uvtt: boolean) {
  const format = staticFormat(source);
  const meta = format && await decode(source).metadata().catch(() => undefined);
  if (!meta || meta.format !== format || (meta.pages ?? 1) !== 1) {
    throw new MapInputError('Нужна статичная карта PNG, JPEG или WebP до 16 384 × 16 384 пикселей.');
  }
  if (uvtt && (meta.orientation ?? 1) !== 1) {
    throw new MapInputError('Экспортируйте Universal VTT без поворота EXIF, чтобы сохранить совмещение стен и карты.');
  }
  const { width, height } = meta.autoOrient;
  if (width > maxSide || height > maxSide) throw new MapInputError('Сторона карты превышает 16 384 пикселя.');
  // Force a real decode before committing the source. Never forward EXIF or embedded thumbnails.
  const preview = await decode(source).autoOrient()
    .resize(2048, 2048, { fit: 'inside', withoutEnlargement: true })
    .webp({ quality: 85 }).toBuffer().catch(() => { throw new MapInputError('Не удалось прочитать изображение карты.'); });
  return { width, height, preview };
}

function region(grid: Grid, width: number, height: number, level: number, col: number, row: number) {
  const { cols, rows, cellPx, offsetX, offsetY } = grid;
  if (![level, col, row, cols, rows].every(Number.isSafeInteger) || level < 0 || col < 0 || row < 0
    || cols < 1 || rows < 1 || cols > maxAxis || rows > maxAxis || ![cellPx, offsetX, offsetY].every(Number.isFinite)
    || cellPx < 1 || offsetX < 0 || offsetY < 0
    || offsetX + cols * cellPx > width + 0.5 || offsetY + rows * cellPx > height + 0.5) return;
  const w = cols * cellPx, h = rows * cellPx;
  const layer = buildLevels(Math.round(w), Math.round(h), tileSize)[level];
  if (!layer || col >= layer.cols || row >= layer.rows) return;
  const span = tileSize / layer.scale;
  // Snap absolute source edges once. A fractional crop can differ from its
  // rounded pyramid width by one pixel. Reserve at least one for the last tile.
  function axis(offset: number, length: number, limit: number, index: number, count: number) {
    const end = Math.min(limit, Math.round(offset + length));
    const edge = (i: number) => i === count ? end : Math.min(Math.round(offset) + i * span, end - 1);
    return [edge(index), edge(index + 1) - edge(index)] as const;
  }
  const [left, sourceWidth] = axis(offsetX, w, width, col, layer.cols);
  const [top, sourceHeight] = axis(offsetY, h, height, row, layer.rows);
  return {
    crop: { left, top, width: sourceWidth, height: sourceHeight },
    width: Math.min(tileSize, layer.width - col * tileSize),
    height: Math.min(tileSize, layer.height - row * tileSize),
  };
}

type Tile = NonNullable<ReturnType<typeof region>>;

// Freeze the tile's visibility before the first await. Work in source pixels
// so that a fractional offset and cell size don't cause two rounding errors.
function visibility(tile: Tile, grid: Grid, revealed?: ReadonlySet<number>) {
  if (revealed === undefined) return { key: 'gm' };
  if (!revealed.size) return;
  const { cols, rows, cellPx, offsetX, offsetY } = grid;
  const { left, top, width, height } = tile.crop;
  const edges = (count: number, start: number, size: number) =>
    Array.from({ length: count + 1 }, (_, i) => Math.max(0, Math.min(size, start + i * cellPx)));
  const xs = edges(cols, offsetX - left, width), ys = edges(rows, offsetY - top, height);
  const mask = Buffer.alloc(cols * rows);
  let open = 0, hidden = 0;
  for (let y = 0; y < rows; y++) {
    if (ys[y] === ys[y + 1]) continue;
    for (let x = 0; x < cols; x++) {
      if (xs[x] === xs[x + 1]) continue;
      const index = y * cols + x;
      if (revealed.has(index)) {
        if (Math.round(xs[x]!) < Math.round(xs[x + 1]!) && Math.round(ys[y]!) < Math.round(ys[y + 1]!)) open++;
      } else { mask[index] = 1; hidden++; }
    }
  }
  if (!open) return;
  if (!hidden) return { key: 'open' };
  return { key: hash(mask), mask, xs, ys };
}

type Fog = NonNullable<ReturnType<typeof visibility>>;

async function masked(image: ReturnType<typeof decode>, size: Pick<Tile, 'width' | 'height'>, fog: Fog, scale = 1) {
  if (!fog.mask) return image;
  // Erase RGB as well as alpha *before* any resampling or lossy encoding.
  // A sharp composite on a resize pipeline would run after the resize.
  const raw = await image.ensureAlpha().raw().toBuffer();
  const { width, height } = size;
  const { xs, ys, mask } = fog;
  let cleared = 0;
  for (let y = 0; y < ys.length - 1; y++) {
    for (let x = 0; x < xs.length - 1; x++) {
      if (!mask[y * (xs.length - 1) + x]) continue;
      // A source pixel straddling a fog edge belongs to the hidden side.
      const left = Math.floor(xs[x]! * scale), right = Math.ceil(xs[x + 1]! * scale);
      for (let line = Math.floor(ys[y]! * scale); line < ys[y + 1]! * scale; line++) {
        raw.fill(0, (line * width + left) * 4, (line * width + right) * 4);
        // Give WebSocket commands a turn every 16 MiB on large overview tiles.
        cleared += right - left;
        if (cleared >= 4 * 1024 * 1024) {
          cleared = 0;
          await setImmediate();
        }
      }
    }
  }
  return sharp(raw, { raw: { width, height, channels: 4 }, limitInputPixels: maxSide ** 2 });
}

async function render(source: Uint8Array, tile: Tile, fog: Fog) {
  const image = await masked(decode(source).autoOrient().extract(tile.crop), tile.crop, fog);
  return image.resize(tile.width, tile.height, { fit: 'fill' }).webp({ quality: 85, effort: 3 }).toBuffer();
}

async function renderLegacy(source: string, tile: Tile, scale: number, frame: Fog, fog: Fog) {
  const image = decode(Buffer.from(source.slice(jpegPrefix.length), 'base64'));
  const meta = await image.metadata();
  const { width, height } = meta.autoOrient;
  if (meta.format !== 'jpeg' || width > maxSide || height > maxSide) return;
  // Legacy boards center the JPEG with object-fit: contain. Project cell edges
  // back onto the oriented original, including the empty margins on either side.
  const step = Math.max(width / defaultGrid.cols, height / defaultGrid.rows);
  const edges = (length: number, count: number) => Array.from({ length: count + 1 }, (_, i) =>
    Math.min(length, Math.max(0, length / 2 + step * (i - count / 2))));
  const projected = frame.mask ? {
    ...frame, xs: edges(width, defaultGrid.cols), ys: edges(height, defaultGrid.rows),
  } : frame;
  const original = await masked(image.autoOrient(), meta.autoOrient, projected);
  const fitted = original.resize(legacyWidth * scale, legacyHeight * scale, {
    fit: 'contain', background: '#00000000',
  }).extract({ left: tile.crop.left * scale, top: tile.crop.top * scale, width: tile.width, height: tile.height });
  // Upscaling a small JPEG can spread alpha several pixels past a cell edge.
  const clipped = await masked(fitted, tile, fog, scale);
  return clipped.webp({ quality: 85, effort: 3 }).toBuffer();
}

/** Original images and GM metadata survive restarts. Rendered tiles are disposable. */
export class MapTiles {
  #db: DatabaseSync;
  #libraryKeys = new Map<string, string>();
  #thumbs = new Map<string, Promise<Buffer>>();
  #cache = new Map<string, Buffer>();
  #bytes = 0;
  #pending = new Map<string, Promise<Buffer | undefined>>();
  #queue = Promise.resolve();
  #importBytes = 0;

  constructor(db: DatabaseSync) {
    this.#db = db;
    createTable(db, 'map_sources');
  }

  // Even a small compressed upload or zoomed-out tile can decode to 16k × 16k.
  // Serialize the heavy work and let the next request proceed after a failure.
  #enqueue<T>(run: () => Promise<T>) {
    const job = this.#queue.then(run);
    this.#queue = job.then(() => {}, () => {});
    return job;
  }

  info(id: string): MapInfo | undefined {
    const row = this.#db.prepare('SELECT width, height, uvtt FROM map_sources WHERE id=?').get(id);
    if (!row) return;
    return {
      width: Number(row.width), height: Number(row.height),
      ...(row.uvtt ? { uvtt: JSON.parse(String(row.uvtt)) } : {}),
    };
  }

  hasGeometry(id: string) {
    return !!this.#db.prepare('SELECT 1 FROM map_sources WHERE id=? AND uvtt IS NOT NULL').get(id);
  }

  // Raw .dd2vtt uploads and a restored ZIP use different asset IDs. The
  // archive's canonical key identifies the same raster + geometry in both.
  libraryKey(id: string) {
    const cached = this.#libraryKeys.get(id);
    if (cached) return cached;
    const row = this.#db.prepare('SELECT source, uvtt FROM map_sources WHERE id=? AND uvtt IS NOT NULL').get(id);
    const key = row ? uvttId(hash(row.source as Uint8Array), String(row.uvtt)) : id;
    this.#libraryKeys.set(id, key);
    return key;
  }

  async preview(id: string) {
    const row = this.#db.prepare('SELECT preview FROM map_sources WHERE id=?').get(id);
    if (!row) throw Error('Карта не найдена.');
    return url(row.preview as Uint8Array);
  }

  /** A small picture for the list of scenes. The same map often stands under several of them. */
  thumb(id: string): Promise<Buffer> {
    let made = this.#thumbs.get(id);
    if (!made) {
      const row = this.#db.prepare('SELECT preview FROM map_sources WHERE id=?').get(id);
      if (!row) return Promise.reject(Error('Карта не найдена.'));
      made = this.#enqueue(() => decode(Buffer.from(row.preview as Uint8Array)).resize(720, 720, { fit: 'inside', withoutEnlargement: true }).webp({ quality: 80 }).toBuffer());
      this.#thumbs.set(id, made);
      made.catch(() => this.#thumbs.delete(id));
      if (this.#thumbs.size > maxThumbs) this.#thumbs.delete(this.#thumbs.keys().next().value!);
    }
    return made;
  }

  async import(data: Buffer, uvtt: boolean) {
    if (data.length > maxMapBytes) throw new MapInputError('Размер файла карты превышает 160 МиБ.');
    if (this.#importBytes + data.length > maxMapBytes) throw new MapInputError('Дождитесь загрузки предыдущей карты.');
    // Hash the whole upload. Two UVTT exports can share an image but have different walls.
    const id = hash(data);
    const saved = this.info(id);
    if (saved && !!saved.uvtt === uvtt) return { id, ...saved, preview: await this.preview(id) };
    this.#importBytes += data.length;
    return this.#enqueue(async () => {
      let source = data, geometry: MapInfo['uvtt'];
      if (uvtt) {
        const { image, ...map } = parseUvtt(data.toString('utf8'));
        source = Buffer.from(image.slice(image.indexOf(',') + 1), 'base64');
        geometry = map;
      }
      const { width, height, preview } = await inspect(source, uvtt);
      this.#db.prepare('INSERT OR IGNORE INTO map_sources (id, width, height, uvtt, preview, source) VALUES (?, ?, ?, ?, ?, ?)')
        .run(id, width, height, geometry ? JSON.stringify(geometry) : null, preview, source);
      return { id, width, height, preview: url(preview), ...(geometry && { uvtt: geometry }) };
    }).finally(() => { this.#importBytes -= data.length; });
  }

  async tile(id: string, grid: Grid, level: number, col: number, row: number, revealed?: ReadonlySet<number>) {
    const size = this.#db.prepare('SELECT width, height FROM map_sources WHERE id=?').get(id);
    if (!size) return;
    const tile = region(grid, Number(size.width), Number(size.height), level, col, row);
    if (!tile) return;
    const fog = visibility(tile, grid, revealed);
    if (!fog) return;
    const key = [id, grid.cols, grid.rows, grid.cellPx, grid.offsetX, grid.offsetY, level, col, row, fog.key].join('/');
    return this.#cached(key, () => {
      const source = this.#db.prepare('SELECT source FROM map_sources WHERE id=?').get(id)!.source as Uint8Array;
      return render(source, tile, fog);
    });
  }

  async legacyTile(hash: string, source: string, level: number, col: number, row: number, revealed: ReadonlySet<number>) {
    if (!revealed?.size || !source || source.length > 3_500_000 || !source.startsWith(jpegPrefix + '/9j/')) return;
    const tile = region(defaultGrid, legacyWidth, legacyHeight, level, col, row);
    if (!tile) return;
    const fog = visibility(tile, defaultGrid, revealed);
    if (!fog) return;
    // The resize samples the entire frame, including neighbours across a tile seam.
    const frame = visibility(legacyFrame, defaultGrid, revealed)!;
    const key = ['legacy', hash, level, col, row, frame.key].join('/');
    // Old saves were accepted without a pixel decode. Corrupt JPEGs stay hidden.
    return this.#cached(key, () =>
      renderLegacy(source, tile, 1 / 2 ** level, frame, fog).catch(() => undefined));
  }

  async #cached(key: string, run: () => Promise<Buffer | undefined>) {
    const hit = this.#cache.get(key);
    if (hit) {
      this.#cache.delete(key);
      this.#cache.set(key, hit);
      return hit;
    }
    const pending = this.#pending.get(key);
    if (pending) return pending;
    // Defer even the SQLite blob read until this request gets its turn.
    if (this.#pending.size >= 128) return;
    const job = this.#enqueue(async () => {
      const bytes = await run();
      if (!bytes) return;
      this.#cache.set(key, bytes);
      this.#bytes += bytes.length;
      while (this.#bytes > cacheBytes || this.#cache.size > 512) {
        const oldest = this.#cache.keys().next().value!;
        this.#bytes -= this.#cache.get(oldest)!.length;
        this.#cache.delete(oldest);
      }
      return bytes;
    }).finally(() => this.#pending.delete(key));
    this.#pending.set(key, job);
    return job;
  }
}
