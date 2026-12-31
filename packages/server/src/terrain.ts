import { doorKey, pierced } from '@garizs/dnd-core/field';
import { clipWall, compileWalls, visibleWalls } from '@vtt/shared/table/barriers.ts';
import { revealedCells } from '@vtt/shared/table/fog.ts';
import { croppedRelief, hasRelief, reliefFits, reliefUnder, visibleRelief } from '@vtt/shared/table/relief.ts';
import { defaultGrid, inBounds, type Cell, type Command, type Grid, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { disguised, editTerrain, knitted, onGrid, wallPaths, type Ground, type Part, type Terrain, type Wall } from '@vtt/shared/table/terrain.ts';
import { passages } from './vision.ts';
import type { Campaign, Scene } from './locations.ts';
import type { MapTiles } from './map-tiles.ts';

// Geometry is immutable between edits. Sharing it with the draft also makes
// the walkability cache independent of dice, roster and health updates.
export function draftCampaign(campaign: Campaign): Campaign {
  // Records are shared with the draft like the terrain: a hundred figures of ten kilobytes each would be copied with every command.
  // Nobody writes into a record, it is only replaced.
  const bare = (tokens: Token[]) => tokens.map(t => t.record ? { ...t, record: undefined } : t);
  const scenes = campaign.scenes.map(s => ({ ...s, terrain: undefined, tokens: bare(s.tokens), ...(s.waves && { waves: s.waves.map(w => ({ ...w, tokens: bare(w.tokens) })) }) }));
  const draft: Campaign = structuredClone({ ...campaign, scenes });
  const back = (copies: Token[], from: Token[]) => from.forEach(({ record }, i) => { if (record) copies[i]!.record = record; });
  draft.scenes.forEach((scene, i) => {
    const { tokens, waves } = campaign.scenes[i]!;
    back(scene.tokens, tokens);
    waves?.forEach((wave, n) => back(scene.waves![n]!.tokens, wave.tokens));
  });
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
  return { walls: knitted(walls) };
}
/** A door of a file that was read before its walls learnt to remember one another. Whatever has been drawn since stays as it is. */
function recalled(walls: Wall[], door: Wall | undefined, source: Terrain | undefined): Wall[] {
  const at = ({ from, to }: Pick<Wall, 'from' | 'to'>) => [from.x, from.y, to.x, to.y].join(), known = new Map(source?.walls.map(w => [at(w), w]));
  if (!door || door.kind === 'wall' || !known.has(at(door))) return walls;
  return walls.map(w => w.kind === 'wall' && !w.of && known.get(at(w))?.of ? { ...w, of: known.get(at(w))!.of } : w);
}

/** The same cells on a board of another size. What lies beyond the new edge is
 * dropped, and nothing left means no mask. */
export function resizeMask(mask: string, before: Grid, after: Grid): string | undefined {
  const packed = new Uint8Array(Math.ceil(after.cols * after.rows / 4));
  for (const index of revealedCells(mask, before)!) {
    const x = index % before.cols, y = Math.floor(index / before.cols);
    if (!inBounds({ x, y }, after)) continue;
    const i = y * after.cols + x;
    packed[i >> 2]! |= 8 >> (i % 4);
  }
  return packed.some(Boolean) ? Array.from(packed, n => n.toString(16)).join('') : undefined;
}

// Preserve the coordinates of existing brush strokes on recalibration.
// Shrinking across a marked cell or wall needs an explicit edit first.
export function resizeTerrain(terrain: Terrain, before: Grid, after: Grid): Terrain | undefined {
  if (!terrain.walls.every(w => onGrid(w.from, after) && onGrid(w.to, after))) return;
  if (terrain.relief && !reliefFits(terrain.relief, after)) return;
  if (!terrain.difficult || (before.rows === after.rows && before.cols === after.cols)) return terrain;
  for (const index of revealedCells(terrain.difficult, before)!) {
    if (!inBounds({ x: index % before.cols, y: Math.floor(index / before.cols) }, after)) return;
  }
  return { ...terrain, difficult: resizeMask(terrain.difficult, before, after) };
}

/** The wall a piece belongs to and the wall inside of an opening end at the edge too. */
function trimWall(w: Wall, after: Grid): Wall[] {
  const { of, over, ...line } = w, left = clipWall(line, after);
  if (!left) return [];
  const trim = (span: Pick<Wall, 'from' | 'to'>) => {
    const clipped = clipWall({ kind: 'wall', from: span.from, to: span.to }, after);
    return clipped && { from: clipped.from, to: clipped.to };
  };
  const whole = of && trim(of), inside = over?.flatMap((piece): Part[] => {
    const own = trim(piece), all = piece.of && trim(piece.of);
    return own ? [{ ...own, ...(all && { of: all }) }] : [];
  });
  return [{ ...line, from: left.from, to: left.to, ...(whole && { of: whole }), ...(inside?.length && { over: inside }) }];
}

/** Cut along the edge of a smaller board, after the GM has agreed to it. */
export function trimTerrain(terrain: Terrain, before: Grid, after: Grid): Terrain {
  const { difficult, relief } = terrain, small = relief && croppedRelief(relief, after);
  return {
    walls: terrain.walls.flatMap(w => trimWall(w, after)), difficult: difficult && resizeMask(difficult, before, after),
    relief: small && hasRelief(small) ? small : undefined,
  };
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
// What a spell has opened is open to everybody. The GM still draws on the walls of the map itself.
const holed = new WeakMap<Terrain, { by: string; field?: Scene['field']; terrain: Terrain; drawn: Terrain }>();
function opened(scene: Scene, raw = false): Terrain | undefined {
  const { terrain, field } = scene, magic = passages(scene);
  const holes = [...field?.flatMap(one => one.what.opens && one.cells ? [one.cells] : []) ?? [], ...magic];
  const doors = new Set(field?.flatMap(one => one.section?.door ?? []));
  if (!terrain || !holes.length && !doors.size) return terrain;
  const by = JSON.stringify(magic), known = holed.get(terrain);
  if (known && known.field === field && known.by === by) return raw ? known.drawn : known.terrain;
  const walls = !doors.size ? terrain.walls : terrain.walls.map(w =>
    w.kind === 'door' && w.closed && doors.has(doorKey(w)) ? { ...w, secret: true as const } : w);
  const next = { ...terrain, walls: [...pierced(walls, holes)] };
  const drawn = doors.size ? { ...terrain, walls } : terrain;
  holed.set(terrain, { by, field, terrain: next, drawn });
  return raw ? drawn : next;
}
/** Только целые открытые взгляду проёмы. Для игрока прежняя тайная дверь и стена неразличимы. */
export function knownDoors(scene: Scene, gm: boolean) {
  const remaining = new Set(opened(scene)?.walls);
  const doors = scene.terrain?.walls.filter(w => w.kind === 'door' && !w.secret && remaining.has(w)) ?? [];
  return gm ? doors : visibleWalls(doors, scene.grid ?? defaultGrid, scene.fog);
}
export function terrainFor(scene: Scene, gm: boolean): Projection {
  const terrain = opened(scene);
  if (!terrain) return {};
  const board = scene.grid ?? defaultGrid;
  const { cols, rows } = board;
  const fog = gm ? undefined : scene.fog;
  const saved = !gm ? publicViews.get(terrain) : undefined;
  if (saved && saved.fog === fog && saved.cols === cols && saved.rows === rows) return saved.result;
  // The secret doors turn into wall before the fog cuts anything off: an ordinary wall there would be cut the same way.
  const known = gm ? terrain.walls : disguised(terrain.walls), walls = fog ? visibleWalls(known, board, fog) : known;
  let difficult = terrain.difficult;
  if (difficult && fog) {
    difficult = Array.from(difficult, (n, i) =>
      (Number.parseInt(n, 16) & Number.parseInt(fog[i]!, 16)).toString(16)).join('');
    if (!/[^0]/.test(difficult)) difficult = undefined;
  }
  const blocked = exposedSteps(mask(terrain.walls, board), board, fog);
  const relief = gm ? terrain.relief : visibleRelief(terrain.relief, board, fog);
  const ground: Ground | undefined = blocked || difficult || relief ? { blocked, difficult, relief } : undefined;
  const result: Projection = gm ? { terrain: opened(scene, true), ground } : { ink: walls.length ? wallPaths(walls) : undefined, ground };
  if (!gm) publicViews.set(terrain, { cols, rows, fog, result });
  return result;
}

export function changeTerrain(campaign: Campaign, scene: Scene, maps: MapTiles, cmd: Extract<Command, { type: 'terrain' }>) {
  if (cmd.context !== scene.id) return 'sceneChanged';
  if (cmd.revision !== (scene.terrainRevision ?? 0) || cmd.mapRevision !== (scene.mapRevision ?? 0)) return 'stale';
  const board = scene.grid ?? defaultGrid;
  const { change } = cmd;
  if (change.kind === 'rules') {
    if (campaign.scenes.some(s => s.waiting)) return 'pending';
    campaign.strictness = change.strictness;
    campaign.alternating = change.alternating;
    for (const s of campaign.scenes) s.terrainRevision = (s.terrainRevision ?? 0) + 1;
    return;
  }
  if (scene.waiting) return 'pending';
  const old = scene.terrain ?? { walls: [] };
  let terrain: Terrain | undefined;
  switch (change.kind) {
    case 'relief': {
      const { relief } = change;
      if (!reliefFits(relief, board)) return 'invalid';
      if (reliefUnder(relief, scene)) return 'fit';
      terrain = { ...old, relief: hasRelief(relief) ? relief : undefined };
      break;
    }
    case 'reset':
      terrain = sourceTerrain(scene, maps);
      if (old.relief) terrain = { ...(terrain ?? { walls: [] }), relief: old.relief };
      break;
    default: {
      if (change.kind === 'brush' && !change.points.every(p => inBounds(p, board))) return 'invalid';
      if (change.kind === 'draw' && !change.points.every(p => onGrid(p, board))) return 'invalid';
      const secret = change.kind === 'edit' && change.secret && !scene.terrain?.walls.some(w => w.of);
      terrain = editTerrain(secret ? { ...old, walls: recalled(old.walls, old.walls[change.index], sourceTerrain(scene, maps)) } : old, board, change);
      if (!terrain) return change.kind === 'draw' ? 'invalid' : 'stale';
    }
  }
  scene.terrain = terrain;
  scene.terrainRevision = cmd.revision + 1;
}
