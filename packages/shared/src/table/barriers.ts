import { clipWall, roundOff } from '@garizs/dnd-core/geometry/walls';
import { revealedCells } from './fog.ts';
import type { Grid } from './protocol.ts';
import type { Wall } from './terrain.ts';
export { blockedStep, clipWall, compileWalls } from '@garizs/dnd-core/geometry/walls';

type Bounds = Pick<Grid, 'cols' | 'rows'>;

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
