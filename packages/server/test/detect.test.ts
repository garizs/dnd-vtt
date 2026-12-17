import { DatabaseSync } from 'node:sqlite';
import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { CONFIDENCE_MIN, detectGrid, downscaleGray, rgbaToGray, type GrayImage } from '@vtt/shared/grid/detect.ts';
import { divisorCandidates, hintFromFilename } from '@vtt/shared/grid/filename.ts';
import { synthMap, type SynthOptions } from '@vtt/shared/grid/synth.ts';
import { suggestAlignment, type Alignment } from '@vtt/shared/table/calibration.ts';
import { MapTiles } from '../src/map-tiles.ts';

function phaseError(a: number, b: number, cell: number): number {
  const d = Math.abs(a - b) % cell;
  return Math.min(d, cell - d);
}

function run(o: SynthOptions, name = 'map.png', gray?: GrayImage) {
  const img = gray ?? synthMap(o);
  return detectGrid({ name, width: o.width, height: o.height, gray: downscaleGray(img) });
}

// Align the first line once. Do not wrap the error at the opposite edge:
// drifting by one or more complete cells must also fail.
function checkEdges(actual: Alignment, expected: SynthOptions, tolerance = 1) {
  for (const [offset, size] of [['offsetX', 'width'], ['offsetY', 'height']] as const) {
    const start = expected[offset] ?? 0;
    const last = Math.floor((expected[size] - start) / expected.cellPx);
    const first = actual[offset] + Math.round((start - actual[offset]) / actual.cellPx) * actual.cellPx;
    for (const i of [0, last]) {
      const delta = first + i * actual.cellPx - (start + i * expected.cellPx);
      expect(Math.abs(delta), offset + ' line ' + i).toBeLessThan(tolerance);
    }
  }
}

// Exercise the real server thumbnail path: JPEG input, WebP preview, and
// the worker's luminance conversion with the original dimensions.
async function preview(o: SynthOptions, width = o.width) {
  const pixels = Buffer.from(synthMap(o).data.map(v => Math.round(v * 255)));
  const jpeg = await sharp(pixels, { raw: { width: o.width, height: o.height, channels: 1 } })
    .resize({ width }).jpeg({ quality: 68 }).toBuffer();
  const db = new DatabaseSync(':memory:');
  try {
    const source = await new MapTiles(db).import(jpeg, false);
    const raw = await sharp(Buffer.from(source.preview.split(',')[1]!, 'base64')).raw().toBuffer({ resolveWithObject: true });
    const gray = rgbaToGray(raw.data, raw.info.width, raw.info.height, raw.info.channels);
    const map = { name: 'map.jpg', width: source.width, height: source.height, gray };
    const guess = detectGrid(map);
    return { guess, aligned: suggestAlignment(map, guess) };
  } finally { db.close(); }
}

type Case = [string, SynthOptions];
const cases: Case[] = [
  ['70 px, thin dark lines', { width: 1400, height: 1050, cellPx: 70, offsetX: 0, offsetY: 0 }],
  ['100 px with offset', { width: 1500, height: 1200, cellPx: 100, offsetX: 37, offsetY: 61 }],
  ['140 px light lines', { width: 1680, height: 1400, cellPx: 140, offsetX: 20, offsetY: 5, darkLines: false }],
  ['fractional 93.7 px', { width: 1500, height: 1124, cellPx: 93.7, offsetX: 11.3, offsetY: 47.9 }],
  ['faint lines α 0.2 on busy texture', { width: 1400, height: 1400, cellPx: 70, lineAlpha: 0.2, texture: 0.6, offsetX: 3, offsetY: 9 }],
  ['thick 3 px lines, 200 px', { width: 2000, height: 1600, cellPx: 200, lineWidth: 3, offsetX: 100, offsetY: 0 }],
  ['256 px', { width: 2560, height: 2048, cellPx: 256 }],
  ['small 40 px cells', { width: 1200, height: 800, cellPx: 40, offsetX: 7, offsetY: 7 }],
  ['grid only in the middle third', { width: 1500, height: 1500, cellPx: 75, gridRegion: { x0: 0.33, y0: 0.33, x1: 0.67, y1: 0.67 }, lineAlpha: 0.6 }],
  ['grid only in the left half', { width: 1600, height: 1200, cellPx: 80, gridRegion: { x0: 0, y0: 0, x1: 0.5, y1: 1 } }],
  ['jpeg blocking + grid', { width: 1400, height: 1050, cellPx: 70, jpegBlocks: 0.08, offsetX: 30, offsetY: 30 }],
];

