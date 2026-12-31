import { incorporeal, objectPassage } from '@garizs/dnd-core/creature';
import { bodyPool } from '@garizs/dnd-core/data/forms';
import { moveRate } from '@garizs/dnd-core/movement';
export { incapacitated } from '@garizs/dnd-core/character';
import { extraSpeeds, liftOf, speedsWith } from '@garizs/dnd-core/influence';
import { z } from 'zod';
import { creature } from './bestiary.ts';
import { effectsOf, isProne } from './effects.ts';
import { figure, sizeRank } from './footprint.ts';
import type { Token } from './protocol.ts';
export { conditionsOf, fallen } from './effects.ts';

// SRD 5.1 p. 256, monster speed entries. The table uses these modes for heroes too.
export const movementMode = z.enum(['walk', 'fly', 'swim', 'climb', 'burrow']);
export type MovementMode = z.infer<typeof movementMode>;
export const movementSpeeds = creature.shape.speeds;
export type MovementSpeeds = z.infer<typeof movementSpeeds>;

// PHB 2014 pp. 195, 290–292. What the GM ticks in one form. The states are kept as
// effects, see effects.ts. Dragging needs only the target's size.
const flag = z.boolean().optional();
export const movementConditions = z.strictObject({
  grappled: flag, restrained: flag, paralyzed: flag, stunned: flag, unconscious: flag, petrified: flag,
  exhaustion: z.int().min(0).max(6).optional(), // PHB 2014 p. 291 / SRD 5.1 p. 358. Zero clears the condition.
  dragging: figure.shape.size.optional(),
});
export type MovementConditions = z.infer<typeof movementConditions>;


const count = z.int().nonnegative();
const cost = count.optional();
const breakdown = z.strictObject({ walk: cost, fly: cost, swim: cost, climb: cost, burrow: cost });
export const movementState = z.strictObject({
  speed: count.max(999), spent: count, odd: flag, quickRise: z.literal(true).optional(), freeClimb: z.literal(true).optional(),
  mode: movementMode.optional(), speeds: movementSpeeds.optional(),
  dragging: figure.shape.size.optional(), towing: z.literal(true).optional(), byMode: breakdown.optional(),
  /** Where it has stood in this turn: «Сапоги извилистого пути», TCE RU, с. 23. */ been: z.array(z.strictObject({ x: count, y: count })).max(400).optional(),
}).refine(({ spent, byMode }) =>
  !byMode || movementMode.options.reduce((sum, k) => sum + (byMode[k] ?? 0), 0) === spent);
export type MovementState = z.infer<typeof movementState> & {
  /** Only in the view, for the sheet and the screens of an earlier build. Never stored. */
  conditions?: MovementConditions;
  incorporeal?: true;
  /** Может закончить ход внутри предмета. */ objects?: true;
};

// Собственные способы движения остаются при смене места, пройденный путь и выбор режима — нет.
export const freshMovement = ({ speed, speeds, quickRise, freeClimb }: MovementState): MovementState =>
  ({ speed, speeds, ...(quickRise && { quickRise }), ...(freeClimb && { freeClimb }), spent: 0 });

export function speedsOf(token: Token): MovementSpeeds {
  return token.stats?.creature?.speeds ?? token.movement?.speeds ?? {};
}

/** На сервере известна запись, на экране только право прохода. */
export const walksThrough = (t: Token) => t.record ? incorporeal(t.record) : !!t.movement?.incorporeal;
export const objectTrait = (t: Token) => t.record && objectPassage(t.record);
export const throughObjects = (t: Token) => t.record ? !!objectTrait(t) : !!t.movement?.objects;

/** ГМ и хозяин получают способ движения без свойств существа и его приказов. */
export function shownMovement(t: Token): Partial<Token> {
  if (!t.movement) return {};
  const speeds = t.master && t.stats?.creature?.speeds;
  return { movement: { ...t.movement, ...(speeds && { speeds }), ...(walksThrough(t) && { incorporeal: true as const }), ...(throughObjects(t) && { objects: true as const }) } };
}

/** Its own way to move, or one that a spell gives for a while. */
const hasSpeed = (token: Token, mode: MovementMode) => mode !== 'walk'
  && (!!speedsOf(token)[mode] || extraSpeeds(effectsOf(token), token.id).some(given => given.mode === mode));

// PHB 2014 pp. 182, 190–191 / SRD 5.1 pp. 85, 256. Climbing and swimming can draw on walking
// speed at an extra cost. Flying and burrowing require their own speeds.
export function canUseMode(token: Token, mode: MovementMode) {
  return mode !== 'fly' && mode !== 'burrow' || hasSpeed(token, mode);
}

export function modeOf(token: Token): MovementMode {
  const mode = token.movement?.mode;
  return mode && canUseMode(token, mode) ? mode : 'walk';
}

/** In the air now. Whoever is knocked prone has fallen, PHB 2014 p. 191. */
export const flies = (token: Token, mode = modeOf(token)) => mode === 'fly' && !isProne(token) || liftOf(token.effects ?? [], token.id) > 0;

export function movementRate(token: Token, mode = modeOf(token)) {
  const climb = mode === 'climb' && (!token.movement?.freeClimb || bodyPool(token.effects)?.kind === 'spell');
  return moveRate({ prone: isProne(token), slow: (climb || mode === 'swim') && !hasSpeed(token, mode) });
}

// PHB 2014 pp. 7, 192, 195, 290–292 / SRD 5.1 pp. 96, 358–359. Core applies the
// effects, exhaustion first. Round down when dividing. Dragging affects Dash too.
export function effectiveSpeed(token: Token, mode = modeOf(token)) {
  const { movement, id } = token, speeds = speedsWith(effectsOf(token), id, { ...speedsOf(token), walk: movement?.speed ?? 0 });
  const result = hasSpeed(token, mode) ? speeds[mode]! : mode === 'fly' || mode === 'burrow' ? 0 : speeds.walk;
  const { dragging } = movement ?? {};
  return movement?.towing || (dragging && sizeRank(token) - figure.shape.size.options.indexOf(dragging) < 2) ? Math.floor(result / 2) : result;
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
  delete movement.been;
}

