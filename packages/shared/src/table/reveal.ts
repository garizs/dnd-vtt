import type { Condition } from '@garizs/dnd-core/mechanic';
import { z } from 'zod';
import type { Creature } from './bestiary.ts';
import { conditionsOf, marked, statesOf } from './effects.ts';
import type { Side } from './footprint.ts';
import type { Health } from './health.ts';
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
// Числа спутника открыты группе только у своих. Враг тоже может призвать духа.
export const summonReveal = (side: Side): Reveal => side === 'party'
  ? { name: true, health: 'exact', ac: true } : { name: true, health: 'hidden', ac: false };

export type Dossier = z.infer<typeof dossier>;
export type Enemy = Dossier & {
  hp?: { mode: 'status'; value: 'whole' | 'wounded' | 'defeated' }
    | { mode: 'bar'; percent: number }
    | { mode: 'exact'; current: number; max: number };
  ac?: number;
  speeds?: { walk: number } & Creature['speeds'];
  attacks?: Creature['attacks'];
};

export const immobilizingConditions = [
  ['grappled', 'Схвачен'], ['restrained', 'Опутан'], ['paralyzed', 'Парализован'],
  ['stunned', 'Ошеломлён'], ['unconscious', 'Без сознания'], ['petrified', 'Окаменел'],
] as const;
/** All 14 states in the order they are shown. Fear is the last one, after exhaustion and the load. */
export const stateNames: readonly (readonly [Condition, string])[] = [
  ['prone', 'Лёжа'], ...immobilizingConditions,
  ['blinded', 'Ослеплён'], ['charmed', 'Очарован'], ['deafened', 'Оглох'], ['incapacitated', 'Недееспособен'],
  ['invisible', 'Невидим'], ['poisoned', 'Отравлен'], ['frightened', 'Испуг'],
];

// The only public description of a condition is its name. Neither a level,
// a source reference nor the size of a dragged creature belongs on the card.
export function conditionText(token: Token) {
  // Zero hit points are shown by the hit points themselves.
  const states = statesOf(marked(token)), { exhaustion, dragging } = conditionsOf(token) ?? {};
  // Прочие сами означают недееспособность (PHB, с. 290–292).
  const helpless = (['paralyzed', 'petrified', 'stunned', 'unconscious'] as const).some(key => states.includes(key));
  const names = stateNames.flatMap(([key, name]) => states.includes(key) && !(helpless && key === 'incapacitated') ? [name] : []);
  const fear = states.includes('frightened') && names.pop();
  return [...names, exhaustion && 'Истощение', dragging && 'Тащит существо', fear,
    token.kind === 'mob' && token.dossier?.conditions].filter(Boolean).join(' · ');
}

// Legacy zero HP can mean an unknown maximum. Avoid a misleading empty
// gauge, and never copy a source object that could include temporary HP.
export function exactHealth(hp?: Pick<Health, 'current' | 'max'>) {
  if (!hp || !Number.isSafeInteger(hp.max) || hp.max <= 0 || !Number.isSafeInteger(hp.current)) return;
  return { mode: 'exact' as const, current: Math.max(0, Math.min(hp.current, hp.max)), max: hp.max };
}

// Whitelist every field. Never send a source id, the GM's free-form note,
// temporary HP, or the settings themselves. The bar is deliberately coarse.
export function enemyFor(token: Token): Enemy | undefined {
  const r = token.reveal;
  if (token.kind !== 'mob' || !r) return;
  const result: Enemy = {};
  const hp = exactHealth(token.health);
  if (r.health === 'status' && (token.defeated || hp)) {
    result.hp = { mode: 'status', value: token.defeated ? 'defeated' :
      hp?.current === hp?.max ? 'whole' : 'wounded' };
  } else if (r.health === 'bar' && hp) {
    result.hp = { mode: 'bar', percent: hp.current === hp.max ? 100 :
      hp.current === 0 ? 0 : Math.max(10, Math.min(90, 10 * Math.round(10 * hp.current / hp.max))) };
  } else if (r.health === 'exact' && hp) {
    result.hp = hp;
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
    const text = conditionText(token);
    if (text) result.conditions = text;
  }
  return Object.keys(result).length ? result : undefined;
}
