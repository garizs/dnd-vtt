import type { Recruit } from '@garizs/dnd-ui/table/GmPanels';
import { defaultGrid, type Cell, type Command, type View } from '@vtt/shared/table/protocol.ts';
import { unitOf, type Pictures } from '../table/battle-model.ts';
import { msg } from '../table/i18n.ts';
import { countedFace } from '../table/MusterSeat.tsx';

/* The gathering before a fight as the GM leads it. The server counts the order, the ties and the rolls of the mobs. */

const entryOf = (view: View, id: string) => view.initiativeCall?.entries[id];

export const recruitsOf = (view: View, images: Pictures): Recruit[] => (view.muster?.heroes ?? []).flatMap(({ id, state, total }) => {
  const token = view.tokens.find(t => t.id === id), entry = entryOf(view, id), d20 = entry && countedFace(entry);
  const seat = view.gmHeroes?.includes(id) ? msg('ведёте вы') : view.online?.includes(id) ? undefined : msg('нет связи');
  return token ? [{ ...unitOf(view, token, images), state, ...(total !== undefined && { total, ...(d20 !== undefined && { d20 }) }), ...(seat && { seat }) }] : [];
});

export const away = (view: View, id: string) => !!view.tokens.find(t => t.id === id)?.away;
/** The table throws for the hero and counts his advantages itself. */
export const rollCommand = (view: View, id: string): Command => ({ type: 'initiativeRoll', call: view.initiativeCall!.id, id, previous: entryOf(view, id)?.id ?? null,
  roll: { kind: 'digital' } });
export const totalCommand = (view: View, id: string, total: number): Command =>
  ({ type: 'initiativeRoll', call: view.initiativeCall!.id, id, previous: entryOf(view, id)?.id ?? null, roll: { kind: 'physical', total } });
/** Why the number cannot be written, or null. */
export const totalProblem = (view: View, id: string, total: number): string | null =>
  away(view, id) ? msg('Сначала место на карте') : Math.abs(total) > 999 ? msg('Нужно целое число') : null;

export const caughtOff = (view: View, id: string) => !!view.initiativeCall?.surprised?.includes(id);
/** The list goes to the server as a whole. PHB 2014 p. 189. */
export function surpriseCommand(view: View, id: string): Command {
  const { id: call, surprised = [] } = view.initiativeCall!;
  return { type: 'surprise', call, ids: caughtOff(view, id) ? surprised.filter(other => other !== id) : [...surprised, id] };
}

/** A rectangle pulled over the map, on: false rubs it out. */
export type Stroke = { from: Cell; to: Cell; on: boolean };
export function strokeCells({ grid = defaultGrid }: Pick<View, 'grid'>, { from, to }: Stroke): Cell[] {
  const cells: Cell[] = [], left = Math.max(0, Math.min(from.x, to.x)), right = Math.min(grid.cols - 1, Math.max(from.x, to.x));
  for (let y = Math.max(0, Math.min(from.y, to.y)); y <= Math.min(grid.rows - 1, Math.max(from.y, to.y)); y++) {
    for (let x = left; x <= right; x++) cells.push({ x, y });
  }
  return cells;
}
export function zoneCommand(view: View, stroke: Stroke): Command | undefined {
  const cells = strokeCells(view, stroke), a = cells[0], b = cells.at(-1);
  return a && b && { type: 'zone', layer: 'entry', on: stroke.on, mapRevision: view.mapRevision ?? 0, shape: { kind: 'rect', points: [a, b], radius: 0 } };
}

/** What «Начать бой» would do with the scene the GM has opened. Nothing while it already has a fight or a gathering. */
export function startOf(view: View): { id: string; then: string; blocked?: string } | undefined {
  // The map of a finished fight goes on as it is while the group stands on it. Elsewhere such a copy gives way to a new one from its draft.
  const again = !!view.template && view.sceneStatus === 'done' && view.locationId === view.activeId;
  const id = again ? view.locationId : view.template ?? view.locationId;
  if (!id || view.initiative || view.initiativeCall) return;
  const then = id === view.activeId ? msg('Герои уже на карте') : msg('Герои выберут места'), mobs = view.tokens.filter(t => t.kind === 'mob');
  if (view.locations?.some(s => s.template === id && s.status === 'live')) return { id, then, blocked: msg('Бой этой сцены уже идёт') };
  if (!mobs.length) return { id, then, blocked: msg('Нет мобов') };
  return { id, then, ...(again && mobs.every(t => t.defeated) && { blocked: msg('Мобы повержены') }) };
}
