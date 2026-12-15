import {
  coord, defaultGrid, defaultReach, inBounds, sameCell, type Cell, type Grid, type ReachExit, type Token,
} from './protocol.ts';
import { priorityQueue } from './priority-queue.ts';
import { movementBudget } from './actions.ts';
import { revealedCells } from './fog.ts';

// PHB 2014 p. 192, Playing on a Grid. Each step including a diagonal costs one square.
export const feetPerCell = 5;
type Path = { readonly at: Cell; readonly cost: number; readonly cells: Cell[]; readonly previous?: Path };
export type MovePlan = {
  // Both maps are lazy. Use reachable for the budget overlay. Reading paths
  // completes the search across the entire board, including over-budget cells.
  readonly paths: Map<string, Path>;
  readonly reachable: Map<string, Path>;
  readonly isRevealed: (at: Cell) => boolean;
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

// Reaction availability is private and must never affect route warnings.
function opponents(tokens: Token[], actor: Token) {
  if (actor.hidden || actor.defeated || actor.actions?.action === 'disengage') return [];
  return tokens.filter(t => t.kind !== actor.kind && !t.hidden && !t.defeated);
}

function leavesReach(enemy: Token, from: Cell, to: Cell) {
  return inReach(enemy, from) && !inReach(enemy, to);
}

// One prompt per opponent, in path order.
export function reachExits(tokens: Token[], actor: Token, cells: Cell[]): ReachExit[] {
  const enemies = opponents(tokens, actor);
  if (!enemies.length) return [];
  const exits: ReachExit[] = [];
  const seen = new Set<string>();
  for (let i = 1; i < cells.length; i++) {
    const from = cells[i - 1]!, to = cells[i]!;
    for (const enemy of enemies) {
      if (seen.has(enemy.id) || !leavesReach(enemy, from, to)) continue;
      exits.push({ id: enemy.id, from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y } });
      seen.add(enemy.id);
    }
  }
  return exits;
}

// The phone needs only the endpoints. Shared prefixes (including steps
// through allies) need one check, without tracing every path into an array.
export function riskyDestinations(tokens: Token[], actor: Token, plan: MovePlan): string[] {
  if (!plan.mine) return [];
  const enemies = opponents(tokens.filter(plan.isRevealed), actor);
  if (!enemies.length) return [];
  const risk = new Map<Path, boolean>();
  function risky(path: Path): boolean {
    const previous = path.previous;
    if (!previous) return false;
    const known = risk.get(path);
    if (known !== undefined) return known;
    const result = risky(previous) || enemies.some(t => leavesReach(t, previous.at, path.at));
    risk.set(path, result);
    return result;
  }
  const keys: string[] = [];
  for (const [key, path] of plan.reachable) if (risky(path)) keys.push(key);
  return keys;
}

// A single link per step. The board only needs endpoints and costs, so tracing
// the chain is reserved for previews and checks of a particular route.
class Route implements Path {
  readonly at: Cell;
  readonly cost: number;
  readonly diagonals: number;
  readonly order: number;
  readonly #previous?: Route;

  constructor(at: Cell, cost: number, diagonals: number, order: number, previous?: Route) {
    this.at = at;
    this.cost = cost;
    this.diagonals = diagonals;
    this.order = order;
    this.#previous = previous;
  }

