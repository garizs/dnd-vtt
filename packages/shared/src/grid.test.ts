import { describe, expect, it } from 'vitest';
import { cellToPx, pxToCell, uvttToPx, type GridSpec } from './grid.ts';

const grid: GridSpec = {
  type: 'square',
  cellPx: 140.5,
  offsetX: 12.25,
  offsetY: -3,
  cols: 30,
  rows: 40,
  feetPerCell: 5,
};

describe('grid coordinates', () => {
  it('cell -> px -> cell round-trips', () => {
    const cell = { x: 7.5, y: 3.25 };
    const back = pxToCell(grid, cellToPx(grid, cell));
    expect(back.x).toBeCloseTo(cell.x, 9);
    expect(back.y).toBeCloseTo(cell.y, 9);
  });

  it('cell (0,0) is at the grid offset', () => {
    expect(cellToPx(grid, { x: 0, y: 0 })).toEqual({ x: 12.25, y: -3 });
  });

  it('converts Universal VTT grid units to pixels', () => {
    expect(uvttToPx({ x: 3, y: 2 }, { x: 1, y: 1 }, 256)).toEqual({ x: 512, y: 256 });
  });
});
