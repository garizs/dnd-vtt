import { revealedCells } from './fog.ts';
import { inBounds, type Cell, type Grid } from './protocol.ts';
import type { Wall } from './terrain.ts';

type Bounds = Pick<Grid, 'cols' | 'rows'>;

// A few units of round-off for the subtraction, division and multiply-add
// that generate a new endpoint or compare the times of two grid crossings.
function roundOff({ from, to }: Wall) {
  return 4 * Number.EPSILON * Math.max(Math.abs(from.x), Math.abs(from.y), Math.abs(to.x), Math.abs(to.y));
}

// Intersect the segment's parameter interval with the X and Y slabs.
// Preserve the original endpoints when possible, including fractional UVTT coordinates.
export function clipWall(wall: Wall, { cols, rows }: Bounds): Wall | undefined {
  const { from, to } = wall;
  const dx = to.x - from.x, dy = to.y - from.y;
  if (!Number.isFinite(dx) || !Number.isFinite(dy) || (!dx && !dy)) return;
  if (from.x >= 0 && from.x <= cols && from.y >= 0 && from.y <= rows
    && to.x >= 0 && to.x <= cols && to.y >= 0 && to.y <= rows) return wall;
  let start = 0, end = 1;
  for (const axis of ['x', 'y'] as const) {
    const limit = axis === 'x' ? cols : rows;
    const a = from[axis], delta = to[axis] - a;
    if (!delta) {
      if (a < 0 || a > limit) return;
      continue;
    }
    const first = -a / delta, last = (limit - a) / delta;
    start = Math.max(start, Math.min(first, last));
    end = Math.min(end, Math.max(first, last));
    if (start >= end) return;
  }
  const tolerance = roundOff(wall);
  function clamp(value: number, max: number) {
    const nearest = Math.round(value);
    return Math.max(0, Math.min(max, Math.abs(value - nearest) <= tolerance ? nearest : value));
  }
  const at = (t: number) => ({
    x: clamp(from.x + dx * t, cols),
    y: clamp(from.y + dy * t, rows),
  });
  const a = start === 0 ? from : at(start), b = end === 1 ? to : at(end);
  if (a.x !== b.x || a.y !== b.y) return { ...wall, from: a, to: b };
}

// One hex digit per cell, row-major. The reverse step uses the same bit.
const right = 1, down = 2, downRight = 4, downLeft = 8;
const directions = [
  { dx: 1, dy: 0, bit: right }, { dx: 0, dy: 1, bit: down },
  { dx: 1, dy: 1, bit: downRight }, { dx: -1, dy: 1, bit: downLeft },
];
const epsilon = 1e-9; // Cell units, for round-off after cropping and clipping.

// PHB 2014 p. 192, corners. A step is a closed segment between cell centers:
// touching the tip of a wall blocks the diagonal, as does overlapping the wall.
// In center coordinates the four families of steps lie on integer lines
// y, x, x-y and x+y. Sweep just the lines crossed by the wall in each family.
// This costs O(1 + |dx| + |dy|) per wall even for a long diagonal.
function markSteps(bits: Uint8Array, { cols, rows }: Bounds, { from, to }: Wall) {
  const x0 = from.x - 0.5, y0 = from.y - 0.5, x1 = to.x - 0.5, y1 = to.y - 0.5;
  for (const { dx, dy, bit } of directions) {
    // u advances by one per step. v identifies the line containing the step.
    const u0 = dy ? y0 : x0, u1 = dy ? y1 : x1;
    const v0 = dy ? x0 - dx * y0 : y0, v1 = dy ? x1 - dx * y1 : y1;
    const first = Math.ceil(Math.min(v0, v1) - epsilon);
    const last = Math.floor(Math.max(v0, v1) + epsilon);
    const parallel = Math.abs(v1 - v0) <= epsilon;
    for (let line = first; line <= last; line++) {
      const t = parallel ? 0 : Math.max(0, Math.min(1, (line - v0) / (v1 - v0)));
      const hit = u0 + t * (u1 - u0);
      // At a center both adjacent steps touch the wall. A collinear wall
      // can instead overlap an entire run of steps.
      const begin = Math.ceil((parallel ? Math.min(u0, u1) : hit) - epsilon) - 1;
      const end = Math.floor((parallel ? Math.max(u0, u1) : hit) + epsilon);
      for (let u = begin; u <= end; u++) {
        const x = dy ? line + dx * u : u, y = dy ? u : line;
        if (x < 0 || x >= cols || x + dx < 0 || x + dx >= cols || y < 0 || y + dy >= rows) continue;
        bits[y * cols + x]! |= bit;
      }
    }
  }
}

