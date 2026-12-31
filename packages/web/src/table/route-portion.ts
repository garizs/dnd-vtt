import { planMove, type MovePlan } from '@vtt/shared/table/movement.ts';
import { sameCell, type Cell, type Token, type View } from '@vtt/shared/table/protocol.ts';

export type Portion = { at: Cell; cells: Cell[]; cost: number; waypoints: Cell[]; hazards: MovePlan['hazards'] };
const computed = new WeakMap<MovePlan, Portion | undefined>();

/** The price belongs to a node in the route, not to a number of squares.
 * A prefix can end on an ally, or have a different canonical route when
 * truncated before a waypoint (especially with alternating diagonals).
 * Only offer an endpoint if the normal server planner replays that prefix. */
export function routePortion(plan: MovePlan, view: View, actor: Token): Portion | undefined {
  if (!plan.mine || plan.reason !== 'range' || !plan.remaining || !plan.path
      || view.self !== actor.id || view.turn !== actor.id || !view.initiative || view.pendingMove) return;
  if (computed.has(plan)) return computed.get(plan);
  const waypoints = plan.waypoints ?? [];
  for (let part = plan.path.previous; part?.previous; part = part.previous) {
    if (part.cost > plan.remaining || sameCell(part.at, actor)) continue;
    const cells = part.cells;
    let count = 0;
    for (const cell of cells) {
      if (count >= waypoints.length) break;
      while (count < waypoints.length && sameCell(cell, waypoints[count]!)) count++;
    }
    const used = waypoints.slice(0, count);
    const replay = planMove(view.tokens, actor, view.turn, part.at, false, view.grid, view.fog, {
      ground: view.ground, strictness: view.strictness, alternating: view.alternating, field: view.field, enters: view.enters, waypoints: used,
    });
    if (replay.reason || replay.path?.cost !== part.cost) continue;
    const path = replay.path.cells;
    if (path.length !== cells.length || !path.every((p, i) => sameCell(p, cells[i]!))) continue;
    const result = { at: part.at, cost: part.cost, cells, waypoints: used, hazards: replay.hazards };
    computed.set(plan, result);
    return result;
  }
  computed.set(plan, undefined);
}
