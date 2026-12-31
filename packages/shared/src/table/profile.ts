import { validBlade } from '@garizs/dnd-core/weapons';
import { permanentCompanions } from '@garizs/dnd-core/companions';
import { chargePool, maximum } from '@garizs/dnd-core/data/artificerCharges';
import { cosmic, cosmicDie } from '@garizs/dnd-core/data/rollAid';
import { recoveryRule } from '@garizs/dnd-core/data/restActs';
import { recoveryLimit } from '@garizs/dnd-core/rest';
import { conditions } from '@garizs/dnd-core/data/states';
import { damageTypes } from '@garizs/dnd-core/items';
import { fitsWeaponDamage, itemDice, itemMechanics, strikeDamage } from '@garizs/dnd-core/schema';
import { speedAfterExhaustion } from '@garizs/dnd-core/character';
import { isEffectList, plainEffect } from '@garizs/dnd-core/legacy';
import type { ActiveEffect } from '@garizs/dnd-core/mechanic';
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
/** Сколько героев помнит кампания: погибшие и ушедшие остаются в ней. Это предел записи, а не группы. */
export const everHeroes = 500;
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
const damage = z.enum(damageTypes);
const points = z.int().min(0).max(healthLimit);
// Личные записи остаются в копии листа. Отсутствие ключа не отменяет прежнюю рану.
const companionHp = z.partialRecord(z.enum(permanentCompanions),
  z.strictObject({ current: points, temp: points })).optional();
const counter = z.int().min(0).max(9999);
const times = z.int().min(1).max(99);
// PHB 2014 p. 197. Stabilization resets the successes and failures.
const marks = z.int().min(0).max(3);
export const deathSaves = z.strictObject({ ok: marks, fail: marks, stable: z.boolean().optional() })
  .refine(s => !(s.fail === 3 && (s.stable || s.ok === 3)));
const copy = z.string().min(1).max(128).regex(/^[A-Za-z0-9_:-]+$/).optional();
const validCopy = (row: { id: string; copy?: string }) => chargePool(row.id) === !!row.copy;
const omen = z.int().min(1).max(cosmic.die).optional();
const validSign = (row: { id: string; omen?: number }) => row.omen === undefined || !!cosmicDie(row);
const portents = z.array(z.strictObject({ face: z.int().min(1).max(20), spent: z.boolean() })).length(2).optional();
const resource = z.strictObject({
  copy, omen, portents, foretold: z.literal(true).optional(),
  id, max: counter, used: counter, reset: z.enum(['short', 'long']), unlimited: z.boolean(),
  // PHB, с. 68, 115. Свой предел восстановленных кругов при меньшем уровне класса.
  recovery: counter.optional(),
}).refine(validSign).refine(validCopy).refine(r => !r.copy || r.max === maximum && !r.unlimited && r.reset === 'long').refine(r => r.unlimited || r.used <= r.max);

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

