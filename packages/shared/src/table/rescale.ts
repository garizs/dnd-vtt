import { printedStep } from './calibration.ts';
import { feetPerCell } from './distance.ts';
import { revealedCells } from './fog.ts';
import { inBounds, sameCell, type Cell, type Grid } from './protocol.ts';
import { hasRelief, type Relief, type ReliefKind } from './relief.ts';
import { onGrid, type Part, type Terrain, type Wall } from './terrain.ts';

/* The picture has turned out to be of another scale: docs/rules/terrain.md, «Сетка и масштаб». The printed cells lie where they lay, only
 * the feet in them are other ones, and so are the cells of the table. What is drawn on the picture keeps its place there. */

type Board = Pick<Grid, 'cols' | 'rows'>;
/** What may not lie evenly in the cells of another size. */
export type Layer = 'walls' | 'difficult' | 'relief' | 'entry' | 'cover' | 'field' | 'fog';
/** from: a spell. Its size is in feet, so it only moves. */
type Spot = { at: Cell; cells?: Cell[]; side?: Cell[]; from?: string };
type Drawn<F> = { terrain?: Terrain; entry?: string; cover?: string; fog?: string; field?: F[] };

const tiny = 1e-6;
const whole = (n: number) => Math.abs(n - Math.round(n)) < tiny;
/** 1/3 of a cell taken three times is a cell again. */
const snap = (n: number) => whole(n) ? Math.round(n) : n;

/** How many new cells one former cell is long. Nothing if the lines on the picture have moved as well: then all that is drawn holds on to the cells. */
export function rescaling(before: Grid, after: Grid): number | undefined {
  const step = printedStep(before), feet = [after, before].map(grid => grid.printedFeet ?? feetPerCell) as [number, number];
  if (feet[0] === feet[1] || before.offsetX !== after.offsetX || before.offsetY !== after.offsetY || Math.abs(printedStep(after) - step) > step * 1e-9) return;
  return feet[0] / feet[1];
}

type Axis = {
  /** For every former column the new ones it lies in, and how much of each it takes. */
  parts: { to: number; share: number }[][];
  /** Whether some of it is off the new board. */
  beyond: boolean[];
  /** How much of every new one was on the former board. */
  known: number[];
};
function axis(before: number, after: number, scale: number): Axis {
  const known = Array<number>(after).fill(0), beyond: boolean[] = [];
  const parts = Array.from({ length: before }, (_, i) => {
    const start = snap(i * scale), end = snap((i + 1) * scale), list: { to: number; share: number }[] = [];
    beyond.push(end > after + tiny);
    for (let to = Math.floor(start); to < Math.min(after, end); to++) {
      const share = Math.min(end, to + 1) - Math.max(start, to);
      list.push({ to, share });
      known[to]! += share;
    }
    return list;
  });
  return { parts, beyond, known };
}

/** The same drawing in the cells of the new board, nothing of the old one is changed. uneven: a new cell has got a part of what was painted, or a wall
 * has got off the lines. A cell is painted when half of it was, and no separate patch is lost. The fog opens only where all of the cell was open. cut: something lies beyond the last cell. */
