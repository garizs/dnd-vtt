import { exhaustionLevel } from '@garizs/dnd-core/active';
import { createHash } from 'node:crypto';
import { deflateRawSync, inflateRawSync } from 'node:zlib';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import type { Token } from '@vtt/shared/table/protocol.ts';
import { buildTag, profileMovement } from '@vtt/shared/table/reconcile.ts';
import { heroSourceLimit, type Binding } from './fields.ts';
import { currentScene, type Campaign, type Scene } from './locations.ts';
import { packSource, unpack } from './saved-hero.ts';
import { reflectExhaustion, trimTurn } from './session-results.ts';

/* The former sheet in the place of the present one: how the journal keeps it and how it comes back. */

/** Tells one state of the sheet from another: the copy, the books and the build without exhaustion. */
export function heroTag({ profile, saved }: Binding): string {
  const { conditions: _conditions, ...travel } = profile.travel ?? { walk: profile.speed };
  const build = buildTag({ ...profile, speed: travel.walk, travel });
  return createHash('sha256').update([saved?.character ?? '', saved?.books ?? '', build].join('\n')).digest('hex');
}

/** What the hero has spent of the limits of the sheet. */
type Spent = { slots: number[]; pact: number; resources: Record<string, number> };
/** The sheet as a whole. tag: the one this edit has made, spent: as it was right after it. was: the former one, packed.
 * books stay outside of it: a copy of the campaign finds the rows of images by their hashes. */
export type HeroChange = {
  of: 'hero'; id: string; tag: string; was: string; books?: string; spent: Spent;
  /** The level is higher. leave: the leave of the GM goes together with it. */
  up?: true; leave?: true;
};
type Kept = { profile: HeroProfile; saved?: { exportedAt: number; character: string; short?: true } };

/** What an undo returns by itself, field by field, after a new sheet as after anything else. */
const live = ['inventory', 'money', 'xp', 'deathSaves', 'effectLabels', 'companionHp'] as const satisfies (keyof HeroProfile)[];
export const liveFields: Partial<Record<string, (field: string) => boolean>> = {
  sheet: field => (live as readonly string[]).includes(field),
  token: field => field !== 'slots',
};

const figureOf = (campaign: Campaign, id: string) =>
  [currentScene(campaign), ...campaign.scenes].flatMap(s => s.tokens.find(t => t.id === id) ?? [])[0];
export function spentBy({ slots, pact, resources }: HeroProfile, token?: Token): Spent {
  const used = [...slots.used];
  for (const row of token?.slots?.levels ?? []) used[row.level - 1] = row.max - row.current;
  return { slots: used, pact: pact?.used ?? 0, resources: Object.fromEntries(resources.map(r => [r.id, r.used])) };
}

/** The binding has got another number: the sheet before that, to come back whole. */
export function heroChange(before: Campaign, after: Campaign, id: string): HeroChange {
  const a = before.sheets![id]!, b = after.sheets![id]!, { saved } = a, token = figureOf(before, id);
  const { slots, pact, resources } = spentBy(a.profile, token);
  const kept: Kept = {
    // The table counts what is spent of the slots, and the profile only remembers what the sheet has said.
    profile: { ...a.profile, slots: { ...a.profile.slots, used: slots }, ...(a.profile.pact && { pact: { ...a.profile.pact, used: pact } }),
      resources: a.profile.resources.map(r => ({ ...r, used: resources[r.id]! })) },
    ...(saved && { saved: { exportedAt: saved.exportedAt, character: unpack(saved.character), short: saved.short } }),
  };
  return {
    of: 'hero', id, tag: heroTag(b), was: deflateRawSync(JSON.stringify(kept)).toString('base64'), books: saved?.books,
    spent: spentBy(b.profile, figureOf(after, id)), up: b.profile.level > a.profile.level || undefined,
  };
}

/** Another sheet in the place of the present one, with the number after `last`. used: what is spent of it, as far as its
 * limits go. saved: its copy, absent when it has none. The hit points and the effects of the figure stay with the caller. */
export function dress(draft: Campaign, scene: Scene, id: string, profile: HeroProfile, used: Spent, saved: Binding['saved'], last = 0): void {
  const binding = draft.sheets![id]!, token = scene.tokens.find(t => t.id === id);
  const fit = (spent = 0, max: number) => Math.max(0, Math.min(max, spent));
  binding.profile = {
    ...profile, slots: { max: profile.slots.max, used: profile.slots.max.map((max, i) => fit(used.slots[i], max)) },
    pact: profile.pact && { ...profile.pact, used: fit(used.pact, profile.pact.max) },
    resources: profile.resources.map(r => ({ ...r, used: fit(used.resources[r.id], r.unlimited ? Infinity : r.max) })),
  };
  if (saved) binding.saved = saved;
  else delete binding.saved;
  binding.n = Math.max(binding.n ?? 0, last) + 1;
  binding.revision++;
  if (token) {
    token.movement = profileMovement(profile, token.movement);
    token.slots = { revision: (token.slots?.revision ?? 0) + 1,
      levels: profile.slots.max.flatMap((max, i) => max ? [{ level: i + 1, max, current: max - binding.profile.slots.used[i]! }] : []) };
    reflectExhaustion(binding, scene.engine?.actors[id]?.exhaustion ?? exhaustionLevel(token.effects ?? [], id));
  }
  binding.build = buildTag(binding.profile);
  trimTurn(draft, id);
}

/** The former sheet with what the table has counted since. The live fields are already back, see liveFields. */
export function takeBack(draft: Campaign, scene: Scene, { id, was, books, spent, leave }: HeroChange): void {
  const binding = draft.sheets![id]!, now = binding.profile;
  const { profile, saved } = JSON.parse(inflateRawSync(Buffer.from(was, 'base64'), { maxOutputLength: 4 * heroSourceLimit }).toString('utf8')) as Kept;
  const present = spentBy(now, scene.tokens.find(t => t.id === id)), before = spentBy(profile);
  for (const key of live) {
    if (now[key] === undefined) delete profile[key];
    else Object.assign(profile, { [key]: now[key] });
  }
  // A leave given from the level that goes away now would be worth more than one level. PHB RU p. 15.
  if (leave || binding.grow! > profile.level + 1) delete binding.grow;
  // Spent back then, and since. A rest since may have returned more than the sheet had.
  dress(draft, scene, id, profile, {
    slots: before.slots.map((used, i) => used + (present.slots[i] ?? 0) - (spent.slots[i] ?? 0)), pact: before.pact + present.pact - spent.pact,
    resources: Object.fromEntries(Object.entries(before.resources).map(([key, used]) => [key, used + (present.resources[key] ?? 0) - (spent.resources[key] ?? 0)])),
  }, saved && { ...binding.saved, ...saved, character: packSource(saved.character), books, short: saved.short });
}
