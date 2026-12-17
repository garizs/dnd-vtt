import { feetPerCell } from '@vtt/shared/table/distance.ts';
import { blocks, epsilon, lineOfSight } from '@vtt/shared/table/effect-path.ts';
import { fillFog, revealedCells } from '@vtt/shared/table/fog.ts';
import { contains, footprint, fullyVisible, span } from '@vtt/shared/table/footprint.ts';
import { daylight, maxLights, maxLightRange, type Lighting } from '@vtt/shared/table/lighting.ts';
import { defaultGrid, inBounds, type Cell, type Grid, type Token } from '@vtt/shared/table/protocol.ts';
import type { Wall } from '@vtt/shared/table/terrain.ts';
import type { UvttMap } from '@vtt/shared/table/uvtt.ts';
import type { Campaign, Scene } from './locations.ts';

export type Audience = { role: 'gm' | 'display' } | { role: 'play'; id: string };
type Vision = { visible: Set<string>; sightMask?: string; brightMask?: string };
type Eye = { hero: Token; darkvision: number };
export { lineOfSight };

// Rasterise a wall's occluded half-plane between its two endpoint rays.
// The scanline difference array avoids testing every wall against every
// cell. For A,B and a test point P relative to the eye, the shadow satisfies
// cross(A,P)>=0, cross(P,B)>=0 and cross(A-B,P)>=cross(A,B).
function shadows(walls: Wall[], grid: Grid, ox: number, oy: number) {
  const { cols, rows } = grid;
  const diff = new Int32Array(cols * rows + 1);
  for (const wall of walls) {
    if (!blocks(wall, false)) continue;
    let ax = wall.from.x - ox, ay = wall.from.y - oy;
    let bx = wall.to.x - ox, by = wall.to.y - oy;
    let det = ax * by - ay * bx;
    if (det < 0) {
      [ax, bx] = [bx, ax];
      [ay, by] = [by, ay];
      det = -det;
    }
    let lines: [number, number, number][];
    if (det < epsilon) {
      // A wall parallel to a ray blocks just that ray. If an editor puts
      // the observer directly on a segment, the observer still sees itself.
      const along = ax * bx + ay * by > 0;
      const a2 = ax * ax + ay * ay, b2 = bx * bx + by * by;
      const [x, y] = a2 > b2 ? [ax, ay] : [bx, by];
      lines = [[-y, x, 0], [y, -x, 0]];
      if (along) lines.push([x, y, Math.sqrt(a2 * b2)]);
      else if (Math.min(a2, b2) < epsilon) lines.push([x, y, 0]);
    } else {
      lines = [[-ay, ax, 0], [by, -bx, 0], [by - ay, ax - bx, det]];
    }
    const y0 = ay > 0 && by > 0 ? Math.max(0, Math.ceil(oy + Math.min(ay, by) - .5 - epsilon)) : 0;
    const y1 = ay < 0 && by < 0 ? Math.min(rows - 1, Math.floor(oy + Math.max(ay, by) - .5 + epsilon)) : rows - 1;
    for (let row = y0; row <= y1; row++) {
      const y = row + .5 - oy;
      let left = 0, right = cols - 1;
      for (const [a, b, c] of lines) {
        const rhs = c - b * y - epsilon;
        if (a > 0) left = Math.max(left, Math.ceil(ox - .5 + rhs / a));
        else if (a < 0) right = Math.min(right, Math.floor(ox - .5 + rhs / a));
        else if (rhs > 0) { left = right + 1; break; }
      }
      if (left > right) continue;
      diff[row * cols + left]!++;
      diff[row * cols + right + 1]!--;
    }
  }
  const shadow = new Uint8Array(cols * rows);
  let depth = 0;
  for (let i = 0; i < shadow.length; i++) {
    depth += diff[i]!;
    if (depth > 0) shadow[i] = 1;
  }
  return shadow;
}

