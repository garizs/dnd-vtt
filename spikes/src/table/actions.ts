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
  token.movement!.spent = 0;
}

// PHB 2014 pp. 7, 190–192. Stand using half the speed (round down), even
// after a Dash. Dash adds the current speed and follows changes to it.
export const standCost = (speed: number) => Math.floor(speed / 2);
export const movementBudget = (token: Token) =>
  token.movement!.speed * (token.actions?.action === 'dash' ? 2 : 1);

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
    case 'disengage':
      if (!mine || state.action) return 'access';
      state.action = change.kind === 'action' ? 'used' : change.kind;
      break;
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
      break;
    case 'restoreBonus':
      if (!gm || !state.bonus) return 'access';
      state.bonus = false;
      break;
    case 'restoreReaction':
      if (!gm || !state.reaction) return 'access';
      state.reaction = false;
      break;
    case 'upright':
      if (!gm || !state.prone) return 'access';
      state.prone = false;
      break;
    case 'movement':
      if (!gm || !mine) return 'access';
      movement.spent = change.spent;
      break;
  }
  state.revision++;
  token.actions = state;
}
