import { border } from '@garizs/dnd-core/data/borderStep';
import { randomUUID } from 'node:crypto';
import { fallen } from '@vtt/shared/table/movement-speed.ts';
import { actionsOf, disengaged } from '@vtt/shared/table/actions.ts';
import { canPlace, fits, fullyVisible, span } from '@vtt/shared/table/footprint.ts';
import { spansRelief } from '@vtt/shared/table/relief.ts';
import { revealedCells } from '@vtt/shared/table/fog.ts';
import { actsNow, planMove, riskyDestinations, spansWall, type MovePlan, type RouteOptions } from '@vtt/shared/table/movement.ts';
import { defaultGrid, sameCell, type Cell, type Command, type Token, type View } from '@vtt/shared/table/protocol.ts';
import type { Campaign, Scene } from './locations.ts';
import { placesFor } from './places.ts';
import { entersOf, flybyOf, publicStates, traveller, walkers } from './battle-flags.ts';
import { terrainFor } from './terrain.ts';
import { sight, type Audience } from './vision.ts';

type Rules = Pick<Campaign, 'alternating' | 'strictness' | 'sheets' | 'chaseBy'>;
const asHero = (id: string): Audience => ({ role: 'play', id });
export const asGm: Audience = { role: 'gm' };
/** XGE RU, с. 163. Хранители участка идут в свой ход, мастер ведёт их по карте. */
export const ledBy = (scene: Scene, t: Token, id: string) => t.master?.id === id && !t.master.loose
  && (!t.master.own || !scene.field?.some(one => one.section?.guards?.includes(t.id)));
export function knownRoster(scene: Scene, id: string, rules: Rules) {
  const { visible } = sight(rules, scene, asHero(scene.tokens.find(t => t.id === id)?.master?.id ?? id));
  // Личную цель преследователя не выдаём даже изменением подсветки опасных клеток.
  return scene.tokens.filter(t => visible.has(t.id)).map(t => ({
    ...t, states: publicStates(scene,t.id), ...(t.master?.pursuit && { master: { ...t.master, pursuit: undefined } }),
  }));
}
// The GM's routes see everybody who stands on the map.
export const fullRoster = (scene: Scene) => scene.tokens.filter(t => !t.away).map(t=>({...t,states:publicStates(scene,t.id)}));
// The same ground and the same places the planner on that screen has, or the two ways would differ.
export function options(scene: Scene, seat: Audience, rules: Rules, waypoints?: Cell[]): RouteOptions {
  // The table always passes the whole campaign.
  const field = scene.field?.length || scene.engine?.active.some(e => e.kind === 'zone') ? placesFor(rules as Campaign, scene, seat, sight(rules, scene, seat).visible) : undefined;
  return { alternating: rules.alternating, strictness: rules.strictness, ground: terrainFor(scene, seat.role === 'gm').ground, field, waypoints, flyby: flybyOf(scene), enters: entersOf(scene, walkers(scene, seat)),
    plainReach: seat.role !== 'gm' };
}

export type CompletedMove = { token: Token; path: Cell[]; gm: boolean; waypoints?: Cell[] };

// A trail is an event, never part of a Scene or its journal. Check the
// starting board before broadcasting the committed destination. Never clip
// the route: even the point at which a trail disappears can give away a path.
export function displayTrail(campaign: Campaign, before: Scene, move: CompletedMove): View['trail'] {
  const { token, path, gm, waypoints } = move;
  if (before.id !== campaign.activeId || campaign.curtain || campaign.presentation || token.hidden
      || path.length < 2 || !sameCell(token, path.at(-1)!)) return;
  const start = before.tokens.find(t => t.id === token.id);
  if (!start || start.hidden || !sameCell(start, path[0]!)) return;
  const grid = before.grid ?? defaultGrid;
  const { sightMask, visible } = sight(campaign, before, { role: 'display' });
  if (!visible.has(token.id)) return;
  const open = revealedCells(sightMask ?? before.fog, grid);
  if (!path.every(({ x, y }) => fullyVisible({ ...token, x, y }, grid, open))) return;
  // A GM's detour could reveal a partially obscured creature or a hidden
  // obstacle even when all steps are open. A player's plan already used fog.
  // Whoever leads the figure may also go around a place that not everybody knows about.
  const known = options(before, { role: 'display' }, campaign, waypoints);
  if ((gm && open) || known.field?.length !== before.field?.length) {
    const plan = planMove(before.tokens.filter(t => visible.has(t.id)), start, before.turn, token, false, grid, before.fog, known);
    const cells = plan.path?.cells;
    if (!cells || cells.length !== path.length || !cells.every((at, i) => sameCell(at, path[i]!))) return;
  }
  return { id: randomUUID(), token: token.id, path: path.map(({ x, y }) => ({ x, y })), expiresAt: Date.now() + 2000 };
}

// Warn about geometry only. A spent reaction must not change the warning,
// the wait for the GM or any other field sent to the moving player.
export function playerMovement(scene: Scene, id: string, rules: Rules = {}): Pick<View, 'riskyCells' | 'led'> {
  if (scene.turn !== id) return {};
  const own = hintsFor(scene, id, rules), mates = scene.tokens.filter(t => ledBy(scene, t, id) && !t.master?.pursuit && !t.defeated && !t.away);
  return { ...own, ...(mates.length && { led: Object.fromEntries(mates.map(mate => [mate.id, hintsFor(scene, mate.id, rules).riskyCells ?? []])) }) };
}
function hintsFor(scene: Scene, id: string, rules: Rules): Pick<View, 'riskyCells'> {
  const roster = knownRoster(scene, id, rules);
  const token = scene.tokens.find(t => t.id === id);
  if (!token?.movement) return {};
  const actor = traveller(scene, token);
  if (disengaged(actor) || rules.strictness === 'off') return {};
  const plan = planMove(roster, actor, scene.turn, undefined, false, scene.grid, scene.fog, options(scene, asHero(actor.master?.id ?? id), rules));
  if (!plan.isRevealed(actor)) return {};
  return { riskyCells: riskyDestinations(roster, actor, plan) };
}

