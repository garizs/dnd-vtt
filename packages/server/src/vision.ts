import { border, seesBorder } from '@garizs/dnd-core/data/borderStep';
import type { OnField } from '@garizs/dnd-core/mechanic';
import { shines } from '@garizs/dnd-core/engine/barriers';
import { limitSight, paused } from '@garizs/dnd-core/engine/sources';
import { occupiedCells, openCells, openField } from '@garizs/dnd-core/engine/arena';
import { frame, unitSource } from '@garizs/dnd-core/engine/frame';
import { Run } from '@garizs/dnd-core/engine/runtime';
import { amount } from '@garizs/dnd-core/engine/numbers';
import { testAll } from '@garizs/dnd-core/engine/conditions';
import { battleBook } from './battle-world.ts';
import { distanceToTarget } from '@vtt/shared/table/spell-distance.ts';
import { carriedLights, veiled, visionWith } from '@garizs/dnd-core/influence';
import { senseless } from '@garizs/dnd-core/data/states';
import { gateMist, glows, groundOf, lightOf, shell, standingWalls } from '@garizs/dnd-core/field';
import { hits } from '@garizs/dnd-core/geometry/grid';
import { feetPerCell } from '@vtt/shared/table/distance.ts';
import { blocks, epsilon, lineOfSight } from '@vtt/shared/table/effect-path.ts';
import { always, marked, statesOf } from '@vtt/shared/table/effects.ts';
import { fillFog, revealedCells } from '@vtt/shared/table/fog.ts';
import { contains, footprint, fullyVisible, spaceOf, span } from '@vtt/shared/table/footprint.ts';
import { daylight, isDay, maxLights, maxLightRange, type Lighting } from '@vtt/shared/table/lighting.ts';
import { defaultGrid, inBounds, type Cell, type Grid, type Token } from '@vtt/shared/table/protocol.ts';
import type { Wall } from '@vtt/shared/table/terrain.ts';
import type { UvttMap } from '@vtt/shared/table/uvtt.ts';
import { sightKey } from './fields.ts';
import type { Campaign, Scene } from './locations.ts';

export type Audience = { role: 'gm' | 'display' } | { role: 'play'; id: string };
type Vision = { visible: Set<string>; sightMask?: string; brightMask?: string };
type Eye = { hero: Token; darkvision: number };
export { lineOfSight };

