import { describe, expect, it } from 'vitest';
import { detectGrid } from '../grid/detect.ts';
import { synthMap } from '../grid/synth.ts';
import { adjustAlignment, fitGrid, measureSquare, printedStep, scaleGrid, suggestAlignment, suggestedFeet } from './calibration.ts';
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

  it('can mark one or nine squares in either direction, away from the origin', () => {
    const anchor = { x: 135.25, y: 95.5 };
    const alignment = { cellPx: 61.25, offsetX: 12.75, offsetY: 34.25 };
    expect(measureSquare(size, anchor, { x: 196.5, y: 156.75 }, 1)?.alignment).toEqual(alignment);
    expect(measureSquare(size, { x: 319, y: 279.25 }, anchor, 3)?.alignment).toEqual(alignment);
    expect(measureSquare(size, anchor, anchor, 3)).toBeNull();
  });

  it('keeps a dragged square inside the map and snaps noisy edge estimates to zero', () => {
    const measured = measureSquare(size, { x: 99.995, y: 600 }, { x: 700, y: 1000 }, 3);
    expect(measured).toMatchObject({ side: 300, alignment: { cellPx: 100, offsetX: 0, offsetY: 0 } });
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

  it('shifts a detected 28 px grid without changing pitch and wraps a line moved outside the artwork', () => {
    const original = { cellPx: 28, offsetX: 7, offsetY: 11 };
    const start = { x: 147, y: 151 };
    expect(adjustAlignment(original, 'shift', start, { x: 149.5, y: 150 }))
      .toEqual({ cellPx: 28, offsetX: 9.5, offsetY: 10 });
    expect(adjustAlignment(original, 'shift', start, { x: 137, y: 139 }))
      .toEqual({ cellPx: 28, offsetX: 25, offsetY: 27 });
  });

  it('corrects accumulated drift on either far edge and preserves the first crossing', () => {
    const measured = { cellPx: 28.25, offsetX: 7, offsetY: 11 };
    const start = { x: 7 + 40 * 28.25, y: 11 + 30 * 28.25 };
    for (const end of [{ x: start.x - 10, y: start.y + 1 }, { x: start.x, y: start.y - 7.5 }]) {
      expect(adjustAlignment(measured, 'stretch', start, end)).toEqual({ ...measured, cellPx: 28 });
    }
    expect(adjustAlignment(measured, 'stretch', { x: 7, y: 11 }, start)).toEqual(measured);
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
