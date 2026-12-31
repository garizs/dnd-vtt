import { describe, expect, it } from 'vitest';
import { detectGrid } from '../grid/detect.ts';
import { synthMap } from '../grid/synth.ts';
import { fitGrid, printedStep, scaleGrid, suggestAlignment, suggestedFeet } from './calibration.ts';
import { distance } from './distance.ts';
import { defaultGrid, grid } from './protocol.ts';

describe('table calibration in original image pixels', () => {
  const size = { width: 1600, height: 900 };
  it('counts complete cells from the first crossing and preserves the line style', () => {
    const settings = { ...defaultGrid, offsetX: 3.75, offsetY: 9.125, cellPx: 75.25, color: '#bc5432', opacity: 0, thickness: 2.5 };
    expect(fitGrid(size, settings)).toEqual({ ...settings, cols: 21, rows: 11 });
  });

  it('allows exactly half a pixel for the rounded UVTT raster at both edges', () => {
    const source = { width: 401, height: 301 };
    const settings = { ...defaultGrid, cellPx: 100.25, offsetX: 0.5, offsetY: 0.75 };
    expect(fitGrid(source, settings)).toMatchObject({ cols: 4, rows: 3 });
    expect(fitGrid(source, { ...settings, offsetX: 0.501, offsetY: 0.751 })).toMatchObject({ cols: 3, rows: 2 });
  });

  it('rejects invalid drafts, empty maps, and counts above the protocol limit', () => {
    for (const patch of [{ cellPx: NaN }, { cellPx: 0 }, { cellPx: -1 }, { cellPx: 901 },
      { offsetX: -1 }, { offsetY: 801 }, { thickness: 6 }, { opacity: Infinity }]) {
      expect(fitGrid(size, { ...defaultGrid, ...patch })).toBeNull();
    }
    expect(fitGrid({ width: 20000, height: 100 }, defaultGrid)).toMatchObject({ cols: 200, rows: 1 });
    expect(fitGrid({ width: 20100, height: 100 }, defaultGrid)).toBeNull();
    expect(fitGrid({ width: 100, height: 20100 }, defaultGrid)).toBeNull();
  });

  it('uses the original dimensions for filename hints including pixel tokens', () => {
    const source = { width: 4210, height: 2800, name: 'Роща 30×20.webp' };
    const alignment = suggestAlignment(source);
    expect(alignment).toMatchObject({ cellPx: 140, method: 'filename' });
    expect(fitGrid(source, { ...defaultGrid, ...alignment })).toMatchObject({ cols: 30, rows: 20 });
    expect(suggestAlignment({ ...source, name: 'Двор 200ppi.png' })).toMatchObject({ cellPx: 200, method: 'filename' });
  });

  it('detects cells smaller than 30 px on the preview without scaling the result twice', () => {
    const source = { width: 5000, height: 3750, name: 'Площадь.webp' };
    const gray = synthMap({ width: 1000, height: 750, cellPx: 25, offsetX: 7, offsetY: 11 });
    const alignment = suggestAlignment(source, detectGrid({ ...source, gray }));
    expect(alignment).toMatchObject({ method: 'image', cellPx: 125 });
    expect(Math.abs(alignment.offsetX - 35)).toBeLessThan(3);
    expect(Math.abs(alignment.offsetY - 55)).toBeLessThan(3);
    expect(fitGrid(source, { ...defaultGrid, ...alignment })).toMatchObject({ cols: 39, rows: 29 });
  });

  it('толщина нарисованной линии не стоит карте последнего столбца', () => {
  const source = { name: 'Карта.png', width: 1400, height: 980 }, guess = { method: 'image' as const, cellPx: 70, offsetX: 0.7, offsetY: 1.5, confidence: 1, snapped: false };
  const alignment = suggestAlignment(source, guess as never);
  expect(alignment).toMatchObject({ cellPx: 70, offsetX: 0, offsetY: 0 });
  expect(fitGrid(source, { ...defaultGrid, ...alignment })).toMatchObject({ cols: 20, rows: 14 });
  // The picture has a margin: its cells do begin further in.
  expect(suggestAlignment({ ...source, width: 1402 }, guess as never)).toMatchObject({ offsetX: 0.7, offsetY: 0 });
  });
});

