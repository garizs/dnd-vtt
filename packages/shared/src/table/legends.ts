import { z } from 'zod';
import { profileId } from './profile.ts';

/* What the lair does between the turns of the others. Only the GM learns of it before it happens. */

/** What the lair can do, in the GM's words: no lair of the SRD has any. */
export type LairAct = { id: string; text: string };
export const maxLair = 12, lairTextLimit = 240;
/** The whole list of this figure anew. An empty one: it has no lair. */
export const lairCommand = z.object({ type: z.literal('lair'), id: z.uuid(), acts: z.array(z.string().trim().min(1).max(lairTextLimit)).max(maxLair) });
/** The lair does this on count 20, null: nothing this time. The GM says aloud what happens, the table remembers what it was. */
export const lairActCommand = z.object({ type: z.literal('lairAct'), id: z.uuid(), act: profileId.nullable(), revision: z.int().nonnegative() });
/** Count 20, for the GM. A lair that has acted or cannot act stays with the reason. */
export type GapView = {
  /** The same as long as it is the same end of the same turn. */
  key: string;
  lairs?: { id: string; acts: (LairAct & { reason?: string })[]; done?: true; reason?: string }[];
};
