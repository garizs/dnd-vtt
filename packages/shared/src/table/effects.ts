import { condition, exhaustionLevel } from '@garizs/dnd-core/active';
import { conditionsOf as conditionsIn } from '@garizs/dnd-core/influence';
import type { ActiveEffect, Condition, Stamp } from '@garizs/dnd-core/mechanic';
import type { MovementConditions } from './movement-speed.ts';
import type { Token } from './protocol.ts';
/** A set of flags as effects, for a form that shows its result before it is sent. */
export { fromFlags } from '@garizs/dnd-core/legacy';

/* What holds a creature right now. Everybody who needs a state asks here. They all
 * live in one list, token.effects, whatever has imposed them. */

// PHB 2014 p. 197 / SRD 5.1 p. 98. A hero at zero hit points is unconscious
// until healed. Derive it from the counter, so it can never outlive the
// recovery or erase the same condition set by the GM for another reason.
// Zero of an unknown maximum comes from an old save and means nothing.
// XGE RU p. 16. The rage of a zealot keeps the hero conscious.
export const fallen = (token: Token) =>
  token.kind === 'hero' && !!token.health?.max && token.health.current === 0 && token.raging !== 'deathless';
/** The same creature without what follows from its hit points. For whoever keeps or repeats
 * a state: unconsciousness written down at zero would survive the healing. */
export const marked = (token: Token): Token => fallen(token) ? { ...token, health: undefined } : token;

/** Before any fight. Also for a result that is only shown and never kept. */
export const always: Stamp = { round: 0, turn: '', n: 0 };
/** Everything that acts on the creature, for the calculations of Core. */
export function effectsOf(token: Token): ActiveEffect[] {
  const { id, effects = [] } = token;
  return fallen(token) ? [...effects, { ...condition('unconscious'), uid: 'zero:' + id, on: id, power: 0, since: always }] : effects;
}


const held = (token: Token) => conditionsIn(effectsOf(token), token.id);

/** Without the states that are a part of another one: a paralyzed creature is not listed as
 * incapacitated too. In the order of the list in Core, which is alphabetical. */
export const statesOf = (token: Token): Condition[] =>
  [...held(token)].flatMap(([id, causes]) => causes.every(e => e.conditions.includes(id)) ? [id] : []).sort();

/** What everybody sees of a creature: its states, without their names, sources and terms. A figure that came to a phone has only them. */
export const openStates = (token: Token): Condition[] =>
  token.states ?? statesOf({ ...token, effects: token.effects?.filter(e => e.hide !== 'gm') });

export type Flags = MovementConditions & Partial<Record<Condition, boolean>>;
/** The same states as a record, with exhaustion and the load. Only what is there, nothing is false. */
export function conditionsOf(token: Token): Flags | undefined {
  const effects = effectsOf(token), dragging = token.movement?.dragging;
  if (!effects.length && !dragging) return;
  const flags: Flags = Object.fromEntries(statesOf(token).map(id => [id, true]));
  const exhaustion = exhaustionLevel(effects, token.id);
  if (exhaustion) flags.exhaustion = exhaustion;
  if (dragging) flags.dragging = dragging;
  return flags;
}

export const isProne = (token: Token) => held(token).has('prone');
/** Whom it is afraid of. Two frightening creatures are two sources. */
export const fearSources = (token: Token): string[] =>
  [...new Set(held(token).get('frightened')?.flatMap(e => e.from ?? []))];