// Rasterise a wall's occluded half-plane between its two endpoint rays.
// The scanline difference array avoids testing every wall against every
// cell. For A,B and a test point P relative to the eye, the shadow satisfies
// cross(A,P)>=0, cross(P,B)>=0 and cross(A-B,P)>=cross(A,B). A cell of fog
// does not stop a ray that only touches its corner: there both edges are
// strict, and the products of cell corners and centres are multiples of 1/2.
type Side = Pick<Wall, 'from' | 'to'>;
function shadows(walls: readonly Side[], grid: Grid, ox: number, oy: number, fog = false) {
  const edge = fog ? .25 : 0;
  const { cols, rows } = grid;
  const diff = new Int32Array(cols * rows + 1);
  for (const wall of walls) {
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
      lines = [[-y, x, edge], [y, -x, edge]];
      if (along) lines.push([x, y, Math.sqrt(a2 * b2)]);
      else if (Math.min(a2, b2) < epsilon) lines.push([x, y, 0]);
    } else {
      lines = [[-ay, ax, edge], [by, -bx, edge], [by - ay, ax - bx, det]];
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
// What a spell has put up counts too, PHB 2014 p. 232. The joined list is kept as long as both of its parts are the same.
const joined = new WeakMap<OnField[], { own?: Wall[]; walls: Wall[] }>();
const holed = new WeakMap<object, { own: Wall[]; walls: Wall[] }>();
/** Клетки проходов, пробитых заклинанием в бою. Точка входа лежит на самой стене, поэтому к проходу добавлена клетка перед ним:
 * стена открыта, когда проход по обе её стороны. */
export const passages = (scene: Scene): Cell[][] => scene.engine?.active.flatMap(a => {
  if (a.kind !== 'zone' || !battleBook.of('zone', a.ref)?.passage) return [];
  const { area, at } = a, { x, y } = area.direction ?? { x: at.x + 1, y: at.y };
  const angle = (area.angle ?? Math.atan2(y - at.y, x - at.x) * 180 / Math.PI) * Math.PI / 180;
  const start = { x: at.x - Math.round(Math.cos(angle)), y: at.y - Math.round(Math.sin(angle)) }, board = scene.grid ?? defaultGrid;
  return [[...occupiedCells(area, at, board), ...occupiedCells({ ...area, size: 5, ...(area.direction && { direction: { ...area.direction, x: x + start.x - at.x, y: y + start.y - at.y } }) }, start, board)]];
}) ?? [];
/** Стены сцены без проходов, пробитых заклинанием. PHB 264. */
export function openWalls(scene: Scene): Wall[] {
  const own = scene.terrain?.walls ?? [], active = scene.engine?.active;
  if (!own.length || !active) return own;
  const known = holed.get(active);
  if (known?.own === own) return known.walls;
  const holes = passages(scene).map(cells => ({ what: { opens: true }, cells }) as unknown as OnField);
  const walls = holes.length ? [...standingWalls(own, holes)] as Wall[] : own;
  holed.set(active, { own, walls });
  return walls;
}
function sightWalls(scene: Scene): Wall[] | undefined {
  const { terrain, field } = scene, own = terrain?.walls && openWalls(scene);
  if (!field?.some(one => one.what.veil || one.what.opens || one.what.blocks?.includes('attack') && one.what.blocks.includes('sight'))) return own;
  const known = joined.get(field);
  if (known && known.own === own) return known.walls;
  const walls = [...standingWalls(own ?? [], field), ...field.flatMap(one => one.what.veil && one.cells ? shell(one.cells, true) : [])] as Wall[];
  joined.set(field, { own, walls });
  return walls;
}
const shadowCache = new WeakMap<Wall[], Map<string, Uint8Array>>();
/** PHB RU, с. 236. Взгляд прерывается на активной стороне, сквозь кольцо нельзя смотреть на выход. */
function eyesThrough(scene: Scene, at: Cell, width: number) {
  const walls = sightWalls(scene), mist = gateMist(scene.field, { ...at, width });
  return mist.length ? [...walls ?? [], ...mist] : walls;
}
function blocked(scene: Scene, grid: Grid, at: Cell, width = 1) {
  const walls = eyesThrough(scene, at, width);
  if (!walls?.length) return;
  let cache = shadowCache.get(walls);
  if (!cache) shadowCache.set(walls, cache = new Map());
  const x = at.x + width / 2, y = at.y + width / 2;
  const key = [grid.cols, grid.rows, x, y].join(',');
  const found = cache.get(key);
  if (found) return found;
  const shadow = shadows(walls.filter(wall => blocks(wall, false)), grid, x, y);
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

/** Тот же след области, что видят исполнитель и карта. В игровом снимке
 * могут одновременно быть нарисованные препятствия и действующие умения. */
function optics(scene:Scene) {
  const heavy=new Set<number>(), dark=new Set<number>(), dim=new Set<number>();
  const lamps:{at:Cell;bright:number;dim:number;power:number;origin:string;slot:number}[]=[];
  const dusk:{index:number;heavy:boolean;live:{origin:string;slot:number}}[]=[];
  const state=scene.engine;
  if (state?.active.length) {
    const grid=scene.grid ?? defaultGrid;
    const r=new Run({state,book:battleBook,map:openField},{},true);
    for (const live of state.active) {
      if (live.kind!=='zone' && live.kind!=='effect') continue;
      const source=state.actors[live.source];
      const entry=battleBook.of(live.kind,live.ref);
      if (!source || !entry || !('mods' in entry)) continue;
      const carrier=live.kind==='zone' ? live.follows : live.bearer;
      const at=(carrier && state.actors[carrier]?.position) || (live.kind==='zone' ? live.at : undefined);
      if (!at) continue;
      const opaque=entry.kind==='zone' && entry.blocks?.includes('sight');
      if (!opaque && !entry.mods?.some(m=>m.m==='dark'||m.m==='light'||m.m==='dimmer'||m.m==='obscured')) continue;
      if (paused(r, live)) continue;
      const f=frame(r,unitSource(r,source,entry,live,live.bearer),undefined,0);
      const cells=live.kind==='zone' ? openCells(openWalls(scene),live.area,at,grid,{near:live.near,corners:entry.kind==='zone' && entry.corners || undefined})
        .filter(p=>!live.gaps?.some(g=>p.x===g.x && p.y===g.y)) : [];
      const indexes=cells.map(c=>c.y*grid.cols+c.x);
      if (opaque) for (const index of indexes) heavy.add(index);
      for (const mod of entry.mods ?? []) {
        if (mod.m!=='dark' && mod.m!=='light' && mod.m!=='dimmer' && mod.m!=='obscured') continue;
        if (!testAll(f,mod.if)) continue;
        if (mod.m==='light') {
          if (carrier && scene.tokens.some(t=>t.id===carrier && (t.hidden || t.away))) continue;
          const bright=amount(f,mod.bright);
          // Несколько огоньков одного заклинания светят каждый из своей клетки.
          const spots=live.kind==='zone' && live.area.count!==undefined && live.area.cells || [at];
          for (const spot of spots) lamps.push({at:spot,bright,dim:bright+amount(f,mod.dim),power:live.slot,origin:live.origin,slot:live.slot});
        } else for (const index of indexes) {
          if (mod.m==='dimmer') dim.add(index);
          if (mod.m==='dark') dusk.push({index,heavy:!!mod.magical,live});
          if (mod.m==='obscured' && mod.how==='heavy') heavy.add(index);
        }
      }
    }
  }
  const cols=(scene.grid ?? defaultGrid).cols;
  for (const {index,heavy:thick,live} of dusk) {
    if (lamps.some(l=>shines(l,live) && range(index%cols,Math.floor(index/cols),l.at,1)<=l.dim)) continue;
    dark.add(index);
    if (thick) heavy.add(index);
  }
  return {heavy,dark,dim,lamps};
}

/** The cells a lamp reaches past the walls, and how far each of them is from it. */
function* rays(scene: Scene, grid: Grid, { at, dim }: { at: Cell; dim: number }, alternating?: boolean): Generator<[index: number, feet: number]> {
  const { cols, rows } = grid, radius = Math.floor(dim / feetPerCell), shadow = blocked(scene, grid, at);
  for (let y = Math.max(0, at.y - radius); y <= Math.min(rows - 1, at.y + radius); y++) {
    for (let x = Math.max(0, at.x - radius); x <= Math.min(cols - 1, at.x + radius); x++) {
      const i = y * cols + x, feet = shadow?.[i] ? Infinity : range(x, y, at, 1, alternating);
      if (feet <= dim) yield [i, feet];
    }
  }
}

/** Where the GM has let the sun in: the whole scene, or as far as a sunny lamp reaches, bright or dim, like the sunlight of a spell in Core.
 * Darkness laid over a cell hides the sun from it. Nothing without the sun. */
export function sunCells(scene: Scene, grid: Grid, settings: Lighting, alternating?: boolean): ((cell: Cell) => boolean) | undefined {
  const day = settings.ambient === 'sun', suns = settings.sources.filter(s => s.sun);
  if (!day && !suns.length) return;
  const zones = optics(scene), shade = new Set([...zones.dark, ...zones.dim]), lit = new Set<number>();
  if (scene.field?.some(({ what: { inside, near } }) => inside?.light || near?.light)) {
    const { dark, dimOnly } = lightOf(withSources(scene, scene.field, alternating));
    for (const i of [...dark, ...dimOnly]) shade.add(i);
  }
  if (!day) for (const sun of suns) for (const [i] of rays(scene, grid, sun, alternating)) lit.add(i);
  return ({ x, y }) => { const i = y * grid.cols + x; return (day || lit.has(i)) && !shade.has(i); };
}

export function lightGrid(scene: Scene, grid: Grid, settings: Lighting, alternating?: boolean) {
  const brightDay = isDay(settings);
  const zones=optics(scene);
  if (brightDay && !zones.dark.size && !zones.dim.size && !scene.field?.some(({ what: { inside, near } }) => inside?.light === 'dark' || near?.light === 'dark')) return;
  const { cols, rows } = grid;
  const light = new Uint8Array(cols * rows).fill(brightDay ? 2 : settings.ambient === 'dim' ? 1 : 0);
  const lights = [...sources(scene, alternating), ...zones.lamps];
  for (const lamp of [...settings.sources, ...lights]) for (const [i, feet] of rays(scene, grid, lamp, alternating)) {
    light[i] = Math.max(light[i]!, lamp.bright && feet <= lamp.bright ? 2 : 1);
  }
  // A place that shines or darkens: whole cells, and the darkness of a spell takes any light away. PHB RU, с. 222, 284.
  if (scene.field?.some(({ what: { inside, near } }) => inside?.light || near?.light)) {
    const { bright, dim, dimOnly, dark } = lightOf(withSources(scene, scene.field, alternating, lights));
    for (const i of dim) light[i] = Math.max(light[i]!, 1);
    for (const i of bright) light[i] = 2;
    for (const i of dimOnly) light[i] = 1;
    for (const i of dark) light[i] = 0;
  }
  for (const i of zones.dim) light[i]=1;
  for (const i of zones.dark) light[i]=0;
  return light;
}

const nothing: ReadonlySet<number> = new Set();
/** The cells of fog, darkness and smoke, whoever has put them there. Most scenes have none, and nothing is counted for them. */
export const clearTo = ({ what, from, exempt }: OnField, eye?: string) => !!what.clear && eye !== undefined && (from === eye || what.clear === 'exempt' && !!exempt?.includes(eye));
const viewOf = (scene: Scene, field: OnField[], alternating?: boolean) => ({ board: scene.grid ?? defaultGrid, walls: sightWalls(scene) ?? [], field, alternating, now: always,
  creatures: scene.tokens.filter(t => !t.away).map(t => ({ id: t.id, ...spaceOf(t) })) });
/** Скрытая фигура не оставляет светлого пятна на экране игроков. */
function sources(scene: Scene, alternating?: boolean) {
  const personal = scene.tokens.flatMap(t => t.away || t.hidden || !t.effects?.length ? []
    : carriedLights(t.effects, t.id).flatMap(light => footprint(t).map(at => ({ at, ...light }))));
  return scene.field?.some(one => one.what.glow) ? [...personal, ...glows(viewOf(scene, scene.field, alternating))] : personal;
}

/** Для преграды взгляду и освещённости клетки действует один и тот же источник с теми же стенами. */
function withSources(scene: Scene, field: OnField[], alternating?: boolean, lights?: ReturnType<typeof sources>) {
  const view = viewOf(scene, field, alternating);
  if (!field.some(one => one.what.inside?.bySlot && one.what.inside.light === 'dark')) return view;
  const lamps = (lights ?? sources(scene, alternating)).filter(l => l.power);
  const lightPower = ({ x, y }: Cell) => {
    let bright = 0, dim = 0;
    for (const lamp of lamps) {
      const feet = range(x, y, lamp.at, 1, alternating);
      if (feet > lamp.dim || blocked(scene, view.board, lamp.at)?.[y * view.board.cols + x]) continue;
      if (lamp.bright && feet <= lamp.bright) bright = Math.max(bright, lamp.power);
      else dim = Math.max(dim, lamp.power);
    }
    return { bright, dim };
  };
  return { ...view, lightPower };
}

/** eye: whose sight it is. Its own darkness may be clear to it, see Placed.clear. */
export function heavyCells(scene: Scene, alternating?: boolean, eye?: string): ReadonlySet<number> {
  const field = scene.field?.filter(one => !clearTo(one, eye)).filter(({ what: { inside, near, blocks } }) => inside?.sight === 'blocked' || near?.sight === 'blocked' || blocks?.includes('sight'));
  const {heavy}=optics(scene);
  if (!field?.length) return heavy.size ? heavy : nothing;
  const lit = field.some(one => one.what.inside?.light === 'dark') && scene.field?.filter(one =>
    !field.includes(one) && !clearTo(one, eye) && (one.what.inside?.light || one.what.near?.light));
  const drawn=groundOf(withSources(scene, lit ? [...field, ...lit] : field, alternating)).heavy;
  if (!heavy.size) return drawn;
  for (const i of drawn) heavy.add(i);
  return heavy;
}
/** PHB RU p. 183. Nobody sees out of a heavily obscured cell, into it or through it, so both ends of the line count.
 * Darkvision does not help. One line past the fog is enough. */
export function unveiled(heavy: ReadonlySet<number>, { cols }: Pick<Grid, 'cols'>, from: readonly Cell[], to: Cell): boolean {
  if (!heavy.size) return true;
  if (heavy.has(to.y * cols + to.x)) return false;
  return from.some(eye => !hits(eye, to, ({ x, y }) => heavy.has(y * cols + x)));
}
/** The same fog as segments: both diagonals of every cell at its edge. A line meets such a cell before any cell deeper inside. */
function veilOf(heavy: ReadonlySet<number>, { cols, rows }: Grid): Side[] {
  const clear = (x: number, y: number) => x >= 0 && y >= 0 && x < cols && y < rows && !heavy.has(y * cols + x);
  const veil: Side[] = [];
  for (const i of heavy) {
    const x = i % cols, y = Math.floor(i / cols);
    if (![-1, 0, 1].some(dy => [-1, 0, 1].some(dx => clear(x + dx, y + dy)))) continue;
    veil.push({ from: { x, y }, to: { x: x + 1, y: y + 1 } }, { from: { x: x + 1, y }, to: { x, y: y + 1 } });
    // A wall across the grid is a row of cells that meet at their corners: nobody looks between two of them.
    for (const dx of [-1, 1]) if (heavy.has((y + 1) * cols + x + dx) && x + dx >= 0 && x + dx < cols) veil.push({ from: { x: x + .5, y: y + .5 }, to: { x: x + dx + .5, y: y + 1.5 } });
  }
  return veil;
}

// Preserve manual fog as explored terrain. Darkened, explored cells remain
// navigable, but their occupants, reactions and effects are not disclosed.
function eyeGrid(scene: Scene, grid: Grid, eye: Eye, light: Uint8Array | undefined, heavy: ReadonlySet<number>, veil: Side[], alternating?: boolean) {
  const { hero, darkvision } = eye;
  const width = span(hero), limit = Math.min(limitSight(battleBook, hero.effects), border(hero)?.sight ?? Infinity);
  const shadow = blocked(scene, grid, hero, width);
  // Only the cells of the hero that are out of the fog themselves can see anything.
  const veils = !heavy.size ? undefined : footprint(hero).filter(({ x, y }) => !heavy.has(y * grid.cols + x))
    .map(({ x, y }) => shadows(veil, grid, x + .5, y + .5, true));
  const levels = new Uint8Array(grid.cols * grid.rows);
  const blind = hero.defeated || statesOf(marked(hero)).includes(senseless);
  for (let i = 0; i < levels.length; i++) {
    const x = i % grid.cols, y = Math.floor(i / grid.cols);
    if (contains(hero, { x, y })) { levels[i] = 2; continue; }
    if (Number.isFinite(limit) && range(x, y, hero, width, alternating) > limit) continue;
    if (shadow?.[i] || blind || veils && (heavy.has(i) || veils.every(veiled => veiled[i]))) continue;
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
  const publicTokens = scene.tokens.filter(t => !t.away && !t.hidden && fullyVisible(t, grid, open));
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
  const heavy = heavyCells(scene, campaign.alternating), veil = veilOf(heavy, grid);
  const mist = ({ id }: Token): [ReadonlySet<number>, Side[]] => {
    if (!scene.field?.some(one => clearTo(one, id))) return [heavy, veil];
    const mine = heavyCells(scene, campaign.alternating, id);
    return [mine, veilOf(mine, grid)];
  };
  const union = new Uint8Array(grid.cols * grid.rows);
  for (const hero of heroes) {
    const { darkvision } = visionWith(hero.effects ?? [], hero.id, lighting.darkvision[hero.id] ?? campaign.sheets?.[hero.id]?.profile.darkvision);
    // PHB RU, с. 286. Пока герой смотрит глазами двойника, у тела обзора нет.
    const at = scene.field?.find(({ from, what: { eyes } }) => from === hero.id && eyes && 'instead' in eyes)?.at;
    const observer = at ? { ...hero, ...at, figure: undefined, size: undefined } : hero;
    const levels = eyeGrid(scene, grid, { hero: observer, darkvision }, light, ...mist(hero), campaign.alternating);
    let direct: Uint8Array | undefined;
    // PHB RU, с. 236. He sees by the eye of his spell too, from where it hangs and with its own sight in the dark.
    for (const { from, at, what: { eyes } } of scene.field ?? []) if (eyes && 'darkvision' in eyes && from === hero.id) {
      direct ??= levels.slice();
      const { effects: _, defeated: __, ...body } = hero, there = eyeGrid(scene, grid, { hero: { ...body, ...at, figure: undefined, size: undefined }, darkvision: eyes.darkvision }, light, heavy, veil, campaign.alternating);
      for (let i = 0; i < levels.length; i++) levels[i] = Math.max(levels[i]!, there[i]!);
    }
    const own = new Set<string>(), otherSide = border(hero), reach = seesBorder(hero);
    for (const token of publicTokens) {
      // PHB RU, с. 289. Видимость в другую сторону даёт только особое зрение.
      if (!otherSide && border(token) && (!reach || distanceToTarget(hero, token, campaign.alternating) > reach)) continue;
      const seen = direct && veiled(token.effects ?? [], token.id) ? direct : levels;
      if (token.id === hero.id || footprint(token).some(({ x, y }) => seen[y * grid.cols + x])) {
        own.add(token.id);
        if (!otherSide) visible.add(token.id);
      }
    }
    if (!otherSide) for (let i = 0; i < union.length; i++) union[i] = Math.max(union[i]!, levels[i]!);
    players.set(hero.id, project(open, levels, own));
  }
  const display = project(open, union, visible);
  // From another plane there is nothing to look at: the phone shows what the shared screen does.
  for (const { id, kind, exiled } of scene.tokens) if (kind === 'hero' && exiled) players.set(id, display);
  return { players, display, manual: false };
}

// Calls within one projection/validation pass share one result. Include the
// inputs that can change while a command is still mutating its draft.
const cache = new WeakMap<Scene, { key: string; value: ReturnType<typeof compute> }>();
export function sight(campaign: VisionRules, scene: Scene, seat: Audience): Vision {
  if (seat.role === 'gm') return { visible: new Set(scene.tokens.map(t => t.id)) };
  const key = JSON.stringify([campaign.alternating, sightKey(scene),
    scene.tokens.map(t => campaign.sheets?.[t.id]?.profile.darkvision)]);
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

