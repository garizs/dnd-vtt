import { fillFog, paintFog, revealedCells } from '@vtt/shared/table/fog.ts';
import { defaultGrid, type Cell, type Command, type View } from '@vtt/shared/table/protocol.ts';
import type { TerrainChange, Wall } from '@vtt/shared/table/terrain.ts';
import { nearest } from '../table/Terrain.tsx';

/* Doors, walls, rough ground, cover and fog in the middle of a fight: what the GM has pressed and what is asked for it. */

export type MapMode = 'door' | 'wall' | 'erase' | 'rough' | 'cover' | 'fog';
export type Spot = { x: number; y: number };
type Board = Pick<View, 'grid'>;

// ── Walls ──
export function doorAt({ terrain }: Pick<View, 'terrain'>, at: Spot): { index: number; wall: Wall } | undefined {
  const doors = (terrain?.walls ?? []).flatMap((wall, index) => wall.kind === 'door' ? [{ index, wall }] : []);
  return doors[nearest(doors.map(({ wall }) => wall), at, .5).index];
}
/** Whatever stands nearest, a door and a window too. at: the point on it. */
export function wallAt({ terrain }: Pick<View, 'terrain'>, at: Spot): { index: number; wall: Wall; at: Cell } | undefined {
  const walls = terrain?.walls ?? [], found = nearest(walls, at, .35), wall = walls[found.index];
  return wall && { index: found.index, wall, at: found.at };
}
/** An opening one cell wide with its middle at the point. It never leaves the wall, and a shorter wall is taken whole. */
export function doorSpan({ from, to }: Pick<Wall, 'from' | 'to'>, at: Cell): [Cell, Cell] {
  const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy);
  if (length <= 1) return [from, to];
  const way = ((at.x - from.x) * dx + (at.y - from.y) * dy) / length, start = Math.max(0, Math.min(length - 1, way - .5));
  const point = (n: number) => ({ x: from.x + dx * n / length, y: from.y + dy * n / length });
  // The ends of the wall stay what they are to the last digit, or a sliver of it would be left beside the door.
  return [start ? point(start) : from, start + 1 < length ? point(start + 1) : to];
}
export const crossing = ({ x, y }: Spot): Cell => ({ x: Math.round(x), y: Math.round(y) });

export const terrainCommand = (view: View, change: TerrainChange): Command =>
  ({ type: 'terrain', revision: view.terrainRevision ?? 0, mapRevision: view.mapRevision ?? 0, change });
/** A press beside a door opens or shuts it. */
export function doorChange(view: Pick<View, 'terrain'>, at: Spot): TerrainChange | undefined {
  const door = doorAt(view, at);
  return door && { kind: 'edit', index: door.index, material: 'door', closed: !door.wall.closed };
}

// ── Brushes ──
/** on: it adds, with Shift it takes away. The points are what the pointer has passed, the server fills in between them. */
export type Stroke = { layer: 'rough' | 'cover'; on: boolean; points: Cell[]; radius: number };
export const maxPoints = 2000;

export function cellsOf({ grid = defaultGrid }: Board, mask: string | undefined): Cell[] {
  return mask === undefined ? [] : Array.from(revealedCells(mask, grid)!, index => ({ x: index % grid.cols, y: Math.floor(index / grid.cols) }));
}
/** Counted by the very brush of the server. */
export const brushed = (view: Board, points: Cell[], radius: number): Cell[] => {
  const { grid = defaultGrid } = view;
  return cellsOf(view, paintFog(fillFog(grid, false), grid, { kind: 'brush', points, radius }, true));
};
export function strokeCommand(view: View, { layer, on, points, radius }: Stroke): Command {
  return layer === 'rough' ? terrainCommand(view, { kind: 'brush', points, radius, difficult: on })
    : { type: 'zone', layer: 'cover', on, mapRevision: view.mapRevision ?? 0, shape: { kind: 'brush', points, radius } };
}

// ── Fog ──
/** What the players will see once it is shown, with the revisions it was begun from. */
export type FogDraft = { mask: string; revision: number; map: number };
type Fogged = Pick<View, 'grid' | 'fog' | 'fogRevision' | 'mapRevision'>;
/** No fog at all is a map open everywhere. */
export const fogMask = ({ grid = defaultGrid, fog }: Pick<View, 'grid' | 'fog'>) => fog ?? fillFog(grid, true);
export const fogDraft = (view: Fogged): FogDraft => ({ mask: fogMask(view), revision: view.fogRevision ?? 0, map: view.mapRevision ?? 0 });

/** The draft on the present view, nothing if the fog has been changed under it. sent: the mask this tool has asked for last. */
export function keptFog(view: Fogged, draft: FogDraft, sent?: string): FogDraft | undefined {
  if (draft.map !== (view.mapRevision ?? 0)) return;
  if (draft.revision === (view.fogRevision ?? 0)) return draft;
  // Its own fog has come: the strokes drawn in the meantime go on from it.
  if (sent !== undefined && sent === fogMask(view)) return draft.mask === sent ? undefined : { ...draft, revision: view.fogRevision ?? 0 };
}
export function fogChange(view: Pick<View, 'grid' | 'fog'>, mask: string): { opens: Cell[]; closes: Cell[] } {
  const { grid: { cols, rows } = defaultGrid } = view, was = revealedCells(view.fog, { cols, rows }), next = revealedCells(mask, { cols, rows });
  const opens: Cell[] = [], closes: Cell[] = [];
  for (let i = 0; i < cols * rows; i++) {
    const before = was?.has(i) ?? true, after = next?.has(i) ?? true;
    if (before !== after) (after ? opens : closes).push({ x: i % cols, y: Math.floor(i / cols) });
  }
  return { opens, closes };
}
/** How many cells open now this mask shuts. */
export const closes = (view: Pick<View, 'grid' | 'fog'>, mask: string): number => fogChange(view, mask).closes.length;
export const fogCommand = ({ grid = defaultGrid }: Board, { mask, revision, map }: FogDraft): Command =>
  ({ type: 'fog', mask: mask === fillFog(grid, true) ? null : mask, revision, mapRevision: map });
