import { spendResource } from '@garizs/dnd-core/resources';
import { nextAttack } from '@garizs/dnd-core/actions';
import { z } from 'zod';
import { applyAction, reviseActions } from './actions.ts';
import { incapacitated } from './movement-speed.ts';
import { spendSlot } from './casting.ts';
import { profileId, type HeroProfile } from './profile.ts';
import type { Token } from './protocol.ts';
import { slotLevels } from './slots.ts';
import { manualAbilityIds } from './manual-abilities.ts';

// PHB 2014 pp. 85, 165, 201. Choose a levelled slot or Pact Magic.
const selection = z.strictObject({
  id: profileId,
  slot: z.union([z.int().min(1).max(slotLevels), z.literal('pact')]).optional(),
});
// Bound the list before validating its elements, as for the profile itself.
const cards = z.custom<z.input<typeof selection>[]>(v => Array.isArray(v) && v.length > 0 && v.length <= 256)
  .pipe(z.array(selection));
export const actRequest = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('attack'), attackId: profileId }),
  z.strictObject({ kind: z.literal('abilities'), cards }),
]);
export type ActRequest = z.infer<typeof actRequest>;
export type TurnActs = {
  attacks?: number;
  extraActions?: number;
  pool?: { abilityId: string; left: number; kind?: 'unarmed' };
  once?: Record<string, number>;
  attacking?: boolean;
};
type Card = HeroProfile['abilities'][number];
type Denied = 'access' | 'invalid' | 'range';

// PHB 2014 pp. 72, 192. Same priority as dnd-sheet's attackStep: finish
// the current Attack, then use matching grants, then start a fresh Attack.
function attack(profile: HeroProfile, token: Token, turn: string | null, id: string): Denied | undefined {
  if (!profile.attacks.some(a => a.id === id)) return 'access';
  if (turn === null) return;
  if (turn !== token.id) return 'access';
  const acts = token.turnActs ?? {};
  const step = nextAttack(acts, profile.attacksPerAction, id === 'unarmed' ? 'unarmed' : 'weapon');
  if (step.from === 'continue') {
    acts.attacks = step.attacks;
    reviseActions(token);
  } else if (step.from === 'pool' && acts.pool) {
    if (!step.left) delete acts.pool;
    else acts.pool = { ...acts.pool, left: step.left };
    reviseActions(token);
  } else {
    const denied = applyAction(token, turn, false, { kind: 'action' });
    if (denied) return denied;
    token.turnActs = { ...token.turnActs, attacking: true, attacks: 1 };
  }
}

function spendCost(
  profile: HeroProfile, token: Token, key: string, cost: Card['cost'], slot: number | 'pact' | undefined,
): Denied | undefined {
  if (cost && 'slot' in cost) {
    // PHB 2014 p. 85. Divine Smite's dialog selects a specific slot.
    // Otherwise use the sheet's first sufficient ordinary slot, then pact.
    if (key === 'divine-smite' && slot === undefined) return 'invalid';
    // XGE p. 56. Even an older client must use a warlock slot.
    if (key === 'eldritch-smite' && slot !== 'pact') return 'access';
    const source = slot ?? token.slots?.levels.find(s => s.level >= cost.slot && s.current > 0)?.level ?? 'pact';
    if (spendSlot(profile, token, cost.slot, source) === 'access') return 'access';
    return;
  }
  if (slot !== undefined) return 'invalid';
  if (!cost) return;
  const resource = profile.resources.find(r => r.id === cost.res);
  if (!resource) return 'access';
  const used = spendResource(resource, cost.n);
  if (used === undefined) return 'access';
  resource.used = used;
}

function useCard(
  profile: HeroProfile, token: Token, turn: string | null, { id, slot }: z.infer<typeof selection>,
): Denied | undefined {
  const card = profile.abilities.find(c => c.id === id);
  if (!card || card.economy === 'passive' || manualAbilityIds.has(id)) return 'access';
  const key = card.key ?? id.replace(/#\d+$/, '');
  // PHB 2014 p. 78. Earlier v1 profiles omitted the number of strikes.
  const flurry = key === 'flurry-of-blows';
  const grants = card.grants ?? (flurry ? 2 : 0);
  if ((grants || card.addsAction || flurry) && turn !== token.id) return 'access';
  if (grants && token.turnActs?.pool) return 'access';
  if (flurry && (!token.turnActs?.attacking || token.turnActs.attacks !== profile.attacksPerAction)) return 'access';
  if (key === 'rage' && token.raging) return 'access';

  // PHB 2014 pp. 189–190, 192–193. Cards and tracker share the same
  // action, bonus action and reaction. A grant does not refill the others.
  if (turn !== null) {
    const { economy } = card;
    if (economy === 'action' || economy === 'bonus' || economy === 'reaction') {
      const kind = economy === 'action' && key === 'base:dash' ? 'dash'
        : economy === 'action' && key === 'base:disengage' ? 'disengage'
        : economy === 'action' && key === 'base:ready' ? 'ready' : economy;
      const denied = applyAction(token, turn, false, { kind });
      if (denied) return denied;
    }
    // PHB 2014 pp. 72, 96. Action Surge is once per turn even when two
    // uses remain. Variants of the same feature share their allowance.
    const limit = card.addsAction ? 1 : card.perTurn;
    if (limit || grants) {
      const acts = token.turnActs ??= {};
      if (limit) {
        const used = acts.once?.[key] ?? 0;
        if (used >= limit) return 'access';
        acts.once = { ...acts.once, [key]: used + 1 };
      }
      if (grants) acts.pool = { abilityId: id, left: grants, ...(flurry ? { kind: 'unarmed' } : {}) };
      if (card.addsAction) acts.extraActions = (acts.extraActions ?? 0) + 1;
    }
  }
  const denied = spendCost(profile, token, key, card.cost, slot);
  if (denied) return denied;
  if (key === 'rage') {
    // PHB 2014 p. 48. Rage immediately ends concentration.
    token.raging = true;
    profile.concentration = null;
  }
}

/** The caller verifies seat ownership and revisions. A hit can trigger
 * several cards. Spend all of them against one draft, or none at all. */
export function applyAct(profile: HeroProfile, token: Token, turn: string | null, request: ActRequest): Denied | undefined {
  // PHB 2014 pp. 290–292. Immobilization alone is not incapacitation.
  if (token.kind !== 'hero' || token.defeated || incapacitated(token.movement?.conditions)) return 'access';
  if (request.kind === 'attack') return attack(profile, token, turn, request.attackId);
  if (!request.cards.length || new Set(request.cards.map(c => c.id)).size !== request.cards.length) return 'invalid';

  // Only clone mutable counters. applySlots and applyAction replace their
  // state, and no card needs another token or a list of possible targets.
  const draft = { ...token };
  if (token.turnActs) draft.turnActs = { ...token.turnActs };
  const hero = { ...profile, resources: profile.resources.map(r => ({ ...r })), pact: profile.pact && { ...profile.pact } };
  for (const card of request.cards) {
    const denied = useCard(hero, draft, turn, card);
    if (denied) return denied;
  }
  if (turn !== null && token.actions === draft.actions) reviseActions(draft);
  Object.assign(token, draft);
  Object.assign(profile, hero);
}
