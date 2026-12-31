import { distance, feetPerCell, type Space } from '@garizs/dnd-core/geometry/grid';
import { lineOfSight } from '@garizs/dnd-core/geometry/walls';
import { canPlace, fits, footprint, overlaps, sizeOf, sizeRank, span, tinyCapacity } from '@vtt/shared/table/footprint.ts';
import { spansWall } from '@vtt/shared/table/movement.ts';
import { defaultGrid, inBounds, type Area, type Cell, type Grid, type Token } from '@vtt/shared/table/protocol.ts';
import { spansRelief } from '@vtt/shared/table/relief.ts';
import type { Scene } from './locations.ts';
import { terrainFor } from './terrain.ts';

/* The board of a scene has become smaller or has got another picture: everything that is beyond the edge now comes inside,
 * each to the nearest place where it fits. Walls and the ground are not moved, see trimTerrain. */

const largeFirst = (a: Token, b: Token) => span(b) - span(a) || sizeRank(b) - sizeRank(a);

/** The free cell closest to a point, which may lie inside of a cell. Of two equal ones the first in the row, then in the column. */
function nearest(from: Cell, { cols, rows }: Pick<Grid, 'cols' | 'rows'>, free: (at: Cell) => boolean, alternating?: boolean): Cell | undefined {
  const x = Math.round(from.x), y = Math.round(from.y), order = (at: Cell) => at.y * cols + at.x;
  let best: Cell | undefined, least = Infinity;
  // При переносе карты сравниваем квадраты расстояний, в бою — футы с учётом диагоналей.
  const minimum = (ring: number) => alternating === undefined ? (ring - .5) ** 2 : ring * feetPerCell;
  for (let r = 0; r <= Math.max(x, cols - 1 - x, y, rows - 1 - y) && least >= minimum(r); r++) {
    for (let row = Math.max(0, y - r); row <= Math.min(rows - 1, y + r); row++) {
      const step = Math.abs(row - y) === r ? 1 : 2 * r;
      for (let col = x - r; col <= x + r; col += step) {
        const at = { x: col, y: row };
        const far = alternating === undefined ? (col - from.x) ** 2 + (row - from.y) ** 2 : distance([from, at], alternating);
        if (col < 0 || col >= cols || far > least || far === least && best && order(at) > order(best) || !free(at)) continue;
        best = at;
        least = far;
      }
    }
  }
  return best;
}

/** The cells have become longer or shorter under the same picture: everybody stays where he is on it, and on his side of a wall.
 * Two who come into one cell stand side by side. Whoever stood together stays together. */
export function carry(scene: Scene, scale: number, strict: boolean): string[] {
  const grid = scene.grid ?? defaultGrid, { walls = [], relief } = scene.terrain ?? {}, ground = strict ? terrainFor(scene, true).ground : undefined, lost: string[] = [];
  function place(was: Cell, width: number, free: (at: Cell) => boolean) {
    const middle = (width - 1) / 2, centre = (at: Cell) => ({ x: at.x + middle, y: at.y + middle });
    const from = { x: (was.x + width / 2) * scale - width / 2, y: (was.y + width / 2) * scale - width / 2 };
    return nearest(from, grid, at => free(at) && lineOfSight(walls, centre(from), centre(at), true)) ?? nearest(from, grid, free);
  }
  const field = scene.tokens.filter(t => !t.away);
  /** Where they stood, and where they stand. A hidden one takes a cell like the others here: it may be shown at any moment. */
  type Moved = { was: Token; now: Token };
  const stood: Moved[] = [];
  for (const board of [field, ...(scene.waves ?? []).map(w => w.tokens)]) {
    const taken = board === field ? stood : [...stood];
    for (const t of [...board].sort(largeFirst)) {
      const was = { ...t, hidden: false }, others = taken.filter(other => !overlaps(other.was, was)).map(({ now }) => now);
      const at = place(was, span(t), at => fits(t, grid, at) && !(relief && spansRelief(relief, at, span(t))) && !spansWall(t, at, grid, ground) && canPlace(others, was, at));
      if (!at) { lost.push(t.name); continue; }
      t.x = at.x;
      t.y = at.y;
      taken.push({ was, now: { ...was, ...at } });
    }
  }
  const taken = new Set<number>(), key = ({ x, y }: Cell) => y * grid.cols + x;
  if (scene.marks) scene.marks = scene.marks.flatMap(mark => {
    const at = place(mark, 1, at => !taken.has(key(at)));
    if (at) taken.add(key(at));
    return at ? { ...mark, ...at } : [];
  });
  if (scene.lighting) scene.lighting = { ...scene.lighting, sources: scene.lighting.sources.map(source => ({ ...source, at: place(source.at, 1, () => true) ?? source.at })) };
  // An area is measured in feet, only the crossing it begins at lies on the picture.
  function shifted<T extends Pick<Area, 'origin' | 'near' | 'from'> & { by?: Space }>(area: T): T {
    const { origin, near, from, by } = area, dx = Math.round(origin.x * scale) - origin.x, dy = Math.round(origin.y * scale) - origin.y;
    const shift = <P extends Cell>(p: P): P => ({ ...p, x: p.x + dx, y: p.y + dy });
    return { ...area, origin: shift(origin), ...(near && { near: shift(near) }), ...(from && { from: shift(from) }), ...(by && { by: shift(by) }) };
  }
  if (scene.area) scene.area = shifted(scene.area);
  return lost;
}