function matchesPath(plan: MovePlan, preview: { cost: number; path: Cell[] }) {
  if (plan.path?.cost !== preview.cost) return false;
  const cells = plan.path.cells;
  return cells.length === preview.path.length && cells.every((cell, i) => sameCell(cell, preview.path[i]!));
}

// A waypoint can change the threat even when the destination stays the same.
// Reveal one yes/no answer for this player's own legal route, never reach stats.
export function checkRoute(scene: Scene, campaign: Campaign, cmd: Extract<Command, { type: 'checkRoute' }>) {
  const token = scene.tokens.find(t => t.id === cmd.id), actor = token && traveller(scene, token);
  if (!actor || actor.defeated || !actsNow(actor, scene.turn) || !scene.initiative) return 'access';
  if (fallen(actor)) return 'down';
  if (cmd.revision !== actionsOf(actor).revision || cmd.initiativeRevision !== scene.revision) return 'stale';
  const roster = knownRoster(scene, actor.id, campaign);
  const plan = planMove(roster, actor, scene.turn, cmd.at, false, scene.grid, scene.fog,
    options(scene, asHero(actor.master?.id ?? actor.id), campaign, cmd.waypoints));
  if (plan.reason && !(plan.reason === 'range' && campaign.strictness === 'warn')) return plan.reason;
  if (!matchesPath(plan, cmd.preview)) return 'stale';
  // As with moveToken, only test for a final overlap after replaying the
  // player's visible path. A blocked destination reveals no occupant ID.
  if (!canPlace(scene.tokens, actor, cmd.at)) return 'blocked';
  return campaign.opportunities !== false && plan.exits.length ? 'risk' : 'clear';
}

export function routeFor(
  scene: Scene, token: Token, cmd: Extract<Command, { type: 'move' }>, gm: boolean, opportunities: boolean, rules: Rules = {}, visibleOnly = false,
) {
  if (!gm && (token.defeated || token.master?.pursuit || cmd.override || cmd.relocate)) return 'access';
  // Outside combat movement is free, so zero speed alone would not stop anyone.
  if (!gm && fallen(token)) return 'down';
  if (cmd.turn !== scene.turn || !sameCell(cmd.from, token)
      || (cmd.initiativeRevision != null && cmd.initiativeRevision !== scene.revision)
      || (cmd.revision != null && cmd.revision !== actionsOf(token).revision)) return 'stale';
  if (sameCell(cmd.at, token) && !cmd.waypoints?.some(p => !sameCell(token, p))) return 'invalid';
  const mover = traveller(scene, token);
  const route = options(scene, gm ? asGm : asHero(token.master?.id ?? token.id), rules, cmd.waypoints);
  const grid = scene.grid ?? defaultGrid;
  const roster = gm ? fullRoster(scene) : knownRoster(scene, token.id, rules);
  const plan = planMove(roster, mover, scene.turn, cmd.at, cmd.override, grid, gm ? undefined : scene.fog, route);
  if (plan.reason === 'occupied') return 'occupied';
  // Even explicit GM overrides must land on the board and fit between walls.
  if (gm && (!fits(token, grid, cmd.at) || !canPlace(scene.tokens, token, cmd.at)
      || (!border(token) && route.ground?.relief && spansRelief(route.ground.relief, cmd.at, span(token)))
      || (!border(token) && rules.strictness !== 'off' && spansWall(token, cmd.at, grid, route.ground)))) return 'blocked';
  // PHB 2014 p. 195 / SRD 5.1 p. 95. Relocation models teleportation or
  // displacement without the mover's own movement, action or reaction.
  if (cmd.relocate) return { path: undefined };
  const confirmed = plan.reason === 'range' && rules.strictness === 'warn' && cmd.confirmRange && cmd.preview;
  if (plan.reason && !cmd.override && !confirmed) return plan.reason;
  // A player must confirm the actual route on a map with visible relief.
  // A destination alone must never authorize an unpreviewed detour.
  if (!gm && !border(token) && route.ground?.relief && !cmd.preview) return 'stale';
  const risk = opportunities && plan.exits.length > 0;
  // A different token may have moved or changed reach since the preview.
  // Never trust a supplied route for cost, collision or reaction checks.
  if (cmd.preview && (!matchesPath(plan, cmd.preview) || risk !== cmd.preview.risk)) return 'stale';
  // Partially obscured figures cannot affect previews, reactions or error
  // precedence. Refuse only a final overlap without identifying the occupant.
  if (!gm && !visibleOnly && !canPlace(scene.tokens, token, cmd.at)) return 'blocked';
  if (plan.mine && risk && (cmd.revision == null || cmd.initiativeRevision == null)) return 'stale';
  const judgment = rules.chaseBy === 'gm' && rules.strictness !== 'off' && plan.mine && risk && plan.path
    ? { cost: plan.path.cost, exits: plan.exits } : undefined;
  return { path: plan.path?.cells, overrun: !!confirmed || rules.strictness === 'off', judgment };
}
