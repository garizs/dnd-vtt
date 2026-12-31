import { expect, it } from 'vitest';
import { heroProfile, type HeroProfile } from './profile.ts';
import { healthLimit } from './health.ts';
import { slotLimit } from './slots.ts';

const stats = { str: -1, dex: 3, con: 2, int: 5, wis: 0, cha: 1 };
const resource = { id: 'act:trait:luck#1', max: 1, used: 1, reset: 'long', unlimited: false } as const;
const attack = { id: 'item-1', toHit: 6, damage: '2к6 + 1к4 − 1', critFrom: 20, offHand: false };
const ability = { id: 'trait:luck#1', economy: 'reaction', cost: { res: resource.id, n: 1 }, perTurn: 1, addsAction: false } as const;
const spell: HeroProfile['spells'][number] = {
  id: 'hold-person', classId: 'wizard', level: 2, economy: 'action', concentration: true,
  attack: null, save: { ability: 'wis', dc: 14 }, resourceId: null, fixedSlot: null,
  ritual: false, ritualOnly: false, feature: null,
};
const hero: HeroProfile = {
  version: 1, characterId: '4e12c6ac-f32e-4a12-a937-2413c292f01e', name: 'Искра',
  level: 8, speed: 30, ac: 12, initiative: 3,
  hp: { max: 28, current: 0, temp: 4 },
  slots: { max: [4, 3, 2, 0, 0, 0, 0, 0, 0], used: [0, 3, 1, 0, 0, 0, 0, 0, 0] },
  pact: { level: 2, max: 2, used: 1 }, resources: [resource],
  checks: stats, saves: { ...stats, int: 8, wis: 3 },
  skills: {
    acrobatics: 3, 'animal-handling': 0, arcana: 8, athletics: -1, deception: 1, history: 8,
    insight: 0, intimidation: 1, investigation: 5, medicine: 0, nature: 5, perception: 0,
    performance: 1, persuasion: 1, religion: 5, 'sleight-of-hand': 3, stealth: 3, survival: 0,
  },
  attacksPerAction: 1, attacks: [attack], abilities: [ability],
  spells: [spell], concentration: { id: spell.id, slot: 3 },
};

function reject(...changes: Record<string, unknown>[]) {
  for (const change of changes) expect(heroProfile.safeParse({ ...hero, ...change }).success, JSON.stringify(change)).toBe(false);
}

it('preserves a detached v1 snapshot, including different sources for the same spell', () => {
  const snapshot = {
    ...hero,
    spells: [spell, { ...spell, classId: 'warlock' }, { ...spell, resourceId: resource.id, fixedSlot: 2 }],
    abilities: [ability, { ...ability, id: 'smite#0', cost: { slot: 1 } }],
  };
  const parsed = heroProfile.parse(snapshot);
  expect(parsed).toEqual(snapshot);
  expect(parsed.slots.used).not.toBe(snapshot.slots.used);
  // Changing preparation does not end existing concentration.
  expect(heroProfile.safeParse({ ...hero, spells: [], pact: null }).success).toBe(true);
});

it('rejects saved sheets, private fields and client-supplied seat or turn state at any depth', () => {
  reject(
    { version: 2 }, { player: 'private' }, { notes: '' }, { portrait: 'private' }, { key: 'seat' },
    { chars: {} }, { turn: {} }, { actions: {} }, { revision: 1 }, { hp: { ...hero.hp, note: 'private' } },
    { attacks: [{ ...attack, description: 'private' }] }, { attacks: [{ ...attack, name: 'Две\nстроки' }] }, { attacks: [{ ...attack, name: 'я'.repeat(121) }] }, { spells: [{ ...spell, description: 'private' }] },
    { attacks: [{ ...attack, art: 'data:image/jpeg;base64,AA==' }] }, { abilities: [{ ...ability, name: 'a\nb' }] },
    { resources: [{ ...resource, notes: [] }] }, { skills: { ...hero.skills, extra: 1 } },
    { checks: { str: 1 } }, { saves: { ...stats, wis: null } }, { skills: { ...hero.skills, arcana: '8' } },
    { checks: { ...stats, ['__proto__']: 5 } }, { ['__proto__']: {} },
  );
});

it('validates identifier segments, rejects unsafe keys and keeps IDs unique within their collection', () => {
  for (const id of ['', 'x'.repeat(129), 'a.b..c', '../test', 'a b', '__proto__', 'a:constructor', 'prototype.x', 'a#toString']) {
    reject({ characterId: id }, { abilities: [{ ...ability, id }] }, { spells: [{ ...spell, classId: id }] });
  }
  reject({ resources: [resource, resource] }, { attacks: [attack, attack] },
    { abilities: [ability, ability] }, { spells: [spell, { ...spell, attack: 9 }] });
});

it('enforces table bounds and integer inputs without coercion (PHB 2014 pp. 7, 15, 194)', () => {
  for (const name of ['', ' ', 'x'.repeat(33), 'a\nb', 'a\0b', 'a\u2028b']) reject({ name });
  reject(
    { level: 0 }, { level: 21 }, { level: '1' }, { ac: Infinity }, { ac: 1000 }, { speed: -1 }, { speed: 5.5 },
    { initiative: NaN }, { saves: { ...stats, con: -1000 } }, { attacksPerAction: 0 },
    { attacks: [{ ...attack, critFrom: 21 }] }, { abilities: [{ ...ability, perTurn: 0 }] },
    { spells: [{ ...spell, save: { ability: 'strength', dc: 14 } }] }, { abilities: [{ ...ability, economy: 'turn' }] },
  );
});

