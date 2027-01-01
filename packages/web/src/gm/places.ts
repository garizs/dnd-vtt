import { places } from '@garizs/dnd-core/data/places';
import { areaCells } from '@garizs/dnd-core/geometry/areas';
import { trace } from '@garizs/dnd-core/geometry/grid';
import type { Placed } from '@garizs/dnd-core/mechanic';
import { formatDice } from '@garizs/dnd-core/notation';
import { diceExpr } from '@garizs/dnd-core/plan';
import { customPlaced, diceOf } from '@vtt/shared/table/custom-place.ts';
import { customPlace, maxPlaceCells, type CustomPlace, type PlaceChange, type PlaceView } from '@vtt/shared/table/field.ts';
import { placeText, writtenDc } from '@vtt/shared/table/place-text.ts';
import { defaultGrid, inBounds, sameCell, type Cell, type Command, type View } from '@vtt/shared/table/protocol.ts';
import { msg } from '../table/i18n.ts';
import { strokeCells } from './muster.ts';

/* Lava, gas and smoke the GM draws in the middle of a fight. The server keeps them and strikes with them,
 * here is only which cells a stroke covers and what is asked for it. */

type Board = Pick<View, 'grid'>;
export type What = Extract<PlaceChange, { kind: 'put' }>['what'];
export type Brush = { what: What; /** Another difficulty than the written one. */ dc?: number; secret: boolean; shape: 'cell' | 'rect' | 'circle'; /** Feet, the radius of a circle. */ size: number };

// ── Cells ──
/** A brush of one cell goes through all of them from one point to another, a rectangle is pulled between them.
 * A circle stands around «to», which is a crossing of the grid (DMG RU p. 250). Nothing outside the board. */
export function brushCells({ grid = defaultGrid }: Board, { shape, size }: Pick<Brush, 'shape' | 'size'>, from: Cell, to: Cell): Cell[] {
  switch (shape) {
    case 'cell': return trace([from, to]).filter(cell => inBounds(cell, grid));
    case 'rect': return strokeCells({ grid }, { from, to, on: true });
    case 'circle': return areaCells({ kind: 'cylinder', origin: to, size, width: size, angle: 0 }, grid);
  }
}
const name = ({ x, y }: Cell) => x + ',' + y;
export const joined = (...lists: readonly (readonly Cell[])[]): Cell[] => [...new Map(lists.flat().map(({ x, y }) => [name({ x, y }), { x, y }])).values()];
function without(cells: readonly Cell[], gone: readonly Cell[]): Cell[] {
  const names = new Set(gone.map(name));
  return cells.filter(cell => !names.has(name(cell)));
}
/** One of them lies on the other or right beside it, by a side or by a corner. */
function touching(a: readonly Cell[], b: readonly Cell[]) {
  const names = new Set(a.map(name));
  return b.some(({ x, y }) => [-1, 0, 1].some(dx => [-1, 0, 1].some(dy => names.has(name({ x: x + dx, y: y + dy })))));
}

// ── What stands on the map ──
/** All the places of a cell from the top one: the later ones lie over the former, a thing stands over any zone. */
export function placesAt({ field = [] }: Pick<View, 'field'>, cell: Cell): PlaceView[] {
  const here = field.filter(place => place.cells.some(c => sameCell(c, cell))).reverse();
  return [...here.filter(place => place.kind === 'thing'), ...here.filter(place => place.kind !== 'thing')];
}
/** A thing and an aura have no cells of their own to draw or to rub out. */
export const drawn = ({ kind, follows }: PlaceView) => kind !== 'thing' && !follows;

// ── Changes ──
export const placeCommand = (view: View, change: PlaceChange): Command =>
  ({ type: 'place', context: view.locationId, revision: view.fieldRevision ?? 0, change });

/** Why the stroke cannot be put: the table takes no more cells for one place. */
export const strokeProblem = (cells: readonly Cell[]): string | undefined =>
  cells.length > maxPlaceCells ? msg`Слишком большое место: не больше ${maxPlaceCells} клеток. Нарисуйте его частями` : undefined;

/** What this tool has put last, and what with. */
export type Fresh = { uid: string; brush: Brush };
const alike = (a: Brush, b: Brush) => a.dc === b.dc && JSON.stringify(a.what) === JSON.stringify(b.what);
/** A stroke beside what has just been put, or over it, goes on with it. Any other one is a new place. */
export function strokeChange(view: View, brush: Brush, cells: Cell[], fresh?: Fresh): PlaceChange | undefined {
  const { what, dc, secret } = brush, last = fresh && alike(fresh.brush, brush) ? view.field?.find(({ uid }) => uid === fresh.uid) : undefined;
  if (last && drawn(last) && !!last.secret === secret && touching(last.cells, cells)) {
    const all = joined(last.cells, cells);
    if (all.length === last.cells.length) return;
    if (all.length <= maxPlaceCells) return { kind: 'cells', uid: last.uid, cells: all };
  }
  return cells.length ? { kind: 'put', what, cells, ...(dc !== undefined && { dc }), ...(secret && { secret }) } : undefined;
}
/** The server takes away the place that has lost its last cell. */
export function eraseChange({ uid, cells }: PlaceView, gone: readonly Cell[]): PlaceChange | undefined {
  const rest = without(cells, gone);
  return rest.length < cells.length ? { kind: 'cells', uid, cells: rest } : undefined;
}
const within = (n: number, max: number) => Math.max(0, Math.min(max, n));
/** Pulled by any of its cells. Its point stays on the board, a thing does with all its room. */
export function moveChange({ grid = defaultGrid }: Board, { uid, kind, at, width = 1 }: PlaceView, from: Cell, to: Cell): Extract<PlaceChange, { kind: 'move' }> | undefined {
  const room = kind === 'thing' ? width : 1;
  const next = { x: within(at.x + to.x - from.x, grid.cols - room), y: within(at.y + to.y - from.y, grid.rows - room) };
  return sameCell(next, at) ? undefined : { kind: 'move', uid, at: next };
}