export function compileWalls(walls: Wall[], grid: Bounds): string | undefined {
  if (!walls.length) return;
  const bits = new Uint8Array(grid.cols * grid.rows);
  for (const wall of walls) {
    if (wall.kind === 'door' && wall.closed === false) continue;
    const clipped = clipWall(wall, grid);
    if (clipped) markSteps(bits, grid, clipped);
  }
  if (bits.some(Boolean)) return Array.from(bits, n => n.toString(16)).join('');
}

export function blockedStep(mask: string | undefined, grid: Bounds, from: Cell, to: Cell): boolean {
  const dx = to.x - from.x, dy = to.y - from.y;
  if (Math.max(Math.abs(dx), Math.abs(dy)) !== 1 || !inBounds(from, grid) || !inBounds(to, grid)) return true;
  if (mask === undefined) return false;
  const start = dy < 0 || (!dy && dx < 0) ? to : from;
  const bit = !dy ? right : !dx ? down : dx === dy ? downRight : downLeft;
  const digit = Number.parseInt(mask[start.y * grid.cols + start.x]!, 16);
  return mask.length !== grid.cols * grid.rows || Number.isNaN(digit) || (digit & bit) !== 0;
}

// Ignore zero-length contacts at endpoints. Walk the cell interiors in order,
// advancing both axes at a corner. Along a grid line either side may be open,
// and the open side can change from one fragment to the next.
function fullyRevealed(wall: Wall, { cols, rows }: Bounds, open: Set<number>) {
  const { from, to } = wall;
  const dx = to.x - from.x, dy = to.y - from.y;
  const sx = Math.sign(dx), sy = Math.sign(dy);
  const tolerance = roundOff(wall) * (Math.abs(dx) + Math.abs(dy));
  const verticalEdge = !dx && Number.isInteger(from.x);
  const horizontalEdge = !dy && Number.isInteger(from.y);
  let x = dx < 0 ? Math.ceil(from.x) - 1 : Math.floor(from.x);
  let y = dy < 0 ? Math.ceil(from.y) - 1 : Math.floor(from.y);
  const lastX = dx > 0 ? Math.ceil(to.x) - 1 : Math.floor(to.x);
  const lastY = dy > 0 ? Math.ceil(to.y) - 1 : Math.floor(to.y);
  for (;;) {
    const index = y * cols + x;
    if (!(x < cols && y < rows && open.has(index))
      && !(verticalEdge && x > 0 && open.has(index - 1))
      && !(horizontalEdge && y > 0 && open.has(index - cols))) return false;
    if (x === lastX && y === lastY) return true;
    // Compare parameters of the next crossings without division.
    const atX = x === lastX ? Infinity : Math.abs((x + (dx > 0 ? 1 : 0) - from.x) * dy);
    const atY = y === lastY ? Infinity : Math.abs((y + (dy > 0 ? 1 : 0) - from.y) * dx);
    if (atX <= atY + tolerance) x += sx;
    if (atY <= atX + tolerance) y += sy;
  }
}

export function visibleWalls(walls: Wall[], grid: Bounds, fog?: string): Wall[] {
  const shown: Wall[] = [];
  if (!walls.length) return shown;
  const open = revealedCells(fog, grid);
  if (open?.size === 0) return shown;
  const all = !open || open.size === grid.cols * grid.rows;
  for (const wall of walls) {
    const clipped = clipWall(wall, grid);
    if (clipped && (all || fullyRevealed(clipped, grid, open))) shown.push(clipped);
  }
  return shown;
}
