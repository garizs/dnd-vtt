import { memo, useId } from 'react';
import { fogPath } from '../../../shared/src/table/fog.ts';
import { defaultGrid, type Cell, type Grid, type View } from '../../../shared/src/table/protocol.ts';
import { wallPaths, type Wall, type WallInk } from '../../../shared/src/table/terrain.ts';
import { testId } from '../../../shared/src/table/test-ids.ts';


// Group by style so even a large UVTT map uses a constant number of SVG paths.
const WallPaths = memo(function WallPaths({ walls, ink }: { walls: Wall[]; ink?: WallInk }) {
  const lines = ink ?? wallPaths(walls);
  const { posts } = lines;
  return <g className="terrain-ink">
    {lines.wall && <><path className="edge" d={lines.wall} /><path className="stone" d={lines.wall} /></>}
    {lines.window && <>
      <path className="frame" d={lines.window} /><path className="glass" d={lines.window} />
      <path className="pane" d={lines.window} />
    </>}
    {lines.door && <><path className="frame" d={lines.door} /><path className="closed" d={lines.door} data-testid={testId('terrain-door-closed')} /></>}
    {lines.hidden && <><path className="frame" d={lines.hidden} /><path className="stone" d={lines.hidden} /><path className="secret" d={lines.hidden} data-testid={testId('terrain-door-secret')} /></>}
    {lines.open && <><path className="edge gap" d={lines.open} /><path className="open gap" d={lines.open} data-testid={testId('terrain-door-open')} /></>}
    {posts && <><path className="edge" d={posts} /><path className="post" d={posts} /></>}
  </g>;
});

const RoughCells = memo(function RoughCells({ mask, grid }: { mask: string; grid: Grid }) {
  const pattern = useId();
  // fogPath describes zero bits. Invert its fill inside the board to paint only set bits.
  const path = 'M0 0H' + grid.cols + 'V' + grid.rows + 'H0Z' + fogPath(mask, grid);
  return <>
    <defs><pattern id={pattern} width="1" height="1" patternUnits="userSpaceOnUse">
      <rect width="1" height="1" fill="#ad5c24" opacity=".45" />
      <path d="M.14 .7L.38 .3L.53 .54L.64 .38L.86 .7Z" fill="#432f24"
        stroke="#ffdea0" strokeWidth=".05" strokeLinejoin="round" />
    </pattern></defs>
    <path d={path} fill={'url(#' + pattern + ')'} fillRule="evenodd" data-testid={testId('terrain-difficult')} />
  </>;
});

// Project onto the original segment, not a rounded cell. Both ends of a new
// doorway then lie on the UVTT wall even if the artwork is at an angle.
export function nearest(walls: readonly Wall[], point: Cell, radius: number) {
  let index = -1, distance = radius ** 2, at = point;
  for (let i = 0; i < walls.length; i++) {
    const { from, to } = walls[i]!;
    if (point.x < Math.min(from.x, to.x) - radius || point.x > Math.max(from.x, to.x) + radius ||
        point.y < Math.min(from.y, to.y) - radius || point.y > Math.max(from.y, to.y) + radius) continue;
    const dx = to.x - from.x, dy = to.y - from.y;
    const t = ((point.x - from.x) * dx + (point.y - from.y) * dy) / (dx * dx + dy * dy);
    const p = t <= 0 ? from : t >= 1 ? to : { x: from.x + t * dx, y: from.y + t * dy };
    const d = (p.x - point.x) ** 2 + (p.y - point.y) ** 2;
    if (d <= distance) { index = i; distance = d; at = p; }
  }
  return { index, at };
}

const empty: Wall[] = [];

/** Draws only the geometry of the server. */
export function TerrainLayer({ view }: { view: View }) {
  const { cols, rows } = view.grid ?? defaultGrid, walls = view.terrain?.walls ?? empty, count = view.ink?.count ?? walls.length;
  const difficult = view.ground?.difficult ?? view.terrain?.difficult;
  if (!count && !difficult) return null;
  return <svg className="terrain-layer" viewBox={'0 0 ' + cols + ' ' + rows}
    preserveAspectRatio="none" aria-hidden="true" data-testid={testId('terrain-layer')} data-walls={count}>
    {difficult && <RoughCells grid={view.grid ?? defaultGrid} mask={difficult} />}
    {count > 0 && <WallPaths walls={walls} ink={view.ink} />}
  </svg>;
}
