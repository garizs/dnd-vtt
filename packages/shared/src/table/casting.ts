import { z } from 'zod';
import { applyAction } from './actions.ts';
import { incapacitated } from './movement-speed.ts';
import { profileId, type HeroProfile } from './profile.ts';
import type { Token } from './protocol.ts';
import { applySlots } from './slots.ts';

// SRD 5.1 pp. 100–101. Source IDs are the ones shown by dnd-sheet's
// spellSlotSources. Never accept the price, action, roll modifiers or level.
const ordinarySource = /^spellcasting:([1-9])$/;
export const castRequest = z.strictObject({
  spellId: profileId, classId: profileId, resourceId: profileId.nullable(),
  source: z.union([z.enum(['pact', 'mastery']), z.string().regex(ordinarySource), profileId.startsWith('signature-spell:')]).nullable(),
  ritual: z.boolean(),
});
export type CastRequest = z.infer<typeof castRequest>;
// Descriptive only, like the localized spell label. Never grants access to a
// target or changes the resource cost. Distances on the map come from tokens.
export const spellRange = z.union([
  z.int().positive().max(10_000_000), z.enum(['self', 'touch', 'sight', 'unlimited', 'special']),
]);
export type SpellRange = z.infer<typeof spellRange>;
type Spell = HeroProfile['spells'][number];

// PHB 2014 pp. 106–107, 165. Abilities and spells spend the same live slots. A pact
// slot is always spent at its own level, even for a lower-level effect.
export function spendSlot(profile: HeroProfile, token: Token, minimum: number, source: number | 'pact'): number | 'access' {
  if (source === 'pact') {
    const pact = profile.pact;
    if (!pact || pact.used >= pact.max || pact.level < minimum) return 'access';
    pact.used++;
    return pact.level;
  }
  if (source < minimum || !token.slots) return 'access';
  // The table's current counts supersede the initial sheet snapshot.
  if (applySlots(token, token.slots.revision, { kind: 'spend', level: source })) return 'access';
  return source;
}

// PHB 2014 pp. 201–202. A ritual uses the base level. A granted spell
// spends its own counter and may have a fixed casting level. Cantrips cost
// no slot. A rejected source never falls back to another available one.
function spendSource(profile: HeroProfile, token: Token, spell: Spell, { ritual, source }: CastRequest):
  number | 'invalid' | 'access' {
  if (ritual || spell.resourceId || spell.level === 0) {
    if (source !== null) return 'invalid';
    if (ritual || !spell.resourceId) return spell.level;
    const counter = profile.resources.find(row => row.id === spell.resourceId);
    if (!counter || (!counter.unlimited && counter.used >= counter.max)) return 'access';
    if (!counter.unlimited) counter.used++;
    return spell.fixedSlot ?? spell.level;
  }
  if (!source) return 'invalid';

  if (source === 'pact') return spendSlot(profile, token, spell.level, source);
  const ordinary = ordinarySource.exec(source);
  if (ordinary) return spendSlot(profile, token, spell.level, Number(ordinary[1]));

  // PHB 2014 p. 115, SRD 5.1 pp. 53–54. Only the designated wizard spell gets the free
  // base-level cast. Each signature spell has its own single use per rest.
  if (source === 'mastery') return spell.feature === 'mastery' ? spell.level : 'access';
  if (source !== 'signature-spell:' + spell.id || spell.feature !== 'signature') return 'access';
  const signature = profile.resources.find(row => row.id === source);
  if (!signature?.max || signature.used) return 'access';
  signature.used++;
  return spell.level;
}

// PHB 2014 p. 202. Check both orders on the caster's own turn, including
// reactions. A reaction during somebody else's turn has a separate window.
function conflictsWithBonus(token: Token, spell: Spell) {
  const previous = token.turnSpells ?? [];
  if (spell.economy === 'bonus') return previous.some(s => s.economy !== 'action' || s.level !== 0);
  return previous.some(s => s.economy === 'bonus') && (spell.economy !== 'action' || spell.level !== 0);
}

/** The caller selects the seat's verified profile, checks revisions and
 * handles targets. This operation uses only the caster's private state. */
export function applySpell(
  profile: HeroProfile, token: Token, turn: string | null, request: CastRequest,
): 'access' | 'invalid' | 'range' | undefined {
  // PHB 2014 pp. 48, 290–292. Rage forbids casting. Incapacitation
  // prevents actions and reactions, including bonus actions (p. 189).
  if (token.kind !== 'hero' || token.defeated || token.raging || incapacitated(token.movement?.conditions)) return 'access';
  const spell = profile.spells.find(s =>
    s.id === request.spellId && s.classId === request.classId && s.resourceId === request.resourceId);
  if (!spell || (request.ritual ? !spell.ritual : spell.ritualOnly)) return 'access';

  // applyAction replaces actions and turnActs for these three choices, so
  // an unavailable source also preserves any Action Surge or Extra Attack.
  const draft = { ...token };
  const { economy, level } = spell;
  if (turn !== null) {
    // The table accepts completed rituals and longer casts out of combat.
    if (request.ritual || (economy !== 'action' && economy !== 'bonus' && economy !== 'reaction')) return 'access';
    if (turn === token.id && conflictsWithBonus(token, spell)) return 'access';
    const denied = applyAction(draft, turn, false, { kind: economy });
    if (denied) return denied;
  }

  const castLevel = spendSource(profile, token, spell, request);
  if (typeof castLevel !== 'number') return castLevel;
  if (turn !== null) {
    token.actions = draft.actions;
    if (draft.turnActs) token.turnActs = draft.turnActs;
    if (token.id === turn) token.turnSpells = [...(token.turnSpells ?? []), { economy, level }];
  }
  // PHB 2014 pp. 203–204. Another concentration spell replaces the old
  // effect. Preserve its actual casting level, including an upcast.
  if (spell.concentration) profile.concentration = { id: spell.id, slot: castLevel };
}