/** «10к10», «Сл 12» or nothing. */
export function tileNumber(what: Placed): string {
  const { always = [], fail = [] } = what.inside?.step?.outcome ?? {}, dc = writtenDc(what);
  const dice = [...always, ...fail].flatMap(effect => effect.kind === 'damage' ? effect.parts : [])[0]?.dice;
  return dice && 'fixed' in dice ? String(dice.fixed) : dice && 'n' in dice ? formatDice(diceExpr(dice)) : dc === undefined ? '' : msg`Сл ${dc}`;
}

export type Tile = { id: string; what: What; placed: Placed; number: string; hint: string; /** Put hidden from the players unless the GM says otherwise. */ secret?: true };
const tile = (id: string, what: What, placed: Placed, ...more: (string | undefined)[]): Tile =>
  ({ id, what, placed, number: tileNumber(placed), hint: [placeText(placed), ...more].filter(Boolean).join('. ') || placed.name });
export const ownId = (name: string) => 'own:' + name;
/** The ready ones, then what the GM has made up. */
export const tilesOf = (own: readonly CustomPlace[]): Tile[] => [
  ...Object.values(places).map(({ id, what, page, note, secret }) => ({ ...tile(id, { preset: id }, what, page && (page.page ? msg`${page.book}, с. ${page.page}` : page.book), note), ...(secret && { secret }) })),
  ...own.map(custom => ({ ...tile(ownId(custom.name), { custom }, customPlaced(custom)), ...(custom.trap && { secret: custom.trap }) })),
];

// ── Made up by the GM ──
/** The form as it goes to the table: nothing empty, and neither a save nor a trap where nothing strikes. */
export function finished({ name, damage, save, condition, trap, ...rest }: CustomPlace): CustomPlace {
  const dice = damage?.dice.trim();
  return {
    ...rest, name: name.trim(), ...(damage && dice && { damage: { dice, type: damage.type } }), ...(condition && { condition }),
    ...(save && (dice || condition) && { save: { ability: save.ability, dc: save.dc, ...(save.half && dice && { half: true }) } }),
    ...(trap && (dice || condition) && { trap }),
  };
}
/** What the GM's own place looks like by itself: what it does, and water on the map is not drawn as a fire. */
export const lookOf = ({ damage, condition, heavy, closed, difficult }: CustomPlace): string => damage?.dice.trim() ? 'damage:' + damage.type : condition ? 'condition:' + condition
  : heavy ? 'spell:fog-cloud' : closed ? 'spell:wall-of-stone' : difficult ? 'spell:spike-growth' : 'damage:fire';
/** One change of the form. An empty value takes the field away. The drawing follows until the GM takes another one. */
export function placeWith(place: CustomPlace, change: { [K in keyof CustomPlace]?: CustomPlace[K] | undefined }): CustomPlace {
  const next = Object.fromEntries(Object.entries({ ...place, ...change }).filter(([, value]) => value !== undefined)) as CustomPlace;
  return !change.art && place.art === lookOf(place) ? { ...next, art: lookOf(next) } : next;
}
/** Why it cannot be put. */
export function customProblem({ name, damage, condition, difficult, heavy, closed }: CustomPlace): string | undefined {
  if (!name.trim()) return msg('Назовите место');
  if (damage && !diceOf(damage.dice)) return msg('Урон записывается костями, например 2к6 + 3');
  if (!(damage || condition || difficult || heavy || closed)) return msg('Выберите, что место делает: урон, состояние или отметка');
}

/** Kept on this computer: the tile chosen last and up to twenty places of the GM's own, the newest first. */
export type Shelf = { tile: string; own: CustomPlace[] };
const key = 'vtt.gm-places', most = 20;
export function readShelf(): Shelf {
  try {
    const { tile, own } = JSON.parse(localStorage.getItem(key) ?? '{}');
    return { tile: typeof tile === 'string' ? tile : '', own: (Array.isArray(own) ? own : []).flatMap(one => {
      const { data } = customPlace.safeParse(one);
      return data && !customProblem(data) ? [data] : [];
    }).slice(0, most) };
  } catch { return { tile: '', own: [] }; }
}
export function writeShelf(shelf: Shelf) {
  try { localStorage.setItem(key, JSON.stringify(shelf)); } catch { /* Until the page is closed. */ }
}
/** A place is known by its name. was: the one that has been changed. */
export const withOwn = ({ own }: Shelf, custom: CustomPlace, was?: string): Shelf =>
  ({ tile: ownId(custom.name), own: [custom, ...own.filter(({ name }) => name !== custom.name && name !== was)].slice(0, most) });
