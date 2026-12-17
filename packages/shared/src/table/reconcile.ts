import { heroProfile, type HeroProfile } from './profile.ts';
import type { Token } from './protocol.ts';
import { configureSlots } from './slots.ts';
import type { MovementState } from './movement-speed.ts';

// PHB 2014 pp. 190–191, 291. Keep the unpenalized speed so exhaustion
// is applied once. Retain live effects, mode and movement expenditure,
// including the diagonal counter, on a build revision.
export function profileMovement(profile: HeroProfile, previous?: MovementState, old?: HeroProfile): MovementState {
  const result: MovementState = { spent: 0, ...previous, speed: profile.travel?.walk ?? profile.speed };
  if (profile.travel?.speeds) result.speeds = { ...profile.travel.speeds };
  else delete result.speeds;
  if ((result.mode === 'fly' || result.mode === 'burrow') && !result.speeds?.[result.mode]) delete result.mode;
  const initial = profile.travel?.conditions;
  if (!previous && initial) result.conditions = { ...initial };
  if (previous && old?.travel?.conditions?.exhaustion !== initial?.exhaustion) {
    result.conditions = { ...previous.conditions, exhaustion: initial?.exhaustion };
  }
  return result;
}

// Sort object keys at every depth, including costs, saves and skill records.
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]])) : v);
}

// Only these lists are unordered. Ordinary slot limits are indexed by level.
const rows = (items: unknown[]) => items.map(canonical).sort();

function build(profile: HeroProfile): string {
  // Reference-only additions must not invalidate existing v1 receipts. Size
  // initializes the figure once. The table owns it for the rest of the binding.
  const { characterId, transferId, inventory, money, xp, deathSaves, concentration, inspiration, hp, slots, pact, resources, attacks, abilities,
    spells, travel, size, passivePerception, darkvision, ...stats } = profile;
  // Live immobilizing effects are owned by the table. A sheet with no special
  // speed omits travel entirely once the last such effect ends. Retain the
  // original representation for old, unaffected saves and their receipts.
  const exhaustion = travel?.conditions?.exhaustion;
  const speeds = travel?.speeds && Object.keys(travel.speeds).length ? travel.speeds : undefined;
  return canonical({
    travel: travel && (speeds || exhaustion) ? {
      walk: travel.walk, speeds, conditions: exhaustion ? { exhaustion } : undefined,
    } : undefined,
    ...stats, hp: hp.max, slots: slots.max, pact: pact && { level: pact.level, max: pact.max },
    resources: rows(resources.map(({ used, ...definition }) => definition)),
    attacks: rows(attacks), spells: rows(spells),
    abilities: rows(abilities.map(card => {
      // Match abilities.ts for v1 cards saved before key and grants were sent.
      // PHB 2014 pp. 72, 78. Action Surge and Flurry of Blows.
      const key = card.key ?? card.id.replace(/#\d+$/, '');
      const grants = card.grants ?? (key === 'flurry-of-blows' ? 2 : 0);
      return { ...card, key, grants, perTurn: card.addsAction ? 1 : card.perTurn };
    })),
  });
}

export function sameBuild(a: HeroProfile, b: HeroProfile): boolean {
  return build(a) === build(b);
}

// FNV-1a is a compact hint for the phone. Always use sameBuild on the server.
export function buildTag(profile: HeroProfile): string {
  let hash = 0x811c9dc5;
  for (const byte of new TextEncoder().encode(build(profile))) hash = Math.imul(hash ^ byte, 0x01000193);
  return (hash >>> 0).toString(16).padStart(8, '0');
}

/** The caller checks ownership, revisions and that combat is over. Only the
 * build comes from the phone. A replacement must fit every live counter. */
export function updateBuild(
  previous: HeroProfile, token: Token, incoming: HeroProfile,
): { profile: HeroProfile; token: Token } | undefined {
  const { health, slots } = token;
  if (token.kind !== 'hero' || !health || !slots) return;
  if (previous.pact?.used && !incoming.pact) return;

  const spent = new Map(previous.resources.filter(r => r.used).map(r => [r.id, r.used]));
  const resources = incoming.resources.map(r => {
    const used = spent.get(r.id) ?? 0;
    spent.delete(r.id);
    return { ...r, used };
  });
  if (spent.size) return;

  // PHB 2014 pp. 197–198, 203, 292. Keep temporary HP apart and preserve
  // death save counters. The table treats zero HP as loss of concentration.
  // HP and ordinary slots can change without updating the original binding.
  // Validate the actual spend before configureSlots could clamp it away.
  const used = incoming.slots.max.map(() => 0);
  for (const row of slots.levels) used[row.level - 1] = row.max - row.current;
  const { deathSaves, inspiration, ...definition } = incoming;
  const merged = heroProfile.safeParse({
    ...definition, resources,
    hp: { ...health, max: incoming.hp.max },
    slots: { max: incoming.slots.max, used },
    pact: incoming.pact && { ...incoming.pact, used: previous.pact?.used ?? 0 },
    concentration: health.current ? previous.concentration : null,
    ...(!health.current && { deathSaves: previous.deathSaves ?? { ok: 0, fail: 0 } }),
  });
  if (!merged.success) return;
  const profile = merged.data;
  return {
    profile,
    token: {
      ...structuredClone(token), name: profile.name,
      movement: profileMovement(profile, token.movement, previous),
      health: { ...profile.hp }, healthRevision: (token.healthRevision ?? 0) + 1,
      slots: { revision: slots.revision + 1, levels: configureSlots(slots.levels, profile.slots.max) },
    },
  };
}
