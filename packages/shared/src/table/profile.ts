import { itemMechanics, extraDamage } from '@garizs/dnd-core/schema';
import { speedAfterExhaustion } from '@garizs/dnd-core/character';
import { z } from 'zod';
import { movementConditions, movementSpeeds } from './movement-speed.ts';
import { formulaLimit, parseFormula } from './dice.ts';
import { healthLimit } from './health.ts';
import { slotLevels, slotLimit } from './slots.ts';

// The table socket also carries maps. Give a private sheet snapshot its own
// budget and reject oversized lists before Zod walks individual entries.
const maxProfileBytes = 192 * 1024;
const encoder = new TextEncoder();
function fitsProfile(value: unknown) {
  try {
    const json = JSON.stringify(value);
    return !!json && json.length <= maxProfileBytes && encoder.encode(json).length <= maxProfileBytes;
  } catch {
    return false;
  }
}
const list = <T extends z.ZodType>(item: T, limit: number) =>
  z.custom<z.input<T>[]>(v => Array.isArray(v) && v.length <= limit).pipe(z.array(item));

// A source can be compound, e.g. owner:feat:magic-initiate or act:trait:luck#1.
const id = z.string().max(128, { abort: true }).regex(/^[a-zA-Z0-9_-]+(?:[.:#][a-zA-Z0-9_-]+)*$/)
  .refine(key => key.split(/[.:#]/).every(part => part !== 'prototype' && !Object.hasOwn(Object.prototype, part)));
export { id as profileId };
// Signed values, counter caps and list sizes are transport bounds. The sheet
// derives the actual bonuses and feature budgets before binding.
const bonus = z.int().min(-999).max(999);
// PHB 2014 pp. 173–179. Six abilities and eighteen skills.
const stat = z.enum(['str', 'dex', 'con', 'int', 'wis', 'cha']);
const skill = z.enum([
  'acrobatics', 'animal-handling', 'arcana', 'athletics', 'deception', 'history', 'insight', 'intimidation',
  'investigation', 'medicine', 'nature', 'perception', 'performance', 'persuasion', 'religion',
  'sleight-of-hand', 'stealth', 'survival',
]);
const economy = z.enum(['action', 'bonus', 'reaction', 'free', 'none', 'passive']);
const points = z.int().min(0).max(healthLimit);
const counter = z.int().min(0).max(9999);
const times = z.int().min(1).max(99);
// PHB 2014 p. 197. Stabilization resets the successes and failures.
const marks = z.int().min(0).max(3);
export const deathSaves = z.strictObject({ ok: marks, fail: marks, stable: z.boolean().optional() })
  .refine(s => !(s.fail === 3 && (s.stable || s.ok === 3)));
const resource = z.strictObject({
  id, max: counter, used: counter, reset: z.enum(['short', 'long']), unlimited: z.boolean(),
}).refine(r => r.unlimited || r.used <= r.max);

// SRD 5.1 pp. 100–101. Level zero is for cantrips, never a slot.
const spellLevel = z.int().min(0).max(slotLevels);
const slot = spellLevel.min(1);
const slotCount = z.int().min(0).max(slotLimit);
const counts = list(slotCount, slotLevels).refine(rows => rows.length === slotLevels);
const slots = z.strictObject({ max: counts, used: counts })
  .refine(s => s.used.every((used, index) => used <= s.max[index]!));
// PHB 2014 pp. 106–107. The sheet supplies the warlock's shared slot
// level and capacity. The wire format does not contain class levels.
const pact = z.strictObject({ level: slot, max: slotCount.min(1), used: slotCount })
  .refine(p => p.used <= p.max);

// PHB 2014 pp. 7, 194. The sheet also formats flat damage (including zero
// and negative modifiers), which is not a roll and needs no dice.
const reach = z.int().positive().max(9999);
const attack = z.strictObject({
  id, toHit: bonus, critFrom: z.int().min(1).max(20), offHand: z.boolean(),
  reach: reach.optional(),
  range: z.strictObject({ normal: reach, long: reach.optional() })
    .refine(r => r.long == null || r.long >= r.normal).optional(),
  damageType: id.optional(),
  magical: z.boolean().optional(),
  extraDamage: extraDamage.optional(),
  damage: z.string().max(formulaLimit).regex(/^[0-9кКdD +−-]+$/)
    .refine(value => /^[-−]?\d{1,4}$/.test(value) || !!parseFormula(value)),
});
const ability = z.strictObject({
  id, economy, perTurn: times.nullable(), addsAction: z.boolean(),
  // Earlier v1 profiles only provided the card ID (usually key#index).
  key: id.optional(), grants: z.int().min(0).max(99).optional(),
  cost: z.union([z.strictObject({ res: id, n: counter }), z.strictObject({ slot })]).nullable(),
});
// PHB 2014 p. 205. The sheet computes spell attack (proficiency + ability
// modifier) and save DC (8 + those bonuses), including applicable effects.
const spell = z.strictObject({
  id, classId: id, level: spellLevel, economy, concentration: z.boolean(), attack: bonus.nullable(),
  mod: bonus.optional(),
  manual: z.boolean().optional(),
  save: z.strictObject({ ability: stat, dc: z.int().min(0).max(999) }).nullable(),
  resourceId: id.nullable(), fixedSlot: slot.nullable(), ritual: z.boolean(), ritualOnly: z.boolean(),
  feature: z.enum(['mastery', 'signature']).nullable(),
}).refine(s => !s.ritualOnly || s.ritual)
  .refine(s => s.fixedSlot === null ? s.resourceId === null : s.resourceId !== null && s.level > 0 && s.fixedSlot >= s.level);

const uniqueIds = (rows: { id: string }[]) => new Set(rows.map(row => row.id)).size === rows.length;
// A file receipt, never a seat credential. The GM approves each handoff.
export const transferId = z.string().min(6).max(128).regex(/^[A-Za-z0-9_-]+$/);
// Wire/storage bounds, independent of level or rulebook economy. Only
// player-defined descriptions travel. Private item notes remain in the PWA.
export const balance = z.int().min(0).max(1_000_000_000);
export const money = z.strictObject({ cp: balance, sp: balance, ep: balance, gp: balance, pp: balance });
const item = z.strictObject({
  uid: z.string().min(1).max(128).regex(/^[A-Za-z0-9_:-]+$/),
  baseId: id.nullable(), magicId: id.nullable(),
  custom: z.strictObject({
    name: z.string().min(1).max(128), desc: z.string().max(2048).optional(),
    weight: z.number().min(0).max(1_000_000).optional(),
  }).nullable(),
  stats: itemMechanics.optional(),
  qty: z.int().positive().max(1_000_000),
  equipped: z.boolean(), attuned: z.boolean(),
  twoHanded: z.boolean().optional(), offHand: z.boolean().optional(),
}).refine(i => !!i.custom !== !!(i.baseId || i.magicId));
export const inventory = list(item, 512).refine(items => new Set(items.map(i => i.uid)).size === items.length);
const possessions = { inventory: inventory.optional(), money: money.optional(), xp: balance.optional() };
function completePossessions(value: { inventory?: unknown; money?: unknown; xp?: number; transferId?: string }) {
  // Pre-transfer profiles never carried a pack. A new export must round-trip
  // using the strict result format expected by the personal sheet.
  if (value.inventory === undefined) return !value.transferId && value.money === undefined && value.xp === undefined;
  return value.money !== undefined && value.xp !== undefined;
}
const profile = z.strictObject({
  version: z.literal(1), characterId: id,
  transferId: transferId.optional(),
  ...possessions,
  name: z.string().min(1).max(32).regex(/^[^\x00-\x1f\x7f-\x9f\u2028\u2029]+$/).refine(name => name === name.trim()),
  level: z.int().min(1).max(20), // PHB 2014 p. 15, Character Advancement
  speed: z.int().min(0).max(999), ac: z.int().min(0).max(999), initiative: bonus,
  resistances: list(id, 64).optional(),
  // Optional reference fields on v1 profiles. The sheet catalogue currently
  // offers only these two sizes, both occupying a single map cell.
  size: z.enum(['small', 'medium']).optional(),
  passivePerception: bonus.optional(),
  darkvision: z.int().min(0).max(999).optional(),
  travel: z.strictObject({
    walk: z.int().min(0).max(999),
    speeds: movementSpeeds.optional(),
    conditions: movementConditions.omit({ dragging: true }).optional(),
  }).optional(),
  // PHB 2014 pp. 196–198. Temporary HP are independent of the current HP cap.
  hp: z.strictObject({ current: points, max: points.min(1), temp: points }).refine(hp => hp.current <= hp.max),
  deathSaves: deathSaves.optional(),
  inspiration: z.boolean().optional(), // PHB 2014 p. 125. Only the initial binding imports the sheet's flag.
  slots, pact: pact.nullable(), resources: list(resource, 128).refine(uniqueIds),
  checks: z.record(stat, bonus), saves: z.record(stat, bonus), skills: z.record(skill, bonus),
  attacksPerAction: times, attacks: list(attack, 64).refine(uniqueIds), abilities: list(ability, 256).refine(uniqueIds),
  spells: list(spell, 512),
  // The character may have changed prepared spells since casting this one.
  concentration: z.strictObject({ id, slot: spellLevel }).nullable(),
}).refine(completePossessions).refine(p => {
  // PHB 2014 pp. 7, 291. The sheet already displays the exhausted walking speed.
  if (p.travel) {
    const level = p.travel.conditions?.exhaustion ?? 0;
    const walk = speedAfterExhaustion(p.travel.walk, level);
    if (walk !== p.speed) return false;
  }
  const resources = new Set(p.resources.map(r => r.id));
  if (p.abilities.some(({ cost }) => cost && 'res' in cost && !resources.has(cost.res))) return false;
  const sources = new Set<string>();
  for (const s of p.spells) {
    // Match dnd-sheet's spellListKey. A second source for the same spell is valid.
    const key = [s.classId, s.id, s.resourceId].join(':');
    if (sources.has(key) || (s.resourceId && !resources.has(s.resourceId))) return false;
    sources.add(key);
    if (p.concentration?.id === s.id && (!s.concentration || p.concentration.slot < s.level)) return false;
    // PHB 2014 p. 115, SRD 5.1 pp. 53–54. Total level is a necessary
    // bound. The sheet checks wizard level and spellbook selections.
    if (s.feature && (s.classId !== 'wizard' || s.resourceId)) return false;
    if (s.feature === 'mastery' && (p.level < 18 || ![1, 2].includes(s.level))) return false;
    if (s.feature === 'signature' && (p.level < 20 || s.level !== 3 || !resources.has('signature-spell:' + s.id))) return false;
  }
  return true;
});

export const heroProfile = z.unknown().refine(fitsProfile).pipe(profile);
export type HeroProfile = z.infer<typeof heroProfile>;

/** A closed evening contains only fields owned by the table. Do not export
 * whole bindings, sockets, per-turn state, other sheets, or private rolls. */
export const resultConditions = ['grappled', 'restrained', 'paralyzed', 'stunned', 'unconscious', 'petrified', 'prone'] as const;
export const sessionResult = z.strictObject({
  kind: z.literal('dnd-result'), version: z.literal(1),
  characterId: id, transferId, name: profile.shape.name,
  inventory, money, xp: balance,
  hp: profile.shape.hp, deathSaves: deathSaves.optional(), inspiration: z.boolean(),
  exhaustion: movementConditions.shape.exhaustion,
  slotsUsed: counts, pactUsed: slotCount,
  resources: list(z.strictObject({ id, used: counter }), 128).refine(uniqueIds),
  conditions: z.array(z.enum(resultConditions))
    .max(7).refine(flags => new Set(flags).size === flags.length),
  concentration: profile.shape.concentration,
}).refine(r => r.hp.current ? !r.deathSaves : !r.concentration);
export type SessionResult = z.infer<typeof sessionResult>;
