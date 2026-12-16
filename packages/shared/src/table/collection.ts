import { z } from 'zod';

// Same editor range as manual initiative. A physical roll supplies its total.
const score = z.int().min(-999).max(999);
// PHB 2014 pp. 173, 189. One Dexterity check, with one extra d20
// for advantage or disadvantage. Add the modifier once.
const die = z.int().min(1).max(20);
const mode = z.enum(['normal', 'advantage', 'disadvantage']);
export const initiativeInput = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('physical'), total: score }),
  z.strictObject({ kind: z.literal('digital'), bonus: score.optional(), mode }),
]);
export const initiativeResult = z.strictObject({
  id: z.uuid(), total: score, kind: z.enum(['digital', 'physical']),
  bonus: score.optional(), faces: z.array(die).max(2).optional(), mode: mode.optional(),
}).refine(row => {
  if (row.kind === 'physical') return row.bonus == null && !row.faces && !row.mode;
  if (!row.faces || !row.mode || row.bonus == null || row.faces.length !== (row.mode === 'normal' ? 1 : 2)) return false;
  return row.total === row.bonus + (row.mode === 'disadvantage' ? Math.min(...row.faces) : Math.max(...row.faces));
});
export type InitiativeResult = z.infer<typeof initiativeResult>;
export type Collection = { id: string; revision: number; entries: Record<string, InitiativeResult> };
export type CollectionView = Collection & { bonuses: Record<string, number> };
