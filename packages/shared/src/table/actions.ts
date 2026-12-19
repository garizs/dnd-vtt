import { economyUse } from '@garizs/dnd-core/actions';
import { z } from 'zod';
import {
  canUseMode, correctMovement, effectiveSpeed, incapacitated, movementConditions, movementMode, movementSpeeds, resetMovement,
  spendMovement, type MovementMode,
} from './movement-speed.ts';
import type { Token } from './protocol.ts';

// The number is an editor limit, not a cap on the distance a GM may override.
export const spentLimit = 9999;
export const actionChange = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum([
    'action', 'bonus', 'reaction', 'dash', 'disengage', 'prone', 'stand',
    'interact', 'restoreInteract', 'ready', 'release',
    'restoreAction', 'restoreBonus', 'restoreReaction', 'upright',
  ]) }),
  z.object({ kind: z.literal('movement'), spent: z.int().min(0).max(spentLimit) }),
  z.strictObject({ kind: z.literal('mode'), mode: movementMode }),
  z.strictObject({
    kind: z.literal('conditions'), conditions: movementConditions, fearSource: z.uuid().nullable(),
    speeds: movementSpeeds.optional(),
  }),
]);
export type ActionChange = z.infer<typeof actionChange>;
export type Actions = {
  action: 'used' | 'dash' | 'disengage' | null;
  // Action Surge can combine Dash with Disengage or a second Dash.
  dashes?: number;
  bonus: boolean;
  reaction: boolean;
  interaction?: boolean;
  // A readied action can coexist with Dash or Disengage after Action Surge.
  ready?: 'pending' | 'released';
  prone: boolean;
  revision: number;
};

// New arrivals and old journals without this field start with no resources spent.
export function actionsOf(token: Token): Actions {
  return token.actions ?? { action: null, bonus: false, reaction: false, prone: false, revision: 0 };
}

// A route, standing up and a manual correction all draw on the same movement.
export function reviseActions(token: Token) {
  const actions = actionsOf(token);
  token.actions = { ...actions, revision: actions.revision + 1 };
}

// PHB 2014 pp. 189–191, 193. Reactions and free interactions refresh
// and Ready expires at the start of this participant's next turn.
export function beginTurn(token: Token) {
  const { prone, revision } = actionsOf(token);
  token.actions = { action: null, bonus: false, reaction: false, prone, revision: revision + 1 };
  delete token.turnActs;
  delete token.turnSpells;
  resetMovement(token);
}

// PHB 2014 pp. 7, 190–192. Stand using half the speed (round down), even
// after a Dash. Dash adds the current speed and follows changes to it.
export const standCost = (speed: number) => Math.floor(speed / 2);
const dashCount = (state: Actions) => state.dashes ?? Number(state.action === 'dash');
export const movementBudget = (token: Token, mode?: MovementMode) =>
  effectiveSpeed(token, mode) * (1 + dashCount(actionsOf(token)));

export function canStandUp(token: Token) {
  const speed = effectiveSpeed(token);
  return speed > 0 && token.movement!.spent + standCost(speed) <= movementBudget(token);
}

