import type { Space } from '@garizs/dnd-core/geometry/grid';
import { planPaths, slips, spansWall as spans, type Occupant, type Path, type PathInput, type PathPlan } from '@garizs/dnd-core/geometry/path';
import { border, samePlane } from '@garizs/dnd-core/data/borderStep';
import { unhindered } from '@garizs/dnd-core/influence';
import { exits, type Guard } from '@garizs/dnd-core/movement';
import { coord, defaultGrid, defaultReach, sameCell, type Cell, type Grid, type ReachExit, type Token } from './protocol.ts';
import { disengaged, mayAttack, movementBudget } from './actions.ts';
import { openStates } from './effects.ts';
import { canUseMode, conditionsOf, effectiveSpeed, fallen, flies, incapacitated, modeOf, movementRate, walksThrough, type MovementMode } from './movement-speed.ts';
import { fearLimit } from './fear.ts';
import { feetPerCell } from './distance.ts';
import { groundOf, type PlaceView } from './field.ts';
import { revealedCells } from './fog.ts';
import { maxWaypoints, type Ground, type Strictness } from './terrain.ts';
import { footprint, fullyVisible, hostile, sideOf, sizeOf, spaceOf, swarm } from './footprint.ts';

export { feetPerCell };
export type RouteOptions = {
  ground?: Ground;
  alternating?: boolean;
  waypoints?: Cell[];
  strictness?: Strictness;
  /** Places as this planner knows them: the ones of its own screen. */
  field?: PlaceView[];
  mode?: MovementMode;
  /** The player does not know how far the enemies reach, so the way is chosen as if everybody reached 5 feet. exits stay exact. */
  plainReach?: boolean;
  /** Who has Flyby, see View. */
  flyby?: string[];
  enters?: Record<string, { stop?: string[]; pass?: string[] }>;
  allowStep?: (from: Cell, to: Cell) => boolean;
  /** A way out of the own turn: so far. free: nobody strikes after it. */
  legend?: { feet: number; free?: true; flight?: true };
};
/** The effect that lets a figure walk with its reaction in the turn of somebody else: «Мантия вдохновения», XGE RU, с. 11. */
export const strideOf = (actor: Token, turn: string | null) => turn === null || turn === actor.id || actor.actions?.reaction || actor.defeated || incapacitated(conditionsOf(actor)) ? undefined
  : actor.effects?.find(e => e.mods.some(mod => 'strides' in mod));
export type MovePlan = {
  protectedSites?: PlaceView[];
  // Both maps are lazy. Use reachable for the budget overlay. Reading paths
  // completes the search across the entire board, including over-budget cells.
  readonly paths: Map<string, Path>;
  readonly reachable: Map<string, Path>;
  readonly isRevealed: (token: Token) => boolean;
  readonly alternating: boolean;
  readonly waypoints?: Cell[];
  readonly strictness: Strictness;
  /** It flies and has Flyby: nobody strikes after it. SRD 5.1 pp. 372, 377, 385. */
  readonly flyby: boolean;
  /** What strikes on the chosen way, one row for the places of one name. cells: where the figure stands then. */
  hazards: { uid: string; name: string; art: string; count: number; cells: Cell[] }[];
  /** The cells of reachable that cannot be reached around the dangerous places. */
  dangerous(): Set<string>;
  exits: ReachExit[];
  budget: number;
  remaining: number;
  mine: boolean;
  free: boolean;
  path?: Path;
  reason?: 'occupied' | 'blocked' | 'range' | 'access';
};

/** It cannot act, and everybody sees why. */
const helpless = (token: Token) => fallen(token) || incapacitated(Object.fromEntries(openStates(token).map(id => [id, true])));
// PHB RU pp. 190, 195, 290. Whoever lies unconscious or stunned strikes nobody, and everybody sees it. That the reaction
// is spent or a state is kept from the players is private: a hero is never told, only the GM, who moves the mobs, plans with it.
const strikes = (guard: Token, mover: Token) => !helpless(guard)
  && (mover.kind === 'hero' || !guard.actions?.reaction && !incapacitated(conditionsOf(guard)));
