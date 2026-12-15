import { z } from 'zod';
import { parseFormula } from './dice.ts';
import type { LibraryInput } from './library.ts';

export const sizeNames = {
  tiny: 'Крошечный', small: 'Маленький', medium: 'Средний',
  large: 'Большой', huge: 'Огромный', gargantuan: 'Громадный',
} as const;
const distance = z.int().min(0).max(999);
const modifier = z.int().min(-99).max(99);
const label = z.string().trim().regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u);
export const monsterId = z.string().regex(/^[a-z0-9-]{1,80}$/);
const attack = z.strictObject({
  name: label.min(1).max(80), hit: modifier, reach: distance.optional(),
  // A grapple may deal no immediate damage. A fixed amount needs no die.
  damage: z.string().trim().max(64).refine(value => /^\d{0,4}$/.test(value) || !!parseFormula(value)),
});

// The original reference is only for consulting the English stat block.
// The GM can change every value used in play independently of that source.
// Walking speed, HP, AC and reach already live on tokens and templates.
export const creature = z.strictObject({
  srd: monsterId.optional(),
  size: z.enum(['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan']),
  type: label.max(50), initiative: modifier, darkvision: distance,
  speeds: z.strictObject({
    fly: distance.optional(), swim: distance.optional(), climb: distance.optional(), burrow: distance.optional(),
  }),
  attacks: z.array(attack).max(24),
});
export type Creature = z.infer<typeof creature>;
export type MobTemplate = Extract<LibraryInput, { kind: 'mob' }>;
export type MonsterSummary = {
  id: string; name: string; english: string; type: string; size: string;
  cr: string; page: number; ac: number; hp: number;
};
export type MonsterDetails = { summary: MonsterSummary; mob: MobTemplate; text: string };