it('takes the owner\'s words of an item apart from its mechanics, and does without them', () => {
  const sword = { uid: 'sword', baseId: 'longsword', magicId: null, custom: null, stats: { magical: true }, qty: 1, equipped: true, attuned: false };
  const pack = { money: { cp: 0, sp: 0, ep: 0, gp: 0, pp: 0 }, xp: 0 };
  for (const own of [{ name: 'Вдова', weight: 2.5, effect: 'Тлеет\nв темноте', effectDice: '2d6' }, { name: 'Вдова' }, {}, undefined]) {
    const row = own ? { ...sword, own } : sword;
    expect(heroProfile.parse({ ...hero, ...pack, inventory: [row] }).inventory).toEqual([row]);
  }
  for (const own of [{ name: '' }, { name: 'я'.repeat(129) }, { weight: -1 }, { effect: 'я'.repeat(2049) }, { effectDice: '999d9' }, { notes: 'Дневник' }]) {
    reject({ ...pack, inventory: [{ ...sword, own }] });
  }
});

it('validates damage with the table dice parser and accepts the flat damage produced by the sheet', () => {
  for (const damage of ['−1', '0', '5', '1к8 − 2', '1d4+1']) {
    expect(heroProfile.safeParse({ ...hero, attacks: [{ ...attack, damage }] }).success).toBe(true);
  }
  for (const damage of ['', '1к6 + текст', '1к6\n', '100000', '999d6', '1к0', '1d8'.padEnd(65)]) {
    reject({ attacks: [{ ...attack, damage }] });
  }
});

it('caps finite pools, distinguishes unlimited resources and validates every slot (SRD 5.1 pp. 100–101)', () => {
  reject(
    { hp: { ...hero.hp, max: 0 } }, { hp: { ...hero.hp, current: 29 } }, { hp: { ...hero.hp, temp: healthLimit + 1 } },
    { resources: [{ ...resource, used: 2 }] }, { resources: [{ ...resource, used: -1 }] },
    { resources: [{ ...resource, unlimited: true, used: 10000 }] },
    { slots: { ...hero.slots, max: Array(8).fill(4) } }, { slots: { ...hero.slots, used: Array(10).fill(0) } },
    { slots: { ...hero.slots, max: Array(9).fill(slotLimit + 1) } },
    { slots: { ...hero.slots, used: [0, 0, 0, 0, 0, 0, 0, 0, 1] } },
    { pact: { level: 0, used: 0, max: 2 } }, { pact: { level: 1, used: 3, max: 2 } },
  );
  const unlimited = { ...resource, max: 0, unlimited: true };
  expect(heroProfile.parse({ ...hero, resources: [unlimited] }).resources).toEqual([unlimited]);
});

it('keeps costs unambiguous and linked to a real counter or slot (SRD 5.1 pp. 100–101)', () => {
  for (const cost of [{ slot: 0 }, { slot: 10 }, { res: 'missing', n: 1 }, { res: resource.id, n: -1 }, { ...ability.cost, slot: 1 }]) {
    reject({ abilities: [{ ...ability, cost }] });
  }
  for (const change of [
    { level: -1 }, { level: 10 }, { ritualOnly: true }, { fixedSlot: 2 },
    { resourceId: 'missing', fixedSlot: 2 }, { resourceId: resource.id, fixedSlot: 1 },
  ]) reject({ spells: [{ ...spell, ...change }] });
  reject({ concentration: { id: spell.id, slot: 10 } }, { concentration: { id: spell.id, slot: 1 } },
    { spells: [{ ...spell, concentration: false }] });
  const cantrip = { ...spell, level: 0 };
  expect(heroProfile.safeParse({ ...hero, spells: [cantrip], concentration: { id: cantrip.id, slot: 0 } }).success).toBe(true);
});

it('checks wizard feature eligibility and the signature spell counter (PHB 2014 p. 115)', () => {
  const mastery = { ...spell, feature: 'mastery' };
  const signature = { ...spell, feature: 'signature', level: 3 };
  const resources = [resource, { ...resource, id: 'signature-spell:' + spell.id }];
  reject({ level: 17, spells: [mastery] }, { level: 20, spells: [{ ...mastery, classId: 'bard' }] },
    { level: 20, spells: [signature] }, { level: 19, resources, spells: [signature] });
  expect(heroProfile.safeParse({ ...hero, level: 18, spells: [mastery] }).success).toBe(true);
  expect(heroProfile.safeParse({ ...hero, level: 20, resources, spells: [signature] }).success).toBe(true);
});

it('bounds both list lengths and total encoded size, even when every item is legal', () => {
  const rows = <T>(item: T, length: number) => Array.from({ length }, (_, i) => ({ ...item, id: 'x' + i }));
  const spells = rows(spell, 512);
  const full = { ...hero, resources: [resource, ...rows(resource, 127)], attacks: rows(attack, 64), abilities: rows(ability, 256), spells };
  expect(heroProfile.safeParse(full).success).toBe(true);
  reject({ resources: [...full.resources, { ...resource, id: 'extra' }] }, { attacks: rows(attack, 65) },
    { abilities: rows(ability, 257) }, { spells: rows(spell, 513) });
  const large = spells.map(s => ({ ...s, id: s.id.padEnd(128, 'x'), classId: 'z'.repeat(128) }));
  expect(heroProfile.safeParse({ ...hero, spells: large.slice(0, 64) }).success).toBe(true);
  expect(Buffer.byteLength(JSON.stringify({ ...hero, spells: large }))).toBeGreaterThan(192 * 1024);
  reject({ spells: large });
});
