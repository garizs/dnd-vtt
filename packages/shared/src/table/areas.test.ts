import { expect, it } from 'vitest';
import { areaCells as cellsOf, areaPolygon } from '@garizs/dnd-core/geometry/areas';
import { cols, coord, defaultGrid, rows, type Area } from './protocol.ts';

const cone: Area = { kind: 'cone', origin: { x: 4, y: 4 }, size: 15, width: 5, angle: 0 };
const cube: Area = { ...cone, kind: 'cube', size: 10 };
const line: Area = { ...cube, kind: 'line' };
const sphere: Area = { ...cube, kind: 'sphere' };
/** The bare template on the map of the table, without walls. */
const areaCells = (area: Area, grid = defaultGrid) => cellsOf(area, grid);
const cells = (area: Area) => areaCells(area).map(coord).join(' ');

it('widens a cone by 5 ft per 5 ft of length (SRD 5.1 p. 103, PHB 2014 p. 192)', () => {
  expect(areaPolygon(cone)).toEqual([{ x: 4, y: 4 }, { x: 7, y: 2.5 }, { x: 7, y: 5.5 }]);
  // Both sides graze a corner at x = 6. Only the last column reaches rows 3 and 6.
  expect(cells(cone)).toBe('G3 E4 F4 G4 E5 F5 G5 G6');
});

it('counts thin overlaps but excludes corner contact on both diagonal cone edges', () => {
  expect(cells({ ...cone, angle: 45 })).toBe('E5 F5 G5 E6 F6 G6 H6 E7 F7 G7 F8');
});

it('keeps fractional angles when a cone edge lies along a grid line', () => {
  const angle = Math.atan(0.5) * 180 / Math.PI;
  expect(cells({ ...cone, angle })).toBe('E5 F5 G5 H5 E6 F6 G6 F7 G7');
  expect(cells({ ...cone, angle: angle - 0.001 })).toContain('E4');
});

it('places the origin on the near cube face (SRD 5.1 p. 103) and excludes shared edges', () => {
  expect(areaPolygon(cube)).toEqual([{ x: 4, y: 3 }, { x: 6, y: 3 }, { x: 6, y: 5 }, { x: 4, y: 5 }]);
  expect(cells(cube)).toBe('E4 F4 E5 F5');
  expect(cells({ ...cube, angle: 90 })).toBe('D5 E5 D6 E6');
  expect(cells({ ...cube, angle: 180 })).toBe('C4 D4 C5 D5');
  expect(cells({ ...cube, angle: 270 })).toBe('D3 E3 D4 E4');
});

it('uses independent line length and width in feet (SRD 5.1 p. 103)', () => {
  expect(areaPolygon(line)).toEqual([{ x: 4, y: 4 }, { x: 6, y: 4 }, { x: 6, y: 5 }, { x: 4, y: 5 }]);
  expect(cells({ ...line, size: 15, width: 1 })).toBe('E5 F5 G5');
  expect(cells({ ...line, size: 5, width: 15 })).toBe('E4 E5 E6');
  expect(cells({ ...line, width: 10 })).toBe('E4 F4 E5 F5');
  expect(cells({ ...line, size: 15, angle: 45 })).toBe('E5 F6');
});

it.each(['sphere', 'cylinder'] as const)('uses the radius of a %s in plan view (SRD 5.1 p. 103)', kind => {
  const area = { ...sphere, kind, angle: 36.5, width: 999 };
  expect(areaPolygon(area)).toEqual([]);
  expect(cells(area)).toBe('D3 E3 C4 D4 E4 F4 C5 D5 E5 F5 D6 E6');
});

it('measures the covered fraction of each square for circular areas (DMG 2014 p. 250)', () => {
  // At 8 ft the center of F5 lies inside the disk but only 48.87% is covered.
  expect(cells({ ...sphere, size: 8 })).toBe('D4 E4 D5 E5');
  expect(cells({ ...sphere, size: 9 })).toContain('F5');
  // A quarter disk covers exactly half a 5 ft square at this radius.
  const threshold = 5 * Math.sqrt(2 / Math.PI);
  expect(cells({ ...sphere, size: threshold })).toBe('D4 E4 D5 E5');
  expect(areaCells({ ...sphere, size: threshold - 0.001 })).toEqual([]);
  expect(cells({ ...sphere, size: 4 })).toBe('D4 E4 D5 E5');
  expect(areaCells({ ...sphere, size: 3 })).toEqual([]);
});

it('clips the affected cells to the board even at the outermost crossings (DMG 2014 p. 250)', () => {
  const origin = { x: cols, y: rows };
  expect(areaCells({ ...sphere, size: 5, origin })).toEqual([{ x: cols - 1, y: rows - 1 }]);
  expect(areaCells({ ...line, origin })).toEqual([]);
  expect(areaCells({ ...cube, origin, angle: 180 })).toEqual([
    { x: cols - 2, y: rows - 1 }, { x: cols - 1, y: rows - 1 },
  ]);
  expect(cells({ ...cone, origin: { x: 0, y: 0 } })).toBe('A1 B1 C1 C2');
  expect(areaCells({ ...sphere, size: 999 })).toHaveLength(cols * rows);
});
