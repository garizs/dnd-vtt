import {
  coord, defaultGrid, defaultReach, sameCell, type Cell, type Grid, type ReachExit, type Token,
} from './protocol.ts';
import { priorityQueue } from './priority-queue.ts';
import { movementBudget } from './actions.ts';
import { canUseMode, effectiveSpeed, modeOf, movementRate, type MovementMode } from './movement-speed.ts';
import { fearLimit } from './fear.ts';
import { revealedCells } from './fog.ts';
import { blockedStep } from './barriers.ts';
import { compileRelief, spansRelief } from './relief.ts';
import { maxWaypoints, type Ground, type Strictness } from './terrain.ts';
import { distance, feetPerCell } from './distance.ts';
import { distanceToTargetAt } from './spell-distance.ts';
import { fits, fullyVisible, hostile, sizeOf, sizeRank, span, tinyCapacity } from './footprint.ts';

export { feetPerCell } from './distance.ts';
export type RouteOptions = {
  ground?: Ground;
  alternating?: boolean;
  waypoints?: Cell[];
  strictness?: Strictness;
  mode?: MovementMode;
  allowStep?: (from: Cell, to: Cell) => boolean;
};
type Path = {
  readonly at: Cell;
  readonly cost: number;
  readonly diagonals: number;
  readonly cells: Cell[];
  readonly previous?: Path;
};
export type MovePlan = {
  // Both maps are lazy. Use reachable for the budget overlay. Reading paths
  // completes the search across the entire board, including over-budget cells.
  readonly paths: Map<string, Path>;
  readonly reachable: Map<string, Path>;
  readonly isRevealed: (token: Token) => boolean;
  readonly alternating: boolean;
  readonly waypoints?: Cell[];
  readonly strictness: Strictness;
  exits: ReachExit[];
  budget: number;
  remaining: number;
  mine: boolean;
  free: boolean;
  path?: Path;
  reason?: 'occupied' | 'blocked' | 'range' | 'access';
};

// PHB 2014 pp. 191–192, 195 / DMG 2014 pp. 251–252. The nearest occupied
// squares minimize both axis gaps, including with alternating diagonals.
function inReach(enemy: Token, actor: Token, at: Cell, alternating: boolean) {
  return distanceToTargetAt(actor, at, enemy, alternating) <= (enemy.reach ?? defaultReach);
}

// Reaction availability is private and must never affect route warnings.
function opponents(tokens: Token[], actor: Token) {
  if (actor.hidden || actor.defeated || actor.actions?.action === 'disengage') return [];
  return tokens.filter(t => hostile(actor, t) && !t.hidden && !t.defeated);
}

function leavesReach(enemy: Token, actor: Token, from: Cell, to: Cell, alternating: boolean) {
  return inReach(enemy, actor, from, alternating) && !inReach(enemy, actor, to, alternating);
}

// PHB 2014 pp. 190, 192, 195 / SRD 5.1 p. 95. Mark the first exit for
// each opponent. The GM adjudicates visibility and whether to spend a reaction.
export function reachExits(tokens: Token[], actor: Token, cells: Cell[], alternating = false): ReachExit[] {
  const enemies = opponents(tokens, actor);
  if (!enemies.length) return [];
  const exits: ReachExit[] = [];
  const seen = new Set<string>();
  for (let i = 1; i < cells.length; i++) {
    const from = cells[i - 1]!, to = cells[i]!;
    for (const enemy of enemies) {
      if (seen.has(enemy.id) || !leavesReach(enemy, actor, from, to, alternating)) continue;
      exits.push({ id: enemy.id, from: { x: from.x, y: from.y }, to: { x: to.x, y: to.y } });
      seen.add(enemy.id);
    }
  }
  return exits;
}

