import { compileWalls } from '@vtt/shared/table/barriers.ts';
import { fillFog, paintFog, type FogShape } from '@vtt/shared/table/fog.ts';
import { defaultGrid, sameCell, type Command, type Grid, type View } from '@vtt/shared/table/protocol.ts';
import { rescaled, rescaling, type Layer } from '@vtt/shared/table/rescale.ts';
import { editTerrain, erased, maxWalls, type Terrain, type TerrainChange, type Wall } from '@vtt/shared/table/terrain.ts';
import { cellsOf, fogCommand, fogDraft, fogMask, terrainCommand } from '../gm/map-tool.ts';
import { msg } from '../table/i18n.ts';
import type { Step } from './queue.ts';

/* What the editor draws on the map: walls, ground, fog, the entrance and cover. Every edit is a step of the line in queue.ts,
 * made from the newest state when its turn comes: a wall is found by its place, not by its number. */

export type Span = Pick<Wall, 'from' | 'to'>;
const bare: Terrain = { walls: [] };
export const wallsOf = ({ terrain }: Pick<View, 'terrain'>): readonly Wall[] => terrain?.walls ?? bare.walls;
export const wallIndex = (view: Pick<View, 'terrain'>, { from, to }: Span) => wallsOf(view).findIndex(w => sameCell(w.from, from) && sameCell(w.to, to));

/** The ground follows, or a figure would be shown standing where the table does not let it. */
export function withTerrain(view: View, terrain: Terrain): View {
  const { walls, difficult, relief } = terrain;
  const blocked = walls === view.terrain?.walls ? view.ground?.blocked : walls.length ? compileWalls(walls, view.grid ?? defaultGrid) : undefined;
  return { ...view, terrain, ground: { ...view.ground, blocked, difficult, relief } };
}

/** What can be drawn or changed by one command. undefined: the wall is not there any more. */
export type Drawn = Exclude<TerrainChange, { kind: 'relief' | 'rules' | 'reset' }>;
export function terrainStep(scene: string, change: (view: View) => Drawn | undefined): Step {
  const made = (view: View, cmd: Drawn) => editTerrain(view.terrain ?? bare, view.grid ?? defaultGrid, cmd);
  return {
    scene,
    ask(view) {
      const cmd = change(view);
      return cmd && (made(view, cmd) ? terrainCommand(view, cmd) : msg`На карте не помещается больше ${maxWalls} отрезков.`);
    },
    paint(view) {
      const cmd = change(view), terrain = cmd && made(view, cmd);
      return terrain ? withTerrain(view, terrain) : view;
    },
  };
}
export const drawStep = (scene: string, cmd: Extract<Drawn, { kind: 'draw' | 'brush' }>) => terrainStep(scene, () => cmd);
/** The kind of a wall, or whether a door is open or secret. */
export const wallStep = (scene: string, wall: Span, { material, closed, secret }: { material: Wall['kind']; closed?: boolean; secret?: true }) => terrainStep(scene, view => {
  const index = wallIndex(view, wall);
  return index < 0 ? undefined : { kind: 'edit', index, material, closed, ...(secret && { secret }) };
});
export const removeWallStep = (scene: string, wall: Span) => terrainStep(scene, view => {
  const index = wallIndex(view, wall);
  return index < 0 ? undefined : { kind: 'remove', index };
});
export const resetStep = (scene: string): Step => ({ scene, ask: view => terrainCommand(view, { kind: 'reset' }) });

export type Shape = { kind: 'brush' | 'rect'; points: FogShape['points']; radius: number };
export const zoneStep = (scene: string, layer: 'entry' | 'cover', on: boolean, shape: Shape): Step => ({
  scene, ask: ({ mapRevision = 0 }) => ({ type: 'zone', layer, on, mapRevision, shape }),
  paint(view) {
    const grid = view.grid ?? defaultGrid, mask = paintFog(view[layer] ?? fillFog(grid, false), grid, shape, on);
    return { ...view, [layer]: /[^0]/.test(mask) ? mask : undefined };
  },
});

/** One stroke of the fog. all: the whole map. on: the players will see it. */
export type FogStroke = { on: boolean; shape: FogShape | 'all' };
export function foggedBy(view: Pick<View, 'grid' | 'fog'>, strokes: readonly FogStroke[]): string {
  const grid = view.grid ?? defaultGrid;
  return strokes.reduce((mask, { on, shape }) => shape === 'all' ? fillFog(grid, on) : paintFog(mask, grid, shape, on), fogMask(view));
}
/** The strokes go on from the fog there is by then: whatever has been changed in another window stays. */
export const fogStep = (scene: string, strokes: readonly FogStroke[]): Step => ({
  scene,
  ask(view) {
    const mask = foggedBy(view, strokes);
    return mask === fogMask(view) ? undefined : fogCommand(view, { ...fogDraft(view), mask });
  },
  paint: view => ({ ...view, fog: foggedBy(view, strokes) }),
});

