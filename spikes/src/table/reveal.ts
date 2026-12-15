import { z } from 'zod';
import type { Creature } from './bestiary.ts';
import type { Token } from './protocol.ts';

// Missing settings mean a legacy token: display only name, avatar and defeat.
const flag = z.boolean().optional();
export const reveal = z.strictObject({
  name: flag, portrait: flag, health: z.enum(['hidden', 'status', 'bar', 'exact']).optional(),
  ac: flag, speeds: flag, defenses: flag, attacks: flag, features: flag, conditions: flag,
});
const line = (limit: number) => z.string().trim().max(limit).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u).optional();
export const dossier = z.strictObject({ defenses: line(400), features: line(800), conditions: line(160) });
export type Reveal = z.infer<typeof reveal>;
export type Dossier = z.infer<typeof dossier>;
export type Enemy = Dossier & {
  hp?: { mode: 'status'; value: 'whole' | 'wounded' | 'defeated' }
    | { mode: 'bar'; percent: number }
    | { mode: 'exact'; current: number; max: number };
  ac?: number;
  speeds?: { walk: number } & Creature['speeds'];
  attacks?: Creature['attacks'];
};

// Whitelist every field. Never send a source id, the GM's free-form note,
// temporary HP, or the settings themselves. The bar is deliberately coarse.
export function enemyFor(token: Token): Enemy | undefined {
  const r = token.reveal;
  if (token.kind !== 'mob' || !r) return;
  const result: Enemy = {};
  const hp = token.health;
  if (r.health === 'status' && (token.defeated || hp?.max)) {
    result.hp = { mode: 'status', value: token.defeated ? 'defeated' :
      hp?.current === hp?.max ? 'whole' : 'wounded' };
  } else if (r.health === 'bar' && hp?.max) {
    result.hp = { mode: 'bar', percent: hp.current === hp.max ? 100 :
      hp.current === 0 ? 0 : Math.max(10, Math.min(90, 10 * Math.round(10 * hp.current / hp.max))) };
  } else if (r.health === 'exact' && hp?.max) {
    result.hp = { mode: 'exact', current: hp.current, max: hp.max };
  }
  const stats = token.stats;
  if (r.ac && stats?.ac != null) result.ac = stats.ac;
  if (r.speeds && token.movement) {
    const speeds = stats?.creature?.speeds;
    result.speeds = { walk: token.movement.speed };
    for (const k of ['fly', 'swim', 'burrow', 'climb'] as const) {
      if (speeds?.[k] != null) result.speeds[k] = speeds[k];
    }
  }
  if (r.attacks && stats?.creature?.attacks.length) {
    result.attacks = stats.creature.attacks.map(({ name, hit, damage, reach }) =>
      reach == null ? { name, hit, damage } : { name, hit, damage, reach });
  }
  const notes = token.dossier;
  if (r.features && notes?.features) result.features = notes.features;
  if (r.defenses && notes?.defenses) result.defenses = notes.defenses;
  if (r.conditions) {
    const text = [token.actions?.prone && 'Лёжа', notes?.conditions].filter(Boolean).join(' · ');
    if (text) result.conditions = text;
  }
  return Object.keys(result).length ? result : undefined;
}
