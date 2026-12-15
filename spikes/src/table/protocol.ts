import { z } from 'zod';
import { healthChange, healthLimit, type Health } from './health.ts';
import { youtubeTrack, type YouTubeTrack } from './youtube.ts';

export const cols = 16;
export const rows = 9;
export const colors = ['#68dcca', '#84b7ff', '#c69aff', '#f694bc', '#ff8869', '#f4c565', '#b7d876', '#e0d5c0'] as const;
export const cell = z.object({
  x: z.int().min(0).lt(cols),
  y: z.int().min(0).lt(rows),
});
export type Cell = z.infer<typeof cell>;
export const coord = ({ x, y }: Cell) => String.fromCharCode(65 + x) + (y + 1);
export const sameCell = (a: Cell, b: Cell) => a.x === b.x && a.y === b.y;

const jpeg = z.string().regex(/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+=*$/);
// Editor convenience for demo tokens and older saves, not a monster stat.
// Example speed from docs/spec.md §6, PHB 2014 ch. 9, pp. 190–192.
export const exampleSpeed = 30;
export const maxGroup = 12;
export const maxHeroes = 8;
export const recoveryLifetime = 120_000;
const look = z.object({
  speed: z.int().min(0).max(999),
  name: z.string().trim().min(1).max(32),
  color: z.enum(colors),
  // Absent on edit = keep the existing portrait, null = remove it.
  portrait: jpeg.max(160_000).nullable().optional(),
});
const stats = z.object({
  ac: z.int().min(0).max(999).nullable(),
  note: z.string().trim().max(400),
});
const id = z.uuid();
const revision = z.int().nonnegative();
const location = z.object({ name: z.string().trim().min(1).max(48), music: youtubeTrack.nullable() });
export type LocationInfo = z.infer<typeof location> & { id: string };
const sceneForm = location.extend({ map: jpeg.max(3_500_000).optional() });
export const command = z.discriminatedUnion('type', [
  sceneForm.extend({ type: z.literal('createScene') }),
  sceneForm.extend({ type: z.literal('updateScene'), id }),
  z.object({ type: z.literal('selectScene'), id }),
  z.object({ type: z.literal('showScene'), id }),
  z.object({ type: z.literal('deleteScene'), id }),
  z.object({ type: z.literal('login'), key: z.string().length(48) }),
  z.object({ type: z.literal('recover') }),
  z.object({ type: z.literal('cancelRecovery') }),
  z.object({ type: z.literal('transfer'), id, pin: z.string().regex(/^\d{6}$/) }),
  z.object({ type: z.literal('curtain'), closed: z.boolean() }),
  look.extend({ type: z.literal('join'), code: z.string().regex(/^\d{4}$/) }),
  look.extend({ type: z.literal('addHero'), at: cell }),
  look.extend({
    type: z.literal('add'), ...stats.shape, hp: z.int().min(1).max(healthLimit).nullable(), at: cell,
    hidden: z.boolean(), count: z.int().min(1).max(maxGroup).optional(), start: z.boolean().optional(),
  }),
  look.extend({ type: z.literal('edit'), id, stats: stats.optional() }),
  z.object({ type: z.literal('health'), id, revision, change: healthChange }),
  z.object({ type: z.literal('defeat'), id, defeated: z.boolean() }),
  z.object({ type: z.literal('move'), id, at: cell, from: cell, turn: id.nullable(), override: z.boolean().optional() }),
  z.object({ type: z.literal('hide'), id, hidden: z.boolean() }),
  z.object({ type: z.literal('remove'), id }),
  z.object({ type: z.literal('turn'), id: id.nullable() }),
  z.object({ type: z.literal('advance'), id, revision }),
  z.object({
    type: z.literal('initiative'), revision, order: z.array(id).min(1).max(cols * rows),
    scores: z.record(id, z.int().min(-999).max(999)),
  }),
  z.object({ type: z.literal('present'), image: jpeg.max(3_500_000).nullable(), caption: z.string().trim().max(80) }),
  z.object({ type: z.literal('invite'), open: z.boolean() }),
  z.object({ type: z.literal('map'), image: jpeg.max(3_500_000).nullable() }),
]).and(z.object({ context: id.optional() }));
export type Command = z.infer<typeof command>;
export type Look = z.infer<typeof look>;
export type Stats = z.infer<typeof stats>;
export type Token = Cell & Omit<Look, 'portrait' | 'speed'> & {
  movement?: { speed: number; spent: number };
  health?: Health;
  healthRevision?: number;
  defeated?: boolean;
  id: string;
  kind: 'hero' | 'mob';
  portrait: string | null;
  hidden?: boolean;
  stats?: Stats;
};
export interface View {
  locationId?: string;
  locationName?: string;
  blank?: boolean;
  locations?: LocationInfo[];
  activeId?: string;
  soundtrack?: YouTubeTrack | null;
  tokens: Token[];
  map: string | null;
  turn: string | null;
  initiative?: { order: string[]; round: number; scores?: Record<string, number>; revision: number };
  presentation?: { image: string; caption: string };
  curtain?: boolean;
  preview?: View;
  paused?: boolean;
  self?: string;
  invite?: string;
  playUrl?: string;
  displayKey?: string;
  displays?: number;
  online?: string[];
  gmHeroes?: string[];
}
export type Response =
  | { type: 'ack'; key?: string; id?: string; pin?: string }
  | { type: 'reject'; reason: 'invalid' | 'paused' | 'range' | 'blocked' | 'stale' | 'access' | 'occupied' | 'full' | 'login' | 'code' | 'pin' | 'save' | 'duplicateScene' | 'sceneChanged' | 'party' }
  | { type: 'image'; hash: string; data: string }
  | { type: 'view'; view: View };