export type Rubbing = { points: FogShape['points']; radius: number; walls: readonly Span[]; fog: boolean };
/** Whether there is anything under the eraser at all: an empty stroke is no edit. */
function rubbed(view: View, { points, radius, walls, fog }: Rubbing) {
  const { terrain, entry, cover, fog: mist } = view, grid = view.grid ?? defaultGrid;
  const cmd = { points, radius, walls: walls.map(wall => wallIndex(view, wall)).filter(i => i >= 0), ...(fog && { fog: true as const }) };
  const left = erased({ terrain, entry, cover, fog: mist }, grid, cmd);
  const same = left.entry === entry && left.cover === cover && left.fog === mist && left.terrain?.walls === terrain?.walls && left.terrain?.difficult === terrain?.difficult
    && JSON.stringify(left.terrain?.relief) === JSON.stringify(terrain?.relief);
  return same ? undefined : { cmd, left };
}
export const eraseStep = (scene: string, rubbing: Rubbing): Step => ({
  scene,
  ask(view): Command | undefined {
    const cmd = rubbed(view, rubbing)?.cmd;
    return cmd && { type: 'erase', revision: view.terrainRevision ?? 0, mapRevision: view.mapRevision ?? 0, ...cmd };
  },
  paint(view) {
    const left = rubbed(view, rubbing)?.left;
    if (!left) return view;
    const { terrain, ...masks } = left;
    return { ...terrain ? withTerrain(view, terrain) : view, ...masks };
  },
});

/** How the map is told what it lies on. trim: the GM has agreed to lose what is beyond the edge. */
export type Trim = { trim?: true };
type Refused = Step['refused'];
export const gridStep = (scene: string, asset: string, grid: Grid, { trim }: Trim, refused: Refused): Step => ({
  scene, refused, ask: ({ mapRevision = 0 }) => ({ type: 'calibrate', asset, grid, revision: mapRevision, ...(trim && { trim }) }),
});
/** Only how the lines look: nothing on the map moves. A slider pulled across goes once, the colour chosen after it takes nothing away from it. */
export const lookStep = (scene: string, asset: string, look: Partial<Pick<Grid, 'opacity' | 'thickness' | 'color'>>): Step => ({
  scene, key: 'lines:' + Object.keys(look).sort().join(), ask: ({ grid, mapRevision = 0 }) => grid && { type: 'calibrate', asset, grid: { ...grid, ...look }, revision: mapRevision },
  paint: view => view.grid ? { ...view, grid: { ...view.grid, ...look } } : view,
});
export const bareStep = (scene: string, { trim }: Trim, refused: Refused): Step => ({
  scene, refused, ask: view => view.map || view.art ? { type: 'map', image: null, ...(trim && { trim }) } : undefined,
});
export const takeStep = (scene: string, from: string, { trim }: Trim, refused: Refused): Step => ({
  scene, refused, ask: ({ locations, mapRevision = 0 }) => locations?.some(({ id }) => id === from) ? { type: 'takeMap', from, revision: mapRevision, ...(trim && { trim }) }
    : msg('Этой сцены больше нет.'),
});

/** What goes with the picture. A map that was not in the copy is only given back by a file: everything on it stays, see replaceMap.
 * The map of another scene brings its own walls and light, and what is drawn here goes all the same. */
export function mapLoss(view: Pick<View, 'terrain' | 'grid' | 'map' | 'art' | 'lighting' | 'entry' | 'cover' | 'fog' | 'field'>, next: 'file' | 'scene' = 'file'): string[] {
  const { terrain, lighting, entry, cover, fog, field, map, art } = view, some = (mask: string | undefined) => !!mask && cellsOf(view, mask).length > 0;
  if (next === 'file' && view.grid && !map && !art) return [];
  return [
    terrain?.walls.length && msg('стены, двери и окна'), some(terrain?.difficult) && msg('трудная местность'), terrain?.relief && msg('высоты'),
    lighting?.sources.length && msg('источники света'), some(entry) && msg('зона входа'), some(cover) && msg('укрытия'),
    field?.some(({ from }) => !from) && msg('места на карте'), some(fog) && msg('открытый туман'),
  ].filter(text => typeof text === 'string');
}

const layers: [Layer, string][] = [['difficult', msg('трудная местность')], ['relief', msg('высоты')], ['entry', msg('зона входа')], ['cover', msg('укрытия')],
  ['field', msg('места на карте')], ['fog', msg('открытый туман')]];
/** What does not lie evenly in the cells when only the feet of a printed cell change. Nothing if the grid itself moves: that is about the edge of the board. */
export type Uneven = { painted: string[]; walls: boolean; cut: boolean; fog: boolean };
export function unevenOf(view: Pick<View, 'terrain' | 'grid' | 'entry' | 'cover' | 'fog' | 'field'>, next: Grid): Uneven | undefined {
  const { terrain, entry, cover, fog, field, grid = defaultGrid } = view, scale = rescaling(grid, next);
  if (!scale) return;
  const { uneven, cut } = rescaled({ terrain, entry, cover, fog, field: field?.filter(({ kind }) => kind !== 'thing') }, grid, next, scale);
  return { painted: layers.flatMap(([layer, name]) => uneven.has(layer) ? name : []), walls: uneven.has('walls'), cut: cut.size > 0, fog: uneven.has('fog') };
}
