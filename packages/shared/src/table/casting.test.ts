import { expect, it } from 'vitest';
import { applyAction } from './actions.ts';
import { applySpell, castRequest, type CastRequest } from './casting.ts';
import { heroProfile, type HeroProfile } from './profile.ts';
import { colors, type Token } from './protocol.ts';

type Spell = HeroProfile['spells'][number];
const hold: Spell = {
  id: 'hold-person', classId: 'wizard', level: 2, economy: 'action', concentration: true,
  attack: null, save: { ability: 'wis', dc: 15 }, feature: null, resourceId: null,
  fixedSlot: null, ritual: false, ritualOnly: false,
};
const shield: Spell = { ...hold, id: 'shield', level: 1, economy: 'reaction', concentration: false, save: null };
const bonus: Spell = { ...shield, id: 'misty-step', level: 2, economy: 'bonus' };
const cantrip: Spell = { ...shield, id: 'fire-bolt', level: 0, economy: 'action', attack: 7 };
const source = (spell: Spell, payment: string | null, ritual = false): CastRequest => ({
  spellId: spell.id, classId: spell.classId, resourceId: spell.resourceId, source: payment, ritual,
});

function caster(spells = [hold, shield, bonus, cantrip], resources: HeroProfile['resources'] = []) {
  const stats = { str: 0, dex: 1, con: 2, int: 4, wis: 0, cha: 1 };
  const max = [3, 2, 1, 0, 0, 0, 0, 0, 0];
  const profile = heroProfile.parse({
    version: 1, characterId: 'local', name: 'Лия', level: 20, ac: 12, speed: 30, initiative: 1,
    hp: { current: 10, max: 10, temp: 0 }, slots: { max, used: Array(9).fill(0) },
    pact: null, resources, checks: stats, saves: stats,
    skills: {
      acrobatics: 1, 'animal-handling': 0, arcana: 4, athletics: 0, deception: 1, history: 4,
      insight: 0, intimidation: 1, investigation: 4, medicine: 0, nature: 4, perception: 0,
      performance: 1, persuasion: 1, religion: 4, 'sleight-of-hand': 1, stealth: 1, survival: 0,
    },
    attacksPerAction: 1, attacks: [], abilities: [], spells, concentration: { id: 'guidance', slot: 0 },
  });
  const token: Token = {
    kind: 'hero', id: 'seat', name: profile.name, x: 0, y: 0, color: colors[0], portrait: null,
    slots: { revision: 4, levels: max.flatMap((n, i) => n ? [{ level: i + 1, max: n, current: n }] : []) },
  };
  return { profile, token };
}

function deny(
  { profile, token }: ReturnType<typeof caster>, request: CastRequest, turn: string | null = token.id, reason = 'access',
) {
  const before = structuredClone({ profile, token });
  expect(applySpell(profile, token, turn, request)).toBe(reason);
  expect({ profile, token }).toStrictEqual(before);
}

it('accepts only the sheet’s source syntax and never takes a price or action from the request', () => {
  const request = source(hold, 'spellcasting:2');
  for (const id of [null, 'spellcasting:1', 'spellcasting:9', 'pact', 'mastery', 'signature-spell:fly']) {
    expect(castRequest.safeParse({ ...request, source: id }).success).toBe(true);
  }
  for (const id of ['', 'pact:1', 'spellcasting:01', 'spellcasting:0', 'spellcasting:10', 'signature-spell:__proto__']) {
    expect(castRequest.safeParse({ ...request, source: id }).success).toBe(false);
  }
  for (const change of [
    { spellId: 'a:constructor' }, { classId: '' }, { resourceId: 'x'.repeat(129) }, { ritual: 0 },
    { slot: 1 }, { economy: 'free' }, { attack: 100 }, { targets: ['another'] }, { characterId: 'other' },
  ]) expect(castRequest.safeParse({ ...request, ...change }).success).toBe(false);
});

it('matches the exact spell entry, including class and grant, and refuses defeated or non-hero casters', () => {
  const state = caster();
  const request = source(hold, 'spellcasting:2');
  deny(state, { ...request, spellId: 'unknown' });
  deny(state, { ...request, classId: 'warlock' });
  deny(state, { ...request, resourceId: 'other' });
  deny(state, { ...request, ritual: true });
  deny(state, source(hold, null), state.token.id, 'invalid');
  state.token.defeated = true;
  deny(state, request);
  state.token.defeated = false;
  state.token.kind = 'mob';
  deny(state, request);
});

