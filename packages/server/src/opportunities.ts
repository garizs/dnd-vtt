import { randomUUID } from 'node:crypto';
import { spendMovement } from '@vtt/shared/table/movement-speed.ts';
import { actionsOf, applyAction, reviseActions } from '@vtt/shared/table/actions.ts';
import { canPlace, fits, fullyVisible, span } from '@vtt/shared/table/footprint.ts';
import { spansRelief } from '@vtt/shared/table/relief.ts';
import { revealedCells } from '@vtt/shared/table/fog.ts';
import { planMove, riskyDestinations, spansWall, type MovePlan } from '@vtt/shared/table/movement.ts';
import {
  defaultGrid, sameCell, type Cell, type Command, type PendingMove, type ReachExit, type Token, type View,
} from '@vtt/shared/table/protocol.ts';
import type { Campaign, Scene } from './locations.ts';
import { terrainFor } from './terrain.ts';
import { sight } from './vision.ts';

type Rules = Pick<Campaign, 'alternating' | 'strictness' | 'sheets'>;
function knownRoster(scene: Scene, id: string, rules: Rules) {
  const { visible } = sight(rules, scene, { role: 'play', id });
  return scene.tokens.filter(t => visible.has(t.id));
}
function options(scene: Scene, gm: boolean, rules: Rules, waypoints?: Cell[]) {
  return { alternating: rules.alternating, strictness: rules.strictness, ground: terrainFor(scene, gm).ground, waypoints };
}

export type PendingRoute = PendingMove & {
  exits: ReachExit[]; path: Cell[]; overrun: boolean;
  // Pre-fog saves have no author flag. Only an explicit GM move bypasses fog.
  wasPlayer?: boolean;
};

export type CompletedMove = { token: Token; path: Cell[]; gm: boolean; waypoints?: Cell[] };
type OnMove = (move: CompletedMove) => void;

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
  if (gm && open) {
    const plan = planMove(before.tokens.filter(t => visible.has(t.id)), start, before.turn, token, false, grid, before.fog,
      options(before, false, campaign, waypoints));
    const cells = plan.path?.cells;
    if (!cells || cells.length !== path.length || !cells.every((at, i) => sameCell(at, path[i]!))) return;
  }
  return { id: randomUUID(), token: token.id, path: path.map(({ x, y }) => ({ x, y })), expiresAt: Date.now() + 2000 };
}

// Warn about geometry only. A spent reaction must not change the warning,
// the wait for the GM or any other field sent to the moving player.
export function playerMovement(scene: Scene, id: string, rules: Rules = {}): Pick<View, 'pendingMove' | 'riskyCells'> {
  if (scene.turn !== id) return {};
  const roster = knownRoster(scene, id, rules);
  // A GM's route may cross fog or trigger a reaction from an unseen creature.
  if (scene.pendingMove && (scene.pendingMove.wasPlayer || (scene.fog === undefined
      && scene.pendingMove.exits.every(exit => roster.some(t => t.id === exit.id))))) {
    const { request, at, cost, waypoints } = scene.pendingMove;
    return { pendingMove: { request, id, at, cost, waypoints } };
  }
  const actor = scene.tokens.find(t => t.id === id)!;
  if (actor.actions?.action === 'disengage' || rules.strictness === 'off') return {};
  const plan = planMove(roster, actor, scene.turn, undefined, false, scene.grid, scene.fog, options(scene, false, rules));
  if (!plan.isRevealed(actor)) return {};
  return { riskyCells: riskyDestinations(roster, actor, plan) };
}

function commitMove(token: Token, at: Cell, cost: number, path?: Cell[]) {
  spendMovement(token, cost);
  // DMG 2014 pp. 251–252. Remember actual diagonal steps, including those
  // taken before a reaction interrupted a move, independently of their cost.
  if (path) {
    let odd = !!token.movement!.odd;
    for (let i = 1; i < path.length; i++) {
      const before = path[i - 1]!, after = path[i]!;
      if (before.x !== after.x && before.y !== after.y) odd = !odd;
    }
    if (odd) token.movement!.odd = true;
    else delete token.movement!.odd;
  }
  reviseActions(token);
  Object.assign(token, at);
}