// PHB 2014 p. 192. All game cells on a square map still measure five feet.
describe('printed and playable steps', () => {
  const source = { width: 560, height: 420 };
  const print = { ...defaultGrid, cellPx: 28 };

  it.each([
    [5, 28, 20, 15], [10, 14, 40, 30], [15, 28 / 3, 60, 45], [20, 7, 80, 60], [25, 5.6, 100, 75],
  ])('converts a %i ft printed pitch once without rounding the far edge', (feet, cellPx, cols, rows) => {
    const result = scaleGrid(source, print, feet);
    expect(result.grid).toMatchObject({ cellPx, cols, rows, offsetX: 0, offsetY: 0 });
    expect(distance([{ x: 0, y: 0 }, { x: 28 / cellPx, y: 0 }])).toBe(feet);
    expect(printedStep(result.grid!)).toBe(28);
    expect(result.grid!.printedFeet).toBe(feet === 5 ? undefined : feet);
  });

  it('keeps the original pixel offsets and counts complete game cells at a partial printed edge', () => {
    const result = scaleGrid({ width: 583, height: 432 }, { ...print, offsetX: 8.5, offsetY: 12 }, 10);
    expect(result.grid).toMatchObject({ cellPx: 14, offsetX: 8.5, offsetY: 12, cols: 41, rows: 30 });
  });

  it('offers 10 ft only for new unlabelled art, keeping explicit filename hints and legacy geometry', () => {
    for (const method of ['none', 'image', 'divisor'] as const) expect(suggestedFeet(undefined, method)).toBe(10);
    for (const name of ['Поле 20×15.jpg', 'Поле 100ppi.jpg', 'Поле 28px.png']) {
      const hint = suggestAlignment({ ...source, name });
      expect(suggestedFeet(undefined, hint.method)).toBe(5);
    }
    const initial = fitGrid(source, { ...print, cellPx: 29.333333333333332, opacity: 0 })!;
    expect(suggestedFeet(initial, 'image')).toBe(5);
    expect(scaleGrid({ ...source, initial }, initial, 5).grid).toStrictEqual(initial);
  });

  it('reopens custom decimal pitch and scale without corrupting a saved fractional game step', () => {
    const initial = scaleGrid(source, { ...print, cellPx: 51.34567890123456 }, 7.5).grid!;
    const settings = { ...initial, cellPx: printedStep(initial), opacity: 0 };
    expect(scaleGrid({ ...source, initial }, settings, suggestedFeet(initial, 'none')).grid)
      .toStrictEqual({ ...initial, opacity: 0 });
    const normal = scaleGrid({ ...source, initial }, settings, 5).grid!;
    expect(normal).not.toHaveProperty('printedFeet');
    expect(normal.cellPx).toBe(printedStep(initial));
  });

  it('reports the actual oversized field and permits exactly 200 game columns', () => {
    expect(scaleGrid({ width: 2800, height: 420 }, print, 10).grid?.cols).toBe(200);
    expect(scaleGrid({ width: 2814, height: 420 }, print, 10)).toMatchObject({ grid: null, cols: 201, rows: 30 });
    expect(scaleGrid({ width: 420, height: 2814 }, print, 10)).toMatchObject({ grid: null, cols: 30, rows: 201 });
  });

  it('refuses invalid scales, unrecoverable printed steps and subpixel game cells', () => {
    for (const feet of [0, -1, NaN, Infinity, 1e-30, 1e30]) {
      expect(scaleGrid(source, print, feet).grid).toBeNull();
      expect(grid.safeParse({ ...defaultGrid, printedFeet: feet }).success).toBe(false);
    }
    expect(scaleGrid({ width: 25, height: 25 }, { ...print, cellPx: 3 }, 20).grid).toBeNull();
  });
});
