import { z } from 'zod';
import { revealedCells } from './fog.ts';
import type { Cell, Grid } from './protocol.ts';

type Board = Pick<Grid, 'cols' | 'rows'>;
// Editor limits, independent of rulebook distances. Only one canonical key
// represents an edge, even when viewed from the opposite cell.
const cellPattern = /^(?:0|[1-9]\d{0,2}),(?:0|[1-9]\d{0,2})$/;
const edgePattern = /^(?:0|[1-9]\d{0,2}),(?:0|[1-9]\d{0,2}),[ES]$/;
const edgeKind = z.enum(['ledge', 'cliff', 'gentle', 'steep', 'stairs', 'pass', 'forward', 'back', 'ask']);
export type ReliefKind = z.infer<typeof edgeKind>;

// Check keys before interpreting values. This also rejects "__proto__"
// instead of allowing a record parser to drop it during campaign restoration.
function entries<T>(pattern: RegExp, limit: number, valid: (value: unknown) => boolean) {
  return z.custom<Record<string, T>>(o => {
    if (!o || typeof o !== 'object' || Array.isArray(o)) return false;
    const keys = Object.keys(o);
    return keys.length <= limit && keys.every(k => pattern.test(k) && valid((o as Record<string, unknown>)[k]));
  });
}
export const reliefSchema = z.strictObject({
  heights: entries<number>(cellPattern, 40_000,
    v => typeof v === 'number' && Number.isInteger(v) && v !== 0 && Math.abs(v) <= 100_000),
  edges: entries<ReliefKind>(edgePattern, 79_600,
    v => typeof v === 'string' && Object.hasOwn(edgeKind.enum, v)),
  // An independent quick stroke survives repainting or erasing a height zone.
  quick: entries<true>(edgePattern, 79_600, v => v === true).optional(),
  bounds: z.strictObject({
    x: z.int().min(0).lt(200), y: z.int().min(0).lt(200),
    width: z.int().min(1).max(200), height: z.int().min(1).max(200),
  }).optional(),
  excluded: entries<true>(cellPattern, 40_000, v => v === true).optional(),
  show: z.boolean().optional(),
}).refine(r => !r.quick || Object.keys(r.quick).every(k => Object.hasOwn(r.edges, k)));
export type Relief = z.infer<typeof reliefSchema>;

export const heightKey = ({ x, y }: Cell) => `${x},${y}`;
export const edgeKey = (a: Cell, b: Cell) => a.x === b.x
  ? `${a.x},${Math.min(a.y, b.y)},S` : `${Math.min(a.x, b.x)},${a.y},E`;

export function hasRelief(layer: Relief): boolean {
  return !!(layer.bounds || Object.keys(layer.heights).length || Object.keys(layer.edges).length
    || layer.excluded && Object.keys(layer.excluded).length);
}

export function spansExcluded(layer: Relief | undefined, at: Cell, side = 1): boolean {
  const bounds = layer?.bounds;
  if (bounds && (at.x < bounds.x || at.y < bounds.y
      || at.x + side > bounds.x + bounds.width || at.y + side > bounds.y + bounds.height)) return true;
  if (layer?.excluded) {
    for (let y = at.y; y < at.y + side; y++) for (let x = at.x; x < at.x + side; x++) {
      if (layer.excluded[`${x},${y}`]) return true;
    }
  }
  return false;
}
export const excludedCell = (layer: Relief | undefined, at: Cell) => spansExcluded(layer, at);

export function reliefFits(relief: Relief, board: Board) {
  function fits(key: string) {
    const [x, y, direction] = key.split(',');
    return Number(x) + Number(direction === 'E') < board.cols && Number(y) + Number(direction === 'S') < board.rows;
  }
  const { bounds, excluded } = relief;
  if (bounds && (bounds.x + bounds.width > board.cols || bounds.y + bounds.height > board.rows)) return false;
  if (excluded && !Object.keys(excluded).every(fits)) return false;
  return Object.keys(relief.heights).every(fits) && Object.keys(relief.edges).every(fits);
}

/** No owner metadata, no empty layer revealing a hidden edit, no transition
 * until the player can see the cells on BOTH sides. Stable keys prevent a
 * private brush stroke from reordering public data in the WebSocket frame. */
export function visibleRelief(source: Relief | undefined, board: Board, fog?: string): Relief | undefined {
  if (!source) return;
  const open = revealedCells(fog, board);
  const heights: Relief['heights'] = {};
  const edges: Relief['edges'] = {};
  function visible(key: string) {
    if (!open) return true;
    const [x, y, direction] = key.split(',');
    const i = Number(x) + Number(y) * board.cols;
    return open.has(i) && (!direction || open.has(i + (direction === 'E' ? 1 : board.cols)));
  }
  for (const key of Object.keys(source.heights).sort()) if (visible(key)) heights[key] = source.heights[key]!;
  for (const key of Object.keys(source.edges).sort()) if (visible(key)) edges[key] = source.edges[key]!;
  // Reveal only excluded cells, never the frame of an unexplored map.
  const excluded: Relief['excluded'] = {};
  if (source.bounds || source.excluded) {
    for (let y = 0; y < board.rows; y++) for (let x = 0; x < board.cols; x++) {
      if ((!open || open.has(y * board.cols + x)) && excludedCell(source, { x, y })) excluded[`${x},${y}`] = true;
    }
  }
  const result = { heights, edges, ...(Object.keys(excluded).length && { excluded }), ...(source.show && { show: true }) };
  if (hasRelief(result)) return result;
}

