import { clipWall, compileWalls, visibleWalls } from '@vtt/shared/table/barriers.ts';
import { fillFog, paintFog, revealedCells } from '@vtt/shared/table/fog.ts';
import { hasRelief, reliefFits, spansExcluded, visibleRelief } from '@vtt/shared/table/relief.ts';
import { span } from '@vtt/shared/table/footprint.ts';
import { defaultGrid, inBounds, type Cell, type Command, type Grid, type View } from '@vtt/shared/table/protocol.ts';
import { drawWalls, onGrid, setMaterial, wallPaths, type Ground, type Terrain, type Wall } from '@vtt/shared/table/terrain.ts';
import type { Campaign, Scene } from './locations.ts';
import type { MapTiles } from './map-tiles.ts';

// Geometry is immutable between edits. Sharing it with the draft also makes
// the walkability cache independent of dice, roster and health updates.
export function draftCampaign(campaign: Campaign): Campaign {
  const scenes = campaign.scenes.map(s => ({ ...s, terrain: undefined }));
  const draft: Campaign = structuredClone({ ...campaign, scenes });
  draft.scenes.forEach((scene, i) => { scene.terrain = campaign.scenes[i]!.terrain; });
  return draft;
}

/** UVTT coordinates are relative to the image corner, while a cropped grid
 * begins at the first full cell. Apply this offset only on import or reset. */
export function sourceTerrain(scene: Scene, maps: MapTiles): Terrain | undefined {
  if (!scene.asset || !scene.grid || !maps.hasGeometry(scene.asset)) return;
  const uvtt = maps.info(scene.asset)?.uvtt;
  if (!uvtt) return;
  const board = scene.grid;
  const shift = (p: Cell) => ({
    x: p.x - board.offsetX / board.cellPx, y: p.y - board.offsetY / board.cellPx,
  });
  const walls: Wall[] = [];
  for (const w of uvtt.walls) {
    const clipped = clipWall({ ...w, from: shift(w.from), to: shift(w.to) }, board);
    if (clipped) walls.push(clipped);
  }
  return { walls };
}

// Preserve the coordinates of existing brush strokes on recalibration.
// Shrinking across a marked cell or wall needs an explicit edit first.
export function resizeTerrain(terrain: Terrain, before: Grid, after: Grid): Terrain | undefined {
  if (!terrain.walls.every(w => onGrid(w.from, after) && onGrid(w.to, after))) return;
  if (terrain.relief && !reliefFits(terrain.relief, after)) return;
  if (!terrain.difficult || (before.rows === after.rows && before.cols === after.cols)) return terrain;
  const packed = new Uint8Array(Math.ceil(after.cols * after.rows / 4));
  for (const index of revealedCells(terrain.difficult, before)!) {
    const x = index % before.cols, y = Math.floor(index / before.cols);
    if (!inBounds({ x, y }, after)) return;
    const i = y * after.cols + x;
    packed[i >> 2]! |= 8 >> (i % 4);
  }
  return { ...terrain, difficult: Array.from(packed, n => n.toString(16)).join('') };
}

type Mask = { cols: number; rows: number; blocked?: string };
const masks = new WeakMap<Wall[], Mask>();
function mask(walls: Wall[], grid: Grid) {
  const cached = masks.get(walls);
  if (cached?.cols === grid.cols && cached.rows === grid.rows) return cached.blocked;
  const blocked = compileWalls(walls, grid);
  masks.set(walls, { cols: grid.cols, rows: grid.rows, blocked });
  return blocked;
}

// PHB 2014 p. 192, grid corners. The public mask keeps blocked straight
// and diagonal steps without publishing the private wall geometry (spec §7).
function exposedSteps(blocked: string | undefined, grid: Grid, fog?: string) {
  if (!blocked || !fog) return blocked;
  const open = revealedCells(fog, grid)!;
  const cols = grid.cols;
  // Only edges joining two visible cell centres. Keep movement accurate even
  // when a longer line cannot be drawn without showing an undiscovered room.
  const result = Array.from(blocked, (digit, i) => {
    if (digit === '0' || !open.has(i)) return '0';
    let bits = Number.parseInt(digit, 16);
    if (!open.has(i + 1)) bits &= ~1;
    if (!open.has(i + cols)) bits &= ~2;
    if (!open.has(i + cols + 1)) bits &= ~4;
    if (!open.has(i + cols - 1)) bits &= ~8;
    return bits.toString(16);
  }).join('');
  return /[^0]/.test(result) ? result : undefined;
}

