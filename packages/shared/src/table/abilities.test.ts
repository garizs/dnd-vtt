import { expect, it } from 'vitest';
import { actRequest, applyAct, type ActRequest } from './abilities.ts';
import { actionsOf, applyAction, beginTurn, movementBudget } from './actions.ts';
import { applySpell } from './casting.ts';
import { heroProfile, type HeroProfile } from './profile.ts';
import { colors, type Token } from './protocol.ts';
import { manualAbilityIds } from './manual-abilities.ts';

type Ability = HeroProfile['abilities'][number];
const card = (key: string, changes: Partial<Ability> = {}): Ability => ({
  key, id: key + '#0', grants: 0, economy: 'none', cost: null, perTurn: null, addsAction: false, ...changes,
});
const ki = { res: 'ki', n: 1 };
const use = (...ids: string[]): ActRequest => ({ kind: 'abilities', cards: ids.map(id => ({ id: id + '#0' })) });
const strike = (attackId = 'sword'): ActRequest => ({ kind: 'attack', attackId });
const smite = (slot: number | 'pact'): ActRequest => ({ kind: 'abilities', cards: [{ id: 'divine-smite#0', slot }] });
const cast = { spellId: 'fog-cloud', classId: 'wizard', resourceId: null, source: 'spellcasting:1', ritual: false };

function setup() {
  const stats = { str: 0, dex: 1, con: 2, int: 4, wis: 0, cha: 1 };
  const max = [1, 0, 1, 0, 0, 0, 0, 0, 0];
  const profile = heroProfile.parse({
    version: 1, characterId: 'local', name: 'Лия', level: 20, ac: 12, speed: 30, initiative: 1,
    hp: { current: 10, max: 10, temp: 0 }, slots: { max, used: Array(9).fill(0) },
    pact: { level: 2, max: 1, used: 0 }, checks: stats, saves: stats,
    skills: {
      acrobatics: 1, 'animal-handling': 0, arcana: 4, athletics: 0, deception: 1, history: 4,
      insight: 0, intimidation: 1, investigation: 4, medicine: 0, nature: 4, perception: 0,
      performance: 1, persuasion: 1, religion: 4, 'sleight-of-hand': 1, stealth: 1, survival: 0,
    },
    resources: ['ki', 'action-surge', 'rage'].map(id => ({ id, max: 2, used: 0, unlimited: false, reset: 'short' })),
    attacksPerAction: 2,
    attacks: ['sword', 'unarmed'].map(id => ({ id, toHit: 5, damage: '1к6', critFrom: 20, offHand: false })),
    abilities: [
      card('flurry-of-blows', { economy: 'bonus', grants: 2, cost: ki }),
      card('horde-breaker', { perTurn: 1, grants: 1 }),
      card('rage', { economy: 'bonus', cost: { res: 'rage', n: 1 } }),
      card('action-surge', { addsAction: true, cost: { res: 'action-surge', n: 1 } }),
      card('base:dash', { economy: 'action' }), card('base:disengage', { economy: 'action' }),
      card('base:ready', { economy: 'action' }), card('base:use-object', { economy: 'action' }),
      card('slow-fall', { economy: 'reaction' }), card('passive', { economy: 'passive' }),
      card('divine-smite', { cost: { slot: 1 } }), card('special', { cost: { slot: 2 } }),
      card('stun', { cost: ki }), card('heavy', { cost: { res: 'ki', n: 2 } }),
      card('swarm', { perTurn: 1 }), card('swarm', { id: 'swarm#1', perTurn: 1 }),
    ],
    spells: [{
      id: cast.spellId, classId: cast.classId, level: 1, economy: 'action', concentration: true,
      attack: null, save: null, feature: null, resourceId: null, fixedSlot: null, ritual: false, ritualOnly: false,
    }],
    concentration: { id: 'guidance', slot: 0 },
  });
  const token: Token = {
    kind: 'hero', id: 'seat', name: profile.name, x: 0, y: 0, color: colors[0], portrait: null,
    movement: { speed: profile.speed, spent: 0 },
    slots: { revision: 4, levels: max.flatMap((n, i) => n ? [{ level: i + 1, max: n, current: n }] : []) },
  };
  const accept = (request: ActRequest, turn: string | null = token.id) =>
    expect(applyAct(profile, token, turn, request)).toBeUndefined();
  const deny = (request: ActRequest, turn: string | null = token.id, reason = 'access') => {
    const before = structuredClone({ profile, token });
    expect(applyAct(profile, token, turn, request)).toBe(reason);
    expect({ profile, token }).toStrictEqual(before);
  };
  return { profile, token, accept, deny };
}

