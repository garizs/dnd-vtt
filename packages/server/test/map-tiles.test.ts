import { createHash } from 'node:crypto';
import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MapTiles } from '../src/map-tiles.ts';
import { defaultGrid } from '@vtt/shared/table/protocol.ts';

let db: DatabaseSync, maps: MapTiles;
beforeEach(() => {
  db = new DatabaseSync(':memory:');
  maps = new MapTiles(db);
});
afterEach(() => { db.close(); });

const grid = { ...defaultGrid, cols: 2, rows: 1, cellPx: 32 };
const raster = (width = 64, height = 32, background = '#00ff00') =>
  sharp({ create: { width, height, channels: 3, background } });
const previewImage = (url: string) => sharp(Buffer.from(url.split(',')[1]!, 'base64'));
const uvtt = (image: Buffer, wallX = 1) => Buffer.from(JSON.stringify({
  format: 0.3, image: image.toString('base64'),
  resolution: { map_size: { x: 2, y: 1 }, pixels_per_grid: 32, map_origin: { x: 0, y: 0 } },
  line_of_sight: [[{ x: wallX, y: 0 }, { x: wallX, y: 1 }]], notes: 'private',
}));
async function pixel(tile: Buffer, left: number, top: number) {
  const raw = await sharp(tile).extract({ left, top, width: 1, height: 1 }).ensureAlpha().raw().toBuffer();
  return [...raw];
}

describe('map originals', () => {
  it.each(['png', 'jpeg', 'webp'] as const)('keeps the original %s and reopens it without a warm cache', async format => {
    const source = await raster(4096, 64).toFormat(format).toBuffer();
    const saved = await maps.import(source, false);
    const { id, preview } = saved;
    expect(id).toBe(createHash('sha256').update(source).digest('hex'));
    expect(preview).toMatch(/^data:image\/webp;base64,/);
    expect(await previewImage(preview).metadata()).toMatchObject({ width: 2048, height: 32, format: 'webp' });
    const reopened = new MapTiles(db);
    expect(reopened.info(id)).toEqual({ width: 4096, height: 64 });
    expect(await reopened.preview(id)).toBe(preview);
    expect(await reopened.import(source, false)).toEqual(saved);
    const rows = db.prepare('SELECT source FROM map_sources').all();
    expect(rows).toHaveLength(1);
    expect(source.equals(rows[0]!.source as Uint8Array)).toBe(true);
    const tile = await reopened.tile(id, grid, 0, 0, 0);
    expect(await sharp(tile!).metadata()).toMatchObject({ width: 64, height: 32, format: 'webp' });
  });

  it('keeps separate UVTT geometry for the same image and omits the embedded raster and extra fields', async () => {
    const source = await raster().png().toBuffer();
    const a = await maps.import(uvtt(source), true);
    const b = await maps.import(uvtt(source, 1.5), true);
    expect(a.id).not.toBe(b.id);
    expect(a.uvtt).toMatchObject({ grid: { cellPx: 32 }, walls: [{ from: { x: 1 } }] });
    expect(a.uvtt).not.toHaveProperty('image');
    expect(JSON.stringify(a)).not.toContain('private');
    expect(new MapTiles(db).info(b.id)?.uvtt?.walls[0]?.from.x).toBe(1.5);
    expect(await maps.tile(a.id, grid, 0, 0, 0)).toEqual(await maps.tile(b.id, grid, 0, 0, 0));
    await expect(maps.import(uvtt(source), false)).rejects.toThrow();
  });

  it('orients JPEG before preview, calibration and crop, and never returns source EXIF', async () => {
    const source = await raster().composite([{ input: {
      create: { width: 32, height: 32, channels: 3, background: '#ff0000' },
    }, left: 0, top: 0 }]).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const { id, preview } = await maps.import(source, false);
    expect(maps.info(id)).toEqual({ width: 32, height: 64 });
    expect(await previewImage(preview).metadata()).toMatchObject({ width: 32, height: 64 });
    const tile = await maps.tile(id, { ...grid, cols: 1, offsetY: 32 }, 0, 0, 0);
    expect((await pixel(tile!, 16, 16))[1]).toBeGreaterThan(230);
    expect((await sharp(tile!).metadata()).exif).toBeUndefined();
    await expect(maps.import(uvtt(source), true)).rejects.toThrow(/EXIF/);
  });

  it('rejects bad data, excessive dimensions, unsupported formats and animations before saving', async () => {
    const png = await raster().png().toBuffer();
    const animated = await sharp(Buffer.from([255, 0, 0, 0, 255, 0]), {
      raw: { width: 1, height: 2, pageHeight: 1, channels: 3 },
    }).webp({ delay: [50, 50] }).toBuffer();
    const apng = Buffer.concat([png.subarray(0, 33), Buffer.from('000000086163544c0000000200000000f38d9370', 'hex'), png.subarray(33)]);
    for (const bytes of [
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>'), png.subarray(0, png.length >> 1),
      await raster(16_385, 1).png().toBuffer(), await raster().gif().toBuffer(), animated, apng,
    ]) await expect(maps.import(bytes, false)).rejects.toThrow();
    await expect(maps.import(Buffer.from('{private'), true)).rejects.toThrow(/Universal VTT/);
    expect(db.prepare('SELECT id FROM map_sources').all()).toEqual([]);
  });
});

