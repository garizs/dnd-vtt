import { createHash } from 'node:crypto';
import { contains, crossingFrom, openCells, openField, straight } from '@garizs/dnd-core/engine/arena';
import { Run } from '@garizs/dnd-core/engine/runtime';
import { wide } from '@garizs/dnd-core/engine/sources';
import type { Actor, Geometry, Point, State } from '@garizs/dnd-core/engine/world';
import { coverOf } from '@garizs/dnd-core/geometry/cover';
import { cellsOf, distance, traveled, inBounds, samePoint, type Board } from '@garizs/dnd-core/geometry/grid';
import { spansWall } from '@garizs/dnd-core/geometry/path';
import { excludedCell, reliefStep } from '@garizs/dnd-core/geometry/relief';
import { sees } from '@garizs/dnd-core/geometry/senses';
import { blockedStep, compileWalls, lineOfSight, type Wall } from '@garizs/dnd-core/geometry/walls';
import { revealedCells, visibleCell } from '@vtt/shared/table/fog.ts';
import { daylight } from '@vtt/shared/table/lighting.ts';
import { defaultGrid } from '@vtt/shared/table/protocol.ts';
import { bookOf, travelMode } from './battle-flags.ts';
import type { Scene } from './locations.ts';
import { heavyCells, lightGrid, openWalls, sunCells } from './vision.ts';

/** Один и тот же призыв после паузы должен получить тот же номер фигуры на столе.
 * UUIDv8, RFC 9562 §5.8. Пространство имён своё у каждой сцены. */
function actorId(scene: string, serial: string) {
  const bytes = createHash('sha256').update(JSON.stringify([scene, serial])).digest();
  bytes[6] = 0x80 | (bytes[6]! & 0x0f);
  bytes[8] = 0x80 | (bytes[8]! & 0x3f);
  const text = bytes.toString('hex');
  return [text.slice(0, 8), text.slice(8, 12), text.slice(12, 16), text.slice(16, 20), text.slice(20, 32)].join('-');
}

type Reach = (cell: Point) => boolean;
const spreads = new WeakMap<readonly Wall[], Map<string, Reach>>();
/** Куда доходит область между стенами карты. Одну и ту же спрашивают на каждом шаге и для каждой фигуры, ответ помним, пока стоят те же стены. */
function cut(walls: readonly Wall[], board: Board, alternating: boolean): Geometry['opens'] {
  if (!walls.length) return;
  return (area, at, from) => {
    if (!spreads.has(walls) || spreads.get(walls)!.size > 500) spreads.set(walls, new Map());
    const known = spreads.get(walls)!, key = JSON.stringify([area, at.x, at.y, from, board, alternating]);
    if (!known.has(key)) {
      const cells = new Set(openCells(walls, area, at, board, from, (a, b) => distance([a, b], alternating)).map(p => p.y * board.cols + p.x));
      known.set(key, p => cells.has(p.y * board.cols + p.x));
    }
    return known.get(key)!;
  };
}
/** Поле для показа: только расстояния и стены. */
export const plainMap = (scene: Scene): Geometry => ({ ...openField, opens: cut(openWalls(scene), scene.grid ?? defaultGrid, false) });

