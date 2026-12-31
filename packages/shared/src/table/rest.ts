import type { Rest } from '@garizs/dnd-core/resources';
import { z } from 'zod';
import { healthLimit } from './health.ts';
import { everHeroes, heroProfile } from './profile.ts';

/* A rest of the whole group, PHB RU p. 186. Everybody agrees, everybody chooses, and it ends for all at
 * once. Until then nothing changes on a hero: what has been chosen waits in campaign.rest. */

export type RestKind = Rest;
const kind = z.enum(['short', 'long'] as const satisfies readonly Rest[]);
/** Also the die of «Песнь отдыха», PHB RU p. 54. */
const hitDie = z.literal([6, 8, 10, 12]);
export type HitDie = z.infer<typeof hitDie>;
const face = z.int().min(1).max(12);
const restDie = z.strictObject({ die: hitDie, face, respite: z.int().positive().max(6).optional() }).refine(d => d.face <= d.die);
export type RestDie = z.infer<typeof restDie>;

const id = z.uuid(), revision = z.int().nonnegative();
/** What the table keeps for the phone without reading it: hit dice, prepared spells, the clock of the sheet. */
const own = z.string().max(64 * 1024);
/** The hero after the rest, counted by the sheet from exactly these numbers of the table: view.sheet.revision,
 * the token's healthRevision and slots.revision. */
const sheetRest = z.strictObject({
  base: z.strictObject({ sheet: revision, health: revision, slots: revision }),
  profile: heroProfile, own, character: z.string().min(1).max(1024 * 1024).optional(),
});
export type SheetRest = z.infer<typeof sheetRest>;
/** A hero without a sheet names only what the hit dice have given. */
const guestRest = z.strictObject({ heal: z.int().min(0).max(healthLimit) });
export type GuestRest = z.infer<typeof guestRest>;

/** id is the player's own hero. The GM never sends it and names a hero in change.hero. */
export const restCommand = z.object({ type: z.literal('rest'), id: id.optional(), change: z.discriminatedUnion('kind', [
  // Of a player: an invitation and an agreement. song: the die this bard adds for everybody.
  z.strictObject({ kind: z.literal('call'), what: kind, song: hitDie.optional() }),
  z.strictObject({ kind: z.literal('join'), rest: id, song: hitDie.optional() }),
  z.strictObject({ kind: z.literal('leave'), rest: id }),
  // roll: own dice, with the faces named. song is needed with the first die if somebody sings.
  z.strictObject({ kind: z.literal('die'), rest: id, die: hitDie, roll: z.strictObject({ face, song: face.optional() }).optional() }),
  z.strictObject({ kind: z.literal('result'), rest: id, result: z.union([sheetRest, guestRest]), done: z.boolean() }),
  // Of the GM. done finishes for the hero by the common rules.
  z.strictObject({ kind: z.literal('seat'), rest: id, hero: id, as: z.enum(['ready', 'wait', 'out', 'done']) }),
  // Whoever is not ready stays without a rest.
  z.strictObject({ kind: z.literal('begin'), rest: id }),
  // Whoever is not ready gets the common rules.
  z.strictObject({ kind: z.literal('finish'), rest: id }),
  z.strictObject({ kind: z.literal('stop'), rest: id, why: z.string().trim().max(200).optional() }),
]) });
export type RestChange = z.infer<typeof restCommand>['change'];

/** What a rest has given to its hero, in the order to be read. */
export type RestGain = { what: 'hp'; from: number; to: number; max: number } | { what: 'slot'; level: number; n: number } | { what: 'pact'; n: number }
  /** Hit dice, PHB RU p. 186: a long rest gives back half of them. */ | { what: 'dice'; die: number; n: number }
  | { what: 'resource'; id: string; n: number } | { what: 'exhaustion'; from?: number; to: number } | { what: 'spells' } | { what: 'ended'; name: string };

export type RestHero = {
  id: string; name: string; color: string; portrait: string | null; art?: string;
  state: 'wait' | 'ready' | 'done' | 'out';
  /** Marked by the GM. This and the two below are for the GM and the owner. */
  byGm?: true;
  /** Why the rest gives nothing: dead, at zero hit points, had a long one less than a day ago. */
  why?: 'dead' | 'down' | 'soon';
  /** With soon: minutes until a new long rest. */
  wait?: number;
  /** GM only: how many hit dice have been thrown. */
  dice?: number;
};
/** gather: the invited answer. rest: they spend dice and choose. over: everything has been applied at once. */
export type RestView = {
  id: string; kind: RestKind; phase: 'gather' | 'rest' | 'over' | 'off';
  /** The name of the hero who has called. Absent: the GM. */
  by?: string;
  heroes: RestHero[];
  /** The rest is for the owner. */
  dice?: RestDie[]; song?: RestDie;
  /** The die of the song that will be added to the first hit die. Own dice have to name its face as well. */
  sings?: HitDie;
  /** The numbers of the hero have changed, so the result has to be sent again. */
  stale?: true;
  gains?: RestGain[];
  /** Why there was no rest, and what the GM has said about it. gm: he has refused the call, broken: he has ended a rest that was on. */
  stopped?: 'gm' | 'broken' | 'fight' | 'empty'; text?: string;
};

/** A rest this hero has finished at the table. The phone takes own from it once. Without own the table has
 * counted without the sheet. */
export const restMark = z.strictObject({ id, kind, dice: z.array(restDie).max(20), song: restDie.optional(), own: own.optional() });
export type RestMark = z.infer<typeof restMark> & {
  /** The GM has taken this rest back. Built for the view, never stored. */
  undone?: true;
};
/** The rests of the campaign. at: the round of the common clock in which it ended. */
export const restRecord = z.strictObject({ id, kind, at: revision, heroes: z.array(id).max(everHeroes) });
export type RestRecord = z.infer<typeof restRecord>;
