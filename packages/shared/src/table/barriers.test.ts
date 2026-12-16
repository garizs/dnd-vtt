import { describe, expect, it } from 'vitest';
import { blockedStep, clipWall, compileWalls, visibleWalls } from './barriers.ts';
import type { Wall } from './terrain.ts';

const grid = { cols: 4, rows: 3 };
const point = (x: number, y: number) => ({ x, y });
const wall = (x: number, y: number, x2: number, y2: number): Wall =>
  ({ kind: 'wall', from: point(x, y), to: point(x2, y2) });
const reverse = (w: Wall): Wall => ({ ...w, from: w.to, to: w.from });

describe('clipping to playable grid coordinates', () => {
  it('preserves the slope, direction and open state of a cropped portal', () => {
    const door: Wall = { ...wall(6, 3.25, -2, -0.75), kind: 'door', closed: false };
    const clipped: Wall = { ...wall(4, 2.25, 0, 0.25), kind: 'door', closed: false };
    expect(clipWall(door, grid)).toEqual(clipped);
    expect(clipWall(reverse(door), grid)).toEqual(reverse(clipped));
    expect(clipWall(clipped, grid)).toEqual(clipped);
    expect(clipWall(wall(4, -1, 4, 6), grid)).toEqual(wall(4, 0, 4, 3));
    expect(clipWall(wall(2.125, 4, 2.125, 1), grid)).toEqual(wall(2.125, 3, 2.125, 1));
  });

  it('omits zero-length, exterior and corner-only segments', () => {
    for (const w of [wall(1, 1, 1, 1), wall(0, -1, 1, -1), wall(5, 2, 5, 1), wall(-2, 2, 1, -1),
      wall(4, 3, 5, 5), wall(0, 0, NaN, 1)]) {
      expect(clipWall(w, grid)).toBeUndefined();
      expect(compileWalls([w], grid)).toBeUndefined();
    }
    expect(compileWalls([wall(0, 0, 4, 0)], grid)).toBeUndefined();
  });
});

describe('movement across wall segments', () => {
  const square = { cols: 2, rows: 2 };
  const a = point(0, 0), b = point(1, 0), c = point(0, 1), d = point(1, 1);

  it.each([
    [wall(0.8, 0.45, 0.8, 0.55), '1000', a, b],
    [wall(0.4, 1.3, 0.6, 1.3), '2000', a, c],
    [wall(0.8, 0.75, 0.8, 0.85), '4000', a, d],
    [wall(1.2, 0.75, 1.2, 0.85), '0800', b, c],
  ] as const)('encodes a fractional intersection in either direction (case %#)', (w, expected, from, to) => {
    const mask = compileWalls([w], square);
    expect(mask).toBe(expected);
    expect(compileWalls([reverse(w)], square)).toBe(expected);
    expect(blockedStep(mask, square, from, to)).toBe(true);
    expect(blockedStep(mask, square, to, from)).toBe(true);
  });

  // PHB 2014 p. 192. The doorposts forbid both corner cuts. Walking
  // straight through the opening is possible only when the door is open.
  it('blocks corner cuts while retaining the straight step through an open door', () => {
    const sides = [wall(1, 0, 1, 1), wall(1, 2, 1, 3)];
    const door: Wall = { ...wall(1, 1, 1, 2), kind: 'door' };
    const open = { ...door, closed: false };
    expect(compileWalls([open], grid)).toBeUndefined();
    const mask = compileWalls([...sides, open], grid);
    expect(blockedStep(mask, grid, c, d)).toBe(false);
    expect(blockedStep(mask, grid, a, b)).toBe(true);
    expect(blockedStep(mask, grid, a, d)).toBe(true);
    expect(blockedStep(mask, grid, b, c)).toBe(true);
    expect(blockedStep(mask, grid, d, point(0, 2))).toBe(true);
    expect(blockedStep(mask, grid, c, point(1, 2))).toBe(true);
    for (const barrier of [door, { ...door, closed: true }, { ...open, kind: 'window' as const }]) {
      expect(blockedStep(compileWalls([...sides, barrier], grid), grid, c, d)).toBe(true);
    }
  });

  it('handles collinear overlap and all steps touching a center without wrapping rows', () => {
    expect(compileWalls([wall(0.6, 0.6, 0.8, 0.8)], square)).toBe('4000');
    expect(compileWalls([wall(-2, 0.5, 5, 0.5)], square)).toBe('7a00');
    expect(compileWalls([wall(0.75, 1, 1.25, 1)], square)).toBe('4800');
    expect(compileWalls([wall(0, 1, 4, 1)], { cols: 1, rows: 3 })).toBe('200');
    expect(compileWalls([wall(1, 0, 1, 3)], { cols: 4, rows: 1 })).toBe('1000');
    expect(compileWalls([wall(0, 0, 1, 1)], { cols: 1, rows: 1 })).toBeUndefined();
  });

  it('rejects malformed steps and masks without folding out-of-bounds cells onto the board', () => {
    expect(blockedStep(undefined, square, b, a)).toBe(false);
    expect(blockedStep('0000', square, a, a)).toBe(true);
    expect(blockedStep('0000', square, b, point(2, 0))).toBe(true);
    expect(blockedStep('0000', square, point(-1, 1), c)).toBe(true);
    expect(blockedStep(undefined, grid, a, point(2, 0))).toBe(true);
    expect(blockedStep('0', square, b, a)).toBe(true);
    expect(blockedStep('!000', square, b, a)).toBe(true);
  });

  it('compiles long clipped diagonals and a full UVTT-sized wall list on the largest grid', () => {
    const board = { cols: 200, rows: 200 };
    const diagonal = wall(-4, -3.75, 300, 300.25);
    const walls = Array.from({ length: 52_048 }, (_, i) => {
      if (i < 1024) return i % 2 ? diagonal : reverse(diagonal);
      const x = i % 200;
      return wall(x, x + 0.25, x + 1, x + 1.25);
    });
    const mask = compileWalls(walls, board);
    expect(mask).toHaveLength(40_000);
    expect(mask).toBe(compileWalls([diagonal], board));
    for (let i = 0; i < 199; i++) {
      const start = point(i, i), below = point(i, i + 1), east = point(i + 1, i);
      expect(blockedStep(mask, board, start, below)).toBe(true);
      expect(blockedStep(mask, board, east, below)).toBe(true);
      expect(blockedStep(mask, board, start, east)).toBe(false);
      expect(blockedStep(mask, board, start, point(i + 1, i + 1))).toBe(false);
    }
  });
});

