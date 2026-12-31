import { damageTypes } from '@garizs/dnd-core/items';
import type { Creature as Card } from '@garizs/dnd-core/mechanic';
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
// A grapple may deal no immediate damage. A fixed amount needs no die.
export const attackDamage = z.string().trim().max(64).refine(value => /^\d{0,4}$/.test(value) || !!parseFormula(value));
const attack = z.strictObject({
  name: label.min(1).max(80), hit: modifier, reach: distance.optional(), damage: attackDamage,
  // Asked once, when an attack without a record in the SRD is used for the first time.
  type: z.enum(damageTypes).optional(),
});

// The GM can change every value used in play independently of the SRD card.
// Walking speed, HP, AC and reach already live on tokens and templates.
export const creature = z.strictObject({
  srd: monsterId.optional(),
  size: z.enum(['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan']),
  type: label.max(50), initiative: modifier, darkvision: distance,
  speeds: z.strictObject({
    fly: distance.optional(), swim: distance.optional(), climb: distance.optional(), burrow: distance.optional(),
  }),
  attacks: z.array(attack).max(24),
  /** Stands in the cell of another one, and the other way round: a swarm. The SRD ones are known by their id. */
  shares: z.literal(true).optional(),
});
export type Creature = z.infer<typeof creature>;
/** An entry of the personal library and its updatedAt when the mob was made. */
export const origin = z.strictObject({ id: z.uuid(), version: z.int().nonnegative() });
export type Origin = z.infer<typeof origin>;
/** What the GM may change on one figure apart from its mob. card: the defences and the traits in words. */
export const handKeys = ['name', 'color', 'note', 'portrait', 'ac', 'hp', 'speed', 'reach', 'size', 'type', 'initiative', 'darkvision', 'speeds', 'card'] as const;
export type HandKey = typeof handKeys[number];
/** What the GM has changed on this very figure: a later edit of its mob leaves it alone. The mark holds the value that was put, in JSON:
 * of two edits by hand the undo of the first one must not take off the mark of the second. */
export const hand = z.partialRecord(z.enum(handKeys), z.string().max(3000));
export type Hand = z.infer<typeof hand>;
/** look: the entry when the figure was last renewed. The game numbers of that time are in the record of the figure itself.
 * look.name: what the mob was called when the figure last bore its name, while the figure has another one put by hand. look.reach: the reach
 * of an entry whose attacks give another one.
 * kept: what was marked then. A mark that has gone since means that the figure has to follow its mob there again. */
export const figureOrigin = origin.extend({ look: z.strictObject({
  color: z.string().max(20), note: z.string().max(400), portrait: z.string().max(64).nullable(),
  name: z.string().max(32).optional(), reach: z.int().min(0).max(999).optional() }).optional(), kept: z.array(z.enum(handKeys)).max(handKeys.length).optional() });
export type FigureOrigin = z.infer<typeof figureOrigin>;
export type MobTemplate = Extract<LibraryInput, { kind: 'mob' }>;
export type MonsterSummary = {
  id: string; name: string; english: string; type: string; size: string;
  /** The type of the book by its id. The swarms are one of their own. */
  family: string;
  cr: string; page: number; ac: number; hp: number;
  /** Key of the drawings registry. */
  art?: string;
};
/** record: the creature of Core, the very one the fight plays by. traits: record.traits in the same order, with the words of the book. */
export type MonsterDetails = { summary: MonsterSummary; mob: MobTemplate; text: string; record: Card; traits: { name: string; text: string }[] };

// Keys of the drawings registry: art.test.ts of the server checks them.
const typeDrawings: Readonly<Record<string, string>> = {
  aberration: 'badge:great-old-one', celestial: 'badge:celestial', construct: 'badge:artificer', dragon: 'badge:draconic',
  elemental: 'beast:fire-elemental', fey: 'badge:archfey', fiend: 'badge:fiend', giant: 'badge:barbarian', humanoid: 'badge:fighter',
  monstrosity: 'spell:polymorph', ooze: 'spell:acid-splash', plant: 'spell:entangle', swarm: 'spell:insect-plague', undead: 'badge:necromancy',
};
/** The drawing of a creature nobody has drawn. A beast is always drawn by its own name. */
export const typeArt = (type: string): string | undefined => typeDrawings[type];
