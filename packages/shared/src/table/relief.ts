import { excludedCell, heightKey, spansRelief } from '@garizs/dnd-core/geometry/relief';
import { z } from 'zod';
import { revealedCells } from './fog.ts';
import { span } from './footprint.ts';
import type { Cell, Grid, Token } from './protocol.ts';
// Which transitions let a figure through is explained in docs/rules/terrain.md, «Высоты и края».
export {
  compileRelief, edgeKey, excludedCell, heightKey, reliefFits, reliefStep, spansExcluded, spansRelief,
} from '@garizs/dnd-core/geometry/relief';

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

export function hasRelief(layer: Relief): boolean {
  return !!(layer.bounds || Object.keys(layer.heights).length || Object.keys(layer.edges).length
    || layer.excluded && Object.keys(layer.excluded).length);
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

/** The two cells an edge lies between. */
export function edgeCells(key: string): [Cell, Cell] {
  const [x, y, side] = key.split(','), a = { x: Number(x), y: Number(y) };
  return [a, side === 'E' ? { x: a.x + 1, y: a.y } : { x: a.x, y: a.y + 1 }];
}
/** Cells back at height 0, with every edge around them that divides nothing any more. */
export function levelled(value: Relief, cells: readonly Cell[]): Relief {
  const gone = new Set(cells.map(heightKey));
  const heights = Object.fromEntries(Object.entries(value.heights).filter(([key]) => !gone.has(key)));
  const at = (p: Cell) => heights[heightKey(p)] ?? 0;
  const stays = (key: string) => {
    const [a, b] = edgeCells(key);
    return !gone.has(heightKey(a)) && !gone.has(heightKey(b)) || at(a) !== at(b);
  };
  const { quick, ...rest } = value;
  return { ...rest, heights, edges: Object.fromEntries(Object.entries(value.edges).filter(([key]) => stays(key))),
    ...(quick && { quick: Object.fromEntries(Object.entries(quick).filter(([key]) => stays(key))) }) };
}
/** Only what lies on a smaller board. */
export function croppedRelief(value: Relief, { cols, rows }: Board): Relief {
  const on = ({ x, y }: Cell) => x < cols && y < rows, inside = (key: string) => key.split(',').length === 3 ? edgeCells(key).every(on) : on(edgeCells(key)[0]);
  const keep = <T>(rows: Record<string, T>) => Object.fromEntries(Object.entries(rows).filter(([key]) => inside(key)));
  const { bounds, quick, excluded, ...rest } = value;
  const width = bounds ? Math.min(bounds.width, cols - bounds.x) : 0, height = bounds ? Math.min(bounds.height, rows - bounds.y) : 0;
  return { ...rest, heights: keep(value.heights), edges: keep(value.edges), ...(quick && { quick: keep(quick) }), ...(excluded && { excluded: keep(excluded) }),
    ...(bounds && width > 0 && height > 0 && { bounds: { ...bounds, width, height } }) };
}

/** Under whom a ledge or the end of the field would run. A mob of a wave stands on its cells already, though nobody sees it on the map.
 * wave: the number of that wave. */
export function reliefUnder(relief: Relief, { tokens, waves = [] }: { tokens: readonly Token[]; waves?: readonly { number: number; tokens: readonly Token[] }[] }): { token: Token; wave?: number } | undefined {
  const under = (list: readonly Token[]) => list.find(t => !t.away && spansRelief(relief, t, span(t))), token = under(tokens);
  if (token) return { token };
  for (const { number: wave, tokens } of waves) {
    const token = under(tokens);
    if (token) return { token, wave };
  }
}