// Wall lists are immutable between terrain edits. Bound the origin cache
// even on an all-night game with many different destinations.
const shadowCache = new WeakMap<Wall[], Map<string, Uint8Array>>();
function blocked(scene: Scene, grid: Grid, at: Cell, width = 1) {
  const walls = scene.terrain?.walls;
  if (!walls?.length) return;
  let cache = shadowCache.get(walls);
  if (!cache) shadowCache.set(walls, cache = new Map());
  const x = at.x + width / 2, y = at.y + width / 2;
  const key = [grid.cols, grid.rows, x, y].join(',');
  const found = cache.get(key);
  if (found) return found;
  const shadow = shadows(walls, grid, x, y);
  if (cache.size >= maxLights + 24) cache.delete(cache.keys().next().value!);
  cache.set(key, shadow);
  return shadow;
}

// PHB 2014 pp. 183, 192, DMG pp. 251–252. Match the campaign's diagonal
// distance including when reading from the nearest cell of a large hero.
function range(x: number, y: number, from: Cell, width: number, alternating?: boolean) {
  const dx = Math.max(0, from.x - x, x - from.x - width + 1);
  const dy = Math.max(0, from.y - y, y - from.y - width + 1);
  return feetPerCell * (Math.max(dx, dy) + (alternating ? Math.floor(Math.min(dx, dy) / 2) : 0));
}

function lightGrid(scene: Scene, grid: Grid, settings: Lighting, alternating?: boolean) {
  if (settings.ambient === 'bright') return;
  const { cols, rows } = grid;
  const light = new Uint8Array(cols * rows).fill(settings.ambient === 'dim' ? 1 : 0);
  for (const { at, bright, dim } of settings.sources) {
    const radius = Math.floor(dim / feetPerCell);
    const shadow = blocked(scene, grid, at);
    for (let y = Math.max(0, at.y - radius); y <= Math.min(rows - 1, at.y + radius); y++) {
      for (let x = Math.max(0, at.x - radius); x <= Math.min(cols - 1, at.x + radius); x++) {
        const i = y * cols + x;
        if (light[i] === 2 || shadow?.[i]) continue;
        const feet = range(x, y, at, 1, alternating);
        if (feet <= dim) light[i] = Math.max(light[i]!, bright && feet <= bright ? 2 : 1);
      }
    }
  }
  return light;
}

// Preserve manual fog as explored terrain. Darkened, explored cells remain
// navigable, but their occupants, reactions and effects are not disclosed.
function eyeGrid(scene: Scene, grid: Grid, eye: Eye, light: Uint8Array | undefined, alternating?: boolean) {
  const { hero, darkvision } = eye;
  const width = span(hero);
  const shadow = blocked(scene, grid, hero, width);
  const levels = new Uint8Array(grid.cols * grid.rows);
  const blind = hero.defeated || hero.movement?.conditions?.unconscious;
  for (let i = 0; i < levels.length; i++) {
    const x = i % grid.cols, y = Math.floor(i / grid.cols);
    if (contains(hero, { x, y })) { levels[i] = 2; continue; }
    if (shadow?.[i] || blind) continue;
    const base = light?.[i] ?? 2;
    // PHB 2014 p. 183. Darkvision improves darkness to dim and dim to bright.
    levels[i] = base < 2 && darkvision && range(x, y, hero, width, alternating) <= darkvision ? base + 1 : base;
  }
  return levels;
}

function project(open: Set<number> | undefined, levels: Uint8Array, visible: Set<string>): Vision {
  const pack = (min: number) => {
    const bytes = new Uint8Array(Math.ceil(levels.length / 4));
    let changed = false;
    for (let i = 0; i < levels.length; i++) {
      if (open && !open.has(i)) continue;
      if (levels[i]! < min) changed = true;
      else bytes[i >> 2]! |= 8 >> (i % 4);
    }
    return changed ? Array.from(bytes, b => b.toString(16)).join('') : undefined;
  };
  const sightMask = pack(1);
  const brightMask = levels.includes(1) ? pack(2) : undefined;
  return { visible, sightMask, brightMask: brightMask !== sightMask ? brightMask : undefined };
}

