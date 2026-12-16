import { expect, it } from 'vitest';
import { applySpell, castRequest } from './casting.ts';
import { deathSaves, heroProfile } from './profile.ts';
import { colors, type Token } from './protocol.ts';
import { applySlots, configureSlots, slotLevels } from './slots.ts';

// Wizard 20 (PHB 2014 p. 113). Synthetic spells isolate the level and
// source checks from dnd-sheet's optional catalog and preparation rules.
const max = [4, 3, 3, 3, 3, 2, 2, 1, 1];
const stats = { str: 0, dex: 0, con: 0, int: 3, wis: 0, cha: 0 };
const profile = heroProfile.parse({
  version: 1, characterId: 'mage', name: 'Лия', level: 20, speed: 30, ac: 10, initiative: 0,
  hp: { max: 82, current: 82, temp: 0 }, slots: { max, used: Array(9).fill(0) },
  pact: null, resources: [], checks: stats, saves: { ...stats, int: 9, wis: 6 },
  skills: {
    acrobatics: 0, 'animal-handling': 0, arcana: 9, athletics: 0, deception: 0, history: 9,
    insight: 0, intimidation: 0, investigation: 3, medicine: 0, nature: 3, perception: 0,
    performance: 0, persuasion: 0, religion: 3, 'sleight-of-hand': 0, stealth: 0, survival: 0,
  },
  attacksPerAction: 1, attacks: [], abilities: [], concentration: null,
  spells: Array.from({ length: 10 }, (_, level) => ({
    id: 'spell-' + level, classId: 'wizard', level, economy: 'action', concentration: true,
    attack: null, save: { ability: 'wis', dc: 17 }, resourceId: null, fixedSlot: null,
    ritual: false, ritualOnly: false, feature: null,
  })),
});

function caster(): Token {
  return {
    id: 'seat', kind: 'hero', name: profile.name, color: colors[0], portrait: null, x: 0, y: 0,
    slots: { revision: 0, levels: configureSlots([], max) },
  };
}

it('checks every spell level against no slot and all nine slot choices (PHB 2014 pp. 201–203, SRD 5.1 pp. 100–101)', () => {
  expect(slotLevels).toBe(9);
  for (const { id, classId, resourceId, level } of profile.spells) {
    for (let chosen = 0; chosen <= 9; chosen++) {
      const source = chosen ? 'spellcasting:' + chosen : null;
      const request = castRequest.parse({ spellId: id, classId, resourceId, source, ritual: false });
      const hero = structuredClone(profile);
      const token = caster();
      const result = applySpell(hero, token, token.id, request);
      if ((!level && chosen) || (level && !chosen) || chosen < level) {
        expect(result).toBe(!level || !chosen ? 'invalid' : 'access');
        expect(token).toStrictEqual(caster());
        expect(hero).toStrictEqual(profile);
        continue;
      }
      expect(result).toBeUndefined();
      expect(hero.concentration).toEqual({ id, slot: chosen });
      expect(token.actions?.action).toBe('used');
      expect(token.slots?.levels.map(s => s.current)).toEqual(max.map((n, i) => i + 1 === chosen ? n - 1 : n));
      expect(token.slots?.revision).toBe(chosen ? 1 : 0);
    }
  }
});

it('spends the last ninth-level slot exactly once and restores it explicitly (PHB 2014 pp. 113–114, 201)', () => {
  const token = caster();
  const spend = { kind: 'spend', level: 9 } as const;
  expect(applySlots(token, 0, spend)).toBeUndefined();
  expect(applySlots(token, 0, spend)).toBe('stale');
  expect(applySlots(token, 1, spend)).toBe('access');
  expect(token.slots?.levels.at(-1)).toEqual({ level: 9, max: 1, current: 0 });
  expect(applySlots(token, 1, { kind: 'restoreAll' })).toBeUndefined();
  expect(token.slots?.levels).toEqual(caster().slots?.levels);
  expect(applySlots(token, 2, { kind: 'restore', level: 9 })).toBe('access');
});

it('keeps the save and casting parameters in the selected profile (PHB 2014 pp. 202–205)', () => {
  const request = { spellId: 'spell-2', classId: 'wizard', resourceId: null, source: 'spellcasting:2', ritual: false };
  for (const field of [
    { level: 0 }, { fixedSlot: 9 }, { attack: 20 }, { save: { ability: 'dex', dc: 55 } },
    { concentration: false }, { feature: 'mastery' }, { ritualOnly: false }, { economy: 'free' },
  ]) {
    expect(castRequest.safeParse({ ...request, ...field }).success).toBe(false);
  }
  const spell = profile.spells[2]!;
  for (const field of [
    { level: 1.5 }, { save: { ability: 'dex', dc: 14.5 } }, { attack: '6' }, { concentration: 1 },
    { ritualOnly: true }, { fixedSlot: 0 }, { feature: 'signature' },
  ]) {
    expect(heroProfile.safeParse({ ...profile, spells: [{ ...spell, ...field }] }).success).toBe(false);
  }
});

it('distinguishes the third success, third failure and stabilization (PHB 2014 p. 197)', () => {
  for (const state of [{ ok: 3, fail: 2 }, { ok: 2, fail: 3 }, { ok: 0, fail: 0, stable: true }]) {
    expect(deathSaves.parse(state)).toEqual(state);
  }
  for (const state of [{ ok: 3, fail: 3 }, { ok: 0, fail: 3, stable: true }, { ok: 4, fail: 0 }, { ok: 0, fail: 4 }]) {
    expect(deathSaves.safeParse(state).success).toBe(false);
  }
});
