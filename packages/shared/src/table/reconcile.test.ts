import { portent } from '@garizs/dnd-core/data/portent';
import { expect, it } from 'vitest';
import { heroProfile, type HeroProfile } from './profile.ts';
import { colors, type Token } from './protocol.ts';
import { buildTag, sameBuild, updateBuild } from './reconcile.ts';

const stats = { str: 0, dex: 1, con: 2, int: 4, wis: 0, cha: 1 };
const spell = {
  id: 'veil', classId: 'wizard', level: 2, economy: 'action', concentration: true,
  attack: null, save: { ability: 'wis', dc: 15 }, feature: null, resourceId: null,
  fixedSlot: null, ritual: false, ritualOnly: false,
};
const previous = heroProfile.parse({
  version: 1, characterId: 'old', name: 'Лия', level: 10, ac: 12, speed: 30, initiative: 1,
  hp: { current: 24, max: 24, temp: 0 },
  slots: { max: [4, 3, 0, 0, 0, 0, 0, 0, 0], used: [0, 3, 0, 0, 0, 0, 0, 0, 0] },
  pact: { level: 2, max: 2, used: 2 },
  resources: [
    { id: 'ki', max: 3, used: 2, reset: 'short', unlimited: false },
    { id: 'luck', max: 1, used: 0, reset: 'long', unlimited: false },
  ],
  checks: stats, saves: stats, skills: {
    acrobatics: 1, 'animal-handling': 0, arcana: 4, athletics: 0, deception: 1, history: 4,
    insight: 0, intimidation: 1, investigation: 4, medicine: 0, nature: 4, perception: 0,
    performance: 1, persuasion: 1, religion: 4, 'sleight-of-hand': 1, stealth: 1, survival: 0,
  },
  attacksPerAction: 1,
  attacks: ['item-1', 'unarmed'].map(id => ({ id, toHit: 4, damage: '1d4', critFrom: 20, offHand: false })),
  abilities: [
    { id: 'flurry-of-blows#1', economy: 'bonus', cost: { res: 'ki', n: 1 }, perTurn: null, addsAction: false },
    { id: 'base:dash#0', economy: 'action', cost: null, perTurn: null, addsAction: false },
  ],
  spells: [spell, { ...spell, classId: 'warlock' }], concentration: { id: spell.id, slot: 2 },
});
const token: Token = {
  kind: 'hero', id: 'seat', name: previous.name, x: 4, y: 2, color: colors[0], portrait: null,
  movement: { speed: 30, spent: 5 }, health: { current: 9, max: 24, temp: 4 }, healthRevision: 3,
  slots: { revision: 7, levels: [{ level: 2, max: 3, current: 3 }, { level: 1, max: 4, current: 2 }] },
};

it('Рана спутника и временные хиты сохраняются при росте уровня и не меняют подпись героя', () => {
  const id = 'beast-master-rangers-companion', state = { [id]: { current: 0, temp: 3 } };
  const bound = { ...previous, companionHp: state };
  expect(sameBuild(previous, bound)).toBe(true);
  expect(buildTag(bound)).toBe(buildTag(previous));
  const incoming = { [id]: { current: 44, temp: 0 }, 'battle-smith-steel-defender': { current: 22, temp: 9 } };
  for (const saved of [state, {}, undefined]) for (const companionHp of [undefined, incoming]) {
    const changed = updateBuild({ ...previous, companionHp: saved }, token, { ...previous, level: 11, companionHp })!;
    expect(changed.profile.companionHp).toEqual(saved);
  }
});

