import { blocksBorder, border, samePlane } from '@garizs/dnd-core/data/borderStep';
import * as areas from '@garizs/dnd-core/geometry/areas';
import type { Space } from '@garizs/dnd-core/geometry/grid';
import type { OnField } from '@garizs/dnd-core/mechanic';
import { passesShot, pierced, repelled, shell } from '@garizs/dnd-core/field';
import type { PlaceView } from './field.ts';
import * as sight from '@garizs/dnd-core/geometry/walls';
import { footprint, spaceOf } from './footprint.ts';
import { defaultGrid, type Area, type Cell, type Grid, type SharedArea, type Token } from './protocol.ts';
import type { Terrain, Wall, WallInk } from './terrain.ts';
export { blocks, epsilon } from '@garizs/dnd-core/geometry/walls';

type EffectMap = { terrain?: Terrain; grid?: Grid; ink?: WallInk; /** Places of a scene or of a screen: a wall of force stops what a wall of the map does. */ field?: readonly (OnField | PlaceView)[] };
/** The walls the spells have put up. */
const raised = ({ field }: EffectMap): Wall[] => !field?.length ? [] : field.flatMap(one => 'what' in one
  ? one.what.blocks?.includes('attack') && one.cells ? shell(one.cells, one.what.blocks.includes('sight') && !one.what.clear) : []
  : one.solid ? shell(one.cells, !!one.heavy) : []) as Wall[];
const none: Wall[] = [];
const rounded = new WeakMap<WallInk | Wall[], Wall[]>();
// A player gets just the public SVG strokes, rounded by wallPaths. The server
// and the GM hold the original segments. Round those the same way, otherwise a
// cell on the boundary could differ between the preview and the resolution.
export function wallsOf(scene: EffectMap): Wall[] {
  const own = ownWalls(scene), { field } = scene;
  if (!field?.length) return own;
  // The joined list stays the same while both of its parts do: what is counted along it is kept with it.
  const known = joined.get(field);
  if (known?.own === own) return known.walls;
  const put = raised(scene), holes = field.flatMap(one => ('what' in one ? one.what.opens : one.opens) && one.cells?.length ? [one.cells] : []);
  const left = pierced(own, holes) as Wall[], walls = put.length ? [...left, ...put] : left;
  joined.set(field, { own, walls });
  return walls;
}
const joined = new WeakMap<NonNullable<EffectMap['field']>, { own: Wall[]; walls: Wall[] }>();
function ownWalls(scene: EffectMap): Wall[] {
  const source = scene.terrain?.walls ?? scene.ink;
  if (!source) return none;
  const cached = rounded.get(source);
  if (cached) return cached;
  const all = Array.isArray(source) ? source.map(roundWall) : strokes(source);
  const walls = all.filter(({ from, to }) => from.x !== to.x || from.y !== to.y);
  rounded.set(source, walls);
  return walls;
}
function roundWall(wall: Wall): Wall {
  const round = ({ x, y }: Cell) => ({ x: +x.toFixed(3), y: +y.toFixed(3) });
  return { ...wall, from: round(wall.from), to: round(wall.to) };
}
function strokes(ink: WallInk): Wall[] {
  // Only absolute M/L segments from wallPaths, never open doors or posts.
  return (['wall', 'door', 'window'] as const).flatMap(kind =>
    Array.from(ink[kind].matchAll(/M([\d.]+) ([\d.]+)L([\d.]+) ([\d.]+)/g), m => ({
      kind, closed: kind === 'door', from: { x: +m[1]!, y: +m[2]! }, to: { x: +m[3]!, y: +m[4]! },
    })));
}

// A window admits light but blocks a physical effect.
export function lineOfSight(scene: EffectMap, from: Cell, to: Cell, solidWindows = false): boolean {
  return sight.lineOfSight(wallsOf(scene), from, to, solidWindows);
}

/** XGE RU, с. 161. Защита от атаки не мешает видеть и применять иные действия.
 * Для удара без оружия передают true, для оружия — его ключ. */
export function clearPath(scene: EffectMap, from: Token, to: Token, weapon?: string | boolean): boolean {
  if (!samePlane(from, to) || weapon && repelled(scene.field, from.id, spaceOf(to))) return false;
  if (typeof weapon === 'string' && scene.field?.some(one => passesShot(one, from.id, weapon))) {
    scene = { ...scene, field: scene.field.filter(one => !passesShot(one, from.id, weapon)) };
  }
  if (border(from)) scene = { field: scene.field?.filter(one => 'what' in one ? blocksBorder(one.what) : one.ethereal) };
  const end = footprint(to);
  return footprint(from).some(a => end.some(b => lineOfSight(scene, a, b, true)));
}


/** What an aim has to know of the map: which walls stand in the way. */
export const aimField = (scene: EffectMap): areas.AimField => ({ walls: wallsOf(scene), board: scene.grid ?? defaultGrid });

/** The area for somebody who knows only these walls. by: where its caster stood. The cells follow from what the receiver sees, so a wall
 * under fog changes nothing in them. Of the caster nothing goes out but the figure itself: no point he has chosen, no side he has written it from. */
export function sharedArea(known: EffectMap, { by, ...area }: Area & { by?: Space }): SharedArea {
  const { near, from, aroundCorners, ...figure } = area, { walls, board } = aimField(known), spread = aroundCorners && { aroundCorners };
  // Shown before the place of the caster was kept: `near` says that a wall lies under the origin, and they may not have seen it.
  const old = near && !walls.some(w => sight.blocks(w, true) && sight.onWall(w, area.origin)) ? { ...figure, ...spread } : area;
  const aimed = by ? areas.aimArea(walls, by, { ...figure, ...spread }, board) ?? { ...figure, ...spread } : old;
  const rows: [number, number, number][] = [];
  for (const { x, y } of areas.effectCells(walls, aimed, board)) {
    const last = rows.at(-1);
    if (last?.[0] === y && last[2] === x - 1) last[2] = x; else rows.push([y, x, x]);
  }
  return { ...(figure.kind === 'cube' ? areas.plainCube(figure) : figure), rows };
}

export function effectCells(scene: EffectMap, area: SharedArea, spread = !!area.aroundCorners): Cell[] {
  if (area.rows) return area.rows.flatMap(([y, first, last]) => Array.from({ length: last - first + 1 }, (_, i) => ({ x: first + i, y })));
  return areas.effectCells(area.through ? none : wallsOf(scene), { ...area, aroundCorners: spread }, scene.grid ?? defaultGrid);
}
