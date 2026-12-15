import { z } from 'zod';
import type { Token } from './protocol.ts';

// The number is an editor limit, not a cap on the distance a GM may override.
export const spentLimit = 9999;
export const actionChange = z.discriminatedUnion('kind', [
  z.object({ kind: z.enum([
    'action', 'bonus', 'reaction', 'dash', 'disengage', 'prone', 'stand',
    'restoreAction', 'restoreBonus', 'restoreReaction', 'upright',
  ]) }),
  z.object({ kind: z.literal('movement'), spent: z.int().min(0).max(spentLimit) }),
]);
export type ActionChange = z.infer<typeof actionChange>;
export type Actions = {
  action: 'used' | 'dash' | 'disengage' | null;
  // Action Surge can combine Dash with Disengage or a second Dash.
  dashes?: number;
  bonus: boolean;
  reaction: boolean;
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

// PHB 2014 pp. 189–191. A reaction returns at the start of this participant's
// next turn. Being prone persists across turns.
export function beginTurn(token: Token) {
  const { prone, revision } = actionsOf(token);
  token.actions = { action: null, bonus: false, reaction: false, prone, revision: revision + 1 };
  delete token.turnActs;
  delete token.turnSpells;
  token.movement!.spent = 0;
  delete token.movement!.odd;
}

// PHB 2014 pp. 7, 190–192. Stand using half the speed (round down), even
// after a Dash. Dash adds the current speed and follows changes to it.
export const standCost = (speed: number) => Math.floor(speed / 2);
const dashCount = (state: Actions) => state.dashes ?? Number(state.action === 'dash');
export const movementBudget = (token: Token) =>
  token.movement!.speed * (1 + dashCount(actionsOf(token)));

export function canStandUp(token: Token) {
  const { speed, spent } = token.movement!;
  return speed > 0 && spent + standCost(speed) <= movementBudget(token);
}

// Apply to the server's draft only. PHB 2014 pp. 189–192 / SRD 5.1 pp. 90–93.
// The table adjudicates triggers, special abilities and bonus action eligibility.
export function applyAction(
  token: Token, turn: string | null, gm: boolean, change: ActionChange,
): 'access' | 'range' | undefined {
  if (!turn || token.defeated) return 'access';
  const mine = token.id === turn;
  const state = { ...actionsOf(token) };
  const movement = token.movement!;
  switch (change.kind) {
    case 'action':
    case 'dash':
    case 'disengage': {
      if (!mine) return 'access';
      // PHB 2014 p. 72. Every new main action ends the previous Attack
      // sequence. Replace the object so a failed spell can discard its draft.
      const acts = { ...token.turnActs };
      if (state.action) {
        if (!acts.extraActions) return 'access';
        acts.extraActions--;
      }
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
      break;
    }
    case 'bonus':
      if (!mine || state.bonus) return 'access';
      state.bonus = true;
      break;
    case 'reaction':
      if (state.reaction) return 'access';
      state.reaction = true;
      break;
    case 'prone':
      if ((!mine && !gm) || state.prone) return 'access';
      state.prone = true;
      break;
    case 'stand':
      if (!mine || !state.prone) return 'access';
      if (!canStandUp(token)) return 'range';
      movement.spent += standCost(movement.speed);
      state.prone = false;
      break;
    case 'restoreAction':
      if (!gm || !state.action) return 'access';
      state.action = null;
      delete state.dashes;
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
      if (token.turnSpells) token.turnSpells = token.turnSpells.filter(s => s.economy !== 'reaction');
      break;
    case 'upright':
      if (!gm || !state.prone) return 'access';
      state.prone = false;
      break;
    case 'movement':
      if (!gm || !mine) return 'access';
      movement.spent = change.spent;
      if (!change.spent) delete movement.odd;
      break;
  }
  state.revision++;
  token.actions = state;
}
