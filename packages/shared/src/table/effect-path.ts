import { areaCells } from './areas.ts';
import { footprint } from './footprint.ts';
import { defaultGrid, type Cell, type Grid, type Area, type Token } from './protocol.ts';
import type { Terrain, Wall, WallInk } from './terrain.ts';

type EffectMap = { terrain?: Terrain; grid?: Grid; ink?: WallInk };
const strokes = new WeakMap<WallInk, Wall[]>();
// A player gets just the public SVG strokes, rounded by wallPaths. Project
// the preview from those only. The server checks the original segments.
function wallList(scene: EffectMap) {
  if (scene.terrain) return scene.terrain.walls;
  if (!scene.ink) return [];
  const cached = strokes.get(scene.ink);
  if (cached) return cached;
  const walls: Wall[] = [];
  for (const kind of ['wall', 'door', 'window'] as const) {
    // Only absolute M/L segments from wallPaths, never open doors or posts.
    for (const m of scene.ink[kind].matchAll(/M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)/g)) {
      walls.push({ kind, closed: kind === 'door', from: { x: +m[1]!, y: +m[2]! }, to: { x: +m[3]!, y: +m[4]! } });
    }
  }
  strokes.set(scene.ink, walls);
  return walls;
}

export const epsilon = 1e-8;
export const blocks = (w: Wall, solidWindows: boolean) =>
  w.kind === 'wall' || (w.kind === 'door' ? !!w.closed : solidWindows);

// Centre-to-centre lines are a table convention. A shared wall endpoint
// blocks the ray too, so a diagonal cannot peek through a closed corner.
// A window admits light but blocks a physical effect.
export function lineOfSight(scene: EffectMap, from: Cell, to: Cell, solidWindows = false) {
  if (from.x === to.x && from.y === to.y) return true;
  const x = from.x + .5, y = from.y + .5;
  const dx = to.x - from.x, dy = to.y - from.y;
  for (const wall of wallList(scene)) {
    if (!blocks(wall, solidWindows)) continue;
    const ax = wall.from.x - x, ay = wall.from.y - y;
    const bx = wall.to.x - x, by = wall.to.y - y;
    const sa = ax * dy - ay * dx, sb = bx * dy - by * dx;
    if (Math.abs(sa) < epsilon && Math.abs(sb) < epsilon) {
      const a = dx * ax + dy * ay, b = dx * bx + dy * by;
      if (Math.max(a, b) > epsilon && Math.min(a, b) <= dx * dx + dy * dy + epsilon) return false;
    } else if ((sa <= epsilon && sb >= -epsilon) || (sb <= epsilon && sa >= -epsilon)) {
      const fraction = (ax * by - ay * bx) / (sa - sb);
      if (fraction > epsilon && fraction <= 1 + epsilon) return false;
    }
  }
  return true;
}

export function clearPath(scene: EffectMap, from: Token, to: Token) {
  const end = footprint(to);
  return footprint(from).some(a => end.some(b => lineOfSight(scene, a, b, true)));
}

// PHB 2014 pp. 202–205, DMG 2014 p. 250. Origin is a grid crossing.
// lineOfSight uses cell centres. Shift by half a cell for the exact origin.
function crossing(area: Area) {
  return { x: area.origin.x - .5, y: area.origin.y - .5 };
}

export function canPlace(scene: EffectMap, caster: Token, area: Area) {
  const origin = crossing(area);
  return footprint(caster).some(cell => lineOfSight(scene, cell, origin, true));
}

export function effectCells(scene: EffectMap, area: Area, spread = false) {
  const grid = scene.grid ?? defaultGrid;
  const cells = areaCells(area, grid);
  if (!wallList(scene).length) return cells;
  const origin = crossing(area);
  if (!spread) return cells.filter(cell => lineOfSight(scene, origin, cell, true));

  // SRD 5.1 p. 144. Fireball spreads around corners. Table convention:
  // flood through shared edges inside its disk. No diagonal shortcuts
  // between walls that meet, no crossing windows or closed doors.
  const remaining = new Map(cells.map(c => [c.x + grid.cols * c.y, c]));
  const queue: Cell[] = [];
  function enter(from: Cell, x: number, y: number) {
    if (x < 0 || x >= grid.cols) return;
    const key = x + grid.cols * y;
    const cell = remaining.get(key);
    if (!cell || !lineOfSight(scene, from, cell, true)) return;
    remaining.delete(key);
    queue.push(cell);
  }
  const { x, y } = area.origin;
  for (const col of [x - 1, x]) for (const row of [y - 1, y]) enter(origin, col, row);
  for (const cell of queue) {
    enter(cell, cell.x - 1, cell.y);
    enter(cell, cell.x + 1, cell.y);
    enter(cell, cell.x, cell.y - 1);
    enter(cell, cell.x, cell.y + 1);
  }
  return queue;
}

export function coveredTargets(scene: EffectMap & { tokens: Token[] }, caster: Token, area: Area,
  self: boolean, spread = false) {
  if (!canPlace(scene, caster, area)) return;
  const { cols } = scene.grid ?? defaultGrid;
  const cells = new Set(effectCells(scene, area, spread).map(c => c.x + c.y * cols));
  return scene.tokens.filter(t => (!self || t.id !== caster.id)
    && footprint(t).some(cell => cells.has(cell.x + cell.y * cols)));
}