function matchesPath(plan: MovePlan, preview: { cost: number; path: Cell[] }) {
  if (plan.path?.cost !== preview.cost) return false;
  const cells = plan.path.cells;
  return cells.length === preview.path.length && cells.every((cell, i) => sameCell(cell, preview.path[i]!));
}

// A waypoint can change the threat even when the destination stays the same.
// Reveal one yes/no answer for this player's own legal route, never reach stats.
export function checkRoute(scene: Scene, campaign: Campaign, cmd: Extract<Command, { type: 'checkRoute' }>) {
  const actor = scene.tokens.find(t => t.id === cmd.id);
  if (!actor || actor.defeated || scene.turn !== cmd.id || !scene.initiative) return 'access';
  if (cmd.revision !== actionsOf(actor).revision || cmd.initiativeRevision !== scene.revision) return 'stale';
  const roster = knownRoster(scene, actor.id, campaign);
  const plan = planMove(roster, actor, scene.turn, cmd.at, false, scene.grid, scene.fog,
    options(scene, false, campaign, cmd.waypoints));
  if (plan.reason && !(plan.reason === 'range' && campaign.strictness === 'warn')) return plan.reason;
  if (!matchesPath(plan, cmd.preview)) return 'stale';
  // As with moveToken, only test for a final overlap after replaying the
  // player's visible path. A blocked destination reveals no occupant ID.
  if (!canPlace(scene.tokens, actor, cmd.at)) return 'blocked';
  return campaign.opportunities !== false && plan.exits.length ? 'risk' : 'clear';
}

export function moveToken(
  scene: Scene, token: Token, cmd: Extract<Command, { type: 'move' }>, gm: boolean, opportunities: boolean, rules: Rules = {},
  onMove?: OnMove,
) {
  if (!gm && (token.defeated || cmd.override || cmd.relocate)) return 'access';
  if (scene.pendingMove?.id === token.id) return 'pending';
  if (cmd.turn !== scene.turn || !sameCell(cmd.from, token)
      || (cmd.initiativeRevision != null && cmd.initiativeRevision !== scene.revision)
      || (cmd.revision != null && cmd.revision !== actionsOf(token).revision)) return 'stale';
  if (sameCell(cmd.at, token) && !cmd.waypoints?.some(p => !sameCell(token, p))) return 'invalid';
  const route = options(scene, gm, rules, cmd.waypoints);
  const grid = scene.grid ?? defaultGrid;
  const roster = gm ? scene.tokens : knownRoster(scene, token.id, rules);
  const plan = planMove(roster, token, scene.turn, cmd.at, cmd.override, grid, gm ? undefined : scene.fog, route);
  if (plan.reason === 'occupied') return 'occupied';
  // Even explicit GM overrides must land on the board and fit between walls.
  if (gm && (!fits(token, grid, cmd.at) || !canPlace(scene.tokens, token, cmd.at)
      || (route.ground?.relief && spansRelief(route.ground.relief, cmd.at, span(token)))
      || (rules.strictness !== 'off' && spansWall(token, cmd.at, grid, route.ground)))) return 'blocked';
  // PHB 2014 p. 195 / SRD 5.1 p. 95. Relocation models teleportation or
  // displacement without the mover's own movement, action or reaction.
  if (cmd.relocate) {
    Object.assign(token, cmd.at);
    if (plan.mine) reviseActions(token);
    return;
  }
  const confirmed = plan.reason === 'range' && rules.strictness === 'warn' && cmd.confirmRange && cmd.preview;
  if (plan.reason && !cmd.override && !confirmed) return plan.reason;
  // A player must confirm the actual route on a map with visible relief.
  // A destination alone must never authorize an unpreviewed detour.
  if (!gm && route.ground?.relief && !cmd.preview) return 'stale';
  const risk = opportunities && plan.exits.length > 0;
  // A different token may have moved or changed reach since the preview.
  // Never trust a supplied route for cost, collision or reaction checks.
  if (cmd.preview && (!matchesPath(plan, cmd.preview) || risk !== cmd.preview.risk)) return 'stale';
  // Partially obscured figures cannot affect previews, reactions or error
  // precedence. Refuse only a final overlap without identifying the occupant.
  if (!gm && !canPlace(scene.tokens, token, cmd.at)) return 'blocked';
  if (plan.mine && risk) {
    if (cmd.revision == null || cmd.initiativeRevision == null) return 'stale';
    // Retire the submitted preview even if this request is subsequently cancelled.
    reviseActions(token);
    scene.pendingMove = {
      request: randomUUID(), id: token.id, at: cmd.at, cost: plan.path!.cost,
      waypoints: cmd.waypoints,
      path: plan.path!.cells, exits: plan.exits, overrun: plan.reason === 'range', wasPlayer: !gm,
    };
    return;
  }
  const path = plan.path?.cells;
  if (plan.mine) commitMove(token, cmd.at, plan.path?.cost ?? plan.remaining, path);
  else Object.assign(token, cmd.at);
  if (path) onMove?.({ token, path, gm, waypoints: cmd.waypoints });
}

