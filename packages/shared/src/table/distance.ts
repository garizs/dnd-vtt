import { inBounds, trace } from '@garizs/dnd-core/geometry/grid';
import { revealedCells } from './fog.ts';
import type { Cell, Grid } from './protocol.ts';
export { distance, feetPerCell, trace } from '@garizs/dnd-core/geometry/grid';

// Input limit for the shared ruler, independent of movement and spell ranges.
export const maxSignalPoints = 24;

export function clearLine(points: Cell[], grid: Grid, fog?: string) {
  if (!points.length || points.length > maxSignalPoints || !points.every(p => inBounds(p, grid))) return false;
  const open = revealedCells(fog, grid);
  return !open || trace(points).every(({ x, y }) => open.has(y * grid.cols + x));
}