// What the GM reads and presses while leading the hero for a player: names, drawings and numbers
// of the map, never a description. No rule reads them and they are no part of the build.
const caption = (max: number) => z.string().min(1).max(max).regex(/^[^\x00-\x1f\x7f-\x9f\u2028\u2029]+$/);
const drawing = z.string().max(160).regex(/^[\w:./#-]+$/);
export { drawing, skill, stat };
// Descriptive, like the localized spell label: never changes the resource cost, and distances on the
// map come from tokens. Only 'touch' also finds a friend at hand whom the hero cannot see, see felt in combat.ts.
export const spellRange = z.union([
  z.int().positive().max(10_000_000), z.enum(['self', 'touch', 'sight', 'unlimited', 'special']),
]);
const feet = z.int().min(1).max(999);
const template = z.strictObject({ type: z.enum(['cone', 'cube', 'sphere', 'cylinder', 'line']), size: feet, width: feet.optional() });

// PHB 2014 pp. 7, 194. The sheet also formats flat damage (including zero
// and negative modifiers), which is not a roll and needs no dice.
const formula = z.string().max(formulaLimit).regex(/^[0-9кКdD +−-]+$/)
  .refine(value => /^[-−]?\d{1,4}$/.test(value) || !!parseFormula(value));
// The line the player reads in the aim: «5к8 Запас хитов целей». The sheet has counted every bonus of the hero in it.
// The table reads it to the GM and throws it on the GM's word, and settles nothing by it.
const dicePart = z.strictObject({
  formula, kind: z.enum(['damage', 'heal', 'temp', 'other']), type: id.optional(), times: z.int().min(2).max(99).optional(),
  label: caption(120).optional(), note: caption(200).optional(),
  /** additive: a die for a blow still to come. conditional: not at the moment of casting. half: what a successful save leaves. */
  additive: z.literal(true).optional(), conditional: z.literal(true).optional(), half: z.literal(true).optional(),
});
/** From which circle of the slot the line is like this. */
const diceRows = list(z.strictObject({ level: spellLevel, parts: list(dicePart, 8) }), slotLevels + 1).refine(rows => rows.length > 0);
const reach = z.int().positive().max(9999);
const attack = z.strictObject({
  // What the owner calls the weapon: a caption for the journal, the questions and the shared screen.
  name: caption(120).optional(),
  pactWeapon: z.literal(true).optional(), id, toHit: bonus, critFrom: z.int().min(1).max(20), offHand: z.boolean(), twoHanded: z.literal(true).optional(),
  reach: reach.optional(), martial: z.literal(true).optional(), monkWeapon: z.literal(true).optional(),
  // Given by an ability, see cardAttacks in Core: a fist with other numbers, a spell in place of a blow, only under this effect of the hero, only by this card.
  unarmed: z.literal(true).optional(), spell: z.literal(true).optional(), during: id.optional(), card: id.optional(), marks: list(z.enum(['kensei', 'enhanced', 'bonded', 'bow', 'finesse', 'thrown', 'hurled', 'heavy', 'sharp', 'great']), 9).optional(),
  range: z.strictObject({ normal: reach, long: reach.optional() })
    .refine(r => r.long == null || r.long >= r.normal).optional(),
  /** Бьёт бонусным действием, когда этой атакой в действии «Атака» уже били: второй психический клинок, TCE RU, с. 64. */
  follows: id.optional(),
  /** Только в действии «Атака», а не вслед, в ответ или подготовкой: психические клинки, TCE RU, с. 64. */
  attackOnly: z.literal(true).optional(),
  /** Вид оружия и характеристика, от которой удар: «Дубинка», PHB RU, с. 224, и «Луч слабости», с. 236. */
  base: id.optional(), ability: stat.optional(),
  damageType: id.optional(),
  magical: z.boolean().optional(),
  extraDamage: strikeDamage.optional(),
  damage: formula,
  art: drawing.optional(),
});
const strikes = list(id, 64).refine(ids => new Set(ids).size === ids.length);
// The card waits for a hit of the hero and is not used by itself: Divine Smite, PHB 2014 p. 85, the maneuvers, p. 74.
// near, thrown: the attacks it follows, struck with and thrown. granted: the attacks it follows only as a strike the
// card «by» has given, Open Hand Technique after Flurry of Blows, p. 79. any: a hit by a spell will do as well.
// crit: only a critical one. down: also when it has brought a creature to 0 hit points. That is no addition to the hit but
// a deed of its own until the end of the turn: the bonus attack of Great Weapon Master, p. 167.
// The sheet of an earlier build does not say.
const afterHit = z.strictObject({
  /** Сложность из листа, только для сервера и ГМа. */ dc: z.int().min(1).max(99).optional(),
  near: strikes, thrown: strikes, granted: list(z.strictObject({ by: id, attacks: strikes }), 16).optional(),
  any: z.literal(true).optional(), crit: z.literal(true).optional(), down: z.literal(true).optional(),
});
const ability = z.strictObject({
  id, economy, perTurn: times.nullable(), addsAction: z.boolean(),
  // Earlier v1 profiles only provided the card ID (usually key#index).
  given: z.literal(true).optional(),
  key: id.optional(), grants: z.int().min(0).max(99).optional(),
  // most: the player pays from n up to so many units at once and gets as many dice: Healing Light.
  cost: z.union([z.strictObject({ res: id, n: counter, most: counter.optional(), pact: z.int().min(1).max(5).optional() }).refine(cost => cost.most === undefined || cost.most >= cost.n), z.strictObject({ slot })]).nullable(),
  // Takes the place of one attack of the Attack action: Grapple, Shove. The sheet of an earlier build does not say,
  // and planAbility in Core knows such a card by its key.
  replacesAttack: z.literal(true).optional(), incompatible: z.literal(true).optional(),
  // The key of the basic action it performs: Patient Defense is Dodge. Several leave the choice to every use:
  // Cunning Action. The sheet of an earlier build does not say.
  does: z.union([id, list(id, 8).refine(ways => ways.length > 1 && new Set(ways).size === ways.length)]).optional(),
  name: caption(120).optional(), art: drawing.optional(),
  aim: z.strictObject({ range: spellRange, aoe: template.optional(), harmful: z.boolean() }).optional(),
  dice: diceRows.optional(),
  after: afterHit.optional(),
  wild: z.strictObject({ level: z.int().min(2).max(20), moon: z.boolean() }).optional(),
  /** Уровень класса для Божественного канала из листа. */ channel: z.int().min(1).max(20).optional(), channelDC: z.int().min(1).max(99).optional(),
  /** Уровень класса и сложность для умения, которое стол проводит сам, см. featureActs в Core. */ made: z.strictObject({ level: z.int().min(1).max(20), dc: z.int().min(1).max(99).optional(), /** Характеристика спасброска, как на карточке. */ save: stat.optional() }).optional(),
});
const boost = z.strictObject({ id: z.string().min(1).max(160), name: caption(120), on: z.enum(['damage', 'heal', 'check', 'reach']), feet: z.int().min(5).max(600).optional(), times: z.int().min(2).max(4).optional(), plus: bonus.optional(), type: damage.optional(), once: z.literal(true).optional(),
  highest: z.literal(true).optional(), self: points.optional(), halves: z.literal(true).optional(), protect: z.number().int().min(1).max(slotLevels + 1).optional(), note: caption(400).optional() });
// PHB 2014 p. 205. The sheet computes spell attack (proficiency + ability
// modifier) and save DC (8 + those bonuses), including applicable effects.
const spell = z.strictObject({
  id, classId: id, level: spellLevel, economy, concentration: z.boolean(), attack: bonus.nullable(),
  mod: bonus.optional(),
  /** With which ability it is cast. XGE RU, с. 166: «Великое древо» helps the attacks made with one ability and not with another. */ ability: stat.optional(),
  /** PHB RU, с. 233, 273. The check with the casting ability, with what the sheet adds to every check of it. */ check: bonus.optional(),
  manual: z.boolean().optional(),
  // What the features of the hero make of the spell, by the circle of the slot: Agonizing Blast, Disciple of Life. Core lays it
  // over the record of the catalogue, see boosts.ts.
  boosts: list(z.strictObject({ level: spellLevel, list: list(boost, 16) }), slotLevels + 1).refine(rows => rows.length > 0).optional(),
  // The same for the healing alone, as the sheet of an earlier build sends it.
  healing: list(z.strictObject({ level: spellLevel, plus: bonus, highest: z.literal(true).optional(), self: points.optional() }), slotLevels)
    .refine(rows => rows.length > 0).optional(),
  save: z.strictObject({ ability: stat, dc: z.int().min(0).max(999) }).nullable(),
  /** PHB RU, с. 236. «Луч слабости»: накладывают атакой, а спасбросок приходит потом. Сложность заклинателя, когда save пуст. */
  dc: z.int().min(0).max(999).optional(),
  resourceId: id.nullable(), fixedSlot: slot.nullable(), ritual: z.boolean(), ritualOnly: z.boolean(),
  feature: z.enum(['mastery', 'signature']).nullable(),
  // The ability of the hero that casts it: «Техника тени». The price and the moment are those of its card, see cardSpells in Core.
  card: id.optional(),
  name: caption(120).optional(), range: spellRange.optional(), aoe: template.optional(), dice: diceRows.optional(),
}).refine(s => !s.ritualOnly || s.ritual)
  .refine(s => s.fixedSlot === null ? s.resourceId === null : s.resourceId !== null && s.level > 0 && s.fixedSlot >= s.level);

// What is active on the hero at home: a shield of faith, wild shape, poison. A caption for
// the GM, no rule reads it. `concentration` names what the effect hangs on, `rest` the lightest rest that ends it.
// `art` draws it, `mark`: the hero himself is another one meanwhile, and his figure carries the sign.
// `total`: not an effect of its own but the numbers of all the others together.
const effectLabel = z.strictObject({ name: caption(120), detail: caption(400).optional(), concentration: id.optional(),
  art: drawing.optional(), mark: z.literal(true).optional(), rest: z.enum(['short', 'long']).optional(), total: z.literal(true).optional() });
/** What a feature or a thing of the hero always does to his own rolls: «Дикий инстинкт», PHB RU p. 49. The list is in Core, data/ownMods. */
const ownWhen = z.strictObject({ chase: z.literal(true).optional(), magic: z.literal(true).optional(), focused: z.literal(true).optional(), pack: z.literal(true).optional(), capable: z.literal(true).optional() }).optional();
const ownMod = z.strictObject({ label: caption(128), mod: z.union([
  z.strictObject({ to: list(z.enum(['attack', 'save', 'check', 'initiative', 'death', 'concentration', 'damage']), 7), ability: stat.optional(),
    skill: list(skill, 18).optional(), versus: list(z.union([z.enum(conditions), z.enum(['poison', 'alone'])]), 16).optional(), least: z.int().min(1).max(20).optional(), reroll: list(z.int().min(1).max(20), 20).optional(),
    flat: z.int().min(-20).max(20).optional(), mode: z.enum(['advantage', 'disadvantage']).optional(), when: ownWhen }),
  z.strictObject({ against: z.literal('attack'), mode: z.literal('disadvantage'), when: ownWhen }),
  z.strictObject({ stat: z.literal('ac'), flat: z.int().min(-20).max(20), when: ownWhen }),
  z.strictObject({ conditionImmune: list(z.enum(conditions), 16) }),
  z.strictObject({ soak: z.int().min(1).max(20) }),
]) });
// The effects themselves, in the form Core calculates with. Foreign properties stay behind.
const effects = z.custom<ActiveEffect[]>(v => isEffectList(v) && v.length <= 100).transform(rows => rows.map(plainEffect));

const uniqueIds = (rows: { id: string }[]) => new Set(rows.map(row => row.id)).size === rows.length;
/** The number of a file with a hero. The first one he has come with stays his at the table: the phones keep their keys
 * under it. Never a key itself. */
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
  // What the owner calls his thing and writes about it. No rule reads it, and nobody else is shown an inventory.
  // Absent in what an earlier build has sent, so its silence takes no name away.
  own: z.strictObject({
    name: z.string().trim().min(1).max(128).optional(), weight: z.number().min(0).max(1_000_000).optional(),
    effect: z.string().max(2048).optional(), effectDice: itemDice.optional(),
  }).optional(),
  qty: z.int().positive().max(1_000_000),
  equipped: z.boolean(), attuned: z.boolean(),
  twoHanded: z.boolean().optional(), offHand: z.boolean().optional(),
}).refine(i => !!i.custom !== !!(i.baseId || i.magicId));
export const inventoryLimit = 512;
export const inventory = list(item, inventoryLimit).refine(items => new Set(items.map(i => i.uid)).size === items.length);
const possessions = { inventory: inventory.optional(), money: money.optional(), xp: balance.optional() };
function completePossessions(value: { inventory?: unknown; money?: unknown; xp?: number; transferId?: string }) {
  // Pre-transfer profiles never carried a pack. A new export must round-trip
  // using the strict result format expected by the personal sheet.
  if (value.inventory === undefined) return !value.transferId && value.money === undefined && value.xp === undefined;
  return value.money !== undefined && value.xp !== undefined;
}
const profile = z.strictObject({
  vessel: z.enum(['held', 'stored', 'lost']).optional(),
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
  companionHp,
  hp: z.strictObject({ current: points, max: points.min(1), temp: points }).refine(hp => hp.current <= hp.max),
  deathSaves: deathSaves.optional(),
  inspiration: z.boolean().optional(), // PHB 2014 p. 125. Only the initial binding imports the sheet's flag.
  slots, pact: pact.nullable(), resources: list(resource, 128).refine(uniqueIds),
  checks: z.record(stat, bonus), saves: z.record(stat, bonus), skills: z.record(skill, bonus),
  // PHB 2014 p. 93. The companion of a Beast Master as his player wrote it down. Absent: the wolf of Core.
  beast: z.strictObject({ name: z.string().min(1).max(120), attackName: z.string().max(120), ac: z.int().min(1).max(30), max: z.int().min(1).max(150), bonus: z.int().min(-10).max(25), damage: z.string().max(48) }).optional(),
  attacksPerAction: times, attacks: list(attack, 64).refine(uniqueIds), abilities: list(ability, 256).refine(uniqueIds),
  spells: list(spell, 512),
  // The character may have changed prepared spells since casting this one.
  concentration: z.strictObject({ id, slot: spellLevel }).nullable(),
  effectLabels: list(effectLabel, 48).optional(),
  effects: effects.optional(),
  ownMods: list(ownMod, 32).optional(),
  trained: list(skill, 18).optional(),
  // PHB 2014 pp. 14, 144. What is left of the AC without its base: a shield, a ring.
  // Absent in armor, where another base does not apply.
  bare: z.int().min(-99).max(99).optional(),
  mods: z.record(stat, bonus).optional(),
  rage: z.strictObject({ bonus: z.int().min(0).max(99), attacks: list(id, 64), bear: z.boolean(), eagle: z.literal(true).optional(),
    // XGE RU p. 16. The first creature struck in the own turn takes this much more.
    fury: z.strictObject({ dice: z.strictObject({ n: z.int().min(1).max(20), d: z.int().min(2).max(20), plus: z.int().min(0).max(99).optional() }), type: z.enum(damageTypes) }).optional() }).optional(),
  // PHB RU p. 224. The same modifier represents both 4 and 5.
  intelligence: z.int().min(0).max(99).optional(),
  deathless: z.literal('rage').optional(), // XGE RU p. 16. Zero HP do not knock out while raging.
  // PHB RU p. 197. What helps every saving throw helps a death save: a cloak of protection, «Алмазная душа». Absent is zero.
  deathSave: bonus.optional(),
  // PHB RU pp. 58, 66, 84, 114. How many spells each preparing class may have ready and which ones take a place. The
  // others of that class in `spells` are always ready. The table checks a new preparation by it, see preparationExcess.
  prepared: list(z.strictObject({ classId: id, max: counter, ids: list(id, 512) }), 20).refine(rows => new Set(rows.map(row => row.classId)).size === rows.length).optional(),
}).refine(completePossessions).refine(p => {
  // PHB 2014 pp. 7, 291. The sheet already displays the exhausted walking speed.
  if (p.travel) {
    const level = p.travel.conditions?.exhaustion ?? 0;
    const walk = speedAfterExhaustion(p.travel.walk, level);
    if (walk !== p.speed) return false;
  }
  if (p.resources.some(r => r.recovery !== undefined && (!recoveryRule(r.id)?.slotsOf || r.recovery > recoveryLimit(p.level)))) return false;
  const resources = new Set(p.resources.map(r => r.id));
  if (p.abilities.some(card => card.channel && card.channel > p.level || card.wild && card.wild.level > p.level)) return false;
  if (p.abilities.some(({ cost }) => cost && 'res' in cost && !resources.has(cost.res))) return false;
  const cards = new Set(p.abilities.map(card => card.id));
  if (p.attacks.some(weapon => !fitsWeaponDamage(weapon, cards, p.inventory))) return false;
  if (p.spells.some(s => s.card !== undefined && (!cards.has(s.card) || s.resourceId !== null || s.ritualOnly))) return false;
  const sources = new Set<string>();
  for (const s of p.spells) {
    // Match dnd-sheet's spellListKey. A second source for the same spell is valid.
    const key = [s.classId, s.id, s.resourceId, s.card].join(':');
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

// Старые привязки имеют опись и личный выбор, но ещё не имеют отметки у атаки.
export const storedProfile = z.unknown().refine(fitsProfile).pipe(profile);
export const heroProfile = storedProfile.refine(validBlade);
export type HeroProfile = z.infer<typeof heroProfile>;

/** The same spell can come from several sources. */
const spellKey = ({ classId, id, resourceId, card }: HeroProfile['spells'][number]) => [classId, id, resourceId, card].join(':');
/** The profile as an earlier build knows it: without the captions for the GM, without what a card performs, replaces and follows. */
export function uncaptioned<P extends Pick<HeroProfile, 'attacks' | 'abilities' | 'spells'>>(profile: P): P {
  return {
    ...profile,
    attacks: profile.attacks.filter(a => !a.unarmed && !a.spell && !a.card).map(({ name: _name, art: _art, pactWeapon: _bound, twoHanded: _hands, martial: _martial, monkWeapon: _monkWeapon, ...attack }) => attack),
    abilities: profile.abilities.map(({ name: _name, art: _art, aim: _aim, does: _does, replacesAttack: _replaces, incompatible: _incompatible, dice: _dice, after: _after, wild: _wild, channel: _channel, channelDC: _dc, made: _made, cost, ...card }) => ({ ...card, cost: cost && 'res' in cost ? { res: cost.res, n: cost.n } : cost })),
    spells: profile.spells.filter(spell => !spell.card).map(({ name: _name, range: _range, aoe: _aoe, dice: _dice, boosts: _boosts, ...spell }) => spell),
  };
}
/** A hero bound by an earlier build receives from the same sheet what uncaptioned leaves out, and nothing else. */
export function recaption(saved: HeroProfile, incoming: HeroProfile) {
  if (!saved.rage && incoming.rage) saved.rage = incoming.rage;
  const attacks = new Map(incoming.attacks.map(a => [a.id, a])), cards = new Map(incoming.abilities.map(a => [a.id, a]));
  const spells = new Map(incoming.spells.map(s => [spellKey(s), s]));
  // An older phone sends none and must not take away the ones already known.
  // What an ability gives to strike with. An older file has none of it.
  const given = (a: HeroProfile['attacks'][number]) => a.unarmed || a.spell || a.card;
  if (incoming.attacks.some(given)) saved.attacks = [...saved.attacks.filter(a => !given(a)), ...incoming.attacks.filter(given)];
  for (const row of saved.attacks) {
    const { name = row.name, art = row.art, twoHanded = row.twoHanded, martial = row.martial } = attacks.get(row.id) ?? {};
    Object.assign(row, name !== undefined && { name }, art !== undefined && { art }, twoHanded && { twoHanded }, martial && { martial });
  }
  for (const row of saved.abilities) {
    const { name = row.name, art = row.art, aim = row.aim, does = row.does, replacesAttack = row.replacesAttack, incompatible = row.incompatible, dice = row.dice, after = row.after, wild = row.wild, channel = row.channel, channelDC = row.channelDC } = cards.get(row.id) ?? {};
    Object.assign(row, name !== undefined && { name }, art !== undefined && { art }, aim && { aim }, does !== undefined && { does },
      replacesAttack && { replacesAttack }, incompatible && { incompatible }, dice && { dice }, after && { after }, wild && { wild }, channel && { channel }, channelDC && { channelDC });
  }
  // How many units the player may give for a card, whether a warlock slot goes with it, and the spells its abilities cast.
  for (const row of saved.abilities) {
    const cost = cards.get(row.id)?.cost;
    if (row.cost && 'res' in row.cost && cost && 'res' in cost) Object.assign(row.cost, cost.most !== undefined && { most: cost.most }, cost.pact && { pact: cost.pact });
  }
  saved.spells = [...saved.spells.filter(spell => !spell.card), ...incoming.spells.filter(spell => spell.card)];
  for (const row of saved.spells) {
    const { name = row.name, range = row.range, aoe = row.aoe, dice = row.dice, boosts = row.boosts } = spells.get(spellKey(row)) ?? {};
    Object.assign(row, name !== undefined && { name }, range !== undefined && { range }, aoe && { aoe }, dice && { dice }, boosts && { boosts });
  }
}

/** A profile that comes while the things stay as the table has them: a file that is not applied, a new build of the hero.
 * The GM and the shared screen call a weapon what its owner reads in the sheet, so its name stays with the thing.
 * A thing without his words was bound by an earlier build and takes both, the words and the name. */
export function keepNames(saved: HeroProfile, incoming: HeroProfile): HeroProfile {
  const sent = new Map(incoming.inventory?.map(item => [item.uid, item.own]));
  for (const item of saved.inventory ?? []) {
    const own = sent.get(item.uid);
    if (own) item.own ??= own;
  }
  const things = new Map(saved.inventory?.map(item => [item.uid, item])), known = new Map(saved.attacks.map(a => [a.id, a.name]));
  return {
    ...incoming,
    attacks: incoming.attacks.map(({ name: said, ...attack }) => {
      const { own, custom } = things.get(attack.id) ?? {}, written = (own?.name ?? custom?.name)?.slice(0, 120).trim();
      const name = own || custom ? caption(120).safeParse(written).data ?? known.get(attack.id) ?? said : said;
      return { ...attack, ...(name !== undefined && { name }) };
    }),
  };
}

/** A hero going home takes only fields owned by the table. Do not export
 * whole bindings, sockets, per-turn state, other sheets, or private rolls. */
export const resultConditions = ['grappled', 'restrained', 'paralyzed', 'stunned', 'unconscious', 'petrified', 'prone'] as const;
const now = {
  characterId: id, name: profile.shape.name,
  inventory, money, xp: balance,
  hp: profile.shape.hp, deathSaves: deathSaves.optional(), inspiration: z.boolean(),
  exhaustion: movementConditions.shape.exhaustion,
  slotsUsed: counts, pactUsed: slotCount,
  resources: list(z.strictObject({ id, used: counter, copy, omen, portents }).refine(validSign).refine(validCopy), 128).refine(uniqueIds),
  conditions: z.array(z.enum(resultConditions))
    .max(7).refine(flags => new Set(flags).size === flags.length),
  concentration: profile.shape.concentration,
  // Everything that acts on the hero, with the rounds counted from the moment the file is made. An
  // earlier build has only the conditions and the concentration above.
  effects: effects.optional(),
};
type Now = { hp: { current: number }; deathSaves?: unknown; concentration: unknown };
const standing = (r: Now) => r.hp.current ? !r.deathSaves : !r.concentration;
/** What the table counts of a hero, at the moment of the question. raging: a rage of this moment. */
export const heroNow = z.strictObject({ ...now, companionHp,
  hitDiceUsed: z.partialRecord(z.enum(['6', '8', '10', '12']), z.int().min(0).max(20)).optional(),
  raging: z.literal(true).optional() }).refine(standing);
export type HeroNow = z.infer<typeof heroNow>;
/** The result of a game that still had an end: old campaigns keep them. */
export const sessionResult = z.strictObject({ kind: z.literal('dnd-result'), version: z.literal(1), transferId, ...now }).refine(standing);
export type SessionResult = z.infer<typeof sessionResult>;