describe('calibrated map tiles', () => {
  it('crops from the grid origin, invalidates moved crops and keeps odd-sized pyramid edges', async () => {
    const source = await raster(2081, 715, '#ff0000').composite([{ input: {
      create: { width: 2049, height: 683, channels: 3, background: '#00ff00' },
    }, left: 32, top: 32 }]).png().toBuffer();
    const { id } = await maps.import(source, false);
    const board = { ...grid, cols: 3, cellPx: 683, offsetX: 32, offsetY: 32 };
    for (const [level, col, width, height] of [
      [0, 0, 1024, 683], [0, 2, 1, 683], [1, 1, 1, 342], [2, 0, 512, 171],
    ] as const) {
      const tile = await maps.tile(id, board, level, col, 0);
      expect(await sharp(tile!).metadata()).toMatchObject({ width, height, format: 'webp' });
      expect((await pixel(tile!, 0, 0))[1]).toBeGreaterThan(230);
    }
    const shifted = await maps.tile(id, { ...board, offsetX: 0, offsetY: 0 }, 0, 0, 0);
    expect((await pixel(shifted!, 0, 0))[0]).toBeGreaterThan(230);
    expect(await maps.tile(id, board, 3, 0, 0)).toBeUndefined();
    expect(await maps.tile(id, board, 0, 3, 0)).toBeUndefined();
  });

  it('does not issue any tile outside the map or for malformed indices and calibration', async () => {
    const { id } = await maps.import(await raster().png().toBuffer(), false);
    for (const n of [-1, 0.5, NaN, Infinity, Number.MAX_SAFE_INTEGER]) {
      expect(await maps.tile(id, grid, n, 0, 0)).toBeUndefined();
      expect(await maps.tile(id, grid, 0, n, 0)).toBeUndefined();
      expect(await maps.tile(id, grid, 0, 0, n)).toBeUndefined();
    }
    for (const bad of [{ cols: 1e12 }, { offsetX: -2 }, { offsetY: 1 }, { rows: 0 }, { cellPx: 0 }]) {
      expect(await maps.tile(id, { ...grid, ...bad }, 0, 0, 0)).toBeUndefined();
    }
    expect(await maps.tile('missing', grid, 0, 0, 0)).toBeUndefined();
  });

  it('honours calibration rounding at a half-pixel raster edge without losing the final tile', async () => {
    const { id } = await maps.import(await raster(1024, 512).png().toBuffer(), false);
    const board = { ...grid, cellPx: 512.25 };
    const edge = await maps.tile(id, board, 0, 1, 0, new Set([1]));
    expect(await sharp(edge!).metadata()).toMatchObject({ width: 1, height: 512 });
    expect(await maps.tile(id, board, 0, 1, 0, new Set([0]))).toBeUndefined();
    expect(await maps.tile(id, { ...board, cellPx: 512.251 }, 0, 0, 0)).toBeUndefined();
  });

  it('keeps simultaneous GM and fog variants separate even when the allowlist changes', async () => {
    const { id } = await maps.import(await raster().webp().toBuffer(), false);
    const open = new Set([1]);
    const gm = maps.tile(id, grid, 0, 0, 0);
    const right = maps.tile(id, grid, 0, 0, 0, open);
    const duplicate = maps.tile(id, grid, 0, 0, 0, open);
    open.delete(1);
    open.add(0);
    const left = maps.tile(id, grid, 0, 0, 0, open);
    expect(await right).toBe(await duplicate);
    expect(await maps.tile(id, grid, 0, 0, 0, open)).toBe(await left);
    for (const [tile, a, b] of [[await gm, 255, 255], [await right, 0, 255], [await left, 255, 0]] as const) {
      expect((await pixel(tile!, 10, 10))[3]).toBe(a);
      expect((await pixel(tile!, 45, 10))[3]).toBe(b);
    }
    expect(await maps.tile(id, grid, 0, 0, 0, new Set())).toBeUndefined();
    expect(await maps.tile(id, grid, 0, 0, 0, new Set([2]))).toBeUndefined();
  });

  it('makes changes under fog byte-invisible before and after downsampling across a tile seam', async () => {
    const board = { ...grid, cols: 3, rows: 2, cellPx: 513, offsetX: 5, offsetY: 7 };
    // Only index 4 is visible. It spans all four full-resolution tiles.
    const image = (secret: string) => raster(1544, 1033, secret).composite([{ input: {
      create: { width: 513, height: 513, channels: 3, background: '#00ff00' },
    }, left: 518, top: 520 }]).png().toBuffer();
    const a = await maps.import(await image('#ff0000'), false);
    const b = await maps.import(await image('#0000ff'), false);
    const visible = new Set([4]);
    for (const [level, col, row] of [[0, 0, 0], [0, 1, 0], [0, 0, 1], [0, 1, 1], [1, 0, 0]] as const) {
      const first = await maps.tile(a.id, board, level, col, row, visible);
      const second = await maps.tile(b.id, board, level, col, row, visible);
      expect(first!.equals(second!)).toBe(true);
    }
    const small = await maps.tile(a.id, board, 1, 0, 0, visible);
    expect((await pixel(small!, 355, 350))[1]).toBeGreaterThan(230);
    expect((await pixel(small!, 10, 10))[3]).toBe(0);
    expect(await maps.tile(a.id, board, 0, 1, 1, new Set([0, 1, 2, 3]))).toBeUndefined();
  });

  it('hides pixels overlapping a fractional fog boundary in either direction', async () => {
    const { id } = await maps.import(await raster().png().toBuffer(), false);
    const board = { ...grid, cellPx: 21.4, offsetX: 0.4 };
    for (const index of [0, 1]) {
      const tile = await maps.tile(id, board, 0, 0, 0, new Set([index]));
      expect((await pixel(tile!, 21, 5))[3]).toBe(0);
      expect((await pixel(tile!, index ? 33 : 7, 5))[3]).toBe(255);
    }
  });
});

