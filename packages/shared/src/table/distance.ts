import { revealedCells } from './fog.ts';
import type { Cell, Grid } from './protocol.ts';

// Input limit for the shared ruler, independent of movement and spell ranges.
export const maxSignalPoints = 24;
// PHB 2014 p. 192, square grid.
export const feetPerCell = 5;
// PHB 2014 p. 192 / DMG 2014 pp. 251–252. Count every second diagonal
// on the complete polyline, including diagonals separated by straight legs.
export function distance(points: Cell[], alternating = false) {
  let squares = 0, diagonals = 0;
  for (let i = 1; i < points.length; i++) {
    const a = points[i - 1]!, b = points[i]!;
    const dx = Math.abs(a.x - b.x), dy = Math.abs(a.y - b.y);
    squares += Math.max(dx, dy);
    diagonals += Math.min(dx, dy);
  }
  return feetPerCell * (squares + (alternating ? Math.floor(diagonals / 2) : 0));
}

// Traverse each cell interior crossed by the centre-to-centre polyline.
// Compare distances to grid crossings as integers. A corner advances both axes.
export function trace(points: Cell[]) {
  const result: Cell[] = [];
  if (!points.length) return result;
  let { x, y } = points[0]!;
  result.push({ x, y });
  for (const target of points.slice(1)) {
    const sx = Math.sign(target.x - x), sy = Math.sign(target.y - y);
    const dx = Math.abs(target.x - x), dy = Math.abs(target.y - y);
    let vertical = dy, horizontal = dx;
    while (x !== target.x || y !== target.y) {
      const crossX = vertical <= horizontal, crossY = horizontal <= vertical;
      if (crossX) { x += sx; vertical += 2 * dy; }
      if (crossY) { y += sy; horizontal += 2 * dx; }
      result.push({ x, y });
    }
  }
  return result;
}

export function clearLine(points: Cell[], grid: Grid, fog?: string) {
  if (!points.length || points.length > maxSignalPoints || points.some(({ x, y }) =>
    !Number.isInteger(x) || x < 0 || x >= grid.cols || !Number.isInteger(y) || y < 0 || y >= grid.rows)) return false;
  const open = revealedCells(fog, grid);
  return !open || trace(points).every(({ x, y }) => open.has(y * grid.cols + x));
}
