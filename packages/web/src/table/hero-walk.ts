import type { PromptAnswer, Question, RouteView } from '@garizs/dnd-ui/play';
import { actionsOf } from '../../../shared/src/table/actions.ts';
import { fearLimit } from '../../../shared/src/table/fear.ts';
import { span } from '../../../shared/src/table/footprint.ts';
import { planMove, type MovePlan, type RouteOptions } from '../../../shared/src/table/movement.ts';
import { coord, type Cell, type Command, type Token, type View } from '../../../shared/src/table/protocol.ts';
import { faceOf, spot, type Pictures } from './battle-model.ts';
import { msg } from './i18n.ts';
import { reliefWords, withRelief } from './ReliefInk.tsx';
import { ru } from './ru.ts';
import { uiLabels } from './ui-labels.ts';

/* How the hero of this phone walks, with a sheet or without. The server counts the way again. */

export const heroOf = (view: View): Token | undefined => view.tokens.find(t => t.id === view.self);

const blow = 'feature:base:opportunity-attack', stride = 'feature:base:dash';

const rulesOf = ({ ground, strictness, alternating, field, enters }: View): RouteOptions => ({ ground, strictness, alternating, field, enters, plainReach: true });
/** The hero's move as the player may know it. Without `at` only the reachable cells and the budget. */
export function planOf(view: View, at?: Cell, waypoints?: Cell[]): MovePlan {
  return planMove(view.tokens, heroOf(view)!, view.turn, at, false, view.grid, view.fog, { ...rulesOf(view), waypoints });
}

/** Whether it is the fear that closes the way, and nothing else. */
export const afraid = (view: View, actor: Token, at: Cell, { reason, strictness, alternating }: MovePlan): boolean =>
  reason === 'blocked' && strictness !== 'off' && fearLimit(actor, view.tokens, alternating)?.(actor, at) === false;

/** over: the feet that are missing where the GM only warns about them (Terrain.tsx, strictness). The player is asked first. */
export function routeTo(view: View, at: Cell): { plan: MovePlan; command?: Extract<Command, { type: 'move' }>; risk: boolean; over: number; reason?: string } {
  const me = heroOf(view)!, plan = planOf(view, at), { path, reason, remaining } = plan;
  const over = reason === 'range' && plan.mine && plan.strictness === 'warn' && path ? path.cost - remaining : 0;
  if (reason && !over || !path) {
    const fear = afraid(view, me, at, plan);
    const why = fear ? msg('Страх: ближе нельзя') : reason === 'range' ? msg`Не хватает ${path!.cost - remaining} фт`
      : reason === 'access' ? ru.otherTurn : reason && ru[reason];
    // Not enough feet or no way at all: an edge may be to blame, and the player learns which one.
    const told = why && (reason === 'range' || reason === 'blocked' && !fear) ? withRelief(why, reliefWords(view, me, at, path?.cells)) : why;
    return { plan, risk: false, over: 0, ...(told && { reason: told }) };
  }
  // Only the server knows how far an enemy reaches, so the cells it has named decide.
  const risk = plan.mine && !!view.riskyCells?.includes(coord(at));
  return { plan, risk, over, command: {
    type: 'move', id: me.id, from: { x: me.x, y: me.y }, at: { x: at.x, y: at.y }, turn: view.turn,
    revision: actionsOf(me).revision, initiativeRevision: view.initiative?.revision, preview: { path: path.cells, cost: path.cost, risk }, ...(over && { confirmRange: true }),
  } };
}

/** What waits on the way: whoever strikes, and the places that cannot be gone around. An enemy with a longer reach
 * is known to the server only, then somebody strikes (risk) and there is nobody to name. over: the feet that are missing, edge: what of the relief makes the way so long. */
export function chaseOf(view: View, ids: string[], images: Pictures, ac?: number, hazards: MovePlan['hazards'] = [], risk = !hazards.length, over = 0, edge?: string): Question {
  const hits = view.tokens.filter(t => ids.includes(t.id)).map(t => faceOf(t, images)), places = hazards.map(({ art, name, count }) => ({ art, name, count }));
  if (over) return { kind: 'choice', art: risk ? blow : places[0]?.art ?? stride,
    text: [msg`Не хватает ${over} фт`, ...(edge ? [edge] : []), ...(risk ? [msg('Ударят вслед')] : []), ...places.map(({ name, count }) => uiLabels.cellsOf(name, count))].join('. ') };
  if (risk && !hits.length) return { kind: 'choice', ...(places[0] && { art: places[0].art }),
    text: [msg('Ударят вслед'), ...places.map(({ name, count }) => uiLabels.cellsOf(name, count))].join('. ') };
  return { kind: 'path', hits, ...(ac !== undefined && { ac }), ...(places.length && { hazards: places }) };
}
/** The big button. Only a blow of somebody is about a reaction. */
export function goAnswer(question: Question): PromptAnswer {
  const place = question.kind === 'path' && !question.hits.length ? question.hazards?.[0] : undefined;
  if (question.kind === 'choice' && question.art === stride) return { key: 'go', label: msg('Идти'), art: stride };
  return { key: 'go', label: msg('Идти'), ...(place ? { art: place.art } : { art: blow, reaction: true }) };
}

/** Where the places strike: the picture of each lies in the middle of the figure on that step, the second one beside the first. */
export function hazardMarks(actor: Token, { hazards }: MovePlan): NonNullable<RouteView['hazards']> {
  const half = span(actor) / 2, before = new Map<string, number>();
  return hazards.flatMap(({ art, cells }) => cells.map(at => {
    const n = before.get(coord(at)) ?? 0;
    before.set(coord(at), n + 1);
    return { at: { x: at.x + half + n * .4, y: at.y + half }, art };
  }));
}
export function routeOf(view: View, me: Token, plan: MovePlan): RouteView {
  const { path, exits } = plan, half = span(me) / 2, middle = ({ x, y }: Cell) => ({ x: x + half, y: y + half });
  return { tone: 'danger', path: path?.cells.map(middle) ?? [], hazards: hazardMarks(me, plan), hits: exits.flatMap(({ id, from }) => {
    const enemy = view.tokens.find(t => t.id === id);
    return enemy ? [{ from: spot(enemy), at: middle(from) }] : [];
  }) };
}