export function battleMap(scene: Scene, state: State, alternating = false, checkWalls = true): Geometry {
  const { actors } = state;
  const board = scene.grid ?? defaultGrid;
  const walls = openWalls(scene), relief = scene.terrain?.relief;
  const blocked = compileWalls(walls, board);
  const hard = scene.terrain?.difficult ? revealedCells(scene.terrain.difficult, board) : undefined;
  const lairs = scene.cover ? revealedCells(scene.cover, board) : undefined;
  const settings = scene.lighting ?? daylight, light = lightGrid(scene, board, settings, alternating), sun = sunCells(scene, board, settings, alternating);
  const level = (p: Point) => (light?.[p.y * board.cols + p.x] ?? 2) as 0 | 1 | 2;
  const bounds = (p: Point) => inBounds(p, board) && !excludedCell(relief, p);
  // Снимок на время команды не меняется, а ширину спрашивают на каждом шаге пути.
  const widths = new Map<Actor, number>();
  let sizes: Run | undefined;
  const wideOf = (u: Actor) => widths.get(u) ?? (widths.set(u, wide(sizes ??= new Run({ book: bookOf(scene), state, map: plainMap(scene) }, {}, true), u)), widths.get(u)!);
  const space = (at: Point, u?: Actor) => ({ ...at, width: u ? wideOf(u) : 1 });
  const body = (p: Point) => Object.values(actors).find(u => samePoint(u.position, p));
  const gap = (a: Point, b: Point) => Math.max(distance([a, b], alternating), Math.abs((a.z ?? 0) - (b.z ?? 0)));
  const secret = new Set(scene.tokens.filter(t => t.hidden).map(t => t.id));
  const fliers = new Set(scene.tokens.filter(t => travelMode(scene, t) === 'fly').map(t => t.id));
  const clouds = new Map<string, ReadonlySet<number>>();
  const map: Geometry & { actorId(key: string): string } = {
    actorId: serial => actorId(scene.id, serial),
    distance: gap,
    stepDistance(odd, a, b) {
      const stride = traveled([a,b],alternating,odd);
      return { ...stride, feet:Math.max(gap(a,b),stride.feet) };
    },
    walkable: bounds,
    holds: (p, width) => !spansWall({ ...p, width }, board, checkWalls ? blocked : undefined, relief),
    unknownTerrain: { stone:'Камень', earth:'Земля', mud:'Грязь', wood:'Дерево', sand:'Песок',
      water:'Вода', ice:'Лёд', runningWater:'Проточная вода', plants:'Растения', tree:'Дерево', forest:'Лес',
      outdoors:'Под открытым небом', underground:'Под землёй', corridor:'Коридор', door:'Дверь',
      stairs:'Лестница', ceiling:'Потолок', room:'Комната' },
    terrain: (p, from?: Point, who?: string) => (p.z ?? 0) > 0 ? [] :
      hard?.has(p.y * board.cols + p.x) || from &&
        reliefStep(relief, from, p, space(from, who ? actors[who] : undefined).width) === 'difficult'
        ? ['ground','horizontal','difficult'] : ['ground','horizontal'],
    hides(p, who) {
      if (!clouds.has('')) clouds.set('',heavyCells(scene,alternating));
      return cellsOf(space(p,actors[who])).every(cell => lairs?.has(cell.y * board.cols + cell.x) || clouds.get('')!.has(cell.y * board.cols + cell.x));
    },
    aloft: who => fliers.has(who),
    offstage: who => secret.has(who),
    lighting: p => sun?.(p) ? 'sun' : (['dark', 'dim', 'bright'] as const)[level(p)],
    sees(a, b, from, to) {
      if (!inBounds(a, board) || !inBounds(b, board)) return false;
      const viewer = from && Object.hasOwn(actors, from) ? actors[from] : undefined;
      const seen = to && Object.hasOwn(actors, to) ? actors[to] : undefined;
      if (from && from !== to && viewer && !viewer.npc && scene.fog &&
        !cellsOf(space(b,seen)).every(cell => visibleCell(scene.fog,board,cell))) return false;
      if (to && secret.has(to) && from !== to && from && scene.tokens.some(t => t.id === from && t.kind === 'hero')) return false;
      const who = from ?? '';
      if (!clouds.has(who)) clouds.set(who,heavyCells(scene,alternating,from));
      const senses = viewer ? { ...viewer.senses, darkvision: settings.darkvision[viewer.id] ?? viewer.senses.darkvision } : undefined;
      return sees({ ...space(a, viewer), id: from ?? 'eye', senses }, { ...space(b, seen), id: to ?? 'spot' },
        { board, walls, light: level, alternating, heavy:clouds.get(who) });
    },
    cover(a, b) {
      const source = body(a), target = body(b), from = space(a, source), to = space(b, target);
      if (!cellsOf(from).some(x => cellsOf(to).some(y => lineOfSight(walls, x, y, true)))) return 'total';
      const between = Object.values(actors).filter(u => u !== source && u !== target && !u.dead)
        .map(u => space(u.position, u));
      return coverOf({ walls, from, to, between });
    },
    crossing: (from, at) => crossingFrom(walls, space(from, body(from)), at),
    opens: cut(walls, board, alternating),
    path(a, b, who) {
      const path = straight(a, b), width = space(a, actors[who]).width;
      if (!path || !bounds(a)) return;
      let last = a;
      for (const p of path) {
        if (!bounds(p) || reliefStep(relief, last, p, width) === 'blocked') return;
        // Решение владельца «Тела». Через место павшей фигуры пройти нельзя.
        if (!(p.z ?? 0) && Object.values(actors).some(u => u.dead && u.id !== who
          && cellsOf(space(u.position, u)).some(c => c.x >= p.x && c.x < p.x + width && c.y >= p.y && c.y < p.y + width))) return;
        if (checkWalls && !samePoint(last, p)) {
          for (const cell of cellsOf({ ...last, width })) {
            if (blockedStep(blocked, board, cell, { x: cell.x - last.x + p.x, y: cell.y - last.y + p.y })) return;
          }
        }
        last = p;
      }
      return path;
    },
    contains,
  };
  return map;
}
