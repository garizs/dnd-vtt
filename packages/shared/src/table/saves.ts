import { z } from 'zod';

/* Saves of the campaign, as in a video game: many, yesterday's too, and any of them can be returned to.
 * How long each one lives is decided by save-rules.ts of the server. */

/** Order: one command can be several moments at once, the first of them names the save. */
export const momentKinds = ['file', 'level', 'fight', 'delete', 'scene', 'rest', 'fought', 'return', 'left', 'closed', 'switched', 'update'] as const;
export type MomentKind = typeof momentKinds[number];
export type SaveKind = 'auto' | 'own' | MomentKind;

export type HeroLine = { id: string; name: string; level?: number; hp?: { current: number; max: number }; dead?: true };
/** turn: the name of whoever acts. gather: initiative is being collected. */
export type SaveAbout = { scene: string; round?: number; turn?: string; gather?: true; heroes: HeroLine[] };
/** id: 64 characters of a copy, or 's:' and the number of an action. title: what the action was. No about: a copy of a former build.
 * missing: maps that did not fit. */
export type SaveRow = {
  id: string; row: number; kind: SaveKind | 'step'; name?: string; title?: string;
  at: number; day: string; about?: SaveAbout; bytes?: number; missing?: string[]; only?: 'second';
};
/** rows: newest first. note: what is wrong with the second folder: it is lost, or not everything could be written to it. */
export type SavesInfo = {
  game: string; today: string; rows: SaveRow[]; bytes: number; limit: number; free: number | null;
  second?: { path: string; state: 'ok' | 'late' | 'lost'; at?: number; note?: string }; disks: { path: string; free: number }[]; warning?: string;
};
/** What a return would change. fight: a battle is on now, or initiative is being collected for it. stays: came later and will remain, off the map. scenes: there were none of these then. */
export type SavePreview = {
  row: SaveRow; now: SaveAbout; fight: boolean;
  heroes: { id: string; name: string; then?: HeroLine; now?: HeroLine; stays?: true }[];
  scenes: string[]; missing: string[];
};
/** Why a copy may not be the last one in its folder. last: a later one is spoilt. some: a description is spoilt, and from when it is, nobody
 * knows. newer: a later one is of a newer version of the program. */
export type Passed = 'last' | 'some' | 'newer';
/** id: the last copy that can be read, at and about are its own. count: how many there are. passed: absent if it is the last one indeed. */
export type FoundCampaign = { path: string; game: string; name: string; id: string; at: number; about?: SaveAbout; count: number; passed?: Passed[] };
export type Trouble = { kind: 'damaged' | 'missing' | 'newer' | 'older' | 'loop'; game: string; name?: string; file: string; message: string; last?: number;
  /** The disk or the access has refused, and the file itself may be whole. */
  maybeWhole?: true };

const game = z.union([z.literal('home'), z.uuid()]);
const id = z.string().regex(/^(?:[0-9a-f]{64}|s:[1-9]\d{0,15})$/);
// Whether the folder is a local one, the server checks when it opens it.
const path = z.string().trim().min(1).max(1024).regex(/^\P{Cc}+$/u);
/** game: the campaign the GM is looking at. Another one is open already: nothing is done. of: the campaign to repair, not the open one. */
export const saveAction = z.discriminatedUnion('kind', [
  z.strictObject({ game, kind: z.literal('save'), name: z.string().trim().max(60).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]*$/u).optional() }),
  z.strictObject({ game, kind: z.literal('delete'), id }),
  z.strictObject({ game, kind: z.literal('return'), id }),
  z.strictObject({ game, kind: z.literal('hero'), id, hero: z.uuid() }),
  z.strictObject({ game, kind: z.literal('apart'), id, path: path.optional() }),
  z.strictObject({ game, kind: z.literal('limit'), gb: z.number().min(1).max(1000) }),
  z.strictObject({ game, kind: z.literal('second'), path: path.nullable() }),
  z.strictObject({ game, kind: z.literal('find'), path }),
  z.strictObject({ game, kind: z.literal('repair'), of: game, id }),
]);
export type SaveAction = z.infer<typeof saveAction>;
/** opened: the campaign that is on the table now. note: what the GM has to know about it, such as the maps it has come without.
 * unread: with `found`, about the copies there that no campaign could be shown from. */
export type SaveAnswer = { info?: SavesInfo; found?: FoundCampaign[]; unread?: string; opened?: string; note?: string };

/** The day of the table, '2026-12-24' by the clock of this computer. It ends at six in the morning: a night of play is one day. */
export function dayOf(at: number): string {
  const day = new Date(at);
  day.setHours(day.getHours() - 6);
  return [day.getFullYear(), day.getMonth() + 1, day.getDate()].map(part => String(part).padStart(2, '0')).join('-');
}
