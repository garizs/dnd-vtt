import { z } from 'zod';
import { cutWall, type UvttWall } from './uvtt.ts';
import { fillFog, paintFog, revealedCells } from './fog.ts';
import { hasRelief, levelled, reliefSchema, type Relief } from './relief.ts';
import type { Cell, Grid } from './protocol.ts';

const material = z.enum(['wall', 'door', 'window']);
// Campaign options (spec §6). Coordinates and path/brush limits below
// bound the editor and network workload independently of any 5e rule.
export const strictness = z.enum(['block', 'warn', 'off']);
export type Strictness = z.infer<typeof strictness>;
const coordinate = z.number().min(0).max(200);
const point = z.strictObject({ x: coordinate, y: coordinate });
const index = z.int().min(0);
// secret: a door the players take for the wall it is cut in, until the GM opens it.
const secret = z.literal(true).optional();
const line = { material, closed: z.boolean().optional(), secret };
const brush = z.strictObject({ x: index, y: index });
export const maxWalls = 60_000;
export const maxWaypoints = 12;
const span = z.strictObject({ from: point, to: point });
// of: the whole wall this piece has been left of by the openings in it.
const part = span.extend({ of: span.optional() });
// over: the pieces of wall an opening has taken whole.
export const wall = part.extend({
  kind: material, closed: z.boolean().optional(), secret, over: z.array(part).max(maxWalls).optional(),
}).refine(w => (w.from.x !== w.to.x || w.from.y !== w.to.y)
  && (w.kind === 'wall' ? w.closed == null && !w.over : w.closed != null && !w.of)
  && (!w.secret || (w.kind === 'door' && w.closed === true)));
export type Wall = z.infer<typeof wall>;
type Span = z.infer<typeof span>;
export type Part = z.infer<typeof part>;
export type Terrain = { walls: Wall[]; difficult?: string; relief?: Relief };
export type Ground = { blocked?: string; difficult?: string; relief?: Relief };
/** hidden: secret doors. Drawn here only for the GM, the table never sends them, see disguised. */
export type WallInk = { wall: string; door: string; open: string; window: string; posts: string; hidden?: string; count: number };
// Public clients need only the painted strokes. Do not transmit the editable
// geometry, sub-pixel precision, original ordering, or any UVTT metadata.
export function wallPaths(walls: Wall[]): WallInk {
  const lines: WallInk = { wall: '', door: '', window: '', open: '', posts: '', count: walls.length };
  const xy = (x: number, y: number) => +x.toFixed(3) + ' ' + +y.toFixed(3);
  for (const { from, to, kind, closed, secret } of walls) {
    const type = kind === 'door' && !closed ? 'open' : kind, line = 'M' + xy(from.x, from.y) + 'L' + xy(to.x, to.y);
    if (secret) lines.hidden = (lines.hidden ?? '') + line;
    else lines[type] += line;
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
  // rect: from corner to corner, two points.
  z.strictObject({ kind: z.literal('brush'), points: z.array(brush).min(1).max(2000),
    radius: index.max(5), difficult: z.boolean(), rect: z.literal(true).optional() }).refine(c => !c.rect || c.points.length === 2),
  z.strictObject({ kind: z.literal('rules'), alternating: z.boolean(), strictness }),
  z.strictObject({ kind: z.literal('reset') }),
]);
export type TerrainChange = z.infer<typeof terrainChange>;
export const onGrid = (p: Cell, board: Pick<Grid, 'cols' | 'rows'>) =>
  p.x >= 0 && p.y >= 0 && p.x <= board.cols && p.y <= board.rows;

/** An open door is a secret no more: it closes as an ordinary one. */
export function setMaterial(span: Span, kind: Wall['kind'], closed?: boolean, secret?: true): Wall {
  const { from, to } = span;
  if (kind === 'wall') return { kind, from, to };
  const shut = kind === 'door' && (closed ?? true);
  return { kind, from, to, closed: shut, ...(shut && secret && { secret }) };
}

const near = (a: Cell, b: Cell) => Math.hypot(a.x - b.x, a.y - b.y) < 1e-6;
const sameSpan = (a: Span, b: Span) => near(a.from, b.from) && near(a.to, b.to);