/** Returns the names of those who find no room. Nothing is put back then: the draft is thrown away as a whole. */
export function pullIn(scene: Scene, strict: boolean): string[] {
  const grid = scene.grid ?? defaultGrid, { cols, rows } = grid, relief = scene.terrain?.relief, lost: string[] = [];
  const ground = strict ? terrainFor(scene, true).ground : undefined;
  const flat = (t: Token, at: Cell) => fits(t, grid, at) && !(relief && spansRelief(relief, at, span(t)));
  const field = scene.tokens.filter(t => !t.away);
  // A wave comes onto the board of the field, two waves never meet before that.
  for (const board of [field, ...(scene.waves ?? []).map(w => w.tokens)]) {
    const taken = new Uint8Array(cols * rows), units = (t: Token) => sizeOf(t) === 'tiny' ? 1 : tinyCapacity;
    const occupy = (t: Token) => { for (const { x, y } of footprint(t)) if (inBounds({ x, y }, grid)) taken[y * cols + x]! += units(t); };
    const out = board.filter(t => !flat(t, t));
    for (const t of new Set([...field, ...board])) if (!out.includes(t)) occupy(t);
    for (const t of out.sort(largeFirst)) {
      const at = nearest(t, grid, at => flat(t, at) && footprint(t, at).every(({ x, y }) => taken[y * cols + x]! + units(t) <= tinyCapacity) && !spansWall(t, at, grid, ground));
      if (!at) { lost.push(t.name); continue; }
      t.x = at.x;
      t.y = at.y;
      occupy(t);
    }
  }
  if (scene.marks) {
    const kept = new Set(scene.marks.filter(m => inBounds(m, grid)).map(m => m.y * cols + m.x));
    scene.marks = scene.marks.flatMap(mark => {
      if (inBounds(mark, grid)) return mark;
      const at = nearest(mark, grid, ({ x, y }) => !kept.has(y * cols + x));
      if (!at) return [];
      kept.add(at.y * cols + at.x);
      return { ...mark, ...at };
    });
  }
  const inside = ({ x, y }: Cell, edge = 1) => ({ x: Math.min(x, cols - edge), y: Math.min(y, rows - edge) });
  if (scene.lighting) scene.lighting = { ...scene.lighting, sources: scene.lighting.sources.map(source => ({ ...source, at: inside(source.at) })) };
  // The origin of an area is a crossing of lines.
  if (scene.area) scene.area = { ...scene.area, origin: inside(scene.area.origin, 0) };
  if (scene.field) scene.field = scene.field.map(one => one.cells || inBounds(one.at, grid) ? one : { ...one, at: inside(one.at) });
  return lost;
}
