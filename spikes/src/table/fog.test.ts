import { expect, it } from 'vitest';
import { fillFog, fogPath, paintFog, revealedCells, validateFog, visibleCell, type FogShape } from './fog.ts';

const grid = { cols: 5, rows: 3 };
const dark = fillFog(grid, false);
const cell = (x: number, y: number) => ({ x, y });
const shape = (kind: FogShape['kind'], points: FogShape['points'], radius = 0): FogShape => ({ kind, points, radius });
const paint = (s: FogShape) => revealedCells(paintFog(dark, grid, s, true), grid);

it('packs from the high bit without per-row padding, zeroing all unused bits', () => {
  expect(dark).toBe('0000');
  expect(fillFog(grid, true)).toBe('fffe');
  for (const [i, suffix] of ['', '8', 'c', 'e'].entries()) {
    const size = { cols: 4 + i, rows: 1 };
    expect(fillFog(size, true)).toBe('f' + suffix);
    expect(validateFog('F' + suffix, size)).toBe(true);
    if (i) expect(validateFog('ff', size)).toBe(false);
  }
  const mask = '8C02';
  expect(revealedCells(mask, grid)).toEqual(new Set([0, 4, 5, 14]));
  expect(visibleCell(mask, grid, cell(4, 0))).toBe(true);
  expect(visibleCell(mask, grid, cell(0, 1))).toBe(true);
  expect(visibleCell(mask, grid, cell(1, 1))).toBe(false);
  expect(visibleCell(mask, grid, cell(4, 2))).toBe(true);
});

it('treats only undefined as unrestricted, refusing malformed masks and out-of-bounds cells', () => {
  expect(visibleCell(undefined, grid, cell(4, 2))).toBe(true);
  expect(revealedCells(undefined, grid)).toBeUndefined();
  expect(revealedCells(dark, grid)).toEqual(new Set());
  for (const at of [cell(-1, 1), cell(5, 1), cell(2, 3), cell(1.2, 0), cell(0, NaN)]) {
    expect(visibleCell(undefined, grid, at)).toBe(false);
    expect(visibleCell('fffe', grid, at)).toBe(false);
  }
  for (const bad of ['', 'ffe', 'ffffe', 'ffff', 'ffg0', 'fff\n', 'fff ']) {
    expect(validateFog(bad, grid)).toBe(false);
    expect(visibleCell(bad, grid, cell(0, 0))).toBe(false);
    expect(revealedCells(bad, grid)).toEqual(new Set());
    expect(fogPath(bad, grid)).toBe(fogPath(dark, grid));
  }
});

it('joins fast brush strokes in either direction, allowing a single dot and repeated samples', () => {
  const points = [cell(0, 0), cell(4, 2), cell(4, 2), cell(4, 0)];
  const expected = new Set([0, 6, 7, 13, 14, 9, 4]);
  expect(paint(shape('brush', points))).toEqual(expected);
  expect(paint(shape('brush', points.toReversed()))).toEqual(expected);
  expect(paint(shape('brush', [cell(2, 1)]))).toEqual(new Set([7]));
});

it('clips circular stamps to the board without wrapping rows or setting padding', () => {
  expect(paint(shape('brush', [cell(2, 1)], 1))).toEqual(new Set([2, 6, 7, 8, 12]));
  expect(paint(shape('brush', [cell(4, 2)], 2))).toEqual(new Set([4, 8, 9, 12, 13, 14]));
  expect(paintFog(dark, grid, shape('brush', [cell(0, 0)], 20), true)).toBe('fffe');
});

it('includes both rectangle cells and lets the GM cover and uncover the same region', () => {
  const rect = shape('rect', [cell(3, 2), cell(1, 1)]);
  const mask = paintFog(dark, grid, rect, true);
  expect(revealedCells(mask, grid)).toEqual(new Set([6, 7, 8, 11, 12, 13]));
  expect(paintFog(mask, grid, rect, true)).toBe(mask);
  expect(paintFog(mask, grid, rect, false)).toBe(dark);
  const corner = shape('rect', [cell(4, 2), cell(4, 2)]);
  expect(paintFog(undefined, grid, corner, false)).toBe('fffc');
  expect(paintFog(mask, grid, corner, true)).toBe('039e');
});

it('fills a concave contour at grid crossings all the way to the far edges', () => {
  const points = [cell(0, 0), cell(5, 0), cell(5, 3), cell(4, 3), cell(4, 1), cell(1, 1), cell(1, 3), cell(0, 3)];
  expect(paint(shape('polygon', points))).toEqual(new Set([0, 1, 2, 3, 4, 5, 9, 10, 14]));
});

it('includes centers on a diagonal boundary regardless of winding or a repeated closing point', () => {
  const points = [cell(0, 0), cell(3, 0), cell(0, 3)];
  const expected = new Set([0, 1, 2, 5, 6, 10]);
  expect(paint(shape('polygon', points))).toEqual(expected);
  expect(paint(shape('polygon', [...points, cell(0, 0)].toReversed()))).toEqual(expected);
});

it('uses even-odd fill through a self-intersection and includes the crossing itself', () => {
  const points = [cell(0, 0), cell(3, 3), cell(0, 3), cell(3, 0)];
  expect(paint(shape('polygon', points))).toEqual(new Set([0, 1, 2, 6, 10, 11, 12]));
});

it('ignores incomplete gestures and degenerate polygons', () => {
  for (const draft of [
    shape('brush', []), shape('rect', [cell(2, 1)]), shape('polygon', [cell(1, 1), cell(3, 1)]),
    shape('polygon', [cell(0, 0), cell(1, 1), cell(2, 2)]), shape('brush', [cell(5, 0)]),
    shape('brush', [cell(0, 0)], -1), shape('brush', [cell(0, 0)], Infinity),
  ]) expect(paintFog('080c', grid, draft, true)).toBe('080c');
});

it('draws one path of hidden runs without joining adjacent rows', () => {
  expect(fogPath(undefined, grid)).toBe('');
  expect(fogPath('fffe', grid)).toBe('');
  expect(fogPath(dark, grid)).toBe('M0 0H5V3H0Z');
  const window = paintFog(dark, grid, shape('rect', [cell(1, 0), cell(2, 1)]), true);
  expect(fogPath(window, grid)).toBe('M0 0H1v1H0ZM3 0H5v1H3ZM0 1H1v1H0ZM3 1H5v1H3ZM0 2H5v1H0Z');
});

it('handles the minimum and maximum boards, including the last cell', () => {
  for (const n of [1, 200]) {
    const board = { cols: n, rows: n };
    const box = shape('polygon', [cell(0, 0), cell(n, 0), cell(n, n), cell(0, n)]);
    const mask = paintFog(fillFog(board, false), board, box, true);
    expect(mask).toBe(fillFog(board, true));
    expect(mask.length).toBe(Math.ceil(n * n / 4));
    const diagonal = shape('brush', [cell(0, 0), cell(n - 1, n - 1)]);
    const result = paintFog(mask, board, diagonal, false);
    expect(visibleCell(result, board, cell(n - 1, n - 1))).toBe(false);
    expect(revealedCells(result, board)?.size).toBe(n * n - n);
    expect(paintFog(result, board, diagonal, true)).toBe(mask);
  }
});
