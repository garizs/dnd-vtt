import { z } from 'zod';
import type { Token } from './protocol.ts';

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

// SRD 5.1 p. 100. The player chooses the slot actually used, including when
// upcasting. Restoring all expended slots is a manual long-rest operation.
export function applySlots(token: Token, revision: number, change: SlotChange): 'access' | 'stale' | undefined {
  if (token.kind !== 'hero') return 'access';
  if (revision !== (token.slots?.revision ?? 0)) return 'stale';
  let levels = token.slots?.levels ?? [];
  if (change.kind === 'set') {
    levels = configureSlots(levels, change.limits);
  } else if (change.kind === 'restoreAll') {
    if (!levels.some(row => row.current < row.max)) return 'access';
    levels = levels.map(row => ({ ...row, current: row.max }));
  } else {
    const slot = levels.find(row => row.level === change.level);
    if (!slot) return 'access';
    const current = slot.current + (change.kind === 'spend' ? -1 : 1);
    if (current < 0 || current > slot.max) return 'access';
    levels = levels.map(row => row === slot ? { ...row, current } : row);
  }
  // Keep the revision even after clearing the last level to reject delayed edits.
  token.slots = { revision: revision + 1, levels };
}
