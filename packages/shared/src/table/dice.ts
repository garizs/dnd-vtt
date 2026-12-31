import { z } from 'zod';
import { formulaLimit, maximum, minimum, parseDice, parseFormula, type DigitalResult, type RollMode } from '@garizs/dnd-core/dice';
import type { RollInput } from '@garizs/dnd-core/mechanic';
export { formulaLimit, parseFormula, rollDice, type RollMode } from '@garizs/dnd-core/dice';

export const physicalLimit = 9999;
export const mode = z.enum(['normal', 'advantage', 'disadvantage']);
const digital = z.strictObject({
  kind: z.literal('digital'), formula: z.string().max(formulaLimit), mode,
}).refine(roll => !!parseFormula(roll.formula, roll.mode));
// A player says which dice were thrown, and the server checks that the total can fall. The GM only writes it down.
const physical = z.strictObject({
  kind: z.literal('physical'), total: z.int().min(-physicalLimit).max(physicalLimit),
  formula: z.string().max(formulaLimit).optional(), mode: mode.optional(),
});
// A bound for the message. How many dice there are is decided by the plan of the roll.
const thrown = z.array(z.int().min(-physicalLimit).max(physicalLimit)).max(formulaLimit);
/** Dice named by the player: every face, sums of the faces, or ready totals. */
export const rollInput = z.union([
  z.strictObject({ by: z.enum(['table', 'hand']), faces: thrown }), z.strictObject({ by: z.literal('hand'), sums: thrown }),
  z.strictObject({ by: z.literal('self'), totals: thrown, natural: z.int().min(0).max(20).optional() }),
]) satisfies z.ZodType<RollInput>;
export const rollCommand = z.object({
  type: z.literal('roll'),
  targetId: z.uuid().optional(),
  visibility: z.enum(['public', 'gm']),
  roll: z.discriminatedUnion('kind', [digital, physical]),
});
export type RollCommand = z.infer<typeof rollCommand>;
/** The least and the greatest total of a formula. A second d20 changes neither. */
export function formulaBounds(formula: string, mode: RollMode = 'normal'): { min: number; max: number } | undefined {
  const parsed = parseFormula(formula, mode), expr = parsed && parseDice(parsed.formula);
  return expr && { min: minimum(expr), max: maximum(expr) };
}

export type Roll = {
  targetId?: string;
  id: string; authorId?: string; author: string; visibility: RollCommand['visibility']; at: number;
} & (DigitalResult | z.infer<typeof physical>);

/** «Помеха: Кольчуга» of the table: the mark of the die and the words beside it. */
export const reasons = (list: readonly string[]) => [...new Set(list)].map(text => ({
  mode: text.startsWith(/* i18n-data */ 'Преимущество') ? 'advantage' as const : 'disadvantage' as const, text: text.replace(/^[^:]+: /, '') }));