type Projection = Pick<View, 'terrain' | 'ground' | 'ink'>;
const publicViews = new WeakMap<Terrain, { cols: number; rows: number; fog?: string; result: Projection }>();
export function terrainFor(scene: Scene, gm: boolean): Projection {
  const terrain = scene.terrain;
  if (!terrain) return {};
  const board = scene.grid ?? defaultGrid;
  const { cols, rows } = board;
  const fog = gm ? undefined : scene.fog;
  const saved = !gm ? publicViews.get(terrain) : undefined;
  if (saved && saved.fog === fog && saved.cols === cols && saved.rows === rows) return saved.result;
  const walls = fog ? visibleWalls(terrain.walls, board, fog) : terrain.walls;
  let difficult = terrain.difficult;
  if (difficult && fog) {
    difficult = Array.from(difficult, (n, i) =>
      (Number.parseInt(n, 16) & Number.parseInt(fog[i]!, 16)).toString(16)).join('');
    if (!/[^0]/.test(difficult)) difficult = undefined;
  }
  const blocked = exposedSteps(mask(terrain.walls, board), board, fog);
  const relief = gm ? terrain.relief : visibleRelief(terrain.relief, board, fog);
  const ground: Ground | undefined = blocked || difficult || relief ? { blocked, difficult, relief } : undefined;
  const result: Projection = gm ? { terrain, ground } : { ink: walls.length ? wallPaths(walls) : undefined, ground };
  if (!gm) publicViews.set(terrain, { cols, rows, fog, result });
  return result;
}

export function changeTerrain(campaign: Campaign, scene: Scene, maps: MapTiles, cmd: Extract<Command, { type: 'terrain' }>) {
  if (cmd.context !== scene.id) return 'sceneChanged';
  if (cmd.revision !== (scene.terrainRevision ?? 0) || cmd.mapRevision !== (scene.mapRevision ?? 0)) return 'stale';
  const board = scene.grid ?? defaultGrid;
  const { change } = cmd;
  if (change.kind === 'rules') {
    if (campaign.scenes.some(s => s.pendingMove)) return 'pending';
    campaign.strictness = change.strictness;
    campaign.alternating = change.alternating;
    for (const s of campaign.scenes) s.terrainRevision = (s.terrainRevision ?? 0) + 1;
    return;
  }
  if (scene.pendingMove) return 'pending';
  const old = scene.terrain ?? { walls: [] };
  let terrain: Terrain | undefined;
  switch (change.kind) {
    case 'relief': {
      const { relief } = change;
      if (!reliefFits(relief, board)) return 'invalid';
      if (scene.tokens.some(t => spansExcluded(relief, t, span(t)))) return 'fit';
      terrain = { ...old, relief: hasRelief(relief) ? relief : undefined };
      break;
    }
    case 'reset':
      terrain = sourceTerrain(scene, maps);
      if (old.relief) terrain = { ...(terrain ?? { walls: [] }), relief: old.relief };
      break;
    case 'brush': {
      if (!change.points.every(p => inBounds(p, board))) return 'invalid';
      const updated = paintFog(old.difficult ?? fillFog(board, false), board, change, change.difficult);
      terrain = { ...old, difficult: /[^0]/.test(updated) ? updated : undefined };
      break;
    }
    case 'draw': {
      if (!change.points.every(p => onGrid(p, board))) return 'invalid';
      const walls = drawWalls(old.walls, change);
      if (!walls) return 'invalid';
      terrain = { ...old, walls };
      break;
    }
    case 'edit':
    case 'remove': {
      const walls = [...old.walls];
      const w = walls[change.index];
      if (!w) return 'stale';
      if (change.kind === 'edit') walls[change.index] = setMaterial(w, change.material, change.closed);
      else walls.splice(change.index, 1);
      terrain = { ...old, walls };
      break;
    }
  }
  scene.terrain = terrain;
  scene.terrainRevision = cmd.revision + 1;
}