// Recheck the offered path after roster or geometry edits, including changes
// propagated from another location. Never silently substitute a different route.
export function checkPendingMove(scene: Scene, rules: Rules = {}) {
  const pending = scene.pendingMove;
  if (!pending) return;
  const actor = scene.tokens.find(t => t.id === pending.id);
  if (!actor || actor.id !== scene.turn || !canPlace(scene.tokens, actor, pending.at)) {
    delete scene.pendingMove;
    return;
  }
  const fog = pending.wasPlayer === false ? undefined : scene.fog;
  const roster = pending.wasPlayer === false ? scene.tokens : knownRoster(scene, actor.id, rules);
  const plan = planMove(roster, actor, scene.turn, pending.at, pending.overrun, scene.grid, fog,
    options(scene, pending.wasPlayer === false, rules, pending.waypoints));
  if (!matchesPath(plan, pending)
      || plan.exits.length !== pending.exits.length
      || plan.exits.some(({ id, from }, i) => id !== pending.exits[i]!.id || !sameCell(from, pending.exits[i]!.from))) {
    delete scene.pendingMove;
  }
}

export function resolveMove(
  scene: Scene, cmd: Extract<Command, { type: 'resolveMove' | 'cancelMove' }>, rules: Rules = {}, onMove?: OnMove,
) {
  const pending = scene.pendingMove;
  if (!pending || pending.request !== cmd.request) return 'stale';
  if (cmd.type === 'cancelMove') {
    if (cmd.id !== pending.id) return 'access';
    delete scene.pendingMove;
    return;
  }
  checkPendingMove(scene, rules);
  if (!scene.pendingMove) return 'stale';
  if (new Set(cmd.reactions).size !== cmd.reactions.length) return 'invalid';
  // PHB 2014 pp. 190, 195, 290–292. Resolving a move spends a normal
  // reaction, not a GM correction. Check incapacitation privately here,
  // leaving geometric warnings unchanged. Reject the whole draft on failure.
  for (const id of cmd.reactions) {
    if (!pending.exits.some(exit => exit.id === id)) return 'access';
    const enemy = scene.tokens.find(t => t.id === id)!;
    if (applyAction(enemy, scene.turn, false, { kind: 'reaction' })) return 'stale';
  }
  const token = scene.tokens.find(t => t.id === pending.id)!;
  commitMove(token, pending.at, pending.cost, pending.path);
  delete scene.pendingMove;
  onMove?.({ token, path: pending.path, gm: pending.wasPlayer === false, waypoints: pending.waypoints });
}