// The phone needs only the endpoints. Shared prefixes (including steps
// through allies) need one check, without tracing every path into an array.
export function riskyDestinations(tokens: Token[], actor: Token, plan: MovePlan): string[] {
  if (!plan.mine || plan.strictness === 'off') return [];
  const enemies = opponents(tokens.filter(plan.isRevealed), actor);
  if (!enemies.length) return [];
  const risk = new Map<Path, boolean>();
  function risky(path: Path): boolean {
    const previous = path.previous;
    if (!previous) return false;
    const known = risk.get(path);
    if (known !== undefined) return known;
    const result = risky(previous) || enemies.some(t => leavesReach(t, actor, previous.at, path.at, plan.alternating));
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
  readonly steps: number;
  readonly order: number;
  readonly #previous?: Route;

  constructor(at: Cell, cost: number, diagonals: number, order: number, previous?: Route) {
    this.at = at;
    this.cost = cost;
    this.diagonals = diagonals;
    this.steps = previous ? previous.steps + 1 : 0;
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

type Board = Pick<Grid, 'cols' | 'rows'>;

// PHB 2014 pp. 191–192. A footprint cannot straddle a wall, including
// when an internal diagonal touches the tip of a closed passage.
export function spansWall(token: Token, at: Cell, grid: Board, ground?: Ground) {
  const side = span(token);
  if (ground?.relief && spansRelief(ground.relief, at, side)) return true;
  if (side === 1 || !ground?.blocked) return false;
  const { blocked } = ground;
  const right = at.x + side - 1, bottom = at.y + side - 1;
  for (let y = at.y; y <= bottom; y++) for (let x = at.x; x <= right; x++) {
    if (blocked[y * grid.cols + x] === '0') continue;
    const from = { x, y };
    if (x < right && blockedStep(blocked, grid, from, { x: x + 1, y })) return true;
    if (y === bottom) continue;
    if (blockedStep(blocked, grid, from, { x, y: y + 1 })) return true;
    if (x < right && blockedStep(blocked, grid, from, { x: x + 1, y: y + 1 })) return true;
    if (x > at.x && blockedStep(blocked, grid, from, { x: x - 1, y: y + 1 })) return true;
  }
  return false;
}

// Every possible top-left position of the mover that touches a given square
// or creature. The search then needs one lookup per step, even for 8 × 8.
function coveringAnchors(
  grid: Board, side: number, x: number, y: number, width: number, visit: (key: number) => void,
) {
  const left = Math.max(0, x - side + 1), right = Math.min(grid.cols - side + 1, x + width);
  const top = Math.max(0, y - side + 1), bottom = Math.min(grid.rows - side + 1, y + width);
  for (let j = top; j < bottom; j++) for (let i = left; i < right; i++) visit(j * grid.cols + i);
}

// Translating the figure moves every square by the same vector. OR the
// existing direction bits across the footprint, retaining reverse symmetry.
function sweptSteps(grid: Board, side: number, blocked?: string) {
  if (side === 1 || !blocked) return blocked;
  const size = grid.cols * grid.rows;
  if (blocked.length !== size || /[^a-f\d]/i.test(blocked)) return 'f'.repeat(size);
  const steps = new Uint8Array(size);
  for (let i = 0; i < size; i++) {
    if (blocked[i] === '0') continue;
    const bits = Number.parseInt(blocked[i]!, 16);
    coveringAnchors(grid, side, i % grid.cols, Math.floor(i / grid.cols), 1, k => { steps[k]! |= bits; });
  }
  return Array.from(steps, n => n.toString(16)).join('');
}

export function planMove(
  tokens: Token[], actor: Token, turn: string | null, dest?: Cell, includeOverrun = false,
  grid: Pick<Grid, 'cols' | 'rows'> = defaultGrid, fog?: string, options: RouteOptions = {},
): MovePlan {
  const { cols, rows } = grid;
  const side = span(actor);
  const { alternating = false, strictness = 'block', mode = modeOf(actor) } = options;
  const waypoints = options.waypoints?.map(({ x, y }) => ({ x, y })) ?? [];
  const mine = turn === actor.id;
  const checked = strictness !== 'off';
  // A GM may disable movement accounting. The playable area and marked
  // terrain transitions still define which cells the automatic path can use.
  const relief = options.ground?.relief;
  const ground = checked ? options.ground : undefined;
  const blocked = sweptSteps(grid, side, ground?.blocked);
  const walls = { blocked: ground?.blocked };
  const transition = compileRelief(relief, grid, side);
  const difficult = ground?.difficult ? revealedCells(ground.difficult, grid) : undefined;
  // PHB 2014 pp. 182, 190–191. The selected speed is fixed for this leg.
  // Switching speeds starts another leg with the same spent amount and parity.
  const rate = turn ? movementRate(actor, mode) : 1;
  const prior = mine && actor.movement?.odd ? 1 : 0;
  const parity = (diagonals: number) => (prior + diagonals) % 2;
  const index = ({ x, y }: Cell) => y * cols + x;
  const revealed = revealedCells(fog, grid);
  const isRevealed = (t: Token) => fullyVisible(t, grid, revealed);
  // Geometry, occupancy errors and reactions must all use the same player projection.
  const visible = tokens.filter(isRevealed);
  const allowStep = checked ? options.allowStep ?? fearLimit(actor, visible, alternating) : undefined;
  const occupied = new Map<number, { forbidden: boolean; full: boolean; count: number }>();
  for (const other of visible) {
    if (other.id === actor.id || !!other.hidden !== !!actor.hidden) continue;
    // PHB 2014 pp. 191–192. Hostiles must differ by at least two size categories.
    // The table's shared Tiny spaces are an exception to stopping, spec §6.
    const forbidden = hostile(actor, other) && Math.abs(sizeRank(actor) - sizeRank(other)) < 2;
    const share = sizeOf(actor) === 'tiny' && sizeOf(other) === 'tiny';
    coveringAnchors(grid, side, other.x, other.y, span(other), key => {
      const slot = occupied.get(key) ?? { forbidden: false, full: false, count: 0 };
      slot.count++;
      slot.forbidden ||= forbidden;
      slot.full ||= !share || slot.count >= tinyCapacity;
      occupied.set(key, slot);
    });
  }
  // Inspect each anchor at most once. One difficult square is enough, no
  // matter how many cells of the footprint overlap the brush (PHB 2014 pp. 190–191, spec §6).
  const clear = 1, rough = 2, barrier = 3;
  const cache = side > 1 && (revealed || difficult || blocked) ? new Uint8Array(cols * rows) : undefined;
  function terrain(x: number, y: number, key: number) {
    if (transition?.blocked(key)) return barrier;
    if (side === 1) return revealed && !revealed.has(key) ? barrier : difficult?.has(key) ? rough : clear;
    if (!cache) return clear;
    if (cache[key]) return cache[key];
    if (blocked && blocked[key] !== '0' && spansWall(actor, { x, y }, grid, walls)) return cache[key] = barrier;
    let result = clear;
    for (let j = y; j < y + side; j++) for (let i = x; i < x + side; i++) {
      const k = j * cols + i;
      if (revealed && !revealed.has(k)) return cache[key] = barrier;
      if (difficult?.has(k)) result = rough;
    }
    return cache[key] = result;
  }
  const canEnter = (at: Cell) => fits(actor, grid, at) && terrain(at.x, at.y, index(at)) !== barrier;
  // Preserve the old tie-break (fewest diagonals, last queued first). Under
  // 5–10–5 prefer a single 10 ft diagonal to two 5 ft steps at the same cost.
  function rank(cost: number, steps: number, diagonals: number, other: Route) {
    return cost - other.cost || (alternating ? steps - other.steps : 0) || diagonals - other.diagonals;
  }
  const compare = (a: Route, b: Route) => rank(a.cost, a.steps, a.diagonals, b) || b.order - a.order;
  // Between mandatory points, use A* with the empty-board cost as a lower
  // bound. Include parity so the bound drops by at most the price of a step.
  // Beyond the last point keep Dijkstra's order for the resumable overlay.
  function frontier(point?: Cell) {
    if (!point) return priorityQueue(compare);
    const { x, y } = point;
    function estimate(route: Route) {
      const dx = Math.abs(x - route.at.x), dy = Math.abs(y - route.at.y);
      const extra = alternating ? Math.floor((Math.min(dx, dy) + parity(route.diagonals)) / 2) : 0;
      return route.cost + (Math.max(dx, dy) + extra) * feetPerCell * rate;
    }
    return priorityQueue((a: Route, b: Route) => estimate(a) - estimate(b) || compare(a, b));
  }
  const size = cols * rows;
  const state = (key: number, diagonals: number) => alternating && diagonals % 2 ? key + size : key;
  const best = new Map<number, Route>();
  let queue = frontier(waypoints[0]);
  let order = 0;
  function enqueue(route: Route) {
    best.set(state(index(route.at), route.diagonals), route);
    queue.push(route);
  }
  function cheapest(key: number) {
    const even = best.get(key), odd = alternating ? best.get(key + size) : undefined;
    return odd && (!even || compare(odd, even) < 0) ? odd : even;
  }
  const valid = canUseMode(actor, mode) && isRevealed(actor) && waypoints.length <= maxWaypoints && waypoints.every(canEnter);
  if (valid) enqueue(new Route({ x: actor.x, y: actor.y }, 0, 0, order++));

  // Resume Dijkstra only as far as needed for one destination, the movement
  // budget, or the full board. Expand the destination before pausing so a
  // subsequent request can continue through that square.
  function search(limit: number, target?: Cell, arrivals = 1) {
    for (;;) {
      const current = queue.peek();
      if (!current || current.cost >= limit) return;
      queue.pop();
      if (best.get(state(index(current.at), current.diagonals)) !== current) continue;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const x = current.at.x + dx, y = current.at.y + dy;
        if ((!dx && !dy) || x < 0 || x + side > cols || y < 0 || y + side > rows) continue;
        const key = y * cols + x;
        const surface = terrain(x, y, key);
        if (surface === barrier) continue;
        const other = occupied.get(key);
        if (checked && turn && other?.forbidden) continue;
        if (blocked !== undefined && blockedStep(blocked, grid, current.at, { x, y })) continue;
        const edge = transition?.step(current.at, { x, y });
        if (edge === 'blocked') continue;
        // PHB 2014 p. 290. A restriction such as fear applies to every
        // step, including detours between mandatory waypoints.
        if (allowStep && !allowStep(current.at, { x, y })) continue;
        // DMG 2014 pp. 251–252. Count every second diagonal across the whole turn.
        const diagonal = dx && dy ? 1 : 0;
        const diagonals = current.diagonals + diagonal;
        const doubled = alternating && diagonal && parity(current.diagonals);
        // PHB 2014 pp. 190–192. Other creatures and rough ground both count
        // as difficult terrain only once. Crawling adds a separate foot per foot.
        const slow = (checked && turn && other) || surface === rough || edge === 'difficult';
        const cost = current.cost + feetPerCell * (doubled ? 2 : 1) * (rate + (slow ? 1 : 0));
        const prev = best.get(state(key, diagonals));
        if (prev && rank(cost, current.steps + 1, diagonals, prev) >= 0) continue;
        enqueue(new Route({ x, y }, cost, diagonals, order++, current));
      }
      if (target && sameCell(current.at, target) && --arrivals === 0) return;
    }
  }

  // Restart at each mandatory point with the cheapest prefix of each parity.
  // A costlier arrival may make the next diagonal cheaper on difficult ground.
  // Retain just the prefix links, not one board-sized map per waypoint.
  let next = 0;
  function expand(limit: number, target?: Cell) {
    while (queue.peek() && next < waypoints.length) {
      const point = waypoints[next++]!;
      search(Infinity, point, alternating ? 2 : 1);
      const key = index(point);
      const even = best.get(key), odd = best.get(key + size);
      best.clear();
      queue = frontier(waypoints[next]);
      if (even) enqueue(even);
      if (odd) enqueue(odd);
    }
    search(limit, target);
  }

  function pathsWithin(limit: number) {
    const paths = new Map<string, Path>();
    // Don't search distant waypoints for a budget overlay that must be empty.
    if (next < waypoints.length && limit < distance([actor, ...waypoints], alternating) * rate) return paths;
    expand(limit);
    for (const route of best.values()) {
      if (route.cost <= 0 || route.cost > limit) continue;
      const key = index(route.at);
      if (!occupied.get(key)?.full && route === cheapest(key)) paths.set(coord(route.at), route);
    }
    return paths;
  }

  const { spent } = actor.movement!;
  const budget = mine ? movementBudget(actor, mode) : effectiveSpeed(actor, mode);
  const remaining = Math.max(0, budget - (mine ? spent : 0));
  let all: Map<string, Path> | undefined;
  let reachable: Map<string, Path> | undefined;
  const plan: MovePlan = {
    get paths() { return all ??= pathsWithin(Infinity); },
    get reachable() { return reachable ??= checked ? pathsWithin(remaining) : this.paths; },
    isRevealed, alternating, waypoints, strictness,
    exits: [], budget, remaining, mine, free: !turn,
  };
  if (!dest) return plan;
  if (!valid || !canEnter(dest)) plan.reason = 'blocked';
  else if (sameCell(actor, dest) && waypoints.every(at => sameCell(actor, at))) return plan;
  else if (occupied.get(index(dest))?.full) plan.reason = 'occupied';
  else {
    expand(Infinity, dest);
    plan.path = cheapest(index(dest));
    if (!plan.path) plan.reason = 'blocked';
    else if (turn && !mine) plan.reason = 'access';
    else if (mine && checked) {
      if (plan.path.cost > remaining) plan.reason = 'range';
      if (!plan.reason || includeOverrun || strictness === 'warn') {
        plan.exits = reachExits(visible, actor, plan.path.cells, alternating);
      }
    }
  }
  return plan;
}