function guards(tokens: Token[], actor: Token, plain = false): Guard[] {
  if (actor.hidden || actor.defeated || disengaged(actor)) return [];
  return tokens.filter(t => !t.away && hostile(actor, t) && mayAttack(t, actor.id) && !t.hidden && !t.defeated && strikes(t, actor))
    .map(t => ({ id: t.id, ...spaceOf(t), reaches: [plain ? defaultReach : t.reach ?? defaultReach] }));
}

// PHB 2014 pp. 190, 192, 195 / SRD 5.1 p. 95. Mark the first exit for
// each opponent. The GM adjudicates visibility and whether to spend a reaction.
export function reachExits(tokens: Token[], actor: Token, cells: Cell[], alternating = false, protectedSites?: PlaceView[]): ReachExit[] {
  // Without the reach itself: the player must not learn it.
  return exits(guards(tokens, actor), spaceOf(actor), cells, alternating, protectedSites).map(({ id, from, to }) => ({ id, from, to }));
}

/** Whether a way has such a step. Shared prefixes (including steps through allies) need one check, without
 * tracing every path into an array. */
function anyStep(test: (from: Cell, to: Cell) => boolean) {
  const known = new Map<Path, boolean>();
  return function found(path: Path): boolean {
    const { previous } = path;
    if (!previous) return false;
    const before = known.get(path);
    if (before !== undefined) return before;
    const result = found(previous) || test(previous.at, path.at);
    known.set(path, result);
    return result;
  };
}

// The phone needs only the endpoints.
export function riskyDestinations(tokens: Token[], actor: Token, plan: MovePlan): string[] {
  if (!plan.mine || plan.flyby || plan.strictness === 'off') return [];
  const enemies = guards(tokens.filter(t => plan.isRevealed(t) && samePlane(actor, t)), actor);
  if (!enemies.length) return [];
  const mover = spaceOf(actor), risky = anyStep((from, to) => exits(enemies, mover, [from, to], plan.alternating, plan.protectedSites).length > 0);
  const keys: string[] = [];
  for (const [key, path] of plan.reachable) if (risky(path)) keys.push(key);
  return keys;
}

type Board = Pick<Grid, 'cols' | 'rows'>;

export function spansWall(token: Token, at: Cell, grid: Board, ground?: Ground) {
  return spans(spaceOf(token, at), grid, ground?.blocked, ground?.relief);
}

export const occupant = (t: Token): Occupant => ({ id: t.id, ...spaceOf(t), size: sizeOf(t), side: sideOf(t), hidden: t.hidden, corpse: t.defeated, shares: swarm(t) });

/** Чужое место для того, кто входит в него своим умением. */
const yields = (o: Occupant, own?: { stop?: string[]; pass?: string[] }): Occupant =>
  own?.stop?.includes(o.id) ? { ...o, shares: true } : own?.pass?.includes(o.id) ? { ...o, open: true } : o;

/** Which cells the known places close or make difficult for this figure, and what strikes it on a step. */
function placesOn(field: PlaceView[] | undefined, actor: Token, grid: Board, airborne: boolean) {
  const { difficult, dear, closed, danger, against } = groundOf(field, actor, grid, airborne), cells = (at: Cell) => footprint(actor, at).map(({ x, y }) => y * grid.cols + x);
  const none: PlaceView[] = [], known = new Map<number, PlaceView[]>();
  function around(at: Cell): PlaceView[] {
    const key = at.y * grid.cols + at.x;
    let found = known.get(key);
    if (!found) known.set(key, found = [...new Set(cells(at).flatMap(cell => danger.get(cell) ?? none))]);
    return found;
  }
  /** What strikes once a step is over. A large figure is struck once, however many of its cells stand there. A place that
   * strikes for the entry leaves alone whoever is inside, but a strip around strikes the first step in it too, PHB RU p. 280. */
  const struck = !danger.size ? () => none : (from: Cell, to: Cell): PlaceView[] => {
    const now = around(to);
    return now.some(one => one.once && !one.near) ? now.filter(one => !one.once || one.near || !around(from).includes(one)) : now;
  };
  return { difficult, dear, against, struck, dangerous: danger.size > 0,
    opens: !closed.size ? undefined : (from: Cell, to: Cell) => !cells(to).some(cell => closed.has(cell))
      && !(from.x !== to.x && from.y !== to.y && footprint(actor, from).some(({ x, y }) => slips(closed, grid, { x, y }, { x: x + to.x - from.x, y: y + to.y - from.y }))) };
}
/** How many of them strike after this step. Only those who reach the cell it begins on are asked. */
function exitsOn(enemies: Guard[], mover: Space, { cols }: Board, alternating: boolean, protectedSites?: PlaceView[]) {
  const near = new Map<number, Guard[]>();
  for (const guard of enemies) {
    const n = Math.floor(Math.max(...guard.reaches) / feetPerCell);
    for (let y = guard.y - n - mover.width + 1; y < guard.y + guard.width + n; y++) for (let x = guard.x - n - mover.width + 1; x < guard.x + guard.width + n; x++) {
      const key = y * cols + x;
      near.set(key, [...near.get(key) ?? [], guard]);
    }
  }
  return (from: Cell, to: Cell) => {
    const watching = near.get(from.y * cols + from.x);
    return watching ? exits(watching, mover, [from, to], alternating, protectedSites).length : 0;
  };
}
const named = (places: PlaceView[]) => new Map(places.map(one => [one.name, one]));