it('rejects every manually resolved variant before spending a reaction, a counter or any part of a mixed request', () => {
  const { profile, deny, accept } = setup();
  expect(manualAbilityIds.size).toBe(43);
  for (const id of manualAbilityIds) {
    profile.abilities.push(card(id.split('#')[0]!, { id, economy: 'reaction', cost: ki }));
    deny({ kind: 'abilities', cards: [{ id }] }, 'other');
    deny({ kind: 'abilities', cards: [{ id: 'stun#0' }, { id }] });
  }
  profile.abilities.push(card('battle-smith-steel-defender', { id: 'battle-smith-steel-defender#1', economy: 'bonus' }));
  accept({ kind: 'abilities', cards: [{ id: 'battle-smith-steel-defender#1' }] });
});

it('requires a pact slot for Eldritch Smite even when ordinary slots are available', () => {
  const { profile, deny, accept } = setup();
  profile.abilities.push(card('eldritch-smite', { cost: { slot: 1 } }));
  const id = 'eldritch-smite#0';
  deny({ kind: 'abilities', cards: [{ id }] });
  deny({ kind: 'abilities', cards: [{ id, slot: 1 }] });
  accept({ kind: 'abilities', cards: [{ id, slot: 'pact' }] });
  expect(profile.pact?.used).toBe(1);
  expect(profile.slots.used[0]).toBe(0);
});

it('only accepts IDs and slot choices, with no client-supplied costs, effects or targets', () => {
  for (const valid of [strike(), use('rage'), smite('pact'), smite(9)]) expect(actRequest.parse(valid)).toEqual(valid);
  for (const invalid of [
    strike('constructor'), { ...strike(), targets: ['hidden'] }, { kind: 'abilities', cards: [] }, smite(0), smite(10),
    ...[{ cost: null }, { key: 'rage' }, { grants: 2 }, { economy: 'free' }].map(fields =>
      ({ kind: 'abilities', cards: [{ id: 'x', ...fields }] })),
  ]) expect(actRequest.safeParse(invalid).success).toBe(false);
  const { profile } = setup();
  for (const grants of [-1, 100, 0.5]) {
    expect(heroProfile.safeParse({ ...profile, abilities: [card('x', { grants })] }).success).toBe(false);
  }
});

it('restricts actions to the actor, shares reactions, and never accepts absent or passive cards', () => {
  const { token, accept, deny } = setup();
  for (const request of [strike(), use('rage'), use('action-surge'), use('base:dash')]) deny(request, 'other');
  for (const request of [strike('unknown'), use('unknown'), use('passive')]) deny(request);
  accept(use('slow-fall'), 'other');
  deny(use('slow-fall'));
  expect(applyAction(token, token.id, false, { kind: 'reaction' })).toBe('access');
  beginTurn(token);
  accept(use('slow-fall'));
  token.defeated = true;
  deny(strike());
  deny(use('stun'));
  token.defeated = false;
  token.kind = 'mob';
  deny(strike());
  deny(use('stun'));
});

it('requires a completed Attack and restricts Flurry of Blows to unarmed strikes (PHB 2014 p. 78)', () => {
  const { token, profile, accept, deny } = setup();
  const flurry = use('flurry-of-blows');
  deny(flurry);
  accept(strike());
  deny(flurry);
  accept(strike());
  deny(strike());
  accept(flurry);
  expect(profile.resources[0]?.used).toBe(1);
  expect(token.turnActs?.pool).toEqual({ abilityId: 'flurry-of-blows#0', left: 2, kind: 'unarmed' });
  deny(strike());
  accept(strike('unarmed'));
  expect(token.turnActs?.pool?.left).toBe(1);
  accept(strike('unarmed'));
  expect(token.turnActs?.pool).toBeUndefined();
  expect(actionsOf(token)).toMatchObject({ action: 'used', bonus: true, revision: 5 });
  deny(strike('unarmed'));
  deny(flurry);
  expect(applyAction(token, token.id, true, { kind: 'restoreAction' })).toBeUndefined();
  expect(token.turnActs?.attacking).toBeUndefined();
});

