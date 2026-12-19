import { z } from 'zod';
import { formulaLimit, parseFormula, type DigitalResult } from '@garizs/dnd-core/dice';
export { formulaLimit, parseFormula, rollDice, type RollMode } from '@garizs/dnd-core/dice';

export const physicalLimit = 9999;
export const mode = z.enum(['normal', 'advantage', 'disadvantage']);
const digital = z.strictObject({
  kind: z.literal('digital'), formula: z.string().max(formulaLimit), mode,
}).refine(roll => !!parseFormula(roll.formula, roll.mode));
const physical = z.strictObject({
  kind: z.literal('physical'), total: z.int().min(-physicalLimit).max(physicalLimit),
});
export const rollCommand = z.object({
  type: z.literal('roll'),
  targetId: z.uuid().optional(),
  visibility: z.enum(['public', 'gm']),
  roll: z.discriminatedUnion('kind', [digital, physical]),
});
export type RollCommand = z.infer<typeof rollCommand>;

export type Roll = {
  targetId?: string;
  id: string; authorId?: string; author: string; visibility: RollCommand['visibility']; at: number;
} & (DigitalResult | z.infer<typeof physical>);