/** Counts the strikes on a way as the server deals them out: chain.ts there, stepped in Core. */
function hazardsOn(way: Cell[], struck: (from: Cell, to: Cell) => PlaceView[]): MovePlan['hazards'] {
  const rows = new Map<string, MovePlan['hazards'][number]>(), entered = new Set<PlaceView>();
  for (let i = 1; i < way.length; i++) {
    const { x, y } = way[i]!, now = struck(way[i - 1]!, way[i]!).filter(one => !entered.has(one));
    for (const one of now) if (one.once && !one.everyEntry) entered.add(one);
    for (const [name, { uid, art }] of named(now)) {
      const row = rows.get(name) ?? { uid, name, art, count: 0, cells: [] };
      row.count++;
      row.cells.push({ x, y });
      rows.set(name, row);
    }
  }
  return [...rows.values()];
}

/** Its own turn, or the turn of the hero whose companion it is. */
export const actsNow = ({ id, master }: Pick<Token, 'id' | 'master'>, turn: string | null | undefined): boolean => !!turn && (turn === id || !master?.own && turn === master?.id);

export function planMove(
  tokens: Token[], actor: Token, turn: string | null, dest?: Cell, includeOverrun = false,
  grid: Board = defaultGrid, fog?: string, options: RouteOptions = {},
): MovePlan {
  if (actsNow(actor, turn)) turn = actor.id;
  const { alternating = false, strictness = 'block', mode = options.legend?.flight ? 'fly' : modeOf(actor) } = options;
  const airborne = flies(actor, mode), through = border(actor), ground = through ? undefined : options.ground;
  const waypoints = options.waypoints?.map(({ x, y }) => ({ x, y })) ?? [];
  const legend = options.legend ?? (strideOf(actor, turn) && { feet: effectiveSpeed(actor, mode), free: true as const }), mine = turn === actor.id && !legend, goes = mine || !!legend, flyby = !!through || !!legend?.free || !!options.flyby?.includes(actor.id) && airborne;
  // A GM may disable movement accounting. The playable area and marked
  // terrain transitions still define which cells the automatic path can use.
  const checked = strictness !== 'off';
  const open = revealedCells(fog, grid);
  const isRevealed = (t: Token) => fullyVisible(t, grid, open);
  // Geometry, occupancy errors and reactions must all use the same player projection.
  // Whoever is off the map has the cell A1 only on paper.
  const visible = tokens.filter(t => !t.away && isRevealed(t) && samePlane(actor, t));
  // PHB RU, с. 274. «Свобода перемещения» does not slow down on rough ground, painted or conjured.
  const { difficult: rough, dear, against, struck, dangerous, opens } = placesOn(through ? options.field?.filter(one => one.ethereal) : options.field, actor, grid, airborne), free = unhindered(actor.effects ?? [], actor.id);
  const difficult = free ? new Set<number>() : rough, painted = free ? undefined : revealedCells(ground?.difficult, grid);
  const allowed = options.allowStep ?? fearLimit(actor, visible, alternating);
  const allowStep = allowed && opens ? (from: Cell, to: Cell) => allowed(from, to) && opens(from, to) : allowed ?? opens;
  const protectedSites = options.field?.some(p => p.repels) ? options.field.filter(p => p.repels) : undefined;
  const enemies = goes && !flyby ? guards(visible, actor, options.plainReach) : [], leaves = exitsOn(enemies, spaceOf(actor), grid, alternating, protectedSites);
  // Of the ways of one price the table takes the one with fewer blows, those of places first.
  const strikes = (from: Cell, to: Cell) => named(struck(from, to)).size * 1000 + leaves(from, to);
  // No squeeze here: a figure cannot stay squeezed.
  const target = mine && actor.master?.pursuit?.target;
  const prey = target && visible.find(t => t.id === target);
  const input: PathInput = {
    ...(prey && { pursue: spaceOf(prey) }),
    mover: occupant(actor), others: visible.map(t => yields(occupant(t), options.enters?.[actor.id])), board: grid, open, waypoints, alternating, checked, free: !turn,
    passage: { airborne, incorporeal: walksThrough(actor) },
    ground: { blocked: ground?.blocked, difficult, painted, dear, against, relief: ground?.relief },
    // PHB 2014 pp. 182, 190–191. The selected speed is fixed for this leg.
    // Switching speeds starts another leg with the same spent amount and parity.
    rate: turn ? movementRate(actor, mode) : 1, odd: mine && actor.movement?.odd,
    allowStep, ...(checked && (dangerous || enemies.length) && { penalty: strikes }),
  };
  const search = planPaths(input);
  const valid = (!target || !!prey) && (options.legend?.flight || canUseMode(actor, mode)) && isRevealed(actor) && waypoints.length <= maxWaypoints && search.valid;

  const { spent } = actor.movement!;
  const budget = legend ? legend.feet : mine ? movementBudget(actor, mode) : effectiveSpeed(actor, mode);
  const remaining = Math.max(0, budget - (mine ? spent : 0));

  // The cheapest way may lie through lava. Then the one around it is taken, if the movement is enough for it.
  // Without turns the movement has no limit. Every reader of this plan gets the same choice.
  const touched = anyStep((from, to) => struck(from, to).length > 0), purse = turn ? remaining : Infinity;
  let clean: PathPlan | undefined;
  const around = () => clean ??= planPaths({ ...input, allowStep: (from, to) => (!allowStep || allowStep(from, to)) && !struck(from, to).length });
  function pathsWithin(limit: number) {
    if (!valid) return new Map<string, Path>();
    const found = search.within(limit), bad = !prey && dangerous && checked ? [...found].filter(([, path]) => touched(path)) : [];
    if (!bad.length) return found;
    const other = around().within(Math.min(limit, purse));
    for (const [key] of bad) if (other.has(key)) found.set(key, other.get(key)!);
    return found;
  }
  function pathTo(at: Cell) {
    const path = search.to(at);
    if (prey || !path || !dangerous || !checked || !touched(path)) return path;
    return (turn ? around().within(purse).get(coord(at)) : around().to(at)) ?? path;
  }

  let all: Map<string, Path> | undefined;
  let reachable: Map<string, Path> | undefined;
  const plan: MovePlan = {
    get paths() { return all ??= pathsWithin(Infinity); },
    get reachable() { return reachable ??= checked ? pathsWithin(remaining) : this.paths; },
    isRevealed, alternating, waypoints, protectedSites, strictness, flyby, hazards: [],
    dangerous() { return new Set(dangerous ? [...this.reachable].flatMap(([key, path]) => touched(path) ? [key] : []) : []); },
    exits: [], budget, remaining, mine, free: !turn,
  };
  if (!dest) return plan;
  if (!valid || !search.canEnter(dest)) plan.reason = 'blocked';
  else if (sameCell(actor, dest) && waypoints.every(at => sameCell(actor, at))) return plan;
  else if (search.full(dest)) plan.reason = 'occupied';
  else {
    plan.path = pathTo(dest);
    if (plan.path && dangerous) plan.hazards = hazardsOn(plan.path.cells, struck);
    if (!plan.path) plan.reason = 'blocked';
    else if (turn && !goes) plan.reason = 'access';
    else if (goes && checked) {
      if (plan.path.cost > remaining) plan.reason = 'range';
      if (!flyby && (!plan.reason || includeOverrun || strictness === 'warn')) {
        plan.exits = reachExits(visible, actor, plan.path.cells, alternating, protectedSites);
      }
    }
  }
  return plan;
}