// PHB RU, с. 257. Привязка и смена доспеха при действующей Подмоге.
it('сверяет новый предел с действующими хитами фигуры, сохраняя прибавку только за столом', () => {
  const aid = { uid: 'received:aid', key: 'aid', name: 'Подмога', art: 'spell:aid', rule: 'aid', power: 2, from: 'other', on: token.id,
    since: { round: 0, turn: '', n: 0 }, mods: [{ stat: 'hpMax' as const, flat: 5 }], conditions: [], until: [] };
  const hp = { current: 29, max: 29, temp: 4 };
  const active = { ...token, effects: [aid], health: hp };
  const sent = { ...previous, ac: 15, effects: [{ ...aid, on: previous.characterId }], hp };
  for (const incoming of [sent, { ...previous, ac: 15 }]) {
    const update = updateBuild(previous, active, incoming)!;
    expect(update.token.health).toEqual(hp);
    expect(update.token.effects).toEqual([aid]);
    expect(update.profile.hp).toEqual({ current: 24, max: 24, temp: 4 });
    expect(buildTag(update.profile)).toBe(buildTag(sent));
    expect(update.profile.effects).toBeUndefined();
  }
  expect(updateBuild(previous, active, { ...previous, hp: { ...previous.hp, max: 23, current: 23 } })).toBeUndefined();
  expect(updateBuild(previous, token, sent)!.token.health).toEqual(token.health);
  const adjusted = { ...active, health: { ...hp, max: 32 } };
  expect(updateBuild(previous, adjusted, sent)!.token.health).toEqual(adjusted.health);
});

it('keeps the receipt apart from names and validates optional GM reference fields', () => {
  const attacks = previous.attacks.map(attack => ({ ...attack, name: 'Кинжал ' + attack.id }));
  const enriched = heroProfile.parse({ ...previous, attacks, size: 'small', passivePerception: 15, darkvision: 60 });
  expect(buildTag(enriched)).toBe(buildTag(previous));
  expect(sameBuild(previous, enriched)).toBe(true);
  expect(sameBuild(enriched, { ...previous, ac: previous.ac + 1 })).toBe(false);
  for (const patch of [{ size: 'large' }, { size: 'tiny' }, { passivePerception: 0.1 }, { darkvision: -1 },
    { darkvision: 1000 }, { darkvision: '90' }, { senses: [] }]) {
    expect(heroProfile.safeParse({ ...enriched, ...patch }).success).toBe(false);
  }
});

it('matches an imported copy despite fresh character ID, shuffled records and different offline usage', () => {
  const copy = structuredClone(previous);
  copy.characterId = 'new';
  copy.hp = { current: 0, max: 24, temp: 2 };
  copy.deathSaves = { ok: 1, fail: 2 };
  copy.concentration = null;
  copy.slots.used.fill(0);
  copy.pact!.used = 0;
  copy.resources[0]!.used = 0;
  copy.resources.reverse();
  copy.attacks.reverse();
  copy.spells.reverse();
  copy.abilities.reverse();
  const shuffled = JSON.parse(JSON.stringify(copy, (_, v) => v && typeof v === 'object' && !Array.isArray(v)
    ? Object.fromEntries(Object.entries(v).reverse()) : v));
  const before = structuredClone(shuffled);
  expect(sameBuild(previous, shuffled)).toBe(true);
  expect(buildTag(previous)).toMatch(/^[0-9a-f]{8}$/);
  expect(buildTag(shuffled)).toBe(buildTag(previous));
  expect(shuffled).toEqual(before);
});

it('treats immobilizing effects as live state, including the first and last movement flag', () => {
  const bound = structuredClone(previous);
  bound.travel = { walk: previous.speed, conditions: { grappled: true, stunned: true } };
  expect(sameBuild(bound, previous)).toBe(true);
  expect(buildTag(bound)).toBe(buildTag(previous));
  bound.travel.conditions = {};
  expect(buildTag(bound)).toBe(buildTag(previous));
  bound.travel.speeds = { swim: 40 };
  expect(sameBuild(bound, previous)).toBe(false);
  const expected = buildTag(bound);
  bound.travel.conditions.paralyzed = true;
  expect(buildTag(bound)).toBe(expected);
  bound.travel.conditions.exhaustion = 1;
  expect(buildTag(bound)).not.toBe(expected);
});

