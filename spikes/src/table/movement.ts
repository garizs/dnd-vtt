import { cols, rows, coord, defaultReach, sameCell, type Token, type Cell, type ReachExit } from './protocol.ts';
import { movementBudget } from './actions.ts';

// PHB 2014 p. 192, Playing on a Grid. Each step including a diagonal costs one square.
export const feetPerCell = 5;
type Path = { cost: number; cells: Cell[] };
export type MovePlan = {
  paths: Map<string, Path>;
  exits: ReachExit[];
  budget: number;
  remaining: number;
  mine: boolean;
  free: boolean;
  path?: Path;
  reason?: 'occupied' | 'blocked' | 'range' | 'access';
};

// PHB 2014 pp. 192, 195 / SRD 5.1 p. 95. Measure reach in squares,
// independently of the movement cost of crawling or difficult terrain.
function inReach(enemy: Token, at: Cell) {
  const squares = Math.max(Math.abs(at.x - enemy.x), Math.abs(at.y - enemy.y));
  return squares * feetPerCell <= (enemy.reach ?? defaultReach);
}

// One prompt per opponent, in path order. Reaction availability is private
// and must never affect which routes trigger a warning.
export function reachExits(tokens: Token[], actor: Token, cells: Cell[]): ReachExit[] {
  if (actor.hidden || actor.defeated || actor.actions?.action === 'disengage') return [];
  const enemies = tokens.filter(t => t.kind !== actor.kind && !t.hidden && !t.defeated);
  const exits: ReachExit[] = [];
  const seen = new Set<string>();
  for (let i = 1; i < cells.length; i++) {
    const from = cells[i - 1]!, to = cells[i]!;
    for (const enemy of enemies) {
      if (seen.has(enemy.id) || !inReach(enemy, from) || inReach(enemy, to)) continue;
      exits.push({ id: enemy.id, from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y } });
      seen.add(enemy.id);
    }
  }
  return exits;
}

// Dijkstra on the rehearsal board. Prefer fewer diagonal steps when costs tie.
// The rehearsal treats heroes as one side and mobs as the other (single-cell tokens).
export function planMove(tokens: Token[], actor: Token, turn: string | null, dest?: Cell, includeOverrun = false): MovePlan {
  const crawling = turn && actor.actions?.prone;
  const occupied = new Map(tokens.filter(t => t.id !== actor.id && !!t.hidden === !!actor.hidden)
    .map(t => [coord(t), t.kind]));
  type Route = Path & { at: Cell; diagonals: number };
  const origin = { x: actor.x, y: actor.y };
  const start: Route = { cost: 0, at: origin, cells: [origin], diagonals: 0 };
  const best = new Map([[coord(actor), start]]);
  const queue = [start];
  const compare = (a: Route, b: Route) => a.cost - b.cost || a.diagonals - b.diagonals;
  while (queue.length) {
    queue.sort((a, b) => compare(b, a));
    const current = queue.pop()!;
    if (best.get(coord(current.at)) !== current) continue;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      const x = current.at.x + dx, y = current.at.y + dy;
      if ((!dx && !dy) || x < 0 || x >= cols || y < 0 || y >= rows) continue;
      const at = { x, y };
      const key = coord(at);
      const other = occupied.get(key);
      // PHB 2014 pp. 190–191, Moving Around Other Creatures and Difficult Terrain.
      if (turn && other && other !== actor.kind) continue;
      // PHB 2014 pp. 190–191. Crawling and difficult terrain each add one foot per foot.
      const cost = current.cost + feetPerCell * (1 + (turn && other ? 1 : 0) + (crawling ? 1 : 0));
      const diagonals = current.diagonals + (dx && dy ? 1 : 0);
      const prev = best.get(key);
      if (prev && (prev.cost < cost || (prev.cost === cost && prev.diagonals <= diagonals))) continue;
      const route = { at, cells: [...current.cells, at], cost, diagonals };
      best.set(key, route);
      queue.push(route);
    }
  }
  for (const key of occupied.keys()) best.delete(key);
  best.delete(coord(actor));
  const mine = turn === actor.id;
  const { speed, spent } = actor.movement!;
  const budget = mine ? movementBudget(actor) : speed;
  const remaining = Math.max(0, budget - (mine ? spent : 0));
  const plan: MovePlan = { paths: best, exits: [], budget, remaining, mine, free: !turn };
  if (!dest || sameCell(actor, dest)) return plan;
  plan.path = best.get(coord(dest));
  if (occupied.has(coord(dest))) plan.reason = 'occupied';
  else if (!plan.path) plan.reason = 'blocked';
  else if (turn && !mine) plan.reason = 'access';
  else if (mine) {
    if (plan.path.cost > remaining) plan.reason = 'range';
    if (!plan.reason || includeOverrun) plan.exits = reachExits(tokens, actor, plan.path.cells);
  }
  return plan;
}
