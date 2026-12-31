import { z } from 'zod';
import { everHeroes, heroProfile, profileId, type HeroNow } from './profile.ts';
import type { RestMark } from './rest.ts';

/* The hero of a sheet at the table and on the way home: the whole sheet, a new level, a file. The texts of the
 * player never come this way: they have HTTP paths of their own, and the GM's screen has nowhere to show them. */

const id = z.uuid(), revision = z.int().nonnegative(), count = z.int().nonnegative();
export const jpeg = z.string().regex(/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/);
/** What has changed, in words of the sheet: names, numbers and levels, never a text of the player. */
const line = z.string().trim().min(1).max(160).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u);
export const changeLines = z.array(line).max(12);

/** The numbers of the table the sheet was counted from: view.sheet.revision, the token's healthRevision and slots.revision. */
export const heroBase = z.strictObject({ sheet: revision, health: revision, slots: revision });
export const heroCommand = z.object({
  type: z.literal('hero'), id, base: heroBase, profile: heroProfile,
  // Without the books. Needed once the table keeps a copy.
  character: z.string().min(1).max(1024 * 1024).optional(),
  // The hash the table has answered to the books. Absent: the same ones, null: none any more.
  books: z.string().regex(/^[0-9a-f]{64}$/).nullable().optional(),
  // A class or a subclass of this hero is in no catalogue, and there are no books up to level 20 either.
  short: z.literal(true).optional(),
  // Absent: the same one.
  portrait: jpeg.max(160_000).nullable().optional(),
  // The player has changed the temporary hit points together with the sheet. Absent: they stay as they are.
  temp: z.int().min(0).max(9999).optional(),
  // The edit has begun a concentration the table does not count as a spell: a feature, a spell from a thing. It ends the former
  // one. minutes: how long it lasts, absent: until something ends it.
  hold: z.strictObject({ rule: profileId.refine(rule => rule.startsWith('feature:')), name: z.string().trim().min(1).max(120),
    minutes: z.number().min(0.1).max(14_400).optional() }).optional(),
  // For the GM's journal. act: the card of the hero or the thing the edit was made with, by its number. The table names it
  // by itself, and only a thing out of a catalogue comes with a name: there is no such catalogue here.
  lines: changeLines.optional(),
  act: z.union([z.strictObject({ card: profileId }), z.strictObject({ thing: z.string().regex(/^[A-Za-z0-9_:-]{1,128}$/), name: line.max(120) })]).optional(),
  // What the edit costs in a fight: a potion drunk, a wand used. Taken together with the edit or not at all.
  // revision: that of the token's actions, initiativeRevision: that of the fight.
  pay: z.strictObject({ costs: z.array(z.enum(['action', 'bonus', 'reaction'])).min(1).max(3), revision, initiativeRevision: revision }).optional(),
});
/** The GM grants without id, a player names the own hero there. */
export const levelCommand = z.object({ type: z.literal('level'), id: id.optional(), change: z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('grant'), heroes: z.array(id).min(1).max(everHeroes) }),
  z.strictObject({ kind: z.literal('revoke'), heroes: z.array(id).min(1).max(everHeroes) }),
  // Of a player. Never saved.
  z.strictObject({ kind: z.literal('choosing'), on: z.boolean() }),
]) });
/** The file of a hero for the GM: GET /api/table/hero/file. The sheet puts live over the copy when it reads the file.
 * The rounds of effects go from now, and a source is named by its name. from: who has written it. The GM does not read
 * the records of a player, so they are not here.
 * rests: the ones the copy may have not taken yet, see RestMark. */
export type HeroFileOfTable = { kind: 'dnd-hero'; version: 1; file: string; saved: number; from: 'gm'; character: Record<string, unknown>; live: HeroNow; rests?: RestMark[] };

/** The key of a text of the player: notes, story.<field>, item:<uid>. The fields themselves are listed by the sheet
 * alone, see textParts in heroFields.ts there: a new one must not lose its text here. */
export const textKey: z.ZodType<string> = z.string()
  .regex(/^(?:notes|player|alignment|(?:story|appearance)\.[A-Za-z]{1,20}|item:[A-Za-z0-9_:-]{1,128})$/);
export const maxText = 256 * 1024, maxItemText = 32 * 1024, maxTexts = 512 * 1024, maxTextKeys = 700;

const own = heroCommand.shape;
/** The hero whole from a file. id: the one the player has now. replace: the same hero, as in the file. copy: one more,
 * with a characterId the campaign has not met, and the player goes over to him. The answer to a copy is the number of the
 * new figure. A copy whose answer has been lost is asked for again with the same characterId and makes no second hero.
 * Unlike in a change of the sheet, everything is named: what is absent the hero does not have. */
export const heroFileCommand = z.object({
  type: z.literal('heroFile'), id, way: z.enum(['replace', 'copy']),
  profile: heroProfile, character: own.character.unwrap(), books: own.books.unwrap(), short: own.short, portrait: jpeg.max(160_000).nullable(),
  /** All the texts of the player. An empty one is the same as none. */
  texts: z.record(textKey, z.string().max(maxText)).refine(texts => Object.keys(texts).length <= maxTextKeys),
  /** When the numbers in the file were true, for the journal. 0: the file does not say. */
  saved: count,
  /** The rests at the table this file has already had, by their numbers. A copy may not have the same night twice. */
  rests: z.array(id).max(8).optional(),
});