it('keeps old v1 cards usable, prioritizes granted strikes and starts a new Attack with Action Surge', () => {
  const { profile, token, accept, deny } = setup();
  profile.abilities = heroProfile.parse({
    ...profile, abilities: profile.abilities.map(({ key, grants, ...legacy }) => legacy),
  }).abilities;
  accept(strike());
  accept(use('action-surge'));
  accept(strike());
  deny(use('action-surge'));
  accept(use('flurry-of-blows'));
  accept(strike('unarmed'));
  expect(token.turnActs?.extraActions).toBe(1);
  expect(token.turnActs?.pool?.left).toBe(1);
  expect(applyAction(token, token.id, true, { kind: 'restoreBonus' })).toBeUndefined();
  expect(token.turnActs?.pool).toBeUndefined();
  accept(strike());
  expect(token.turnActs).toMatchObject({ extraActions: 0, attacking: true, attacks: 1 });
  accept(strike());
  deny(strike());
  beginTurn(token);
  expect(token.turnActs).toBeUndefined();
  accept(use('action-surge'));
});

it('finishes an ongoing Attack before spending a generic grant and retains earlier counters on rejection', () => {
  const { token, accept, deny } = setup();
  accept(strike());
  accept(use('horde-breaker'));
  deny(use('swarm', 'heavy', 'stun'));
  accept(strike());
  expect(token.turnActs).toMatchObject({ attacks: 2, pool: { left: 1 }, once: { 'horde-breaker': 1 } });
  accept(strike());
  expect(token.turnActs?.pool).toBeUndefined();
  deny(use('horde-breaker'));
  deny(strike());
});

it('preserves both movement effects after another action (PHB 2014 pp. 72, 192)', () => {
  for (const [first, second] of [['dash', 'disengage'], ['disengage', 'dash'], ['dash', 'dash']] as const) {
    const { token, accept, deny } = setup();
    accept(use('base:' + first));
    accept(use('action-surge'));
    expect(applyAction(token, token.id, false, { kind: second })).toBeUndefined();
    deny(strike());
    const twice = first === second;
    expect(token.actions?.action).toBe(twice ? 'dash' : 'disengage');
    expect(movementBudget(token)).toBe(twice ? 90 : 60);
    beginTurn(token);
    expect(movementBudget(token)).toBe(30);
  }
});

it('distinguishes Use an Object from the free interaction (PHB 2014 pp. 190, 193)', () => {
  const { token, accept, deny } = setup();
  expect(applyAction(token, token.id, false, { kind: 'interact' })).toBeUndefined();
  accept(use('base:use-object'));
  expect(token.actions).toMatchObject({ interaction: true, action: 'used' });
  deny(use('base:ready'));
  beginTurn(token);
  accept(use('base:use-object'));
  expect(token.actions?.interaction).toBeUndefined();
});

it('shares one Ready and reaction between the sheet and tracker, including legacy cards (PHB 2014 p. 193)', () => {
  const { token, profile, accept, deny } = setup();
  const ready = use('base:ready');
  deny(ready, 'other');
  deny(use('base:ready', 'missing'));
  accept(ready);
  expect(token.actions).toMatchObject({ ready: 'pending', action: 'used', reaction: false });
  deny(strike());
  expect(applyAction(token, 'other', false, { kind: 'release' })).toBeUndefined();
  deny(use('slow-fall'), 'other');
  beginTurn(token);
  profile.abilities = profile.abilities.map(({ key, ...legacy }) => legacy);
  accept(ready);
  accept(use('slow-fall'), 'other');
  expect(applyAction(token, 'other', false, { kind: 'release' })).toBe('access');
  expect(token.actions).toMatchObject({ ready: 'pending', reaction: true });
});

it('combines Ready with Dash or Disengage and preserves the grant on duplicate Ready (PHB 2014 pp. 72, 192–193)', () => {
  for (const other of ['dash', 'disengage']) {
    for (const readyFirst of [true, false]) {
      const { token, accept, deny } = setup();
      const ready = use('base:ready'), move = use('base:' + other);
      accept(readyFirst ? ready : move);
      accept(use('action-surge'));
      if (readyFirst) deny(ready);
      accept(readyFirst ? move : ready);
      expect(token.turnActs?.extraActions).toBe(0);
      expect(token.actions).toMatchObject({ action: other, ready: 'pending' });
      expect(movementBudget(token)).toBe(other === 'dash' ? 60 : 30);
      deny(strike());
    }
  }
});