describe('public walls under fog', () => {
  // Four columns: a hex digit per row, high bit on the left.
  it('omits the entire wall when even a short fragment crosses a hidden cell', () => {
    const diagonal = wall(0, 0, 3, 3);
    const shifted = wall(0, 0.0001, 2.9999, 3);
    const walls = [diagonal, reverse(diagonal), shifted, reverse(shifted)];
    expect(visibleWalls(walls, grid, '842')).toEqual([diagonal, reverse(diagonal)]);
    expect(visibleWalls(walls, grid, '802')).toEqual([]);
    expect(visibleWalls(walls, grid, 'bad-mask')).toEqual([]);
    expect(visibleWalls(walls, grid, '000')).toEqual([]);
    expect(visibleWalls(walls, grid, 'fff')).toEqual(walls);
    expect(visibleWalls(walls, grid)).toEqual(walls);
  });

  it('allows the open side of a grid line to switch at each cell crossing', () => {
    const horizontal = wall(0, 1, 3, 1), vertical = wall(1, 0, 1, 3);
    const door: Wall = { ...horizontal, kind: 'door', closed: false };
    expect(visibleWalls([door, wall(0, 1, 3.01, 1)], grid, 'a40')).toEqual([door]);
    expect(visibleWalls([vertical, reverse(vertical)], grid, '848')).toEqual([vertical, reverse(vertical)]);
    expect(visibleWalls([vertical], grid, '808')).toEqual([]);
    expect(visibleWalls([wall(1, 1, 2, 2)], grid, '040')).toHaveLength(1);
  });

  it('keeps decimal corner crossings and clipped endpoints on the intended grid lines', () => {
    // The segment crosses (1, 2). Only the two diagonally adjacent cells are open.
    const across = wall(1.8, 1.8, 0.2, 2.2);
    expect(visibleWalls([across, reverse(across)], grid, '048')).toHaveLength(2);
    expect(visibleWalls([wall(1.8, 1.8, 0.2, 2.200000001)], grid, '048')).toEqual([]);
    const cropped = wall(3.6, 4.3, -2.8, 3.1);
    expect(visibleWalls([cropped], { cols: 4, rows: 4 }, '000c')).toEqual([wall(2, 4, 0, 3.625)]);
  });

  it('clips outside geometry and never borrows visibility from the next row', () => {
    const left = wall(0, 1, 0, 2), right = wall(4, -1, 4, 1), bottom = wall(3, 3, 4, 3);
    expect(visibleWalls([right], grid, '080')).toEqual([]);
    expect(visibleWalls([left], grid, '100')).toEqual([]);
    expect(visibleWalls([left, right, bottom], grid, '181')).toEqual([left, wall(4, 0, 4, 1), bottom]);
    expect(visibleWalls([left, right, bottom], grid, '000')).toEqual([]);
  });
});
