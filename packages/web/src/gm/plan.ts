import type { RouteView, Spot } from '@garizs/dnd-ui/play';
import { footprint, span } from '@vtt/shared/table/footprint.ts';
import { planMove, riskyDestinations, type MovePlan } from '@vtt/shared/table/movement.ts';
import { defaultGrid, sameCell, type Cell, type Command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import { onField, spot } from '../table/battle-model.ts';
import { afraid, hazardMarks } from '../table/hero-walk.ts';
import { msg } from '../table/i18n.ts';
import { reliefWords, withRelief } from '../table/ReliefInk.tsx';
import { uiLabels } from '../table/ui-labels.ts';

/* Where a figure can be led with the mouse. The routes are the ones the server will count again. */

const planned = (view: View, actor: Token, at?: Cell) => planMove(onField(view), actor, view.turn, at, true, view.grid, undefined, view);

/** risky: somebody strikes on the way. danger: no way there but through a place that strikes. */
export type Steps = { plan: MovePlan; safe: Cell[]; risky: Cell[]; danger: Cell[] };
/** Every cell the figure can cover at the end of its way. A large one covers several, and a cell is as bad as the best way that ends there. */
export function stepsOf(view: View, actor: Token): Steps {
  const plan = planned(view, actor), marks = new Map<string, { cell: Cell; harm: number }>(), dangerous = plan.dangerous();
  const risky = new Set(view.opportunities === false ? [] : riskyDestinations(onField(view), actor, plan));
  for (const [key, { at }] of plan.reachable) {
    if (sameCell(at, actor)) continue;
    const harm = dangerous.has(key) ? 2 : risky.has(key) ? 1 : 0;
    for (const cell of footprint(actor, at)) {
      const name = cell.x + ',' + cell.y;
      marks.set(name, { cell, harm: Math.min(harm, marks.get(name)?.harm ?? harm) });
    }
  }
  const all = [...marks.values()], cells = (harm: number) => all.filter(m => m.harm === harm).map(m => m.cell);
  return { plan, safe: cells(0), risky: cells(1), danger: cells(2) };
}

const within = (n: number, max: number) => Math.max(0, Math.min(max, n));
/** The upper left cell for a figure led to this point of the map: its middle stands as near to the pointer as
 * possible, and among the places that cover the cell under it one where the figure can stop wins. */
export function anchorAt({ grid = defaultGrid }: Pick<View, 'grid'>, actor: Token, p: Spot, free: (at: Cell) => boolean = () => true): Cell {
  const n = span(actor), cell = { x: Math.floor(p.x), y: Math.floor(p.y) }, places: Cell[] = [];
  for (let y = cell.y - n + 1; y <= cell.y; y++) for (let x = cell.x - n + 1; x <= cell.x; x++) {
    if (x >= 0 && y >= 0 && x + n <= grid.cols && y + n <= grid.rows) places.push({ x, y });
  }
  const far = (at: Cell) => Math.hypot(at.x + n / 2 - p.x, at.y + n / 2 - p.y);
  places.sort((a, b) => far(a) - far(b));
  return places.find(free) ?? places[0] ?? cell;
}
/** The same for a figure pulled by any of its points. */
export const draggedTo = ({ grid = defaultGrid }: Pick<View, 'grid'>, token: Token, from: Spot, to: Spot): Cell => ({
  x: within(Math.round(token.x + to.x - from.x), grid.cols - span(token)), y: within(Math.round(token.y + to.y - from.y), grid.rows - span(token)),
});

export const routeTo = (view: View, actor: Token, at: Cell): MovePlan => planned(view, actor, at);
/** Whether somebody may strike on the way. The server compares it with its own answer. */
export const riskOf = (view: View, plan: MovePlan) => view.opportunities !== false && plan.exits.length > 0;

export function routeView(view: View, actor: Token, plan: MovePlan): RouteView | undefined {
  if (!plan.path || plan.path.cells.length < 2) return;
  const half = span(actor) / 2, middle = ({ x, y }: Cell): Spot => ({ x: x + half, y: y + half }), risk = riskOf(view, plan);
  return {
    path: plan.path.cells.map(middle), tone: risk || plan.hazards.length ? 'danger' : 'safe',
    ...(plan.hazards.length && { hazards: hazardMarks(actor, plan) }),
    ...(risk && { hits: plan.exits.flatMap(({ id, from }) => {
      const enemy = view.tokens.find(t => t.id === id);
      return enemy ? [{ from: spot(enemy), at: middle(from) }] : [];
    }) }),
  };
}

/** What waits on this way, for the end of the line: «Лава × 2, ударят: Лев». */
export function wayText(view: View, plan: MovePlan): string | undefined {
  const chasers = riskOf(view, plan) ? plan.exits.flatMap(({ id }) => view.tokens.find(t => t.id === id)?.name ?? []) : [];
  const parts = [...plan.hazards.map(({ name, count }) => uiLabels.cellsOf(name, count)), ...(chasers.length ? [msg`ударят: ${chasers.join(', ')}`] : [])];
  if (!parts.length) return;
  const text = parts.join(', ');
  return text[0]!.toUpperCase() + text.slice(1);
}

const step = (view: View, { id, x, y, actions }: Token, at: Cell) => ({
  type: 'move', id, from: { x, y }, at, turn: view.turn, revision: actions?.revision ?? 0, initiativeRevision: view.initiative?.revision,
} as const);

/** An ordinary walk with its price and its risks. A string says why it is impossible. */
export function walkCommand(view: View, actor: Token, plan: MovePlan, at: Cell): Command | string {
  const { path, reason, remaining } = plan, edge = (refusal: string) => afraid(view, actor, at, plan) ? refusal : withRelief(refusal, reliefWords(view, actor, at, path?.cells));
  switch (reason) {
    case 'occupied': return msg('Место занято');
    case 'blocked': return edge(msg('Туда нет пути'));
    case 'access': return msg('Сейчас ходит другой');
    case 'range': return edge(msg`Нужно ${path!.cost}, есть ${remaining} фт`);
  }
  if (!path) return edge(msg('Туда нет пути'));
  return { ...step(view, actor, at), preview: { path: path.cells, cost: path.cost, risk: riskOf(view, plan) } };
}

/** The GM puts a figure anywhere: no price and no strikes, PHB 2014 p. 195. */
export const relocateCommand = (view: View, token: Token, at: Cell): Command => ({ ...step(view, token, at), relocate: true });
