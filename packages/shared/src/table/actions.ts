import { bodyPool } from '@garizs/dnd-core/data/forms';
import { canStand, standCost } from '@garizs/dnd-core/movement';
import { z } from 'zod';
import { effectiveSpeed, movementConditions, movementMode, movementSpeeds, type MovementMode } from './movement-speed.ts';
import type { Token } from './protocol.ts';
export { standCost };
// The number is an editor limit, not a cap on the distance a GM may override.
export const spentLimit = 9999;
export const mayAttack = ({ master }: Token, target: string) => (!master?.pursuit || master.pursuit.target === target) && (!master?.intruder || master.intruder === target);
export const actionChange = z.discriminatedUnion('kind', [
  // does: what the bonus action was spent on. Only the GM says so: a sheet and a record name their own.
  z.object({ kind: z.literal('bonus'), does: z.enum(['dash', 'disengage']).optional() }),
  z.object({ kind: z.enum([
    'action', 'reaction', 'dash', 'disengage', 'prone', 'stand',
    'interact', 'restoreInteract', 'ready', 'release', 'forgoStrike',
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
  /** Потрачено дополнительное действие, доступное для ограниченного набора приёмов. */
  limited?: boolean;
  /** PHB 2014 pp. 78, 96, 192. The same actions taken at any other price: Cunning Action, Step of the Wind, Nimble Escape. */
  disengaged?: boolean;
  dashed?: number;
  bonus: boolean;
  reaction: boolean;
  interaction?: boolean;
  // A readied action can coexist with Dash or Disengage after Action Surge.
  ready?: 'pending' | 'released';
  /** Only in the view, for the sheet and the screens of an earlier build. Never stored: see effects.ts. */
  prone?: boolean;
  revision: number;
};

// New arrivals and old journals without this field start with no resources spent.
export function actionsOf(token: Token): Actions {
  return token.actions ?? { action: null, bonus: false, reaction: false, revision: 0 };
}

// A route, standing up and a manual correction all draw on the same movement.
export function reviseActions(token: Token) {
  const actions = actionsOf(token);
  token.actions = { ...actions, revision: actions.revision + 1 };
}

// PHB 2014 p. 192. Dash adds the current speed and follows changes to it.
const dashCount = (state: Actions) => state.dashes ?? Number(state.action === 'dash');
export const movementBudget = (token: Token, mode?: MovementMode) => {
  const speed = effectiveSpeed(token, mode);
  return speed && speed * (1 + dashCount(actionsOf(token)) + (actionsOf(token).dashed ?? 0));
};

/** PHB 2014 p. 192. Till the end of the turn no movement of this creature provokes, whatever has paid for it. */
export const disengaged = (token: Token): boolean => {
  const state = actionsOf(token);
  return state.action === 'disengage' || !!state.disengaged;
};
const quickRise = (token: Token) => !!token.movement?.quickRise && bodyPool(token.effects)?.kind !== 'spell';
export const standPrice = (token: Token) => standCost(effectiveSpeed(token), quickRise(token));

export function canStandUp(token: Token) {
  return canStand(effectiveSpeed(token), token.movement!.spent, movementBudget(token), quickRise(token));
}