type Stretch = Span & { start: number; end: number };
/** What the span covers of the line, in cells from its beginning. Nothing if it lies elsewhere or only touches it. */
function along(line: Span, span: Span): Stretch | undefined {
  const { from, to } = line, dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy);
  const ends = [span.from, span.to].map(p => ({ p, on: ((p.x - from.x) * dx + (p.y - from.y) * dy) / length, off: ((p.x - from.x) * dy - (p.y - from.y) * dx) / length }));
  if (ends.some(({ off }) => Math.abs(off) > 1e-6)) return;
  const [a, b] = ends.sort((one, two) => one.on - two.on) as [typeof ends[0], typeof ends[0]], start = Math.max(0, a.on), end = Math.min(length, b.on);
  if (end - start < 1e-6) return;
  return { start, end, from: a.on < 1e-6 ? from : a.p, to: b.on > length - 1e-6 ? to : b.p };
}
/** The walls of a file as if its openings had been cut here: the pieces on both sides of a door remember one wall. Two walls that meet
 * without an opening between them stay two, the same as those drawn by hand. */
export function knitted(walls: Wall[]): Wall[] {
  const key = ({ x, y }: Cell) => x.toFixed(5) + ' ' + y.toFixed(5), ends = new Map<string, number[]>(), group = walls.map((_, i) => i);
  walls.forEach((w, i) => { for (const p of [w.from, w.to]) ends.set(key(p), [...ends.get(key(p)) ?? [], i]); });
  const root = (i: number): number => { while (group[i] !== i) i = group[i] = group[group[i]!]!; return i; };
  walls.forEach((door, i) => {
    if (door.kind === 'wall') return;
    const length = Math.hypot(door.to.x - door.from.x, door.to.y - door.from.y), side = { x: (door.to.x - door.from.x) / length, y: (door.to.y - door.from.y) / length };
    const on = (p: Cell) => (p.x - door.from.x) * side.x + (p.y - door.from.y) * side.y, off = (p: Cell) => Math.abs((p.x - door.from.x) * side.y - (p.y - door.from.y) * side.x);
    for (const j of [door.from, door.to].flatMap(p => ends.get(key(p)) ?? [])) {
      const { from, to } = walls[j]!, [a, b] = [on(from), on(to)];
      if (j !== i && off(from) < 1e-6 && off(to) < 1e-6 && (Math.max(a, b) < 1e-5 || Math.min(a, b) > length - 1e-5)) group[root(j)] = root(i);
    }
  });
  const whole = new Map<number, Span>();
  walls.forEach(({ from, to }, i) => {
    const far = [from, to, ...Object.values(whole.get(root(i)) ?? {})].sort((a, b) => a.x - b.x || a.y - b.y);
    whole.set(root(i), { from: far[0]!, to: far.at(-1)! });
  });
  return walls.map((w, i) => {
    const { from, to } = whole.get(root(i))!;
    return w.kind !== 'wall' || sameSpan({ from, to }, w) || sameSpan({ from: to, to: from }, w) ? w : { ...w, of: { from, to } };
  });
}
/** What the openings leave of a wall. The pieces remember it. */
function carved({ from, to, of }: Part, openings: Span[]): Part[] {
  const pieces: UvttWall[] = [];
  cutWall({ from, to }, openings, 1e-8, pieces);
  if (pieces.length === 1 && sameSpan(pieces[0]!, { from, to })) return [{ from, to, ...(of && { of }) }];
  return pieces.map(piece => ({ from: piece.from, to: piece.to, of: of ?? { from, to } }));
}
/** An opening or a piece of wall is no more. What is left on both sides of it are two walls, and no door drawn there later makes them one. */
function apart(walls: Wall[], gone: Wall[]): Wall[] {
  // The same wall may have been drawn twice, by the room on either side of it.
  const holes = gone.filter(({ kind, from, to, of }) => kind !== 'wall' || (of && !walls.some(w => w.of && sameSpan(w.of, of) && along(w, { from, to }))));
  if (!holes.length) return walls;
  function split<T extends Part>(piece: T): T {
    const { of, ...rest } = piece;
    const left = of && carved(of, holes.filter(hole => !hole.of || sameSpan(hole.of, of))).find(one => along(one, piece));
    if (!left) return piece;
    return { ...rest, ...(!sameSpan(left, piece) && { of: { from: left.from, to: left.to } }) } as T;
  }
  return walls.map(w => w.of ? split(w) : w.over ? { ...w, over: w.over.map(split) } : w);
}

