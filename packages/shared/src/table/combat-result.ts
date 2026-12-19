import type { DamagePart } from '@garizs/dnd-core/combat';
import type { rollDice } from './dice.ts';

export type CombatRoll = NonNullable<ReturnType<typeof rollDice>> | { kind: 'fixed' | 'physical'; total: number };

/** A missing amount leaves HP untouched until the GM resolves this target.
 * A known miss or immunity has amount zero. No AC, DC, health or position
 * belongs in a roll. Pending details are for the GM only. */
export type CombatResult = {
  id: string;
  attack?: CombatRoll;
  hit?: boolean;
  critical?: boolean;
  save?: CombatRoll;
  saved?: boolean;
  damage?: CombatRoll;
  /** Raw rolls only, no private target defenses. */
  damageParts?: DamagePart[];
  healing?: CombatRoll;
  amount?: number;
  pending?: string;
};

export type CombatResolution = {
  shared?: CombatRoll;
  pending?: string;
  results: CombatResult[];
};

/** Short-lived view. The server selects all recipients and visible targets
 * before publishing. The shared area roll is independent of target count. */
export type CombatEvent = {
  /** GM only, from the active scene, even when another location is being prepared. */
  participants?: { id: string; name: string; hidden?: boolean }[];
  /** GM only. Follow-up outside this instantaneous HP calculation. */
  rider?: string;
  id: string;
  actor: string;
  label: string;
  private?: boolean;
  /** A common damage roll for selected targets cannot stand alone like an area. */
  targeted?: true;
  shared?: CombatRoll;
  pending?: string;
  results: (CombatResult & { absorbed?: number; applied?: number })[];
  undone?: boolean;
};