it('charges surge for a spell only after its slot succeeds, closing the previous Attack', () => {
  const { profile, token, accept, deny } = setup();
  accept(strike());
  accept(use('action-surge'));
  const before = structuredClone({ profile, token });
  expect(applySpell(profile, token, token.id, { ...cast, source: 'spellcasting:2' })).toBe('access');
  expect({ profile, token }).toStrictEqual(before);
  expect(applySpell(profile, token, token.id, cast)).toBeUndefined();
  expect(token.turnActs?.extraActions).toBe(0);
  expect(token.turnActs?.attacking).toBeUndefined();
  deny(strike());
  deny(use('flurry-of-blows'));
  deny(smite(1));
});

it('keeps a bonus spell restriction through Action Surge until the GM restores that bonus', () => {
  const { profile, token, accept } = setup();
  profile.spells.push({ ...profile.spells[0]!, id: 'quick', economy: 'bonus', level: 0, concentration: false });
  expect(applySpell(profile, token, token.id, { ...cast, spellId: 'quick', source: null })).toBeUndefined();
  accept(strike());
  accept(use('action-surge'));
  expect(applySpell(profile, token, token.id, cast)).toBe('access');
  expect(token.turnActs?.extraActions).toBe(1);
  expect(applyAction(token, token.id, false, { kind: 'restoreBonus' })).toBe('access');
  expect(applyAction(token, token.id, true, { kind: 'restoreBonus' })).toBeUndefined();
  expect(applySpell(profile, token, token.id, cast)).toBeUndefined();
  expect(token.turnActs?.extraActions).toBe(0);
});

it('shares the per-turn allowance by key, including during another participant’s turn', () => {
  const { token, accept, deny } = setup();
  const other: ActRequest = { kind: 'abilities', cards: [{ id: 'swarm#1' }] };
  accept(use('swarm'), 'other');
  deny(other, 'other');
  expect(token.turnActs?.once).toEqual({ swarm: 1 });
  beginTurn(token);
  accept(other);
  deny(use('swarm'));
});

it('rolls back a whole group on late failure, including concentration, pact, slots, action and shared counters', () => {
  const { profile, token, accept, deny } = setup();
  accept(strike());
  const ids = ['swarm', 'action-surge', 'base:dash', 'rage', 'special', 'stun', 'heavy'];
  deny({ kind: 'abilities', cards: [
    { id: 'divine-smite#0', slot: 'pact' }, ...ids.map(id => ({ id: id + '#0' })),
  ] });
  deny(use('stun', 'stun'), token.id, 'invalid');
  deny(use('swarm', 'missing'));
  deny(use('rage', 'flurry-of-blows'));
  accept(use('swarm', 'stun'));
  expect(profile.resources[0]?.used).toBe(1);
  expect(token.turnActs?.once).toEqual({ swarm: 1 });
  expect(actionsOf(token).revision).toBe(2);
});

it('honors an explicit slot and uses ordinary slots before pact otherwise, including out of combat', () => {
  const { profile, token, accept, deny } = setup();
  deny(use('divine-smite'), token.id, 'invalid');
  deny({ kind: 'abilities', cards: [{ id: 'stun#0', slot: 1 }] }, token.id, 'invalid');
  deny({ kind: 'abilities', cards: [{ id: 'special#0', slot: 1 }] });
  accept(use('special'), null);
  expect(token.slots?.levels[1]?.current).toBe(0);
  expect(profile.pact?.used).toBe(0);
  deny(smite(3));
  accept(use('special'), null);
  expect(profile.pact?.used).toBe(1);
  deny(smite('pact'));
  accept(smite(1), null);
  expect(token.slots?.revision).toBe(6);
  accept(strike(), null);
  expect(token.actions).toBeUndefined();
  expect(token.turnActs).toBeUndefined();
  profile.resources[0]!.unlimited = true;
  accept(use('heavy'), null);
  expect(profile.resources[0]?.used).toBe(0);
});

it('ends concentration on Rage and forbids casting even after the next turn begins (PHB 2014 p. 48)', () => {
  const { profile, token, accept, deny } = setup();
  accept(use('rage'));
  expect(token.raging).toBe(true);
  expect(profile.concentration).toBeNull();
  beginTurn(token);
  deny(use('rage'));
  const before = structuredClone({ profile, token });
  expect(applySpell(profile, token, token.id, cast)).toBe('access');
  expect({ profile, token }).toStrictEqual(before);
});
