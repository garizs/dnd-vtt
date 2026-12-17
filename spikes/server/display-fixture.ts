import { randomUUID } from 'node:crypto';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';

// Synthetic bonuses make the two saving throw outcomes independent of RNG.
// The real server still rolls, spends the slot and applies the result.
export function profile(name: string, dex: number, temp: number): HeroProfile {
  const checks = { str: 1, dex, con: 1, int: 2, wis: 0, cha: 4 };
  const spell = { classId: 'bard', resourceId: null, fixedSlot: null, ritual: false,
    ritualOnly: false, attack: null, concentration: false, feature: null };
  return {
    name, version: 1, characterId: randomUUID(), level: 6, ac: 14, initiative: 2, speed: 30,
    hp: { current: 36, max: 44, temp }, checks, saves: checks, skills: {
      acrobatics: 2, 'animal-handling': 0, arcana: 2, athletics: 1, deception: 4, history: 2, insight: 0,
      intimidation: 4, investigation: 2, medicine: 0, nature: 2, perception: 0, performance: 4, persuasion: 4,
      religion: 2, 'sleight-of-hand': 2, stealth: 2, survival: 0,
    },
    concentration: null, pact: null, resources: [], abilities: [], attacksPerAction: 1,
    attacks: [{ id: 'bow', toHit: 6, critFrom: 20, offHand: false, damageType: 'piercing',
      range: { normal: 80, long: 320 }, damage: '1d8+4' }],
    slots: { max: [4, 3, 3, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) },
    spells: [
      { ...spell, id: 'fireball', level: 3, economy: 'action', save: { ability: 'dex', dc: 15 } },
      { ...spell, id: 'healing-word', level: 1, economy: 'bonus', save: null, mod: 4 },
    ],
  };
}
