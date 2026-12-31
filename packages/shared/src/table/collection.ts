import { z } from 'zod';
import { rollInput } from './dice.ts';

// Same editor range as manual initiative. A physical roll supplies its total.
const score = z.int().min(-999).max(999);
// PHB 2014 pp. 173, 189. One Dexterity check, with one extra d20
// for advantage or disadvantage. Add the modifier once.
const die = z.int().min(1).max(20);
const mode = z.enum(['normal', 'advantage', 'disadvantage']);
export const initiativeInput = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('physical'), total: score }),
  // Without a mode the table throws what the hero has: the advantages of the sheet and all that hangs on him.
  z.strictObject({ kind: z.literal('digital'), bonus: score.optional(), mode: mode.optional() }),
  // Own dice. The bonus is the one of the sheet, without a sheet the player names it. The mode as above.
  z.strictObject({ kind: z.literal('hand'), input: rollInput, bonus: score.optional(), mode: mode.optional() }),
]);
/** What a player without a sheet may add. A larger number is a slip of the finger or a joke. */
export const guestBonus = 15;
export const initiativeResult = z.strictObject({
  id: z.uuid(), total: score, kind: z.enum(['digital', 'physical']),
  bonus: score.optional(), faces: z.array(die).max(2).optional(), mode: mode.optional(),
  // The faces were named by whoever has thrown them.
  by: z.literal('hand').optional(),
}).refine(row => {
  if (row.kind === 'physical') return row.bonus == null && !row.faces && !row.mode && !row.by;
  if (!row.faces || !row.mode || row.bonus == null || row.faces.length !== (row.mode === 'normal' ? 1 : 2)) return false;
  return row.total === row.bonus + (row.mode === 'disadvantage' ? Math.min(...row.faces) : Math.max(...row.faces));
});
export type InitiativeResult = z.infer<typeof initiativeResult>;
export type Collection = {
  id: string; revision: number; entries: Record<string, InitiativeResult>;
  /** Heroes take their places. from is the scene shown before, stay means they already stood on this map. */
  muster: { from: string; stay?: true };
  surprised?: string[];
};
export type CollectionView = Omit<Collection, 'muster'> & {
  bonuses: Record<string, number>;
  modes?: Record<string, z.infer<typeof mode>>;
  /** Why the die is such: «Помеха: Кольчуга». */
  whys?: Record<string, string[]>;
  /** GM only, like surprised. waiting lists the heroes without a place or a roll. */
  dex?: Record<string, number>; waiting?: string[];
};