// Transition policy is defined by the GM in docs/terrain.md. Elevation alone
// does not block movement. A one-way pass can be straddled while crossing it.
function closed(kind: ReliefKind | undefined) {
  return kind === 'ledge' || kind === 'cliff' || kind === 'ask';
}
export function spansRelief(relief: Relief, at: Cell, side: number) {
  if (spansExcluded(relief, at, side)) return true;
  if (side === 1) return false;
  const { edges } = relief;
  const right = at.x + side - 1, bottom = at.y + side - 1;
  for (let y = at.y; y <= bottom; y++) for (let x = at.x; x <= right; x++) {
    if (x < right && closed(edges[`${x},${y},E`])) return true;
    if (y < bottom && closed(edges[`${x},${y},S`])) return true;
  }
  return false;
}

// Low four bits are blocked directions. High four bits are steep crossings.
// Each footprint translates as a whole. The same edge may be seen by several
// cells of the mover, but bitwise union charges the crossing only once.
const east = 1, south = 2, west = 4, north = 8;
const outside = 1 << 8, straddles = 1 << 9;
const both = (directions: number) => directions | (directions << 4);
function flag(kind: ReliefKind | undefined, direction: number, reverse: boolean) {
  if (!kind) return 0;
  if (closed(kind) || kind === (reverse ? 'forward' : 'back')) return direction;
  return kind === 'steep' ? direction << 4 : 0;
}
function anchor(edges: Relief['edges'], x: number, y: number, side: number) {
  let bits = 0;
  for (let j = y; j < y + side; j++) for (let i = x; i < x + side; i++) {
    bits |= flag(edges[`${i},${j},E`], east, false) | flag(edges[`${i - 1},${j},E`], west, true)
      | flag(edges[`${i},${j},S`], south, false) | flag(edges[`${i},${j - 1},S`], north, true);
  }
  return bits;
}
type Step = 'open' | 'blocked' | 'difficult';
function step(mask: (x: number, y: number) => number, from: Cell, to: Cell): Step {
  const dx = to.x - from.x, dy = to.y - from.y;
  if (Math.abs(dx) > 1 || Math.abs(dy) > 1) return 'blocked';
  const h = dx > 0 ? east : dx < 0 ? west : 0;
  const v = dy > 0 ? south : dy < 0 ? north : 0;
  let bits = mask(from.x, from.y) & both(h | v);
  // At a corner require both possible orders of crossing the two axes.
  // Otherwise an oblique step could avoid the end of a cliff or a steep edge.
  if (h && v) {
    const across = mask(to.x, from.y), along = mask(from.x, to.y);
    if ((across | along) & outside) return 'blocked';
    bits |= (across & both(v)) | (along & both(h));
  }
  return bits & 15 ? 'blocked' : bits ? 'difficult' : 'open';
}

// Direct single-step preview for the GM's cursor and the obstacle hint.
export function reliefStep(relief: Relief | undefined, from: Cell, to: Cell, side = 1): Step {
  if (!relief) return 'open';
  if (spansRelief(relief, to, side)) return 'blocked';
  return step((x, y) => spansExcluded(relief, { x, y }, side) ? outside : anchor(relief.edges, x, y, side), from, to);
}

/** Apply each marked feature to the top-left positions of figures touching
 * it. The search can then check the entire footprint in constant time even
 * for an 8 × 8 mover on a 200 × 200 board. */
export function compileRelief(relief: Relief | undefined, grid: Board, side: number) {
  if (!relief) return;
  const { edges, bounds, excluded } = relief;
  const keys = Object.keys(edges);
  if (!keys.length && !bounds && !excluded) return;
  const { cols, rows } = grid;
  const flags = new Uint16Array(cols * rows);
  function cover(x: number, y: number, bits: number, dx = 0, dy = 0) {
    if (!bits) return;
    const left = Math.max(0, x + dx + 1 - side), right = Math.min(x, cols - side);
    const top = Math.max(0, y + dy + 1 - side), bottom = Math.min(y, rows - side);
    for (let j = top; j <= bottom; j++) for (let i = left; i <= right; i++) flags[j * cols + i]! |= bits;
  }
  for (const key of keys) {
    const kind = edges[key];
    const [col, row, direction] = key.split(',');
    const x = Number(col), y = Number(row);
    const dx = direction === 'E' ? 1 : 0, dy = 1 - dx;
    cover(x, y, flag(kind, dx ? east : south, false));
    cover(x + dx, y + dy, flag(kind, dx ? west : north, true));
    // The intersection of the two sets of anchors spans a closed edge.
    if (side > 1 && closed(kind)) cover(x, y, straddles, dx, dy);
  }
  if (bounds) {
    const right = bounds.x + bounds.width, bottom = bounds.y + bounds.height;
    for (let y = 0; y < rows; y++) for (let x = 0; x < cols; x++) {
      if (x < bounds.x || x + side > right || y < bounds.y || y + side > bottom) flags[y * cols + x]! |= outside;
    }
  }
  if (excluded) for (const key of Object.keys(excluded)) {
    const [x, y] = key.split(',');
    cover(Number(x), Number(y), outside);
  }
  const mask = (x: number, y: number) => flags[y * cols + x]!;
  return {
    blocked: (key: number) => !!(flags[key]! & (outside | straddles)),
    step: (from: Cell, to: Cell) => step(mask, from, to),
  };
}