it('spends the selected higher slot and action together, keeping the actual concentration level (PHB 2014 pp. 201–204)', () => {
  const state = caster();
  const { profile, token } = state;
  deny(state, source(hold, 'spellcasting:1'));
  deny(state, source(hold, 'spellcasting:4'));
  expect(applySpell(profile, token, token.id, source(hold, 'spellcasting:3'))).toBeUndefined();
  expect(token.slots).toMatchObject({ revision: 5, levels: [{ current: 3 }, { current: 2 }, { current: 0 }] });
  expect(profile.slots.used).toEqual(Array(9).fill(0));
  expect(profile.concentration).toEqual({ id: hold.id, slot: 3 });
  expect(token.actions).toMatchObject({ action: 'used', revision: 1 });
  expect(token.turnSpells).toEqual([{ economy: 'action', level: 2 }]);
  deny(state, source(hold, 'spellcasting:2'));
  expect(applyAction(token, token.id, true, { kind: 'restoreAction' })).toBeUndefined();
  // The snapshot still shows a slot. The live pool is empty. No fallback or lost action.
  deny(state, source(hold, 'spellcasting:3'));
  expect(applySpell(profile, token, token.id, source(hold, 'spellcasting:2'))).toBeUndefined();
  expect(profile.concentration).toEqual({ id: hold.id, slot: 2 });
});

it('keeps Pact Magic and ordinary slots independent across classes (PHB 2014 p. 165)', () => {
  const warlock: Spell = { ...hold, classId: 'warlock' };
  const state = caster([hold, warlock]);
  const { profile, token } = state;
  deny(state, source(hold, 'pact'));
  profile.pact = { level: 1, max: 1, used: 0 };
  deny(state, source(hold, 'pact'));
  profile.pact.level = 3;
  expect(applySpell(profile, token, null, source(hold, 'pact'))).toBeUndefined();
  expect(profile.pact.used).toBe(1);
  expect(profile.concentration).toEqual({ id: hold.id, slot: 3 });
  expect(token.slots?.revision).toBe(4);
  deny(state, source(hold, 'pact'));
  expect(applySpell(profile, token, null, source(warlock, 'spellcasting:2'))).toBeUndefined();
  expect(token.slots?.levels[1]?.current).toBe(1);
  expect(profile.pact.used).toBe(1);
  expect(token.actions).toBeUndefined();
  expect(token.turnSpells).toBeUndefined();
});

it('charges only the matching grant and never treats a spent grant as a regular spell', () => {
  const grant = { ...hold, resourceId: 'gift:hold-person', fixedSlot: 3 };
  const state = caster([hold, grant], [{ id: grant.resourceId, max: 1, used: 0, reset: 'long', unlimited: false }]);
  const { profile, token } = state;
  deny(state, source(grant, 'spellcasting:3'), token.id, 'invalid');
  deny(state, source(grant, null), 'other');
  expect(applySpell(profile, token, null, source(grant, null))).toBeUndefined();
  expect(profile.concentration).toEqual({ id: hold.id, slot: 3 });
  expect(profile.resources[0]?.used).toBe(1);
  expect(token.slots?.revision).toBe(4);
  deny(state, source(grant, null));
  expect(applySpell(profile, token, token.id, source(hold, 'spellcasting:2'))).toBeUndefined();
});

it('recognizes only selected mastery and signature spells (SRD 5.1 pp. 53–54)', () => {
  const mastery: Spell = { ...hold, feature: 'mastery' };
  const signature: Spell = { ...hold, id: 'fly', level: 3, feature: 'signature' };
  const id = 'signature-spell:fly';
  const state = caster([mastery, signature, shield], [{ id, max: 1, used: 0, reset: 'short', unlimited: false }]);
  const { profile, token } = state;
  deny(state, source(shield, 'mastery'));
  deny(state, source(shield, id));
  deny(state, source(signature, 'signature-spell:other'));
  for (let i = 0; i < 2; i++) expect(applySpell(profile, token, null, source(mastery, 'mastery'))).toBeUndefined();
  expect(profile.concentration?.slot).toBe(2);
  expect(applySpell(profile, token, null, source(signature, id))).toBeUndefined();
  expect(profile.resources[0]?.used).toBe(1);
  expect(token.slots?.revision).toBe(4);
  deny(state, source(signature, id));
  expect(applySpell(profile, token, token.id, source(signature, 'spellcasting:3'))).toBeUndefined();
});

