import { z } from 'zod';
import { healthLimit } from './health.ts';
import { colors } from './protocol.ts';
import { creature } from './bestiary.ts';
import { replyMessage } from './reply-message.ts';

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
  }),
  z.strictObject({ kind: z.literal('portrait'), name, note, image: portrait }),
  z.strictObject({ kind: z.literal('handout'), name: title.max(80), note, image: jpeg.max(3_500_000) }),
]);
export type LibraryInput = z.infer<typeof libraryInput>;
export type LibraryKind = LibraryInput['kind'];
type Stamp = { id: string; updatedAt: number; usedAt: number | null };
export type LibraryItem = LibraryInput & Stamp;
type WithoutImage<T> = T extends LibraryInput ? Omit<T, 'image'> : never;
export type LibrarySummary = WithoutImage<LibraryInput> & Stamp & { preview: string | null };

type Filter = { q?: string; kind?: LibraryKind; recent?: boolean };
const base = '/api/table/library';
const path = (id: string) => '/' + encodeURIComponent(id);
const json = { 'Content-Type': 'application/json' };

export function libraryClient(fetcher: (path: string, init?: RequestInit) => Promise<Response>) {
  async function request<T>(suffix: string, init?: RequestInit): Promise<T> {
    const result = await fetcher(base + suffix, init);
    if (!result.ok) {
      if (result.status === 413) throw Error('Слишком большое изображение.');
      if (result.status === 403) throw Error('Откройте библиотеку из окна мастера.');
      const data = await result.json().catch(() => null);
      throw Error(replyMessage(data) ?? 'Не удалось открыть библиотеку.');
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
    use: (id: string) => request<LibraryItem>(path(id) + '/use', { method: 'POST' }),
    create: (input: LibraryInput) => request<LibrarySummary>('', {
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