// Apply to the server's draft only. PHB 2014 pp. 189–193 / SRD 5.1 pp. 90–93.
// The table adjudicates triggers, special abilities and bonus action eligibility.
export function applyAction(
  token: Token, turn: string | null, gm: boolean, change: ActionChange,
): 'access' | 'range' | undefined {
  if (change.kind !== 'conditions' && (token.defeated || (!turn && change.kind !== 'mode'))) return 'access';
  // PHB 2014 pp. 189–190, 290–292. Incapacitation prevents actions,
  // bonus actions and reactions. Zero speed alone does not.
  // Selecting a mode or trying to stand uses the normal movement checks.
  // Standing at zero speed reports the same movement error for every cause.
  if (!gm && change.kind !== 'mode' && change.kind !== 'stand' && incapacitated(token.movement?.conditions)) return 'access';
  const mine = token.id === turn;
  const state = { ...actionsOf(token) };
  const movement = token.movement!;
  const budget = { ...state, outsideTurn: !mine, extraActions: token.turnActs?.extraActions };
  switch (change.kind) {
    case 'action':
    case 'ready':
    case 'dash':
    case 'disengage': {
      // One tracked Ready per participant is a table constraint.
      const use = economyUse(budget, 'action');
      if (use === 'outside' || use === 'spent' || (change.kind === 'ready' && state.ready)) return 'access';
      // PHB 2014 p. 72. Every new main action ends the previous Attack
      // sequence. Replace the object so a failed spell can discard its draft.
      const acts = { ...token.turnActs };
      if (use === 'extra') acts.extraActions!--;
      if (token.turnActs) {
        delete acts.attacking;
        delete acts.attacks;
        token.turnActs = acts;
      }
      const dashes = dashCount(state) + Number(change.kind === 'dash');
      // Movement checks use 'disengage' until the end of the turn, even
      // after another action. Keep the normal one-action representation.
      if (change.kind === 'disengage' || state.action === 'disengage') state.action = 'disengage';
      else state.action = dashes ? 'dash' : 'used';
      if (dashes > Number(state.action === 'dash')) state.dashes = dashes;
      if (change.kind === 'ready') state.ready = 'pending';
      break;
    }
    // PHB 2014 pp. 190, 193. A second interaction or an object that
    // requires an action uses the ordinary Use an Object action instead.
    case 'interact':
      if (!mine || state.interaction) return 'access';
      state.interaction = true;
      break;
    case 'restoreInteract':
      if (!gm || !state.interaction) return 'access';
      delete state.interaction;
      break;
    case 'bonus':
      if (economyUse(budget, 'bonus') !== 'available') return 'access';
      state.bonus = true;
      break;
    // PHB 2014 pp. 190, 193. The table decides when the trigger occurs.
    // Any other reaction spends the same allowance without executing Ready.
    case 'release':
    case 'reaction':
      if (economyUse(budget, 'reaction') !== 'available' || (change.kind === 'release' && state.ready !== 'pending')) return 'access';
      if (change.kind === 'release') state.ready = 'released';
      state.reaction = true;
      break;
    case 'prone':
      if ((!mine && !gm) || state.prone) return 'access';
      state.prone = true;
      break;
    case 'stand':
      if (!mine || !state.prone) return 'access';
      if (!canStandUp(token)) return 'range';
      spendMovement(token, standCost(effectiveSpeed(token)));
      state.prone = false;
      break;
    case 'restoreAction':
      if (!gm || !state.action) return 'access';
      state.action = null;
      delete state.dashes;
      delete state.ready;
      if (token.turnActs) {
        delete token.turnActs.attacks;
        delete token.turnActs.attacking;
      }
      if (token.turnSpells) token.turnSpells = token.turnSpells.filter(s => s.economy !== 'action');
      break;
    case 'restoreBonus':
      if (!gm || !state.bonus) return 'access';
      state.bonus = false;
      if (token.turnActs) delete token.turnActs.pool;
      if (token.turnSpells) token.turnSpells = token.turnSpells.filter(s => s.economy !== 'bonus');
      break;
    case 'restoreReaction':
      if (!gm || !state.reaction) return 'access';
      state.reaction = false;
      if (state.ready === 'released') state.ready = 'pending';
      if (token.turnSpells) token.turnSpells = token.turnSpells.filter(s => s.economy !== 'reaction');
      break;
    case 'upright':
      if (!gm || !state.prone) return 'access';
      state.prone = false;
      break;
    case 'movement':
      if (!gm || !mine) return 'access';
      correctMovement(token, change.spent);
      break;
    case 'mode':
      if ((turn && !mine) || !canUseMode(token, change.mode)) return 'access';
      if (change.mode === 'walk') delete movement.mode;
      else movement.mode = change.mode;
      break;
    case 'conditions':
      if (!gm || (change.speeds && token.kind !== 'hero') || change.fearSource === token.id) return 'access';
      if (change.speeds) {
        movement.speeds = change.speeds;
        if (movement.mode && !canUseMode(token, movement.mode)) delete movement.mode;
      }
      if (Object.keys(change.conditions).length) movement.conditions = change.conditions;
      else delete movement.conditions;
      if (change.fearSource) token.fearSource = change.fearSource;
      else delete token.fearSource;
      break;
  }
  state.revision++;
  token.actions = state;
}
