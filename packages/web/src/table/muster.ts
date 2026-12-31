import { no } from '@garizs/dnd-core/refusals';
import type { SeatView } from '@garizs/dnd-ui/table/InitiativeTrack';
import { contains } from '../../../shared/src/table/footprint.ts';
import { revealedCells } from '../../../shared/src/table/fog.ts';
import { defaultGrid, sameCell, type Cell, type Command, type View } from '../../../shared/src/table/protocol.ts';
import { faceOf, type Pictures } from './battle-model.ts';
import { msg } from './i18n.ts';

/* Heroes take their places and roll the initiative. The same for the phone of a sheet, of a guest and for the GM. */

export const ownSeat = (view: View) => view.muster?.heroes.find(h => h.id === view.self);

/** Where a hero may stand. The server sends no zone when there is nothing left to choose:
 * the initiative is rolled, or everybody stays on the same map. */
export function entryCells({ muster, grid = defaultGrid }: Pick<View, 'muster' | 'grid'>): Cell[] {
  const open = muster?.zone === undefined ? undefined : revealedCells(muster.zone, grid);
  return Array.from(open ?? [], index => ({ x: index % grid.cols, y: Math.floor(index / grid.cols) }));
}

/** The point from which the whole zone is seen best. */
export const middleOf = (cells: readonly Cell[]) => ({
  x: cells.reduce((sum, { x }) => sum + x + .5, 0) / cells.length, y: cells.reduce((sum, { y }) => sum + y + .5, 0) / cells.length,
});

/** Two phones may choose one cell at the same time. The second one is told the same words by the server. */
export const taken = msg(no.taken);
/** A touch of the map before the fight: the command, or why the hero cannot stand there. Nothing when there is no choice. */
export function placeAt(view: View, at: Cell): Command | string | undefined {
  const seat = ownSeat(view), me = view.tokens.find(t => t.id === view.self);
  if (!seat || view.muster?.zone === undefined || (me && !me.away && sameCell(me, at))) return;
  if (entryCells(view).some(cell => sameCell(cell, at))) return { type: 'placeHero', id: seat.id, at: { x: at.x, y: at.y }, call: view.muster.call };
  return view.tokens.some(t => !t.away && t.id !== seat.id && contains(t, at)) ? taken : msg('Выберите зелёную клетку');
}

const expected = { place: msg('Выбирает место'), roll: msg('Бросает инициативу') };
/** The heroes and how far each of them is. Nobody is told anything about the mobs. */
export const musterSeats = (view: View, images: Pictures): SeatView[] => (view.muster?.heroes ?? []).map(({ state, total, ...hero }) => ({
  ...faceOf({ ...hero, kind: 'hero', x: 0, y: 0 }, images), initiative: total ?? null,
  ...(state !== 'ready' && { waiting: expected[state] }), ...(hero.id === view.self && { picked: true }),
}));
