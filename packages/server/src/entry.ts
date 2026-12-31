import { revealedCells } from '@vtt/shared/table/fog.ts';
import { lineOfSight } from '@garizs/dnd-core/geometry/walls';
import { canPlace, fits, footprint, fullyVisible, hostile, sizeOf, span, tinyCapacity } from '@vtt/shared/table/footprint.ts';
import { spansWall } from '@vtt/shared/table/movement.ts';
import { colors, defaultGrid, inBounds, type Cell, type Grid, type Token } from '@vtt/shared/table/protocol.ts';
import { spansRelief } from '@vtt/shared/table/relief.ts';
import type { Campaign, Scene } from './locations.ts';
import { terrainFor } from './terrain.ts';

type Place = Pick<Scene, 'grid' | 'tokens' | 'fog' | 'terrain' | 'entry'>;
type Bounds = Pick<Grid, 'cols' | 'rows'>;

export function stands(scene: Scene, token: Token, at: Cell = token) {
  if (token.away) return true;
  const relief = scene.terrain?.relief;
  return fits(token, scene.grid ?? defaultGrid, at) && canPlace(scene.tokens, token, at) && !(relief && spansRelief(relief, at, span(token)));
}

// Rings around the former cell, so a returning creature lands beside it.
export function nearest(scene: Scene, token: Token, firstRing = 0): Cell | undefined {
  const board = scene.grid ?? defaultGrid, { cols, rows } = board;
  for (let r = firstRing; r < Math.max(cols, rows); r++) {
    for (let y = token.y - r; y <= token.y + r; y++) for (let x = token.x - r; x <= token.x + r; x++) {
      if (Math.max(Math.abs(x - token.x), Math.abs(y - token.y)) === r && inBounds({ x, y }, board)
          && stands(scene, token, { x, y })) return { x, y };
    }
  }
}

/** Спутник встаёт у хозяина: сначала туда, куда от него ведёт прямая без стены, потом куда поместится. */
export function besideMaster(scene: Scene, mate: Token, master: Cell): Cell | undefined {
  const board = scene.grid ?? defaultGrid, walls = scene.terrain?.walls ?? [], { ground } = terrainFor(scene, true), token = { ...mate, away: undefined };
  const middle = (span(mate) - 1) / 2, centre = ({ x, y }: Cell) => ({ x: x + middle, y: y + middle });
  let fallback: Cell | undefined;
  for (let r = 1; r < Math.max(board.cols, board.rows); r++) for (let y = master.y - r; y <= master.y + r; y++) for (let x = master.x - r; x <= master.x + r; x++) {
    if (Math.max(Math.abs(x - master.x), Math.abs(y - master.y)) !== r || !inBounds({ x, y }, board) || !stands(scene, token, { x, y }) || spansWall(token, { x, y }, board, ground)) continue;
    if (lineOfSight(walls, master, centre({ x, y }), true)) return { x, y };
    fallback ??= { x, y };
  }
  return fallback;
}

/** Героев на карте пока нет: заготовка или расстановка, где место выбирают сами. */
export const offstage = (scene: Scene): boolean =>
  !!scene.prep || (!!scene.initiativeCall && !scene.initiativeCall.muster.stay);

/** Герой за краем, и его здесь ждут. Кого мастер убрал сам, того не ждут. */
export const expected = (campaign: Pick<Campaign, 'aside'>, token: Token): boolean => !!token.away && !token.exiled && !campaign.aside?.includes(token.master?.id ?? token.id);

/** За край карты. */
export function leave(token: Token): void {
  Object.assign(token, { x: 0, y: 0, away: true });
  delete token.exiled;
}

/** Маска для экрана из списка клеток. */
export function maskOf(cells: Iterable<number>, { cols, rows }: Bounds): string {
  const digits = new Uint8Array(Math.ceil(cols * rows / 4));
  for (const i of cells) digits[i >> 2]! |= 8 >> (i % 4);
  return Array.from(digits, n => n.toString(16)).join('');
}

const someone: Token = { id: '', kind: 'hero', x: 0, y: 0, name: '', color: colors[0], portrait: null };

