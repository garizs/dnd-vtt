import { blockedStep } from '../../../shared/src/table/barriers.ts';
import { paintFog, visibleCell, type FogShape } from '../../../shared/src/table/fog.ts';
import { inBounds, type Cell, type Grid } from '../../../shared/src/table/protocol.ts';
import { edgeKey, heightKey, reliefStep, type Relief, type ReliefKind } from '../../../shared/src/table/relief.ts';

type Bounds = Pick<Grid, 'cols' | 'rows'>;
export type Edit = { value: Relief; removed?: string[]; flood?: number; exposed?: boolean };
export type EdgeBrush = ReliefKind | 'clear';
export const atHeight = (value: Relief, p: Cell) => value.heights[heightKey(p)] ?? 0;

export function edgeCells(key: string): [Cell, Cell] {
  const [x, y, axis] = key.split(',');
  const a = { x: Number(x), y: Number(y) };
  return [a, axis === 'E' ? { ...a, x: a.x + 1 } : { ...a, y: a.y + 1 }];
}

export function neighbours({ x, y }: Cell) {
  return [{ x, y: y - 1 }, { x: x + 1, y }, { x, y: y + 1 }, { x: x - 1, y }];
}

// Walk lattice segments in order of the projected midpoints. Sorting endpoints
// makes a reverse stroke mark the same seams, including exact corner hits.
export function strokeEdges(first: Cell, last: Cell, grid: Bounds) {
  const keys: string[] = [];
  const [a, b] = first.x < last.x || (first.x === last.x && first.y < last.y) ? [first, last] : [last, first];
  const dx = b.x - a.x, dy = Math.abs(b.y - a.y), direction = Math.sign(b.y - a.y);
  let i = 0, j = 0;
  while (i < dx || j < dy) {
    const x = a.x + i, y = a.y + j * direction;
    if ((2 * i + 1) * dy < (2 * j + 1) * dx) {
      if (y > 0 && y < grid.rows) keys.push(edgeKey({ x, y: y - 1 }, { x, y }));
      i++;
    } else {
      const top = Math.min(y, y + direction);
      if (x > 0 && x < grid.cols) keys.push(edgeKey({ x: x - 1, y: top }, { x, y: top }));
      j++;
    }
  }
  return keys;
}

export function assignEdges(value: Relief, keys: string[], kind: EdgeBrush): Edit {
  if (!keys.some(k => value.edges[k] !== (kind === 'clear' ? undefined : kind))) return { value };
  const edges = { ...value.edges }, quick = { ...value.quick };
  for (const key of keys) {
    if (kind === 'clear') {
      delete edges[key];
      delete quick[key];
    } else {
      const [a, b] = edgeCells(key);
      if (atHeight(value, a) === atHeight(value, b)) quick[key] = true;
      edges[key] = kind;
    }
  }
  return { value: { ...value, edges, quick: Object.keys(quick).length ? quick : undefined } };
}

export function zoneAt(value: Relief, start: Cell, grid: Bounds, fill?: { blocked?: string }) {
  const height = atHeight(value, start);
  const cells = [start], visited = new Set([heightKey(start)]);
  const keys: string[] = [];
  let exposed = false;
  for (const a of cells) {
    for (const b of neighbours(a)) {
      if (!inBounds(b, grid)) {
        exposed = true;
        continue;
      }
      const edge = edgeKey(a, b);
      if (height !== atHeight(value, b)) {
        keys.push(edge);
        continue;
      }
      if (visited.has(heightKey(b))) continue;
      if (fill && (value.edges[edge] || blockedStep(fill.blocked, grid, a, b))) continue;
      visited.add(heightKey(b));
      cells.push(b);
    }
  }
  return { cells, keys, exposed };
}

// Reuse the fog rasterizer for brushes and closed contours. The mask here
// is temporary geometry only, never the scene's actual fog or rough ground.
export function stamp(grid: Bounds, shape: FogShape) {
  const mask = paintFog(undefined, grid, shape, false);
  const cells: Cell[] = [];
  for (let i = 0; i < grid.cols * grid.rows; i++) {
    if (!(Number.parseInt(mask[i >> 2]!, 16) & (8 >> (i % 4)))) cells.push({ x: i % grid.cols, y: Math.floor(i / grid.cols) });
  }
  return cells;
}

export function paintHeight(value: Relief, cells: Cell[], height: number): Edit {
  if (!cells.some(p => atHeight(value, p) !== height)) return { value };
  const heights = { ...value.heights };
  for (const cell of cells) {
    if (height) heights[heightKey(cell)] = height;
    else delete heights[heightKey(cell)];
  }
  const next = { ...value, heights };
  const removed = Object.keys(value.edges).filter(key => {
    if (value.quick?.[key]) return false;
    const [a, b] = edgeCells(key);
    return atHeight(next, a) === atHeight(next, b);
  });
  if (removed.length) {
    next.edges = { ...value.edges };
    for (const key of removed) delete next.edges[key];
  }
  return { value: next, removed };
}

export function fillHeight(value: Relief, start: Cell, height: number, grid: Bounds, blocked?: string): Edit {
  const { cells, exposed } = zoneAt(value, start, grid, { blocked });
  return { ...paintHeight(value, cells, height), flood: cells.length, exposed };
}

// Trace the direct line only to explain an obstacle. The actual path, cost
// and legality always come from planMove. A private edge has no public key.
export function obstacle(value: Relief, from: Cell, dest: Cell, side: number, grid: Bounds, fog?: string) {
  const dx = dest.x - from.x, dy = dest.y - from.y;
  const count = Math.max(Math.abs(dx), Math.abs(dy));
  let a = from;
  for (let i = 1; i <= count; i++) {
    const b = { x: from.x + Math.round(dx * i / count), y: from.y + Math.round(dy * i / count) };
    if (fog && !visibleCell(fog, grid, b)) return;
    if (reliefStep(value, a, b, side) === 'blocked') {
      for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
        const p = { x: a.x + x, y: a.y + y }, q = { x: b.x + x, y: b.y + y };
        const mids = [{ x: q.x, y: p.y }, { x: p.x, y: q.y }];
        for (const point of mids) {
          for (const [left, right] of [[p, point], [point, q]] as const) {
            if (left.x === right.x && left.y === right.y) continue;
            const key = edgeKey(left, right);
            const kind = value.edges[key];
            if (kind && reliefStep(value, left, right) === 'blocked') {
              return { key, kind, difference: Math.abs(atHeight(value, left) - atHeight(value, right)) };
            }
          }
        }
      }
    }
    a = b;
  }
}
