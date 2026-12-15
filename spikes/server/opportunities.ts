import { randomUUID } from 'node:crypto';
import { actionsOf, applyAction, reviseActions } from '../src/table/actions.ts';
import { planMove, riskyDestinations, type MovePlan } from '../src/table/movement.ts';
import {
  sameCell, type Cell, type Command, type PendingMove, type ReachExit, type Token, type View,
} from '../src/table/protocol.ts';
import type { Scene } from './locations.ts';

export type PendingRoute = PendingMove & {
  exits: ReachExit[]; path: Cell[]; overrun: boolean;
  // Pre-fog saves have no author flag. Only an explicit GM move bypasses fog.
  wasPlayer?: boolean;
};

// Warn about geometry only. A spent reaction must not change the warning,
// the wait for the GM or any other field sent to the moving player.
export function playerMovement(scene: Scene, id: string): Pick<View, 'pendingMove' | 'riskyCells'> {
  if (scene.turn !== id) return {};
  // A GM's route may cross fog or trigger a reaction from an unseen creature.
  if (scene.pendingMove && (scene.fog === undefined || scene.pendingMove.wasPlayer)) {
    const { request, at, cost } = scene.pendingMove;
    return { pendingMove: { request, id, at, cost } };
  }
  const actor = scene.tokens.find(t => t.id === id)!;
  if (actor.actions?.action === 'disengage') return {};
  const plan = planMove(scene.tokens, actor, scene.turn, undefined, false, scene.grid, scene.fog);
  if (!plan.isRevealed(actor)) return {};
  return { riskyCells: riskyDestinations(scene.tokens, actor, plan) };
}

function commitMove(token: Token, at: Cell, cost: number) {
  token.movement!.spent += cost;
  reviseActions(token);
  Object.assign(token, at);
}

function matchesPath(plan: MovePlan, preview: { cost: number; path: Cell[] }) {
  if (plan.path?.cost !== preview.cost) return false;
  const cells = plan.path.cells;
  return cells.length === preview.path.length && cells.every((cell, i) => sameCell(cell, preview.path[i]!));
}

export function moveToken(
  scene: Scene, token: Token, cmd: Extract<Command, { type: 'move' }>, gm: boolean, opportunities: boolean,
) {
  if (!gm && (token.defeated || cmd.override || cmd.relocate)) return 'access';
  if (scene.pendingMove?.id === token.id) return 'pending';
  if (cmd.turn !== scene.turn || !sameCell(cmd.from, token)
      || (cmd.initiativeRevision != null && cmd.initiativeRevision !== scene.revision)
      || (cmd.revision != null && cmd.revision !== actionsOf(token).revision)) return 'stale';
  if (sameCell(cmd.at, token)) return 'invalid';
  const plan = planMove(scene.tokens, token, scene.turn, cmd.at, cmd.override, scene.grid, gm ? undefined : scene.fog);
  if (plan.reason === 'occupied') return 'occupied';
  // SRD 5.1 p. 95. Teleportation and involuntary movement have no walking path.
  if (cmd.relocate) {
    Object.assign(token, cmd.at);
    if (plan.mine) reviseActions(token);
    return;
  }
  if (plan.reason && !cmd.override) return plan.reason;
  const risk = opportunities && plan.exits.length > 0;
  // A different token may have moved or changed reach since the preview.
  // Never trust a supplied route for cost, collision or reaction checks.
  if (cmd.preview && (!matchesPath(plan, cmd.preview) || risk !== cmd.preview.risk)) return 'stale';
  if (!plan.mine) {
    Object.assign(token, cmd.at);
    return;
  }
  if (risk) {
    if (cmd.revision == null || cmd.initiativeRevision == null) return 'stale';
    // Retire the submitted preview even if this request is subsequently cancelled.
    reviseActions(token);
    scene.pendingMove = {
      request: randomUUID(), id: token.id, at: cmd.at, cost: plan.path!.cost,
      path: plan.path!.cells, exits: plan.exits, overrun: plan.reason === 'range', wasPlayer: !gm,
    };
    return;
  }
  commitMove(token, cmd.at, plan.path?.cost ?? plan.remaining);
}

// Recheck the offered path after roster or geometry edits, including changes
// propagated from another location. Never silently substitute a different route.
export function checkPendingMove(scene: Scene) {
  const pending = scene.pendingMove;
  if (!pending) return;
  const actor = scene.tokens.find(t => t.id === pending.id);
  if (!actor || actor.id !== scene.turn) {
    delete scene.pendingMove;
    return;
  }
  const fog = pending.wasPlayer === false ? undefined : scene.fog;
  const plan = planMove(scene.tokens, actor, scene.turn, pending.at, pending.overrun, scene.grid, fog);
  if (!matchesPath(plan, pending)
      || plan.exits.length !== pending.exits.length
      || plan.exits.some(({ id, from }, i) => id !== pending.exits[i]!.id || !sameCell(from, pending.exits[i]!.from))) {
    delete scene.pendingMove;
  }
}

export function resolveMove(scene: Scene, cmd: Extract<Command, { type: 'resolveMove' | 'cancelMove' }>) {
  const pending = scene.pendingMove;
  if (!pending || pending.request !== cmd.request) return 'stale';
  if (cmd.type === 'cancelMove') {
    if (cmd.id !== pending.id) return 'access';
    delete scene.pendingMove;
    return;
  }
  checkPendingMove(scene);
  if (!scene.pendingMove) return 'stale';
  if (new Set(cmd.reactions).size !== cmd.reactions.length) return 'invalid';
  // These are draft tokens. Any rejected choice discards the entire transaction.
  for (const id of cmd.reactions) {
    if (!pending.exits.some(exit => exit.id === id)) return 'access';
    const enemy = scene.tokens.find(t => t.id === id)!;
    if (applyAction(enemy, scene.turn, true, { kind: 'reaction' })) return 'stale';
  }
  commitMove(scene.tokens.find(t => t.id === pending.id)!, pending.at, pending.cost);
  delete scene.pendingMove;
}
