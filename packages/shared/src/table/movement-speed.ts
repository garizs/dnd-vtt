import { z } from 'zod';
import { creature } from './bestiary.ts';
import { figure, sizeRank } from './footprint.ts';
import type { Token } from './protocol.ts';

// SRD 5.1 p. 256, monster speed entries. The table uses these modes for heroes too.
export const movementMode = z.enum(['walk', 'fly', 'swim', 'climb', 'burrow']);
export type MovementMode = z.infer<typeof movementMode>;
export const movementSpeeds = creature.shape.speeds;
export type MovementSpeeds = z.infer<typeof movementSpeeds>;

// PHB 2014 pp. 195, 290–292. Dragging needs only the target's size. The
// source of fear stays outside movement, which the owner receives in full.
const flag = z.boolean().optional();
export const movementConditions = z.strictObject({
  grappled: flag, restrained: flag, paralyzed: flag, stunned: flag, unconscious: flag, petrified: flag,
  exhaustion: z.int().min(0).max(6).optional(), // PHB 2014 p. 291 / SRD 5.1 p. 358. Zero clears the condition.
  dragging: figure.shape.size.optional(),
});
export type MovementConditions = z.infer<typeof movementConditions>;

// PHB 2014 pp. 290–292. Grappled and restrained stop movement without
// incapacitating the character. A failed move alone cannot end concentration.
export function incapacitated(effects?: MovementConditions) {
  return !!(effects?.paralyzed || effects?.petrified || effects?.stunned || effects?.unconscious);
}

const count = z.int().nonnegative();
const cost = count.optional();
const breakdown = z.strictObject({ walk: cost, fly: cost, swim: cost, climb: cost, burrow: cost });
export const movementState = z.strictObject({
  speed: count.max(999), spent: count, odd: flag,
  mode: movementMode.optional(), speeds: movementSpeeds.optional(),
  conditions: movementConditions.optional(), byMode: breakdown.optional(),
}).refine(({ spent, byMode }) =>
  !byMode || movementMode.options.reduce((sum, k) => sum + (byMode[k] ?? 0), 0) === spent);
export type MovementState = z.infer<typeof movementState>;

export function speedsOf(token: Token): MovementSpeeds {
  return token.stats?.creature?.speeds ?? token.movement?.speeds ?? {};
}

// PHB 2014 pp. 182, 190–191 / SRD 5.1 pp. 85, 256. Climbing and swimming can draw on walking
// speed at an extra cost. Flying and burrowing require their own speeds.
export function canUseMode(token: Token, mode: MovementMode) {
  return mode !== 'fly' && mode !== 'burrow' || !!speedsOf(token)[mode];
}

export function modeOf(token: Token): MovementMode {
  const mode = token.movement?.mode;
  return mode && canUseMode(token, mode) ? mode : 'walk';
}

// PHB 2014 pp. 182, 190–191 / SRD 5.1 pp. 85, 91. Each extra foot is additive.
export function movementRate(token: Token, mode = modeOf(token)) {
  const extra = (mode === 'climb' || mode === 'swim') && !speedsOf(token)[mode];
  return 1 + Number(extra) + Number(!!token.actions?.prone);
}

// PHB 2014 pp. 7, 192, 195, 290–292 / SRD 5.1 pp. 96, 358–359.
// Round down when dividing. Both exhaustion and dragging affect Dash.
export function effectiveSpeed(token: Token, mode = modeOf(token)) {
  const { speed = 0, conditions: c } = token.movement ?? {};
  const exhaustion = c?.exhaustion ?? 0;
  if (c?.grappled || c?.restrained || c?.paralyzed || c?.stunned || c?.unconscious || c?.petrified
      || exhaustion >= 5) return 0;
  const fallback = mode === 'fly' || mode === 'burrow' ? 0 : speed;
  let result = mode === 'walk' ? speed : speedsOf(token)[mode] || fallback;
  if (exhaustion >= 2) result = Math.floor(result / 2);
  if (c?.dragging && sizeRank(token) - figure.shape.size.options.indexOf(c.dragging) < 2) {
    result = Math.floor(result / 2);
  }
  return result;
}

// PHB 2014 p. 190. There is one shared debit across all speeds. Keep
// walk-only turns in the original format, including turns loaded mid-move.
export function spentByMode(token: Token): Partial<Record<MovementMode, number>> {
  const movement = token.movement;
  if (movement?.byMode) return { ...movement.byMode };
  return movement?.spent ? { walk: movement.spent } : {};
}

export function spendMovement(token: Token, amount: number) {
  if (!amount) return;
  const movement = token.movement!;
  const mode = modeOf(token);
  if (mode !== 'walk' || movement.byMode) {
    const byMode = spentByMode(token);
    byMode[mode] = (byMode[mode] ?? 0) + amount;
    movement.byMode = byMode;
  }
  movement.spent += amount;
}

export function resetMovement(token: Token) {
  const movement = token.movement!;
  movement.spent = 0;
  delete movement.odd;
  delete movement.byMode;
}

// The GM edits one total. Charge increases to the selected mode and
// refund it first. Reduce other debits only if the correction requires it.
export function correctMovement(token: Token, spent: number) {
  const movement = token.movement!;
  if (!spent) return resetMovement(token);
  if (spent >= movement.spent) return spendMovement(token, spent - movement.spent);
  let refund = movement.spent - spent;
  if (movement.byMode) {
    const byMode = spentByMode(token);
    for (const mode of [modeOf(token), ...movementMode.options]) {
      const debit = byMode[mode] ?? 0;
      if (debit > refund) {
        byMode[mode] = debit - refund;
        break;
      }
      delete byMode[mode];
      refund -= debit;
      if (!refund) break;
    }
    if (byMode.walk === spent) delete movement.byMode;
    else movement.byMode = byMode;
  }
  movement.spent = spent;
}
