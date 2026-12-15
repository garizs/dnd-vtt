import { cols, rows, coord, sameCell, type Token, type Cell } from './protocol.ts';

// PHB 2014 p. 192, Playing on a Grid. Each step including a diagonal costs one square.
export const feetPerCell = 5;
type Path = { cost: number; cells: Cell[] };
export type MovePlan = {
  paths: Map<string, Path>;
  remaining: number;
  mine: boolean;
  free: boolean;
  path?: Path;
  reason?: 'occupied' | 'blocked' | 'range' | 'access';
};

// Dijkstra on the rehearsal board. Prefer fewer diagonal steps when costs tie.
// The rehearsal treats heroes as one side and mobs as the other (single-cell tokens).
export function planMove(tokens: Token[], actor: Token, turn: string | null, dest?: Cell): MovePlan {
  const occupied = new Map(tokens.filter(t => t.id !== actor.id && !!t.hidden === !!actor.hidden)
    .map(t => [coord(t), t.kind]));
  type Route = Path & { at: Cell; diagonals: number };
  const start: Route = { cost: 0, at: actor, cells: [actor], diagonals: 0 };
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
      const cost = current.cost + feetPerCell * (turn && other ? 2 : 1);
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
  const remaining = Math.max(0, speed - (mine ? spent : 0));
  const plan: MovePlan = { paths: best, remaining, mine, free: !turn };
  if (!dest || sameCell(actor, dest)) return plan;
  plan.path = best.get(coord(dest));
  if (occupied.has(coord(dest))) plan.reason = 'occupied';
  else if (!plan.path) plan.reason = 'blocked';
  else if (turn && !mine) plan.reason = 'access';
  else if (mine && plan.path.cost > remaining) plan.reason = 'range';
  return plan;
}