describe('legacy JPEG tiles under fog', () => {
  const jpeg = (bytes: Buffer) => 'data:image/jpeg;base64,' + bytes.toString('base64');
  const id = (source: string) => createHash('sha256').update(source).digest('hex');

  it('keeps a seam-crossing cell visible at both levels, with no bytes influenced by the hidden JPEG blocks', async () => {
    // Align the visible rectangle to JPEG blocks so both decoded interiors are identical.
    const legacy = async (secret: string) => jpeg(await raster(256, 144, secret).composite([{ input: {
      create: { width: 16, height: 16, channels: 3, background: '#00ff00' },
    }, left: 160, top: 16 }]).jpeg({ quality: 100, chromaSubsampling: '4:4:4' }).toBuffer());
    const a = await legacy('#ff0000'), b = await legacy('#0000ff');
    const open = new Set([1 * 16 + 10]);
    for (const [level, col, width, height, x, y] of [
      [0, 0, 1024, 900, 1017, 150], [0, 1, 576, 900, 26, 150], [1, 0, 800, 450, 525, 75],
    ] as const) {
      const tile = await maps.legacyTile(id(a), a, level, col, 0, open);
      const other = await maps.legacyTile(id(b), b, level, col, 0, open);
      expect(tile!.equals(other!)).toBe(true);
      expect(await sharp(tile!).metadata()).toMatchObject({ format: 'webp', width, height });
      expect((await pixel(tile!, x, y))[1]).toBeGreaterThan(230);
      expect((await pixel(tile!, x, level ? 49 : 99))[3]).toBe(0);
    }
  });

  it('centers an old square map within the board like the GM image, leaving its margins transparent', async () => {
    const source = jpeg(await raster(180, 180).jpeg().toBuffer());
    const tile = await maps.legacyTile(id(source), source, 0, 0, 0, new Set([3]));
    expect((await pixel(tile!, 325, 50))[3]).toBe(0);
    expect((await pixel(tile!, 375, 50))[3]).toBe(255);
    expect((await pixel(tile!, 425, 50))[3]).toBe(0);
  });

  it('orients, strips metadata and caches different projections independently of later allowlist edits', async () => {
    const source = jpeg(await raster(90, 160).composite([{ input: {
      create: { width: 45, height: 160, channels: 3, background: '#ff0000' },
    }, left: 0, top: 0 }]).withMetadata({ orientation: 6 }).jpeg().toBuffer());
    const open = new Set([0]);
    const load = () => maps.legacyTile(id(source), source, 1, 0, 0, open);
    const first = load(), duplicate = load();
    open.clear();
    expect(await load()).toBeUndefined();
    open.add(143);
    const last = await load();
    expect(await first).toBe(await duplicate);
    expect(await load()).toBe(last);
    expect((await sharp((await first)!).metadata()).exif).toBeUndefined();
    expect((await pixel((await first)!, 25, 25))[0]).toBeGreaterThan(230);
    expect((await pixel((await first)!, 775, 425))[3]).toBe(0);
    expect((await pixel(last!, 25, 25))[3]).toBe(0);
    expect((await pixel(last!, 775, 425))[1]).toBeGreaterThan(230);
    expect(db.prepare('SELECT id FROM map_sources').all()).toEqual([]);
  });

  it('returns no bytes for fully covered tiles, invalid indices or malformed data from an old save', async () => {
    const source = jpeg(await raster(160, 90).jpeg().toBuffer());
    for (const [level, col, row] of [[0, 1, 0], [0, 0, 1], [0, -1, 0], [2, 0, 0], [0.5, 0, 0]] as const) {
      expect(await maps.legacyTile(id(source), source, level, col, row, new Set([0]))).toBeUndefined();
    }
    for (const bad of ['', 'data:image/jpeg;base64,/9j/bWFw', jpeg(await raster().png().toBuffer())]) {
      expect(await maps.legacyTile(id(bad), bad, 0, 0, 0, new Set([0]))).toBeUndefined();
    }
  });
});