it('compares limits by level and distinguishes item IDs, spell sources, card semantics and derived stats', () => {
  function changed(edit: (profile: HeroProfile) => void) {
    const copy = structuredClone(previous);
    edit(copy);
    expect(sameBuild(previous, copy)).toBe(false);
    expect(buildTag(copy)).not.toBe(buildTag(previous));
  }
  changed(p => p.name += 'а');
  changed(p => p.level++);
  changed(p => p.ac++);
  changed(p => p.speed++);
  changed(p => p.hp.max++);
  changed(p => p.checks.cha++);
  changed(p => p.saves.dex++);
  changed(p => p.skills.arcana++);
  changed(p => p.slots.max.splice(0, 2, 3, 4));
  changed(p => p.pact!.level++);
  changed(p => p.resources[0]!.max++);
  changed(p => p.resources[1]!.id = 'other');
  changed(p => p.resources[1]!.unlimited = true);
  changed(p => p.resources[1]!.reset = 'short');
  changed(p => p.attacks[0]!.id = 'item-2');
  changed(p => p.attacks[0]!.damage = '1d8');
  changed(p => p.abilities[0]!.cost = { res: 'ki', n: 2 });
  changed(p => p.abilities[0]!.grants = 0);
  changed(p => p.spells[0]!.save!.dc++);
  changed(p => p.spells[1]!.classId = 'bard');
});

it('levels up without healing or restoring spent resources from an old file', () => {
  const incoming = structuredClone(previous);
  Object.assign(incoming, { name: 'Искра', characterId: 'new', level: 11, speed: 35, concentration: null });
  incoming.hp = { current: 29, max: 29, temp: 8 };
  incoming.slots.max.splice(0, 3, 5, 3, 2);
  incoming.pact = { level: 3, max: 3, used: 0 };
  incoming.resources = [
    { ...incoming.resources[1]!, id: 'gift', used: 1 },
    { ...incoming.resources[0]!, max: 4, used: 0 },
  ];
  incoming.spells = []; // Changing preparation leaves an existing concentration intact.
  const before = structuredClone({ previous, token, incoming });
  const result = updateBuild(previous, token, incoming)!;
  expect(result.profile).toEqual({
    ...incoming, hp: { current: 9, max: 29, temp: 4 }, concentration: previous.concentration,
    slots: { max: incoming.slots.max, used: [2, 0, 0, 0, 0, 0, 0, 0, 0] },
    pact: { level: 3, max: 3, used: 2 },
    resources: [{ ...incoming.resources[0], used: 0 }, { ...incoming.resources[1], used: 2 }],
  });
  expect(result.token).toEqual({
    ...token, name: 'Искра', movement: { speed: 35, spent: 5 }, health: result.profile.hp, healthRevision: 4,
    slots: { revision: 8, levels: [
      { level: 1, max: 5, current: 3 }, { level: 2, max: 3, current: 3 }, { level: 3, max: 2, current: 2 },
    ] },
  });
  result.profile.resources[1]!.used++;
  result.token.slots!.levels[0]!.current--;
  expect({ previous, token, incoming }).toEqual(before);
});

it('retains server death saves at zero HP and advances revisions even with no slots left on the build', () => {
  const fallen = { ...previous, deathSaves: { ok: 1, fail: 2 }, concentration: null };
  const seat = { ...token, health: { current: 0, max: 24, temp: 1 }, healthRevision: undefined,
    slots: { revision: 8, levels: [{ level: 1, max: 4, current: 4 }] } };
  const incoming = structuredClone(previous);
  incoming.slots.max.fill(0);
  incoming.slots.used.fill(0);
  const result = updateBuild(fallen, seat, incoming)!;
  expect(result.profile).toMatchObject({ hp: seat.health, deathSaves: fallen.deathSaves, concentration: null });
  expect(result.token).toMatchObject({ healthRevision: 1, slots: { revision: 9, levels: [] } });
});

