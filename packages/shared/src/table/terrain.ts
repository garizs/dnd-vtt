import { z } from 'zod';
import { cutWall, type UvttWall } from './uvtt.ts';
import { reliefSchema, type Relief } from './relief.ts';
import type { Cell, Grid } from './protocol.ts';

const material = z.enum(['wall', 'door', 'window']);
// Campaign options (spec §6). Coordinates and path/brush limits below
// bound the editor and network workload independently of any 5e rule.
export const strictness = z.enum(['block', 'warn', 'off']);
export type Strictness = z.infer<typeof strictness>;
const coordinate = z.number().min(0).max(200);
const point = z.strictObject({ x: coordinate, y: coordinate });
const index = z.int().min(0);
const line = { material, closed: z.boolean().optional() };
const brush = z.strictObject({ x: index, y: index });
export const maxWalls = 60_000;
export const maxWaypoints = 12;
export const wall = z.strictObject({
  from: point, to: point, kind: material, closed: z.boolean().optional(),
}).refine(w => (w.from.x !== w.to.x || w.from.y !== w.to.y)
  && (w.kind === 'wall' ? w.closed == null : w.closed != null));
export type Wall = z.infer<typeof wall>;
export type Terrain = { walls: Wall[]; difficult?: string; relief?: Relief };
export type Ground = { blocked?: string; difficult?: string; relief?: Relief };
export type WallInk = { wall: string; door: string; open: string; window: string; posts: string; count: number };
// Public clients need only the painted strokes. Do not transmit the editable
// geometry, sub-pixel precision, original ordering, or any UVTT metadata.
export function wallPaths(walls: Wall[]): WallInk {
  const lines: WallInk = { wall: '', door: '', window: '', open: '', posts: '', count: walls.length };
  const xy = (x: number, y: number) => +x.toFixed(3) + ' ' + +y.toFixed(3);
  for (const { from, to, kind, closed } of walls) {
    const type = kind === 'door' && !closed ? 'open' : kind;
    lines[type] += 'M' + xy(from.x, from.y) + 'L' + xy(to.x, to.y);
    if (kind !== 'door') continue;
    const dx = to.x - from.x, dy = to.y - from.y;
    const scale = Math.min(.12 / Math.hypot(dx, dy), .2);
    for (const { x, y } of [from, to]) {
      lines.posts += 'M' + xy(x - dy * scale, y + dx * scale) + 'l' + xy(dy * 2 * scale, -dx * 2 * scale);
    }
  }
  return lines;
}
export const terrainChange = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('relief'), relief: reliefSchema }),
  z.strictObject({ kind: z.literal('draw'), points: z.array(point).min(2).max(256), ...line }),
  z.strictObject({ kind: z.literal('edit'), index, ...line }),
  z.strictObject({ kind: z.literal('remove'), index }),
  z.strictObject({ kind: z.literal('brush'), points: z.array(brush).min(1).max(2000),
    radius: index.max(5), difficult: z.boolean() }),
  z.strictObject({ kind: z.literal('rules'), alternating: z.boolean(), strictness }),
  z.strictObject({ kind: z.literal('reset') }),
]);
export type TerrainChange = z.infer<typeof terrainChange>;
export const onGrid = (p: Cell, board: Pick<Grid, 'cols' | 'rows'>) =>
  p.x >= 0 && p.y >= 0 && p.x <= board.cols && p.y <= board.rows;

export function setMaterial(span: Pick<Wall, 'from' | 'to'>, kind: Wall['kind'], closed?: boolean): Wall {
  const { from, to } = span;
  return kind === 'wall' ? { kind, from, to } : { kind, from, to, closed: kind === 'door' ? closed ?? true : false };
}

/** Cut a passage even if the GM draws it over a continuous existing wall.
 * Conversely, extending a wall across an existing doorway must keep the gap. */
export function drawWalls(walls: Wall[], cmd: Extract<TerrainChange, { kind: 'draw' }>): Wall[] | undefined {
  const { material, points, closed } = cmd;
  if (material !== 'wall' && points.length !== 2) return;
  const spans = points.slice(1).map((to, i) => ({ from: points[i]!, to }));
  if (spans.some(({ from, to }) => Math.hypot(from.x - to.x, from.y - to.y) < 1e-8)) return;
  const pieces: UvttWall[] = [];
  if (material !== 'wall') {
    const next: Wall[] = [];
    for (const w of walls) {
      pieces.length = 0;
      cutWall(w, spans, 1e-8, pieces);
      for (const piece of pieces) next.push(setMaterial(piece, w.kind, w.closed));
      if (next.length >= maxWalls) return;
    }
    next.push(setMaterial(spans[0]!, material, closed));
    return next;
  }
  const portals = walls.filter(w => w.kind !== 'wall');
  if (portals.length * spans.length > 4_000_000) return;
  for (const span of spans) {
    cutWall(span, portals, 1e-8, pieces);
    if (pieces.length + walls.length > maxWalls) return;
  }
  if (pieces.length) return [...walls, ...pieces];
}
