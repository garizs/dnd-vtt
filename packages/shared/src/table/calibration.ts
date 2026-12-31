import type { GridGuess } from '../grid/detect.ts';
import { hintFromFilename } from '../grid/filename.ts';
import { feetPerCell } from './distance.ts';
import { grid, maxCellPx, type Grid } from './protocol.ts';

type Size = { width: number; height: number };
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

// docs/rules/terrain.md, «Сетка и масштаб». Offer 10 ft for unlabelled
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

// Automatic estimates occasionally put the first line just to the left
// of zero. Avoid losing a full column or row to subpixel noise at the edge.
function phase(value: number, cellPx: number, size?: number) {
  const offset = round(value % cellPx);
  // A picture of whole cells begins at its edge. The middle of a printed line lies half its width further in, and would cost it the last column.
  const whole = size !== undefined && Math.abs(size - Math.round(size / cellPx) * cellPx) <= 0.5;
  return Math.min(offset, cellPx - offset) <= (whole ? Math.max(0.5, Math.min(3, cellPx * 0.03)) : 0.5) ? 0 : offset;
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
  return { method, cellPx, offsetX: phase(guess?.offsetX ?? 0, cellPx, width), offsetY: phase(guess?.offsetY ?? 0, cellPx, height) };
}

