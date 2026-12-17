import type { GridGuess } from '../grid/detect.ts';
import { hintFromFilename } from '../grid/filename.ts';
import { feetPerCell } from './distance.ts';
import { grid, maxCellPx, type Grid } from './protocol.ts';

type Size = { width: number; height: number };
type Point = { x: number; y: number };
export type Alignment = Pick<Grid, 'cellPx' | 'offsetX' | 'offsetY'>;

// UVTT rounds fractional image dimensions to the nearest pixel. Keep that
// last cell only when its far edge is within half a pixel of the raster.
function dimensions({ width, height }: Size, { cellPx, offsetX, offsetY }: Alignment) {
  function count(size: number, offset: number) {
    const n = Math.ceil((size + 0.5 - offset) / cellPx);
    return offset + n * cellPx > size + 0.5 ? n - 1 : n;
  }
  return { cols: count(width, offsetX), rows: count(height, offsetY) };
}

export function fitGrid(size: Size, settings: Omit<Grid, 'cols' | 'rows'>): Grid | null {
  return grid.safeParse({ ...settings, ...dimensions(size, settings) }).data ?? null;
}

// docs/terrain.md, § «Импорт и масштаб». Offer 10 ft for unlabelled
// artwork. Preserve saved settings and explicit dimensions from the file.
export function suggestedFeet(initial: Grid | undefined, method: GridGuess['method']) {
  return initial ? initial.printedFeet ?? feetPerCell : method === 'filename' ? feetPerCell : 10;
}

export function printedStep(saved: Grid) {
  if (!saved.printedFeet || saved.printedFeet === feetPerCell) return saved.cellPx;
  return Number((saved.cellPx * (saved.printedFeet / feetPerCell)).toPrecision(15));
}

// PHB 2014 p. 192. Only the spacing changes. The map origin and offsets
// remain in original pixels, including partial printed cells at the edges.
export function scaleGrid(
  size: Size & { initial?: Grid },
  print: Omit<Grid, 'cols' | 'rows' | 'printedFeet'>,
  feet: number,
) {
  const { initial } = size;
  const { cellPx: pitch, offsetX, offsetY, color, opacity, thickness } = print;
  // Avoid even a one-ulp change in a saved grid when only its style changes.
  // A changed step would reset fog and camera on the server.
  const unchanged = initial && feet === (initial.printedFeet ?? feetPerCell) && pitch === printedStep(initial);
  const cellPx = unchanged ? initial.cellPx : pitch / (feet / feetPerCell);
  const settings = {
    cellPx, offsetX, offsetY, color, opacity, thickness,
    ...(feet === feetPerCell ? {} : { printedFeet: feet }),
  };
  const counts = dimensions(size, settings);
  const result = pitch >= 1 && pitch <= maxCellPx
    ? grid.safeParse({ ...settings, ...counts }).data ?? null : null;
  return { grid: result, cellPx, ...counts };
}

const round = (value: number) => Math.round(value * 1000) / 1000;

/** Drag the whole printed grid or stretch it from its fixed first crossing.
 * Use the dominant drag axis to keep squares square without requiring a
 * perfectly horizontal or vertical gesture. Never accumulate move events. */
export function adjustAlignment(original: Alignment, tool: 'shift' | 'stretch', start: Point, end: Point): Alignment {
  const { offsetX, offsetY, cellPx } = original;
  const dx = end.x - start.x, dy = end.y - start.y;
  if (tool === 'shift') {
    // A line moved past the image border leaves the next crossing in view.
    const shift = (px: number) => round(px < 0 ? ((px % cellPx) + cellPx) % cellPx : Math.min(maxCellPx, px));
    return { cellPx, offsetX: shift(offsetX + dx), offsetY: shift(offsetY + dy) };
  }
  const col = Math.max(0, Math.round((start.x - offsetX) / cellPx));
  const row = Math.max(0, Math.round((start.y - offsetY) / cellPx));
  if (!col && !row) return original;
  const delta = !row || (col && Math.abs(dx) >= Math.abs(dy)) ? dx / col : dy / row;
  return { ...original, cellPx: round(Math.max(1, Math.min(maxCellPx, cellPx + delta))) };
}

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
  const step = method === 'filename' && hint?.cols && hint.rows
    ? Math.min(width / hint.cols, height / hint.rows)
    : guess?.cellPx ?? hint?.cellPx ?? Math.sqrt(width * height) / 32;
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