/** The walls as the players may know them: what there would be without the secret doors. A door grows together with the very wall it has been
 * cut in and never with the next one on the same line, or the fog over that one would take this one away. Where there was no wall it is one by itself. */
export function disguised(walls: Wall[]): Wall[] {
  const doors = walls.filter(w => w.secret);
  if (!doors.length) return walls;
  type Whole = { of: Span; pieces: (Stretch & { seen: boolean })[] };
  const order: (Wall | Whole)[] = [], known = new Map<string, Whole[]>(), covered: Span[] = [];
  function put({ from, to, of }: Part, seen: boolean) {
    const piece = of && along(of, { from, to });
    if (!piece) return seen && order.push({ kind: 'wall', from, to });
    const key = JSON.stringify(of), same = known.get(key) ?? [];
    // Two walls drawn in one place: each gets its own pieces.
    let whole = same.find(({ pieces }) => !pieces.some(({ start, end }) => Math.min(end, piece.end) - Math.max(start, piece.start) > 1e-6));
    if (!whole) {
      known.set(key, [...same, whole = { of, pieces: [] }]);
      order.push(whole);
      covered.push(of);
    }
    whole.pieces.push({ ...piece, seen });
  }
  for (const w of walls) {
    if (w.kind === 'wall') {
      put(w, true);
      continue;
    }
    // What an ordinary opening has taken is gone, but the rest of that wall may lie in a secret door.
    for (const piece of w.over ?? []) {
      put(piece, !!w.secret);
      if (w.secret) covered.push(piece);
    }
    order.push(w);
  }
  return order.flatMap((one): Wall[] => {
    if ('kind' in one) return one.secret ? carved(one, covered).map(({ from, to }) => ({ kind: 'wall', from, to })) : [one];
    const joined: Stretch[] = [];
    for (const next of [...one.pieces.filter(piece => piece.seen), ...doors.flatMap(door => along(one.of, door) ?? [])].sort((a, b) => a.start - b.start)) {
      const last = joined.at(-1);
      if (!last || next.start - last.end > 1e-6) joined.push({ ...next });
      else if (next.end > last.end) Object.assign(last, { end: next.end, to: next.to });
    }
    return joined.map(({ from, to }) => ({ kind: 'wall', from, to }));
  });
}

/** Cut a passage even if the GM draws it over a continuous existing wall.
 * Conversely, extending a wall across an existing doorway must keep the gap. */
export function drawWalls(walls: Wall[], cmd: Extract<TerrainChange, { kind: 'draw' }>): Wall[] | undefined {
  const { material, points, closed, secret } = cmd;
  if (material !== 'wall' && points.length !== 2) return;
  const spans = points.slice(1).map((to, i) => ({ from: points[i]!, to }));
  if (spans.some(({ from, to }) => Math.hypot(from.x - to.x, from.y - to.y) < 1e-8)) return;
  if (material !== 'wall') {
    const next: Wall[] = [], opening = spans[0]!, over: Part[] = [];
    let at: number | undefined;
    for (const w of walls) {
      const left = carved(w, spans);
      if (left.length === 1 && sameSpan(left[0]!, w)) next.push(w);
      else if (w.kind === 'wall') {
        next.push(...left.map((piece): Wall => ({ kind: 'wall', ...piece })));
        if (!left.length) over.push({ from: w.from, to: w.to, ...(w.of && { of: w.of }) });
      } else {
        // The wall inside of the old opening is shared out between it and the new one.
        const inside = w.over?.flatMap(piece => {
          const rest = carved(piece, spans);
          if (!rest.length) over.push(piece);
          return rest;
        }) ?? [];
        for (const piece of left) {
          const own = inside.filter(one => along(piece, one));
          next.push({ ...setMaterial({ from: piece.from, to: piece.to }, w.kind, w.closed, w.secret), ...(own.length && { over: own }) });
        }
      }
      if (over.length) at ??= next.length;
      if (next.length >= maxWalls) return;
    }
    // In the place of the wall it has taken, or the players would get their walls in another order.
    next.splice(at ?? next.length, 0, { ...setMaterial(opening, material, closed, secret), ...(over.length && { over }) });
    return next;
  }
  const portals = walls.filter(w => w.kind !== 'wall');
  if (portals.length * spans.length > 4_000_000) return;
  const pieces: Wall[] = [];
  for (const span of spans) {
    for (const piece of carved(span, portals)) pieces.push({ kind: 'wall', ...piece });
    if (pieces.length + walls.length > maxWalls) return;
  }
  if (pieces.length) return [...walls, ...pieces];
}

