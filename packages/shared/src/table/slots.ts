import { z } from 'zod';

// SRD 5.1 pp. 100–101, Spell Level, Spell Slots and Cantrips. Level 0 uses no slot.
// https://media.dndbeyond.com/compendium-images/srd/5.1/SRD_CC_v5.1.pdf#page=100
export const slotLevels = 9;
const level = z.int().min(1).max(slotLevels);
// Two-digit editor limit. Players supply their actual maxima from the character sheet.
export const slotLimit = 99;
export const slotChange = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('set'), limits: z.array(z.int().min(0).max(slotLimit)).length(slotLevels) }),
  z.strictObject({ kind: z.enum(['spend', 'restore']), level }),
  z.strictObject({ kind: z.literal('restoreAll') }),
]);
export type SlotChange = z.infer<typeof slotChange>;
export type SpellSlots = {
  revision: number;
  levels: { level: number; current: number; max: number }[];
};

// Table policy for manual edits. Keep expenditure, start a new level full.
// PHB 2014 pp. 164–165. Class progression comes from the sheet.
export function configureSlots(levels: SpellSlots['levels'], limits: number[]): SpellSlots['levels'] {
  return limits.flatMap((max, index) => {
    if (!max) return [];
    const level = index + 1;
    const old = levels.find(row => row.level === level);
    const spent = old ? old.max - old.current : 0;
    return [{ level, current: Math.max(0, max - spent), max }];
  });
}