describe('grid detection on synthetic maps', () => {
  for (const [title, o] of cases) {
    it(title, () => {
      const g = run(o);
      expect(g.method).toBe('image');
      expect(Math.abs(g.cellPx - o.cellPx) / o.cellPx).toBeLessThan(0.01);
      expect(phaseError(g.offsetX, o.offsetX ?? 0, o.cellPx)).toBeLessThan(1.5);
      expect(phaseError(g.offsetY, o.offsetY ?? 0, o.cellPx)).toBeLessThan(1.5);
    });
  }

  it('downscales a 6000 px map and still finds 140 px', { timeout: 60_000 }, () => {
    const o: SynthOptions = { width: 6020, height: 4200, cellPx: 140, offsetX: 50, offsetY: 20, lineWidth: 3 };
    const g = run(o);
    expect(g.method).toBe('image');
    expect(g.cellPx).toBe(140); // snapped to a divisor of gcd(6020, 4200) = 140
    expect(phaseError(g.offsetX, 50, 140)).toBeLessThan(2);
    expect(phaseError(g.offsetY, 20, 140)).toBeLessThan(2);
  });

  it('survives a real JPEG round trip (quality 60)', async () => {
    const o: SynthOptions = { width: 1400, height: 1050, cellPx: 70, offsetX: 12, offsetY: 40, lineAlpha: 0.35 };
    const img = synthMap(o);
    const u8 = Buffer.from(img.data.map((v) => Math.round(v * 255)));
    const jpg = await sharp(u8, { raw: { width: o.width, height: o.height, channels: 1 } }).jpeg({ quality: 60 }).toBuffer();
    const raw = await sharp(jpg).raw().toBuffer({ resolveWithObject: true });
    const gray = rgbaToGray(raw.data, raw.info.width, raw.info.height, raw.info.channels);
    const g = run(o, 'map.jpg', gray);
    expect(g.method).toBe('image');
    expect(g.cellPx).toBe(70);
    expect(phaseError(g.offsetX, 12, 70)).toBeLessThan(1.5);
  });

  it('reports no grid on a map without one', () => {
    for (const seed of [1, 2, 3]) {
      const g = run({ width: 1400, height: 1050, cellPx: 0, seed });
      expect(g.image.confidence).toBeLessThan(0.25);
      expect(g.method).toBe('divisor'); // gcd 350 → divisors 35, 50, 70, 175, 350
    }
  });

  it('does not take JPEG 8×8 blocks for a grid', () => {
    const g = run({ width: 1400, height: 1056, cellPx: 0, jpegBlocks: 0.15 });
    expect(g.image.confidence).toBeLessThan(0.25);
  });

  it('trusts a verified «C x R» file name', () => {
    const g = run({ width: 2100, height: 2800, cellPx: 70, offsetX: 0, offsetY: 0 }, 'Forest Camp 30x40.jpg');
    expect(g.method).toBe('filename');
    expect(g.cellPx).toBe(70);
    expect([g.cols, g.rows]).toEqual([30, 40]);
  });
});