it('completes rituals without a slot at base level and reserves long casts for outside combat (PHB 2014 pp. 201–202)', () => {
  const ritual = { ...hold, id: 'detect-magic', level: 1, ritualOnly: true, ritual: true };
  const long: Spell = { ...hold, id: 'long-cast', economy: 'passive' };
  const state = caster([ritual, long]);
  const { profile, token } = state;
  deny(state, source(ritual, 'spellcasting:1'), null);
  deny(state, source(ritual, 'spellcasting:3', true), null, 'invalid');
  deny(state, source(ritual, null, true));
  deny(state, source(long, 'spellcasting:2'));
  expect(applySpell(profile, token, null, source(ritual, null, true))).toBeUndefined();
  expect(profile.concentration).toEqual({ id: ritual.id, slot: 1 });
  expect(token.slots?.revision).toBe(4);
  expect(applySpell(profile, token, null, source(long, 'spellcasting:2'))).toBeUndefined();
  expect(token.actions).toBeUndefined();
});

it('permits a bonus spell alongside an action cantrip in either order (PHB 2014 p. 202)', () => {
  const spells = [source(bonus, 'spellcasting:2'), source(cantrip, null)];
  for (const order of [spells, spells.toReversed()]) {
    const state = caster();
    const { profile, token } = state;
    deny(state, source(cantrip, 'pact'), token.id, 'invalid');
    for (const cast of order) expect(applySpell(profile, token, token.id, cast)).toBeUndefined();
    expect(token.actions).toMatchObject({ action: 'used', bonus: true, revision: 2 });
    expect(token.slots?.revision).toBe(5);
    expect(profile.concentration).toEqual({ id: 'guidance', slot: 0 });
  }
});

it('blocks levelled actions and own-turn reactions before or after bonus spells, including bonus cantrips (PHB 2014 p. 202)', () => {
  const quick: Spell = { ...bonus, id: 'quick', level: 0 };
  for (const bonusCast of [source(bonus, 'spellcasting:2'), source(quick, null)]) {
    for (const other of [source(hold, 'spellcasting:2'), source(shield, 'spellcasting:1')]) {
      for (const [first, second] of [[bonusCast, other], [other, bonusCast]] as const) {
        const state = caster([hold, shield, bonus, quick]);
        expect(applySpell(state.profile, state.token, state.token.id, first)).toBeUndefined();
        deny(state, second);
      }
    }
  }
});

it('allows only one reaction on another turn, independent of a prior bonus spell (PHB 2014 pp. 190, 202)', () => {
  const state = caster();
  const { profile, token } = state;
  deny(state, source(bonus, 'spellcasting:2'), 'other');
  deny(state, source(cantrip, null), 'other');
  expect(applySpell(profile, token, token.id, source(bonus, 'spellcasting:2'))).toBeUndefined();
  const reaction = source(shield, 'spellcasting:1');
  deny(state, reaction);
  expect(applySpell(profile, token, 'other', reaction)).toBeUndefined();
  expect(token.actions).toMatchObject({ bonus: true, reaction: true, action: null, revision: 2 });
  expect(token.slots?.levels[0]?.current).toBe(2);
  expect(token.turnSpells).toEqual([{ economy: 'bonus', level: 2 }]);
  deny(state, reaction, 'other');
});

it('grants one free cast of each signature spell independently (PHB 2014 p. 115, SRD 5.1 pp. 53–54)', () => {
  const fly: Spell = { ...hold, id: 'fly', level: 3, feature: 'signature' };
  const haste: Spell = { ...fly, id: 'haste' };
  const spells = [fly, haste];
  const state = caster(spells, spells.map(spell => ({
    id: 'signature-spell:' + spell.id, max: 1, used: 0, reset: 'short', unlimited: false,
  })));
  const { profile, token } = state;
  const slots = structuredClone(token.slots);
  const first = source(fly, 'signature-spell:fly');
  const second = source(haste, 'signature-spell:haste');
  expect(applySpell(profile, token, null, first)).toBeUndefined();
  expect(profile.resources.map(r => r.used)).toEqual([1, 0]);
  deny(state, first, null);
  expect(applySpell(profile, token, null, second)).toBeUndefined();
  expect(profile.resources.map(r => r.used)).toEqual([1, 1]);
  expect(profile.concentration).toEqual({ id: haste.id, slot: 3 });
  expect(token.slots).toStrictEqual(slots);
});
