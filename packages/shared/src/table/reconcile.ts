import { shiftedHealth } from '@garizs/dnd-core/engine/heroLegacy';
import { validOmens } from '@garizs/dnd-core/data/portent';
import { carrySpent } from '@garizs/dnd-core/resources';
import { heroProfile, uncaptioned, type HeroProfile } from './profile.ts';
import type { Token } from './protocol.ts';
import { configureSlots } from './slots.ts';
import { canUseMode, type MovementState } from './movement-speed.ts';

// PHB 2014 pp. 190–191, 291. Keep the unpenalized speed so exhaustion
// is applied once. Retain the load, mode and movement expenditure,
// including the diagonal counter, on a build revision. The states that
// come with the sheet are effects and not a part of the movement.
export function profileMovement(profile: HeroProfile, previous?: MovementState): MovementState {
  const result: MovementState = { spent: 0, ...previous, speed: profile.travel?.walk ?? profile.speed };
  if (profile.travel?.speeds) result.speeds = { ...profile.travel.speeds };
  else delete result.speeds;
  return result;
}

// Sort object keys at every depth, including costs, saves and skill records.
function canonical(value: unknown): string {
  return JSON.stringify(value, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.keys(v).sort().map(key => [key, v[key]])) : v);
}

// Only these lists are unordered. Ordinary slot limits are indexed by level.
const rows = (items: unknown[]) => items.map(canonical).sort();

// PHB RU, с. 257. Лист передаёт действующий максимум. Привязка и
// подпись живут дольше наложений. Хиты в бою берутся только у фигуры.
export function baseHealth({ hp, effects, characterId }: HeroProfile) {
  if (!effects?.length) return hp;
  const { max } = shiftedHealth(effects, [], characterId, hp);
  return { ...hp, max, current: Math.min(max, hp.current) };
}

/** Наложения на фигуре уже учтены в её пределе. Меняем только своё основание героя. */
export function liveMaximum(max: number, before: HeroProfile, after: HeroProfile) {
  return Math.max(1, max - baseHealth(before).max + baseHealth(after).max);
}

function build(profile: HeroProfile): string {
  // Reference-only additions must not invalidate existing v1 receipts. Size
  // initializes the figure once. The table owns it for the rest of the binding.
  const { characterId, transferId, inventory, money, xp, deathSaves, concentration, inspiration, hp, companionHp, slots, pact, resources, attacks, abilities,
    spells, travel, size, passivePerception, darkvision, effectLabels, effects, ownMods, trained, bare, mods, rage, deathless, deathSave, prepared, ...stats } = uncaptioned(profile);
  // Live immobilizing effects are owned by the table. A sheet with no special
  // speed omits travel entirely once the last such effect ends. Retain the
  // original representation for old, unaffected saves and their receipts.
  const exhaustion = travel?.conditions?.exhaustion;
  const speeds = travel?.speeds && Object.keys(travel.speeds).length ? travel.speeds : undefined;
  return canonical({
    travel: travel && (speeds || exhaustion) ? {
      walk: travel.walk, speeds, conditions: exhaustion ? { exhaustion } : undefined,
    } : undefined,
    ...stats, hp: baseHealth(profile).max, slots: slots.max, pact: pact && { level: pact.level, max: pact.max },
    // Старый профиль знал только общий уровень. Меньший предел уточняется один раз при входе.
    resources: rows(resources.map(({ used, recovery, omen, portents, foretold, ...definition }) => definition)),
    attacks: rows(attacks), spells: rows(spells),
    abilities: rows(abilities),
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

  const resources = carrySpent(previous.resources, incoming.resources);
  if (!resources) return;
  // TCE RU, с. 39. Обновление листа не меняет уже известный знак дня.
  for (const row of resources) {
    const old = previous.resources.find(r => r.id === row.id);
    if (old?.omen !== undefined) row.omen = old.omen;
    // PHB RU, с. 119. Грани до долгого отдыха и применение в этот ход
    // принадлежат столу. Ни смена снаряжения, ни вход их не перебрасывают.
    if (old?.portents) {
      row.portents = old.portents.map(one => ({ ...one }));
      if (!validOmens(row)) return;
    } else delete row.portents;
    if (old?.foretold) row.foretold = true;
    else delete row.foretold;
    // TCE RU, с. 21, 23. У старого профиля запас ещё только на вещи.
    if (row.copy) {
      if (old && old.copy !== row.copy) return;
      if (!old) row.used = incoming.resources.find(r => r.id === row.id)!.used;
    }
  }

  // PHB 2014 pp. 197–198, 203, 292. Keep temporary HP apart and preserve
  // death save counters. The table treats zero HP as loss of concentration.
  // HP and ordinary slots can change without updating the original binding.
  // Validate the actual spend before configureSlots could clamp it away.
  const used = incoming.slots.max.map(() => 0);
  for (const row of slots.levels) used[row.level - 1] = row.max - row.current;
  const { deathSaves, inspiration, effects, companionHp, ...definition } = incoming;
  const { max } = baseHealth(incoming);
  const live = { ...health, max: liveMaximum(health.max, previous, incoming) };
  if (live.current > live.max) return;
  const merged = heroProfile.safeParse({
    ...definition, resources,
    // Смена уровня и повторная передача листа не лечат спутников.
    ...(previous.companionHp && { companionHp: previous.companionHp }),
    hp: { ...health, current: Math.min(health.current, max), max },
    slots: { max: incoming.slots.max, used },
    pact: incoming.pact && { ...incoming.pact, used: previous.pact?.used ?? 0 },
    concentration: health.current ? previous.concentration : null,
    ...(!health.current && { deathSaves: previous.deathSaves ?? { ok: 0, fail: 0 } }),
  });
  if (!merged.success) return;
  const profile = merged.data;
  const movement = profileMovement(profile, token.movement);
  if (movement.mode && !canUseMode({ ...token, movement }, movement.mode)) delete movement.mode;
  return {
    profile,
    token: {
      ...structuredClone(token), name: profile.name, movement,
      health: live, healthRevision: (token.healthRevision ?? 0) + 1,
      slots: { revision: slots.revision + 1, levels: configureSlots(slots.levels, profile.slots.max) },
    },
  };
}