type VisionRules = Pick<Campaign, 'alternating' | 'sheets'>;
function compute(campaign: VisionRules, scene: Scene) {
  const grid = scene.grid ?? defaultGrid;
  const open = revealedCells(scene.fog, grid);
  const publicTokens = scene.tokens.filter(t => !t.hidden && fullyVisible(t, grid, open));
  const heroes = publicTokens.filter(t => t.kind === 'hero');
  const players = new Map<string, Vision>();
  const visible = new Set<string>();
  if (!scene.initiative) {
    // Outside combat the GM directs the screen. In a fight the absence
    // of an observer must never reveal an otherwise unseen opponent.
    for (const token of publicTokens) visible.add(token.id);
    return { players, display: { visible } as Vision, manual: true };
  }
  const lighting = scene.lighting ?? daylight;
  const light = lightGrid(scene, grid, lighting, campaign.alternating);
  const union = new Uint8Array(grid.cols * grid.rows);
  for (const hero of heroes) {
    const darkvision = lighting.darkvision[hero.id] ?? campaign.sheets?.[hero.id]?.profile.darkvision ?? 0;
    const levels = eyeGrid(scene, grid, { hero, darkvision }, light, campaign.alternating);
    const own = new Set<string>();
    for (const token of publicTokens) {
      if (token.id === hero.id || footprint(token).some(({ x, y }) => levels[y * grid.cols + x])) {
        own.add(token.id);
        visible.add(token.id);
      }
    }
    for (let i = 0; i < union.length; i++) union[i] = Math.max(union[i]!, levels[i]!);
    players.set(hero.id, project(open, levels, own));
  }
  return { players, display: project(open, union, visible), manual: false };
}

// Calls within one projection/validation pass share one result. Include the
// inputs that can change while a command is still mutating its draft.
const cache = new WeakMap<Scene, { key: string; value: ReturnType<typeof compute> }>();
export function sight(campaign: VisionRules, scene: Scene, seat: Audience): Vision {
  if (seat.role === 'gm') return { visible: new Set(scene.tokens.map(t => t.id)) };
  const key = JSON.stringify([campaign.alternating, !!scene.initiative, scene.terrainRevision, scene.lightingRevision,
    scene.mapRevision, scene.fogRevision, scene.fog, scene.tokens.map(t => [t.id, t.x, t.y, t.hidden, span(t),
      t.defeated, t.movement?.conditions?.unconscious, campaign.sheets?.[t.id]?.profile.darkvision])]);
  let saved = cache.get(scene);
  if (saved?.key !== key) {
    saved = { key, value: compute(campaign, scene) };
    cache.set(scene, saved);
  }
  const views = saved.value;
  return seat.role === 'play' && !views.manual
    ? views.players.get(seat.id) ?? { visible: new Set(), sightMask: fillFog(scene.grid ?? defaultGrid, false) }
    : views.display;
}

export function canSee(campaign: Campaign, scene: Scene, seat: Audience, token: Token) {
  return seat.role === 'gm' || sight(campaign, scene, seat).visible.has(token.id);
}

// UVTT light ranges are in source grid units. The file does not specify a
// D&D dim radius, so the editor initially uses one radius. Preserve the
// original file metadata separately. A GM can refine all values per scene.
export function initialLighting(map: Omit<UvttMap, 'image'> | undefined, grid: Grid): Lighting | undefined {
  if (!map) return;
  const color = map.environment?.ambientLight;
  const rgb = color && parseInt(color.slice(-6), 16);
  const ambient = rgb === 0 ? 'dark' : typeof rgb === 'number'
    && Math.max(rgb >> 16, (rgb >> 8) & 255, rgb & 255) < 128 ? 'dim' : 'bright';
  const sources: Lighting['sources'] = [];
  for (const source of map.lights ?? []) {
    if (!source.intensity || !source.range) continue;
    const at = { x: Math.floor(source.x - grid.offsetX / grid.cellPx), y: Math.floor(source.y - grid.offsetY / grid.cellPx) };
    if (!inBounds(at, grid)) continue;
    const radius = Math.min(maxLightRange, Math.ceil(source.range * feetPerCell));
    sources.push({ at, bright: radius, dim: radius });
    if (sources.length === maxLights) break;
  }
  if (ambient !== 'bright' || sources.length) return { ambient, sources, darkvision: {} };
}
