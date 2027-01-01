import type { CreatureType } from '@garizs/dnd-core/mechanic';
import { isMobRecipe, plainMobRecipe, type MobRecipe } from '@garizs/dnd-core/mob';
import { z } from 'zod';
import { healthLimit } from './health.ts';
import { colors } from './protocol.ts';
import { creature, monsterId } from './bestiary.ts';
import { replyMessage } from './reply-message.ts';

/** «Волк», then «Волк (2)». A bare number at the end belongs to the figures: «Волк 2» is the second wolf on the map. */
export function freeName(name: string, taken: ReadonlySet<string>): string {
  const stem = name.replace(/ \(\d+\)$/, '').slice(0, 32).trim();
  for (let n = 1; ; n++) {
    const suffix = n > 1 ? ` (${n})` : '', next = stem.slice(0, 32 - suffix.length).trimEnd() + suffix;
    if (!taken.has(next)) return next;
  }
}

const title = z.string().trim().min(1).regex(/^[^\p{Cc}\p{Zl}\p{Zp}]+$/u);
const name = title.max(32);
const note = z.string().trim().max(400);
const jpeg = z.string().regex(/^data:image\/jpeg;base64,\/9j\/[a-zA-Z0-9+/]+={0,2}$/);
const portrait = jpeg.max(160_000);
const stat = z.int().min(0).max(999);

// Templates contain starting values only. Placement, group, visibility, current
// HP and turn resources belong to the encounter in which a copy is placed.
export const libraryInput = z.discriminatedUnion('kind', [
  z.strictObject({
    kind: z.literal('mob'), name, note, image: portrait.nullable(), color: z.enum(colors),
    creature: creature.optional(),
    speed: stat, reach: stat, hp: z.int().min(1).max(healthLimit).nullable(), ac: stat.nullable(),
    // What the GM edits in the workshop. The plain numbers above are then counted from it by the server.
    // An entry of an earlier build has none until its first edit.
    recipe: z.custom<MobRecipe>(isMobRecipe).transform(plainMobRecipe).optional(),
    /** Whom it was made from, in words. There is no other tie to that creature. */ from: name.optional(),
    /** Key of the drawings registry, instead of a picture. */ art: z.string().regex(/^[a-z0-9:/-]{1,120}$/i).optional(),
  }),
  z.strictObject({ kind: z.literal('portrait'), name, note, image: portrait }),
  z.strictObject({ kind: z.literal('handout'), name: title.max(80), note, image: jpeg.max(3_500_000) }),
]);
export type LibraryInput = z.infer<typeof libraryInput>;
export type LibraryKind = LibraryInput['kind'];
type Stamp = { id: string; updatedAt: number; usedAt: number | null };
export type LibraryItem = LibraryInput & Stamp;
type WithoutImage<T> = T extends LibraryInput ? Omit<T, 'image' | 'recipe'> : never;
/** Of a mob also what its tile shows: the danger, «≈» when the numbers have been changed, and the type by its id. */
export type LibrarySummary = WithoutImage<LibraryInput> & Stamp & { preview: string | null; cr?: string; family?: CreatureType };
/** A figure that has kept the former mob: the new size has no room there, or its attacks were rewritten on it by hand. */
export type StuckMob = { mob: string; scene: string; place: string; name: string; why: 'size' | 'edited' };
export type OwnMobItem = Extract<LibraryItem, { kind: 'mob' }> & { recipe: MobRecipe };
/** Whom a new mob is made from: a creature of the book, one of the GM's own, or nobody. */
export const mobStart = z.union([z.strictObject({ book: monsterId }), z.strictObject({ own: z.uuid() }), z.strictObject({ blank: z.literal(true) })]);
export type MobStart = z.infer<typeof mobStart>;

type Filter = { q?: string; kind?: LibraryKind; recent?: boolean };
const base = '/api/table/library';
const path = (id: string) => '/' + encodeURIComponent(id);
const json = { 'Content-Type': 'application/json' };

/** Why the library has refused. stale: another window has changed the entry, gone: it has been deleted. */
export class LibraryError extends Error {
  readonly status: number;
  constructor(message: string, status: number) { super(message); this.status = status; }
}

export function libraryClient(fetcher: (path: string, init?: RequestInit) => Promise<Response>) {
  async function request<T>(suffix: string, init?: RequestInit): Promise<T> {
    const result = await fetcher(base + suffix, init);
    if (!result.ok) {
      if (result.status === 413) throw Error('Слишком большое изображение.');
      if (result.status === 403) throw Error('Откройте библиотеку из окна мастера.');
      const data = await result.json().catch(() => null);
      throw new LibraryError(replyMessage(data) ?? 'Не удалось открыть библиотеку.', result.status);
    }
    return (result.status === 204 ? undefined : await result.json().catch(() => {
      throw Error('Не удалось прочитать ответ библиотеки. Откройте её ещё раз.');
    })) as T;
  }
  return {
    list({ q, kind, recent }: Filter = {}) {
      const params = new URLSearchParams();
      if (q?.trim()) params.set('q', q.trim());
      if (kind) params.set('kind', kind);
      if (recent) params.set('recent', '1');
      return request<LibrarySummary[]>(params.size ? '?' + params : '');
    },
    get: (id: string) => request<LibraryItem>(path(id)),
    /** A mob for the workshop: with a recipe, even if an earlier build has saved it without one. */
    mob: (id: string) => request<OwnMobItem>('/mobs' + path(id)),
    make: (start: MobStart) => request<OwnMobItem>('/mobs', { method: 'POST', headers: json, body: JSON.stringify(start) }),
    /** stuck: the figures of the open campaign that could not follow the edit. */
    save: ({ id, updatedAt, usedAt, ...input }: OwnMobItem) => request<LibrarySummary & { stuck?: StuckMob[] }>(path(id), {
      method: 'PUT', headers: { ...json, 'If-Match': String(updatedAt) }, body: JSON.stringify(input),
    }),
    use: (id: string) => request<LibraryItem>(path(id) + '/use', { method: 'POST' }),
    /** was: the number the mob had in the library it was saved from. It is given back while it is free, so the scenes know their mob.
     * stuck: as in save. */
    create: (input: LibraryInput, was?: string) => request<LibrarySummary & { stuck?: StuckMob[] }>(was ? '?id=' + encodeURIComponent(was) : '', {
      method: 'POST', headers: json, body: JSON.stringify(input),
    }),
    update: ({ id, updatedAt, usedAt, ...input }: LibraryItem) => request<LibrarySummary>(path(id), {
      method: 'PUT', headers: { ...json, 'If-Match': String(updatedAt) }, body: JSON.stringify(input),
    }),
    remove: ({ id, updatedAt }: Stamp) => request<void>(path(id), {
      method: 'DELETE', headers: { 'If-Match': String(updatedAt) },
    }),
  };
}
