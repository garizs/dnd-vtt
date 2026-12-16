import sharp from 'sharp';
import { describe, expect, it } from 'vitest';
import { detectGrid, downscaleGray, rgbaToGray, type GrayImage } from '@vtt/shared/grid/detect.ts';
import { divisorCandidates, hintFromFilename } from '@vtt/shared/grid/filename.ts';
import { synthMap, type SynthOptions } from '@vtt/shared/grid/synth.ts';

function phaseError(a: number, b: number, cell: number): number {
  const d = Math.abs(a - b) % cell;
  return Math.min(d, cell - d);
}

function run(o: SynthOptions, name = 'map.png', gray?: GrayImage) {
  const img = gray ?? synthMap(o);
  return detectGrid({ name, width: o.width, height: o.height, gray: downscaleGray(img) });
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

describe('file name and divisors', () => {
  it('parses cols x rows and px tokens', () => {
    expect(hintFromFilename('Tavern_22x30_gridless.png', 3080, 4200)).toMatchObject({ cellPx: 140, cols: 22, rows: 30 });
    expect(hintFromFilename('cave 140ppi.jpg', 3000, 3000)).toMatchObject({ cellPx: 140, source: 'px-token' });
    expect(hintFromFilename('screenshot 1920x1080.png', 1920, 1080)).toBeNull();
    expect(hintFromFilename('map 30х40.png', 2100, 2800)).toMatchObject({ cols: 30, rows: 40 }); // Cyrillic х
    expect(hintFromFilename('map 30x40.png', 2100, 3500)).toBeNull(); // W/C ≠ H/R
  });

  it('lists divisors with common sizes first', () => {
    expect(divisorCandidates(4200, 2800)).toEqual([70, 100, 140, 200, 35, 40, 50, 56, 175, 280, 350]);
  });
});