/** The terrain after one change, nothing if there is no such wall or no room for one more. The points are on the board already.
 * relief: the border of what a figure may cross is checked by the table. */
export function editTerrain(old: Terrain, board: Pick<Grid, 'cols' | 'rows'>, change: Exclude<TerrainChange, { kind: 'relief' | 'rules' | 'reset' }>): Terrain | undefined {
  if (change.kind === 'brush') {
    const { points, radius, rect, difficult: on } = change;
    const updated = paintFog(old.difficult ?? fillFog(board, false), board, { kind: rect ? 'rect' : 'brush', points, radius }, on);
    return { ...old, difficult: /[^0]/.test(updated) ? updated : undefined };
  }
  if (change.kind === 'draw') {
    const walls = drawWalls(old.walls, change);
    return walls && { ...old, walls };
  }
  const walls = [...old.walls], w = walls[change.index];
  if (!w) return;
  if (change.kind === 'remove') {
    walls.splice(change.index, 1);
    return { ...old, walls: apart(walls, [w]) };
  }
  const { from, to, of } = w, made = setMaterial(w, change.material, change.closed, change.secret);
  const over = w.kind === 'wall' ? [{ from, to, ...(of && { of }) }] : w.over;
  walls[change.index] = made.kind === 'wall' ? made : { ...made, ...(over && { over }) };
  return { ...old, walls: made.kind === 'wall' ? apart(walls, [w]) : walls };
}

/** What one stroke of the eraser takes: the walls named by the hand and everything painted in the cells. */
export const eraseCommand = z.object({
  type: z.literal('erase'), revision: index, mapRevision: index,
  points: z.array(brush).min(1).max(2000), radius: index.max(5), walls: z.array(index).max(maxWalls),
  /** The fog too. Only where the players do not see it open. */
  fog: z.literal(true).optional(),
});
type Painted = { terrain?: Terrain; entry?: string; cover?: string; fog?: string };
export function erased<T extends Painted>(from: T, board: Pick<Grid, 'cols' | 'rows'>, { points, radius, walls, fog }: Pick<z.infer<typeof eraseCommand>, 'points' | 'radius' | 'walls' | 'fog'>): T {
  const shape = { kind: 'brush' as const, points, radius }, gone = new Set(walls), { terrain } = from;
  const rub = (mask: string | undefined) => {
    const left = mask && paintFog(mask, board, shape, false);
    return left && /[^0]/.test(left) ? left : undefined;
  };
  const cells = Array.from(revealedCells(paintFog(fillFog(board, false), board, shape, true), board)!, i => ({ x: i % board.cols, y: Math.floor(i / board.cols) }));
  const relief = terrain?.relief && levelled(terrain.relief, cells), open = fog && from.fog && paintFog(from.fog, board, shape, true);
  return {
    ...from, entry: rub(from.entry), cover: rub(from.cover),
    ...(terrain && { terrain: { ...terrain, walls: gone.size ? apart(terrain.walls.filter((_, i) => !gone.has(i)), terrain.walls.filter((_, i) => gone.has(i))) : terrain.walls,
      difficult: rub(terrain.difficult), relief: relief && hasRelief(relief) ? relief : undefined } }),
    ...(open && { fog: open === fillFog(board, true) ? undefined : open }),
  };
}
