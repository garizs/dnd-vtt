import type { GridGuess } from '../grid/detect.ts';
import { hintFromFilename } from '../grid/filename.ts';
import { grid, type Grid } from './protocol.ts';

type Size = { width: number; height: number };
type Point = { x: number; y: number };
export type Alignment = Pick<Grid, 'cellPx' | 'offsetX' | 'offsetY'>;

// UVTT rounds fractional image dimensions to the nearest pixel. Keep that
// last cell only when its far edge is within half a pixel of the raster.
export function fitGrid({ width, height }: Size, settings: Omit<Grid, 'cols' | 'rows'>): Grid | null {
  const { cellPx, offsetX, offsetY } = settings;
  function count(size: number, offset: number) {
    const n = Math.ceil((size + 0.5 - offset) / cellPx);
    return offset + n * cellPx > size + 0.5 ? n - 1 : n;
  }
  const cols = count(width, offsetX), rows = count(height, offsetY);
  return grid.safeParse({ ...settings, cols, rows }).data ?? null;
}

const round = (value: number) => Math.round(value * 1000) / 1000;

// Automatic estimates occasionally put the first line just to the left
// of zero. Avoid losing a full column or row to subpixel noise at the edge.
function phase(value: number, cellPx: number) {
  const offset = round(value % cellPx);
  return Math.min(offset, cellPx - offset) <= 0.5 ? 0 : offset;
}

export function suggestAlignment({ width, height, name }: Size & { name: string }, guess?: GridGuess) {
  // If the browser cannot run the worker, the original filename can still help.
  const hint = guess ? guess.filename : hintFromFilename(name, width, height);
  const method = guess?.method ?? (hint ? 'filename' : 'none');
  // Slightly different aspect ratios still pass the filename check. Fit
  // the hinted number of squares inside both dimensions, without stretching.
  if (method === 'filename' && hint?.cols && hint.rows) {
    const cellPx = Math.min(width / hint.cols, height / hint.rows);
    return { method, cellPx: round(cellPx), offsetX: 0, offsetY: 0 };
  }
  const step = guess?.cellPx ?? hint?.cellPx ?? Math.sqrt(width * height) / 32;
  const cellPx = Math.max(1, round(step));
  return { method, cellPx, offsetX: phase(guess?.offsetX ?? 0, cellPx), offsetY: phase(guess?.offsetY ?? 0, cellPx) };
}

/** Project the pointer onto the square's diagonal, keeping the anchor
 * fixed. Everything here, including the two points, is in original pixels. */
export function measureSquare({ width, height }: Size, start: Point, end: Point, cells: 1 | 3) {
  const dx = end.x - start.x, dy = end.y - start.y;
  const side = Math.min((Math.abs(dx) + Math.abs(dy)) / 2,
    dx < 0 ? start.x : width - start.x, dy < 0 ? start.y : height - start.y);
  const cellPx = round(side / cells);
  if (cellPx < 1) return null;
  return {
    x: dx < 0 ? start.x - side : start.x, y: dy < 0 ? start.y - side : start.y, side,
    alignment: { cellPx, offsetX: phase(start.x, cellPx), offsetY: phase(start.y, cellPx) },
  };
}