it('rejects incompatible builds atomically, including removal or shrinking of a spent pool', () => {
  function denied(edit: (profile: HeroProfile) => void) {
    const copy = structuredClone(previous);
    copy.concentration = null;
    copy.resources[0]!.used = copy.pact!.used = 0;
    edit(copy);
    const incoming = heroProfile.parse(copy);
    const before = structuredClone({ previous, token, incoming });
    expect(updateBuild(previous, token, incoming)).toBeUndefined();
    expect({ previous, token, incoming }).toEqual(before);
  }
  denied(p => p.hp = { current: 8, max: 8, temp: 0 });
  denied(p => p.slots.max[0] = 1);
  denied(p => p.slots.max[0] = 0);
  denied(p => p.pact = null);
  denied(p => p.pact!.max = 1);
  denied(p => p.resources[0]!.max = 1);
  denied(p => { p.abilities = []; p.resources.shift(); });
  denied(p => p.spells[0]!.concentration = false);
  expect(updateBuild(previous, { ...token, kind: 'mob' }, previous)).toBeUndefined();
  expect(updateBuild(previous, { ...token, slots: undefined }, previous)).toBeUndefined();
  expect(updateBuild(previous, { ...token, health: undefined }, previous)).toBeUndefined();
});


it('Космическое знамение. Грань дня входит в расход, старые квитанции подходят и обновление сохраняет знак', () => {
  const row = { ...previous.resources[1]!, id: 'stars-cosmic-omen' };
  const at = (omen?: number, id = row.id) => ({ ...previous, resources: [...previous.resources, { ...row, id, ...(omen !== undefined && { omen }) }] });
  expect(heroProfile.safeParse(at(0)).success).toBe(false);
  expect(heroProfile.safeParse(at(7)).success).toBe(false);
  expect(heroProfile.safeParse(at(1, 'gift')).success).toBe(false);
  expect(heroProfile.safeParse(at(6)).success).toBe(true);
  expect(buildTag(at(5))).toBe(buildTag(at()));
  expect(sameBuild(at(1), at(6))).toBe(true);
  expect(updateBuild(at(1), token, at(6))?.profile.resources.at(-1)?.omen).toBe(1);
  expect(updateBuild(at(5), token, at())?.profile.resources.at(-1)?.omen).toBe(5);
});

it('TCE RU, с. 21. При обновлении учитываются заряды той же вещи, включая первый обмен со старым листом', () => {
  const at = (used: number, copy = 'sword') => ({ ...previous, resources: [...previous.resources, {
    id: 'infusion-radiant-weapon', max: 4, used, copy, reset: 'long' as const, unlimited: false,
  }] });
  expect(heroProfile.safeParse(at(3)).success).toBe(true);
  expect(updateBuild(previous, token, at(3))?.profile.resources.at(-1)?.used).toBe(3);
  expect(updateBuild(at(3), token, at(0))?.profile.resources.at(-1)?.used).toBe(3);
  expect(updateBuild(at(2), token, at(3, 'other'))).toBeUndefined();
});

it('Знамение, PHB RU, с. 119. Грани и применение в этот ход не меняют подпись и переживают обновление', () => {
  const start = { ...previous, abilities: [], resources: [{ id: portent, used: 0, max: 2, reset: 'long' as const, unlimited: false }] };
  const rolled = { ...start.resources[0]!, portents: [{ face: 6, spent: true }, { face: 18, spent: false }], used: 1, foretold: true as const };
  const live = { ...start, resources: [rolled] };
  expect(buildTag(live)).toBe(buildTag(start));
  expect(sameBuild(live, start)).toBe(true);
  const change = { ...start, ac: start.ac + 1 };
  expect(updateBuild(live, token, change)?.profile.resources).toEqual([rolled]);
  expect(updateBuild(start, token, { ...change, resources: [rolled] })?.profile.resources).toEqual(start.resources);
  expect(updateBuild(live, token, { ...change, resources: [{ ...start.resources[0]!, max: 1 }] })).toBeUndefined();
});
