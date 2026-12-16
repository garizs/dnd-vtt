import { describe, expect, it } from 'vitest';
import { detectGrid } from '../grid/detect.ts';
import { synthMap } from '../grid/synth.ts';
import { fitGrid, measureSquare, suggestAlignment } from './calibration.ts';
import { defaultGrid } from './protocol.ts';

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