  get previous() { return this.#previous; }

  get cells() {
    const cells: Cell[] = [];
    for (let step: Route | undefined = this; step; step = step.#previous) cells.push(step.at);
    return cells.reverse();
  }
}

// Preserve the old stable descending sort followed by pop(): among equally
// cheap paths with as few diagonals, expand the most recently queued first.
function compare(a: Route, b: Route) {
  return a.cost - b.cost || a.diagonals - b.diagonals || b.order - a.order;
}

export function planMove(
  tokens: Token[], actor: Token, turn: string | null, dest?: Cell, includeOverrun = false,
  grid: Pick<Grid, 'cols' | 'rows'> = defaultGrid, fog?: string,
): MovePlan {
  const { cols, rows } = grid;
  const { kind } = actor;
  const crawling = turn && actor.actions?.prone;
  const index = ({ x, y }: Cell) => y * cols + x;
  const revealed = revealedCells(fog, grid);
  const isRevealed = (at: Cell) => inBounds(at, grid) && (!revealed || revealed.has(index(at)));
  // Geometry, occupancy errors and reactions must all use the same player projection.
  const visible = tokens.filter(isRevealed);
  const occupied = new Map(visible.filter(t => t.id !== actor.id && !!t.hidden === !!actor.hidden)
    .map(t => [index(t), t.kind]));
  const best = new Map<number, Route>();
  const queue = priorityQueue(compare);
  let order = 0;
  if (isRevealed(actor)) {
    const start = new Route({ x: actor.x, y: actor.y }, 0, 0, order++);
    best.set(index(actor), start);
    queue.push(start);
  }

  // Resume Dijkstra only as far as needed for one destination, the movement
  // budget, or the full board. Expand the destination before pausing so a
  // subsequent request can continue through that square.
  function expand(limit: number, target?: Cell) {
    for (;;) {
      const current = queue.peek();
      if (!current || current.cost >= limit) return;
      queue.pop();
      if (best.get(index(current.at)) !== current) continue;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = current.at.x + dx, y = current.at.y + dy;
        if ((!dx && !dy) || x < 0 || x >= cols || y < 0 || y >= rows) continue;
        const key = y * cols + x;
        if (revealed && !revealed.has(key)) continue;
        const other = occupied.get(key);
        // PHB 2014 pp. 190–191. Heroes and mobs are the two sides on the rehearsal board.
        if (turn && other && other !== kind) continue;
        // PHB 2014 pp. 190–191. Crawling and difficult terrain each add one foot per foot.
        const cost = current.cost + feetPerCell * (1 + (turn && other ? 1 : 0) + (crawling ? 1 : 0));
        const diagonals = current.diagonals + (dx && dy ? 1 : 0);
        const prev = best.get(key);
        if (prev && (prev.cost < cost || (prev.cost === cost && prev.diagonals <= diagonals))) continue;
        const route = new Route({ x, y }, cost, diagonals, order++, current);
        best.set(key, route);
        queue.push(route);
      }
      if (target && sameCell(current.at, target)) return;
    }
  }

  function pathsWithin(limit: number) {
    expand(limit);
    const paths = new Map<string, Path>();
    for (const [key, route] of best) {
      if (route.cost > 0 && route.cost <= limit && !occupied.has(key)) paths.set(coord(route.at), route);
    }
    return paths;
  }

  const mine = turn === actor.id;
  const { speed, spent } = actor.movement!;
  const budget = mine ? movementBudget(actor) : speed;
  const remaining = Math.max(0, budget - (mine ? spent : 0));
  let all: Map<string, Path> | undefined;
  let reachable: Map<string, Path> | undefined;
  const plan: MovePlan = {
    get paths() { return all ??= pathsWithin(Infinity); },
    get reachable() { return reachable ??= pathsWithin(remaining); },
    isRevealed, exits: [], budget, remaining, mine, free: !turn,
  };
  if (!dest) return plan;
  if (!isRevealed(actor) || !isRevealed(dest)) plan.reason = 'blocked';
  else if (sameCell(actor, dest)) return plan;
  else if (occupied.has(index(dest))) plan.reason = 'occupied';
  else {
    expand(Infinity, dest);
    plan.path = best.get(index(dest));
    if (!plan.path) plan.reason = 'blocked';
    else if (turn && !mine) plan.reason = 'access';
    else if (mine) {
      if (plan.path.cost > remaining) plan.reason = 'range';
      if (!plan.reason || includeOverrun) plan.exits = reachExits(visible, actor, plan.path.cells);
    }
  }
  return plan;
}