export function rescaled<F extends Spot>(drawn: Drawn<F>, before: Board, after: Board, scale: number) {
  const across = axis(before.cols, after.cols, scale), down = axis(before.rows, after.rows, scale), uneven = new Set<Layer>(), cut = new Set<Layer>();

  /** What was painted in the former cells, and where it is now. */
  function paint(layer: Layer, cells: Iterable<number>, need = .5): Set<number> {
    const covered = new Map<number, number>(), old = new Set(cells), on = new Set<number>();
    const parts = (index: number) => {
      const xs = across.parts[index % before.cols]!, ys = down.parts[Math.floor(index / before.cols)]!;
      return ys.flatMap(y => xs.map(x => ({ to: y.to * after.cols + x.to, share: x.share * y.share })));
    };
    for (const index of old) {
      if (across.beyond[index % before.cols] || down.beyond[Math.floor(index / before.cols)]) cut.add(layer);
      for (const { to, share } of parts(index)) covered.set(to, (covered.get(to) ?? 0) + share);
    }
    let partly = false;
    for (const [to, share] of covered) {
      const part = share / (across.known[to % after.cols]! * down.known[Math.floor(to / after.cols)]!);
      if (part < 1 - tiny) partly = true;
      if (part >= need - tiny) on.add(to);
    }
    if (!partly) return on;
    uneven.add(layer);
    if (need === 1) return on;
    // A pillar or a puddle of one cell is less than half of a new one.
    const seen = new Set<number>();
    for (const first of old) {
      if (seen.has(first)) continue;
      const patch = [first];
      seen.add(first);
      for (const index of patch) {
        const x = index % before.cols;
        for (const [next, there] of [[index - 1, x > 0], [index + 1, x < before.cols - 1], [index - before.cols, true], [index + before.cols, true]] as const) {
          if (!there || !old.has(next) || seen.has(next)) continue;
          seen.add(next);
          patch.push(next);
        }
      }
      const places = patch.flatMap(parts).map(({ to }) => to);
      if (places.length && !places.some(to => on.has(to))) on.add(places.reduce((best, to) => covered.get(to)! > covered.get(best)! ? to : best));
    }
    return on;
  }
  function mask(layer: Layer, source: string | undefined, need?: number) {
    if (source === undefined) return;
    const packed = new Uint8Array(Math.ceil(after.cols * after.rows / 4));
    for (const i of paint(layer, revealedCells(source, before)!, need)) packed[i >> 2]! |= 8 >> (i % 4);
    return Array.from(packed, n => n.toString(16)).join('');
  }
  const painted = (layer: Layer, source: string | undefined) => {
    const made = mask(layer, source);
    return made && /[^0]/.test(made) ? made : undefined;
  };
  const cellsOf = (layer: Layer, cells: readonly Cell[]) =>
    Array.from(paint(layer, cells.filter(c => inBounds(c, before)).map(({ x, y }) => y * before.cols + x)), i => ({ x: i % after.cols, y: Math.floor(i / after.cols) }));

  function wall(w: Wall): Wall {
    const point = ({ x, y }: Cell) => ({ x: snap(x * scale), y: snap(y * scale) }), move = <T extends Part>(part: T): T =>
      ({ ...part, from: point(part.from), to: point(part.to), ...(part.of && { of: { from: point(part.of.from), to: point(part.of.to) } }) });
    const moved = move(w), off = (from: number, to: number) => whole(from) && !whole(to);
    for (const end of ['from', 'to'] as const) {
      if (off(w[end].x, moved[end].x) || off(w[end].y, moved[end].y)) uneven.add('walls');
      if (!onGrid(moved[end], after)) cut.add('walls');
    }
    return w.over ? { ...moved, over: w.over.map(move) } : moved;
  }

  function relief(value: Relief): Relief {
    const most = <T>(tally: Map<T, number>) => [...tally].reduce((best, next) => next[1] > best[1] + tiny ? next : best)[0];
    const add = <K, T>(tallies: Map<K, Map<T, number>>, key: K, what: T, share: number) => {
      const tally = tallies.get(key) ?? tallies.set(key, new Map()).get(key)!;
      tally.set(what, (tally.get(what) ?? 0) + share);
    };
    const ground = new Map<string, Map<number, number>>(), heights: Relief['heights'] = {};
    for (const [key, height] of Object.entries(value.heights)) {
      const [x, y] = key.split(',').map(Number) as [number, number];
      if (!inBounds({ x, y }, before)) continue;
      if (across.beyond[x] || down.beyond[y]) cut.add('relief');
      for (const b of down.parts[y]!) for (const a of across.parts[x]!) add(ground, a.to + ',' + b.to, height, a.share * b.share);
    }
    for (const [key, tally] of ground) {
      const [x, y] = key.split(',').map(Number) as [number, number], total = across.known[x]! * down.known[y]!, raised = [...tally.values()].reduce((a, b) => a + b, 0);
      if (tally.size > 1 || raised < total - tiny) uneven.add('relief');
      // Whatever is left of the cell is at height 0.
      if (total - raised > tiny) tally.set(0, total - raised);
      const height = most(tally);
      if (height) heights[key] = height;
    }
    const lines = new Map<string, Map<ReliefKind, number>>(), quick = new Set<string>();
    for (const [key, kind] of Object.entries(value.edges)) {
      const [x, y, side] = key.split(','), east = side === 'E', at = snap((Number(east ? x : y) + 1) * scale), along = (east ? down : across).parts[Number(east ? y : x)];
      const limit = east ? after.cols : after.rows, near = [...new Set([Math.floor(at), Math.ceil(at)])].filter(line => line > 0 && line < limit);
      if ((east ? down : across).beyond[Number(east ? y : x)] || !near.length) cut.add('relief');
      if (!along || !near.length) continue;
      if (!whole(at)) uneven.add('relief');
      for (const { to, share } of along) {
        const name = (line: number) => east ? `${line - 1},${to},E` : `${to},${line - 1},S`;
        const divides = (line: number) => (heights[name(line).slice(0, -2)] ?? 0) !== (heights[east ? `${line},${to}` : `${to},${line}`] ?? 0);
        // The edge of a hill stays the edge of the hill, wherever its cells have come to lie.
        const line = near.find(divides) ?? near.reduce((best, next) => Math.abs(next - at) < Math.abs(best - at) ? next : best);
        add(lines, name(line), kind, share);
        if (value.quick?.[key]) quick.add(name(line));
      }
    }
    const edges: Relief['edges'] = {};
    for (const [key, tally] of lines) {
      const [x, y, side] = key.split(','), share = [...tally.values()].reduce((a, b) => a + b, 0) / (side === 'E' ? down.known[Number(y)]! : across.known[Number(x)]!);
      if (tally.size > 1 || share < 1 - tiny) uneven.add('relief');
      if (share >= .5 - tiny) edges[key] = most(tally);
    }
    const { bounds, excluded, quick: _quick, ...rest } = value, kept = [...quick].filter(key => edges[key]);
    const holes = excluded && cellsOf('relief', Object.keys(excluded).map(key => { const [x, y] = key.split(',').map(Number); return { x: x!, y: y! }; }));
    const stretch = (start: number, length: number, limit: number) => {
      const from = snap(start * scale), to = snap((start + length) * scale), first = Math.min(Math.round(from), limit - 1);
      if (!whole(from) || !whole(to)) uneven.add('relief');
      if (to > limit + tiny) cut.add('relief');
      return [first, Math.max(1, Math.min(limit, Math.round(to)) - first)] as const;
    };
    const wide = bounds && stretch(bounds.x, bounds.width, after.cols), high = bounds && stretch(bounds.y, bounds.height, after.rows);
    return { ...rest, heights, edges, ...(kept.length && { quick: Object.fromEntries(kept.map(key => [key, true as const])) }),
      ...(wide && high && { bounds: { x: wide[0], y: high[0], width: wide[1], height: high[1] } }),
      ...(holes?.length && { excluded: Object.fromEntries(holes.map(({ x, y }) => [`${x},${y}`, true as const])) }) };
  }

  function place(one: F): F[] {
    const { from, cells, side } = one, at = { x: Math.floor(snap((one.at.x + .5) * scale)), y: Math.floor(snap((one.at.y + .5) * scale)) };
    if (from !== undefined || !cells) {
      const dx = at.x - one.at.x, dy = at.y - one.at.y, shift = (list: Cell[]) => list.map(c => ({ x: c.x + dx, y: c.y + dy })).filter(c => inBounds(c, after));
      const moved = cells && shift(cells);
      if (cells && !moved!.length) cut.add('field');
      return cells && !moved!.length ? [] : [{ ...one, at, ...(moved && { cells: moved }), ...(side && { side: shift(side) }) }];
    }
    const moved = cellsOf('field', cells);
    return moved.length ? [{ ...one, at: moved.find(c => sameCell(c, at)) ?? moved[0]!, cells: moved,
      ...(side && { side: cellsOf('field', side).filter(c => !moved.some(own => sameCell(own, c))) }) }] : [];
  }

  const { terrain, entry, cover, fog, field } = drawn, heights = terrain?.relief && relief(terrain.relief);
  const laid: Drawn<F> = {
    terrain: terrain && { walls: terrain.walls.map(wall), difficult: painted('difficult', terrain.difficult), relief: heights && hasRelief(heights) ? heights : undefined },
    entry: painted('entry', entry), cover: painted('cover', cover), fog: mask('fog', fog, 1), field: field?.flatMap(place),
  };
  // Beyond the last cell there is nothing to see.
  cut.delete('fog');
  return { laid, uneven, cut };
}