describe('fine printed grids and far-edge alignment', () => {
  const printed = {
    width: 1080, height: 840, cellPx: 28, offsetX: 9.5, offsetY: 17,
    texture: 0.5, noise: 0.04, lineWidth: 1.3, lineAlpha: 0.3, seed: 7,
  };
  it('prefers shifted 28 px lines to the tempting 30 px divisor of a 1080 × 840 raster', () => {
    const guess = run(printed);
    expect(guess).toMatchObject({ method: 'image', cellPx: 28, snappedToDivisor: false });
    checkEdges(guess, printed, 0.5);
    const blank = run({ ...printed, cellPx: 0 });
    expect(blank).toMatchObject({ method: 'divisor', cellPx: 30 });
    expect(blank.image.confidence).toBeLessThan(CONFIDENCE_MIN);
  });

  it.each([22, 24.375, 28, 28.67, 29.8, 53.125])('finds a partial %s px grid with margins and a legend', cellPx => {
    const o = { ...printed, width: 1354, height: 904, cellPx, offsetX: 8.25, offsetY: 12.5,
      gridRegion: { x0: 0.07, y0: 0.08, x1: 0.75, y1: 0.88 },
      texture: 0.55, rooms: 20, noise: 0.05, lineAlpha: 0.24, seed: 16, jpegBlocks: 0.04 };
    const g = run(o);
    expect(g.method).toBe('image');
    checkEdges(g, o);
  });

  it.each([false, true])('centres high-contrast strokes between pixels, dark lines = %s', darkLines => {
    const o = { ...printed, width: 628, height: 540, offsetX: 6.25, offsetY: 7.5,
      lineWidth: 1.5, lineAlpha: 0.86, texture: 0.43, noise: 0.06, seed: 3, darkLines };
    const g = run(o);
    expect(g.method).toBe('image');
    checkEdges(g, o, 0.5);
  });

  it('does not force a nearby divisor or pixel label when either would drift by seven pixels', async () => {
    const o = { ...printed, width: 2800, height: 1680, cellPx: 27.93, offsetY: 14, lineAlpha: 0.35, seed: 8 };
    const { guess, aligned } = await preview(o);
    expect(guess).toMatchObject({ method: 'image', snappedToDivisor: false });
    checkEdges(aligned, o, 0.5);
    const named = run(o, 'camp 28px.png');
    expect(named.method).toBe('image');
    checkEdges(named, o, 0.5);
  });

  it('keeps both edges aligned after fractional resizing, JPEG compression and rounded WebP thumbnail sizing', async () => {
    const o = { ...printed, width: 2352, height: 1344, offsetY: 14, lineAlpha: 0.35, seed: 8 };
    const { aligned } = await preview(o, 2471);
    const scale = 2471 / o.width;
    expect(aligned.method).toBe('image');
    checkEdges(aligned, { ...o, width: 2471, height: 1412, cellPx: o.cellPx * scale,
      offsetX: o.offsetX * scale, offsetY: o.offsetY * scale });
  });

  it.each(['horizontal', 'vertical'] as const)('rejects %s ruled lines without a matching second axis', lines => {
    const g = run({ ...printed, lines });
    expect(g.method).not.toBe('image');
    expect(g.image.confidence).toBeLessThan(CONFIDENCE_MIN);
  });

  it('rejects JPEG block harmonics and textured maps without lines', async () => {
    for (const seed of [1, 3, 4, 7]) {
      const g = run({ width: 560, height: 420, cellPx: 0, jpegBlocks: 0.1, texture: 0.45, noise: 0.04, seed });
      expect(g.image.confidence).toBeLessThan(CONFIDENCE_MIN);
    }
    const { guess } = await preview({ ...printed, cellPx: 0 });
    expect(guess.image.confidence).toBeLessThan(CONFIDENCE_MIN);
  });
});

describe('file name and divisors', () => {
  it('parses cols x rows and px tokens', () => {
    expect(hintFromFilename('Tavern_22x30_gridless.png', 3080, 4200)).toMatchObject({ cellPx: 140, cols: 22, rows: 30 });
    expect(hintFromFilename('cave 140ppi.jpg', 3000, 3000)).toMatchObject({ cellPx: 140, source: 'px-token' });
    expect(hintFromFilename('camp 28px.png', 1138, 862)).toMatchObject({ cellPx: 28, source: 'px-token' });
    expect(hintFromFilename('screenshot 1920x1080.png', 1920, 1080)).toBeNull();
    expect(hintFromFilename('map 30х40.png', 2100, 2800)).toMatchObject({ cols: 30, rows: 40 }); // Cyrillic х
    expect(hintFromFilename('map 30x40.png', 2100, 3500)).toBeNull(); // W/C ≠ H/R
  });

  it('lists divisors with common sizes first', () => {
    expect(divisorCandidates(4200, 2800)).toEqual([70, 100, 140, 200, 35, 40, 50, 56, 175, 280, 350]);
  });
});