// Every cell of the board but those within 5 feet of an enemy the players see.
function awayFromEnemies(scene: Place, grid: Bounds, hero: Token, open?: ReadonlySet<number>) {
  const { cols, rows } = grid;
  const cells = open ? new Set(open) : new Set(Array(cols * rows).keys());
  for (const foe of scene.tokens) {
    if (foe.away || foe.hidden || foe.defeated || !hostile(hero, foe) || !fullyVisible(foe, grid, open)) continue;
    const side = span(foe);
    for (let y = Math.max(0, foe.y - 1); y <= Math.min(rows - 1, foe.y + side); y++) {
      for (let x = Math.max(0, foe.x - 1); x <= Math.min(cols - 1, foe.x + side); x++) cells.delete(y * cols + x);
    }
  }
  return cells;
}

// Steps from the zone in every direction, whatever stands in between.
function stepsFrom(zone: Iterable<number>, { cols, rows }: Bounds) {
  const steps = new Int32Array(cols * rows).fill(-1);
  const queue = [...zone];
  for (const i of queue) steps[i] = 0;
  for (let next = 0; next < queue.length; next++) {
    const i = queue[next]!, x = i % cols, y = Math.floor(i / cols);
    for (let j = Math.max(0, y - 1); j <= Math.min(rows - 1, y + 1); j++) {
      for (let k = Math.max(0, x - 1); k <= Math.min(cols - 1, x + 1); k++) {
        const to = j * cols + k;
        if (steps[to]! >= 0) continue;
        steps[to] = steps[i]! + 1;
        queue.push(to);
      }
    }
  }
  return steps;
}

/** Клетки (y * cols + x) по возрастанию, куда герой может встать сейчас. Без token — средний герой.
 * A hidden mob leaves no hole here: the zone on the phone would give it away. */
export function entryCells(scene: Place, token: Token = someone): number[] {
  const grid = scene.grid ?? defaultGrid;
  const { cols, rows } = grid;
  const side = span(token), tiny = sizeOf(token) === 'tiny';
  const open = revealedCells(scene.fog, grid);
  const drawn = scene.entry ? revealedCells(scene.entry, grid) : undefined;
  let zone = drawn?.size ? drawn : undefined;
  if (zone && open) {
    const seen = new Set([...zone].filter(i => open.has(i)));
    if (seen.size) zone = seen;
  }
  // PHB 2014 pp. 191–192. One grid for the whole board, four tiny figures share a cell.
  const taken = new Uint8Array(cols * rows);
  for (const other of scene.tokens) {
    if (other.away || other.hidden || other.id === token.id || !fits(other, grid)) continue;
    const units = tiny && sizeOf(other) === 'tiny' ? 1 : tinyCapacity;
    for (const { x, y } of footprint(other)) taken[y * cols + x]! += units;
  }
  const { ground } = terrainFor(scene as Scene, true);
  function places(allowed?: ReadonlySet<number>) {
    const cells: number[] = [];
    const stands = (x: number, y: number) => {
      for (let j = y; j < y + side; j++) for (let i = x; i < x + side; i++) {
        const cell = j * cols + i;
        if (taken[cell]! >= tinyCapacity || (allowed && !allowed.has(cell))) return false;
      }
      // Heights and forbidden cells are a part of the ground.
      return !spansWall(token, { x, y }, grid, ground);
    };
    for (let y = 0; y + side <= rows; y++) for (let x = 0; x + side <= cols; x++) if (stands(x, y)) cells.push(y * cols + x);
    return cells;
  }
  if (!zone) return places(awayFromEnemies(scene, grid, token, open));
  const inside = places(zone);
  if (inside.length) return inside;
  // Nobody is left without a place: the closest open cells around a full zone.
  const steps = stepsFrom(zone, grid);
  let best = Infinity, nearest: number[] = [];
  for (const cell of places(open)) {
    let distance = Infinity;
    for (let j = 0; j < side; j++) for (let i = 0; i < side; i++) distance = Math.min(distance, steps[cell + j * cols + i]!);
    if (distance > best) continue;
    if (distance < best) nearest = [];
    best = distance;
    nearest.push(cell);
  }
  return nearest;
}
