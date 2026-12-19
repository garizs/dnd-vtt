import { expect, it } from 'vitest';
import { actionsOf } from '@vtt/shared/table/actions.ts';
import { combatSpellIds } from '@vtt/shared/table/combat-spells.ts';
import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import { colors, type Token } from '@vtt/shared/table/protocol.ts';
import { adjustedDamage, monsterSave, protection } from '../src/combat-defenses.ts';
import { combatFor } from '../src/combat.ts';
import { manualReason, resolveCombat, spellRule, type CombatInput, type CombatSource } from '../src/combat-math.ts';
import { monsterDetails } from '../src/srd/catalog.ts';
import { srdDossier } from '../src/srd/dossier.ts';
import { monsters } from '../src/srd/monsters.ts';

type Spell = HeroProfile['spells'][number];
type Attack = HeroProfile['attacks'][number];
type Target = CombatInput['targets'][number];

const stats = { str: 1, dex: 3, con: 2, int: 4, wis: 0, cha: -1 };
const profile: HeroProfile = {
  version: 1, characterId: 'mage', name: 'Мира', level: 5, ac: 13, speed: 30, initiative: 3,
  hp: { current: 27, max: 27, temp: 0 },
  slots: { max: [4, 3, 2, 0, 0, 0, 0, 0, 0], used: Array(9).fill(0) },
  pact: null, resources: [], checks: stats, saves: stats, skills: {
    acrobatics: 3, 'animal-handling': 0, arcana: 7, athletics: 1, deception: -1, history: 4,
    insight: 0, intimidation: -1, investigation: 4, medicine: 0, nature: 4, perception: 0,
    performance: -1, persuasion: -1, religion: 4, 'sleight-of-hand': 3, stealth: 3, survival: 0,
  },
  attacksPerAction: 1, attacks: [], abilities: [], spells: [], concentration: null,
};
const actor: Token = {
  id: 'actor', kind: 'hero', name: profile.name, x: 0, y: 0, color: colors[0], portrait: null,
};
const hero = (changes: Partial<HeroProfile> = {}): Target => ({
  token: { ...actor, id: 'hero', health: { ...profile.hp } }, profile: { ...profile, ...changes }, distance: 5,
});

function mob(id: string, hidden = false): Target {
  const { ac, name, color, creature } = monsterDetails(id)!.mob;
  return { distance: 5, token: {
    id, kind: 'mob', x: 1, y: 0, name, portrait: null, color, hidden, stats: { ac, creature, note: '' },
    health: { current: 100, max: 100, temp: 0 }, dossier: srdDossier(id),
  } };
}

function weapon(changes: Partial<Attack> = {}): CombatSource {
  return { kind: 'attack', attack: {
    id: 'blade', toHit: 5, critFrom: 20, damage: '1к6 + 1к4 − 1', offHand: false,
    damageType: 'slashing', magical: false, reach: 5, ...changes,
  } };
}

function spell(id: string, paid?: number, changes: Partial<Spell> = {}): CombatSource {
  const rule = spellRule(id);
  const level = rule?.level ?? 1;
  return { kind: 'spell', level: paid ?? level, spell: {
    id, level, classId: 'wizard', economy: rule?.economy ?? 'action', concentration: false,
    mod: 4, attack: rule?.attack ? 7 : null, save: rule?.save ? { ability: rule.save, dc: 15 } : null,
    resourceId: null, fixedSlot: null, ritual: false, ritualOnly: false, feature: null, ...changes,
  } };
}

// Assert both the count and bounds of every face, including dropped d20s.
// A miss or manual question must not use extra random values.
function resolve(source: CombatSource, targets: Target[], faces: number[], options: Partial<CombatInput> = {}) {
  const before = structuredClone(targets);
  let n = 0;
  const face = (sides: number) => {
    const value = faces[n++]!;
    expect(value).toBeGreaterThanOrEqual(1);
    expect(value).toBeLessThanOrEqual(sides);
    return value;
  };
  const result = resolveCombat({ actor, profile, source, targets, face, ...options });
  expect(n).toBe(faces.length);
  expect(targets).toEqual(before);
  return result;
}
const one = (source: CombatSource, target: Target, faces: number[], options?: Partial<CombatInput>) =>
  resolve(source, [target], faces, options).results[0]!;

// SRD 5.1 pp. 8, 94. The hit is known but the conditional melee bonus isn't.
it('asks for the rage damage only after a melee hit, without silently applying base damage', () => {
  expect(resolve(weapon({ damageType: undefined }), [hero()], []).pending).toContain('особый эффект');
  const options = { actor: { ...actor, raging: true } };
  expect(one(weapon(), mob('goblin'), [20], options)).toMatchObject({
    hit: true, critical: true, pending: expect.stringContaining('ярости'),
  });
  expect(one(weapon(), mob('goblin'), [1], options)).toMatchObject({ hit: false, amount: 0 });
});

it('drops even the shared die when no chosen target is visible and keeps a public area', () => {
  const row = mob('goblin');
  const event = { id: 'cast', actor: actor.id, label: 'Брызги кислоты', targeted: true as const,
    ...resolve(spell('acid-splash'), [row], [1, 2, 8]) };
  const observer = { role: 'display' } as const;
  const view = { tokens: [actor], map: null, turn: actor.id };
  const first = combatFor(event, observer, { ...view, tokens: [actor, row.token] })!;
  expect(first.results).toHaveLength(1);
  expect(combatFor(event, observer, view)).toBeUndefined();
  expect(combatFor(first, observer, view)).toBeUndefined();
  expect(combatFor({ ...event, targeted: undefined }, observer, view)?.shared).toBeDefined();
});

// SRD 5.1 pp. 25, 94, 96–97, 315. The kept d20 decides the hit.
// Each damage die doubles on a critical. Static bonuses apply once.
it('hits at AC, misses below it and never rolls damage on a miss', () => {
  const goblin = mob('goblin'); // AC 15
  expect(one(weapon(), goblin, [10, 4, 3])).toMatchObject({
    attack: { natural: 10, total: 15 }, hit: true, critical: false, damage: { total: 6 }, amount: 6,
  });
  expect(one(weapon(), goblin, [9])).toMatchObject({ hit: false, amount: 0 });
  expect(one(weapon({ toHit: 99 }), goblin, [1])).toMatchObject({ hit: false, amount: 0 });
  expect(one(weapon({ toHit: -99 }), goblin, [20, 6, 5, 4, 3])).toMatchObject({
    hit: true, critical: true, damage: { formula: '2d6+2d4-1' }, amount: 17,
  });
  expect(one(weapon({ critFrom: 18, damage: '3' }), goblin, [18])).toMatchObject({
    critical: true, damage: { kind: 'fixed', total: 3 }, amount: 3,
  });
  expect(one(weapon({ damage: '−2' }), goblin, [20])).toMatchObject({ critical: true, amount: 0 });
});

// SRD 5.1 pp. 76, 95, 358–359. Near means within 5 feet.
it('combines advantage, long range, close combat, prone and exhaustion once', () => {
  const target = mob('wolf');
  const bow = weapon({ reach: undefined, range: { normal: 30, long: 120 }, damage: '4' });
  target.distance = 30;
  expect(one(bow, target, [1, 20], { mode: 'advantage' })).toMatchObject({
    critical: true, attack: { natural: 20, groups: [{ dropped: 0, values: [1, 20] }, { values: [5] }] },
  });
  target.distance = 35;
  expect(one(bow, target, [20, 1])).toMatchObject({ hit: false, attack: { natural: 1, mode: 'disadvantage' } });
  expect(one(bow, target, [9], { mode: 'advantage' })).toMatchObject({ hit: true, attack: { mode: 'normal' } });
  target.distance = 5;
  expect(one(bow, target, [1, 20], { threatened: true })).toMatchObject({ hit: false });
  target.token.actions = { ...actionsOf(target.token), prone: true };
  expect(one(bow, target, [10], { threatened: true })).toMatchObject({ attack: { mode: 'normal' } });
  const exhausted = { ...actor, movement: { speed: 30, spent: 0, conditions: { exhaustion: 3, restrained: true } } };
  expect(one(weapon(), target, [10, 4, 2], { actor: exhausted })).toMatchObject({ attack: { mode: 'normal' } });
  target.distance = 10;
  expect(one(bow, target, [17, 3])).toMatchObject({ attack: { mode: 'disadvantage' }, hit: false });
});

// SRD 5.1 pp. 358–359. An adjacent attack must still hit to score a critical.
it('applies the 5-foot critical to paralysis or unconsciousness, never stun alone', () => {
  for (const state of ['unconscious', 'paralyzed', 'stunned']) {
    const target = hero();
    target.token.movement = { speed: 30, spent: 0, conditions: { [state]: true } };
    expect(one(weapon(), target, [1, 2])).toMatchObject({ hit: false, critical: false });
    expect(one(weapon({ damage: '2' }), target, [9, 14])).toMatchObject({ hit: true, critical: state !== 'stunned' });
  }
});

// SRD 5.1 pp. 100–101, 123, 127, 132–133, 144, 153, 157, 159, 161,
// 169, 176, 178–179. Additions on pp. 114, 124–125, 151–152, 154, 163, 174, 187.
it('pins the level, range and server-owned area of every supported spell', () => {
  const rows = [
    ['fire-bolt', 0, 120], ['inflict-wounds', 1, 'touch'], ['magic-missile', 1, 120],
    ['healing-word', 1, 60], ['cure-wounds', 1, 'touch'], ['poison-spray', 0, 10], ['sacred-flame', 0, 60],
    ['burning-hands', 1, 'self', 'cone', 15], ['shatter', 2, 60, 'sphere', 10],
    ['fireball', 3, 150, 'sphere', 20], ['lightning-bolt', 3, 'self', 'line', 100, 5],
    ['cone-of-cold', 5, 'self', 'cone', 60],
    ['acid-splash', 0, 60], ['chill-touch', 0, 120], ['ray-of-frost', 0, 60], ['guiding-bolt', 1, 120],
    ['hellish-rebuke', 1, 60], ['mass-healing-word', 3, 60],
    ['circle-of-death', 6, 150, 'sphere', 60], ['thunderwave', 1, 'self', 'cube', 15],
  ] as const;
  expect(combatSpellIds.slice().sort()).toEqual(rows.map(row => row[0]).sort());
  for (const [id, level, range, kind, size, width] of rows) {
    const rule = spellRule(id)!;
    expect(rule).toMatchObject({ level, range,
      economy: id.endsWith('healing-word') ? 'bonus' : id === 'hellish-rebuke' ? 'reaction' : 'action' });
    expect(rule.area).toEqual(kind && { kind, size, ...(width && { width }) });
  }
  expect(spellRule('constructor')).toBeUndefined();
});

// SRD 5.1 pp. 124, 151–152, 174. Temporary effects remain explicit.
it('resolves primary spell attacks and keeps follow-up separate from the hit and damage', () => {
  for (const id of ['chill-touch', 'ray-of-frost', 'guiding-bolt']) {
    const bolt = id === 'guiding-bolt';
    const source = spell(id, bolt ? 2 : 0);
    expect(spellRule(id)?.rider).toBeTruthy();
    expect(one(source, mob('wolf'), [1])).toMatchObject({ hit: false, amount: 0 });
    const dice = bolt ? 10 : 4;
    expect(one(source, mob('wolf'), [20, ...Array(dice).fill(3)])).toMatchObject({
      hit: true, critical: true, damage: { formula: bolt ? '10d6' : '4d8' }, amount: dice * 3,
    });
  }
});

// SRD 5.1 pp. 96, 114, 124–125, 154, 187. Distinct save, shared area damage.
it('uses the correct slot scaling and save result for a cube, a sphere, two acid targets and a reaction', () => {
  for (const [id, formula, count] of [['thunderwave', '3d8', 3], ['circle-of-death', '10d6', 10],
    ['acid-splash', '2d6', 2]] as const) {
    const source = spell(id, id === 'circle-of-death' ? 7 : id === 'thunderwave' ? 2 : 0);
    const result = resolve(source, [hero(), mob('wolf', true)], [...Array(count).fill(3), 20, 1]);
    expect(result.shared).toMatchObject({ formula, total: count * 3 });
    expect(result.results).toMatchObject([
      { saved: true, amount: id === 'acid-splash' ? 0 : Math.floor(count * 3 / 2) },
      { saved: false, amount: count * 3 },
    ]);
  }
  expect(one(spell('hellish-rebuke', 2), hero(), [20, 1, 2, 4])).toMatchObject({
    saved: true, amount: 3, damage: { formula: '3d10', total: 7 },
  });
});

// SRD 5.1 p. 163. Six chosen creatures at most, no undead.
it('heals multiple chosen recipients and leaves excluded types unchanged', () => {
  const source = spell('mass-healing-word', 4);
  const result = resolve(source, [hero(), mob('zombie'), mob('wolf')], [4, 1, 1, 1]);
  expect(result.results).toMatchObject([
    { healing: { formula: '2d4+4' }, amount: 9 }, { amount: 0 }, { amount: 6 },
  ]);
  expect(resolve(source, Array.from({ length: 7 }, () => hero()), []).pending).toBeTruthy();
});

// SRD 5.1 pp. 144, 157. Cantrips use character level, not slot level.
it.each([[4, 1], [5, 2], [10, 2], [11, 3], [16, 3], [17, 4], [20, 4]])(
  'scales fire bolt at hero level %i and keeps a natural 19 ordinary', (level, dice) => {
    expect(one(spell('fire-bolt'), mob('wolf'), [19, ...Array(dice).fill(10)], {
      profile: { ...profile, level },
    })).toMatchObject({ hit: true, critical: false, damage: { formula: dice + 'd10' }, amount: dice * 10 });
  },
);

it('doubles all upcast inflict wounds dice and adds no casting modifier', () => {
  expect(one(spell('inflict-wounds', 2), mob('wolf'), [20, ...Array(8).fill(5)])).toMatchObject({
    critical: true, damage: { formula: '8d10' }, amount: 40,
  });
});

// SRD 5.1 p. 161. All darts on one target, no attack roll or save.
it('counts each magic missile dart once and asks before splitting targets', () => {
  const result = one(spell('magic-missile', 3), mob('wolf'), [1, 2, 3, 4, 1]);
  expect(result).toMatchObject({ damage: { formula: '5d4+5' }, amount: 16 });
  expect(result.attack).toBeUndefined();
  expect(result.save).toBeUndefined();
  expect(resolve(spell('magic-missile'), [hero(), mob('wolf')], []).pending).toMatch(/снаряды/);
});

it('respects the poison immunity trait even on an older profile listing resistance instead', () => {
  const abilities: HeroProfile['abilities'] = [{ id: 'trait:poison-immunity#0', key: 'trait:poison-immunity',
    economy: 'passive', cost: null, perTurn: null, addsAction: false }];
  for (const resistances of [[], ['poison']]) {
    const target = hero({ abilities, resistances });
    expect(one(spell('poison-spray'), target, [1, 11, 12])).toMatchObject({ saved: false, amount: 0 });
    expect(protection(target.token, target.profile, { type: 'fire', spell: true })).toEqual({});
  }
  expect(one(spell('poison-spray'), hero({ resistances: ['poison'] }), [1, 11, 12])).toMatchObject({ amount: 11 });
});

// SRD 5.1 pp. 96–97, 123, 144, 159, 169, 176. Automatic failures
// and successful zero-damage saves never consume an extra die.
it('keeps one area roll across an ally, secret enemy, automatic failure and unknown save', () => {
  const ally = hero({ resistances: ['fire', 'fire'] });
  const hidden = mob('goblin', true);
  const frozen = mob('wolf');
  frozen.token.movement = { speed: 0, spent: 0, conditions: { petrified: true } };
  const unknown = mob('bandit');
  delete unknown.token.stats!.creature;
  const input = [ally, hidden, frozen, unknown];
  const { shared, results } = resolve(spell('burning-hands', 2), input, [6, 5, 3, 1, 12, 11]);
  expect(shared).toMatchObject({ formula: '4d6', total: 15 });
  expect(results[0]).toMatchObject({ id: 'hero', save: { total: 15 }, saved: true, amount: 3 });
  expect(results[1]).toMatchObject({ id: 'goblin', save: { total: 13 }, saved: false, amount: 15 });
  expect(results[2]).toMatchObject({ saved: false, amount: 7 });
  expect(results[2]!.save).toBeUndefined();
  expect(results[3]).toEqual({ id: 'bandit', pending: expect.stringMatching(/модификатор/) });
  expect(results.every(r => !r.damage)).toBe(true);
  expect(resolve(spell('burning-hands', 2), [], [6, 5, 3, 1])).toEqual({ shared, results: [] });
});

it('compares ordinary saves to the DC even on natural 1 and 20, including restrained disadvantage', () => {
  const high = hero({ saves: { ...stats, dex: 14 } });
  expect(one(spell('sacred-flame'), high, [1])).toMatchObject({ saved: true, amount: 0 });
  high.token.movement = { speed: 0, spent: 0, conditions: { restrained: true } };
  expect(one(spell('sacred-flame'), high, [20, 1])).toMatchObject({
    save: { mode: 'disadvantage', natural: 1 }, saved: true, amount: 0,
  });
  const low = hero({ saves: { ...stats, con: -7 } });
  expect(one(spell('poison-spray'), low, [20, 11, 12])).toMatchObject({
    save: { total: 13 }, saved: false, damage: { formula: '2d12' }, amount: 23,
  });
});

// SRD 5.1 pp. 127, 144, 159, 178–179, 306, 317, 333, 344, 346, 395–396.
it('uses saves, magic resistance, material, evasion, immunities and vulnerability per target', () => {
  const shatter = resolve(spell('shatter'), [mob('earth-elemental'), mob('stone-golem'), mob('satyr')],
    [5, 5, 5, 20, 1, 10, 3, 20]);
  expect(shatter.results[0]).toMatchObject({ save: { mode: 'disadvantage', natural: 1 }, saved: false, amount: 30 });
  expect(shatter.results[1]).toMatchObject({ save: { mode: 'normal' }, saved: true, amount: 7 });
  expect(shatter.results[2]).toMatchObject({ save: { mode: 'advantage', natural: 20 }, saved: true, amount: 7 });
  const fire = resolve(spell('fireball'), [mob('mummy'), mob('fire-elemental'), mob('archmage')],
    [...Array(8).fill(3), 3, 2, 1, 20]);
  expect(fire.results.map(r => r.amount)).toEqual([48, 0, 6]);
  const bolt = resolve(spell('lightning-bolt', 4), [mob('assassin')], [...Array(9).fill(2), 20]);
  expect(bolt.shared).toMatchObject({ formula: '9d6' });
  expect(bolt.results[0]).toMatchObject({ saved: true, amount: 0 });
  expect(resolve(spell('cone-of-cold', 6), [], Array(9).fill(8)).shared).toMatchObject({ formula: '9d8', total: 72 });
  expect(one(weapon({ damageType: 'bludgeoning', damage: '7' }), mob('skeleton'), [15]).amount).toBe(14);
  expect(adjustedDamage(7, { resistant: true, vulnerable: true })).toBe(6);
  expect(adjustedDamage(7, { immune: true, vulnerable: true })).toBe(0);
});

// SRD 5.1 pp. 277, 306, 317. Missing material is not "not silvered".
it('distinguishes magical weapons and leaves special material or edited defenses to the GM', () => {
  const source = weapon({ damage: '9' });
  const magical = weapon({ damage: '9', magical: true });
  expect(one(source, mob('earth-elemental'), [18]).amount).toBe(4);
  expect(one(magical, mob('earth-elemental'), [18]).amount).toBe(9);
  for (const id of ['imp', 'stone-golem']) {
    expect(one(source, mob(id), [18]).pending).toMatch(/материал/);
    expect(one(magical, mob(id), [18]).amount).toBe(9);
  }
  const edited = mob('wolf');
  edited.token.dossier = { defenses: 'Уязвимость при лунном свете' };
  expect(one(source, edited, []).pending).toMatch(/мастером/);
});

// SRD 5.1 pp. 97–98, 132–133, 153. The HP layer caps recovery afterwards.
it('uses the class modifier once and refuses to heal dead creatures, constructs or undead', () => {
  const word = one(spell('healing-word', 2), hero(), [2, 3]);
  expect(word).toMatchObject({ healing: { formula: '2d4+4' }, amount: 9 });
  expect(one(spell('cure-wounds', 3, { mod: -2 }), hero(), [8, 3, 1])).toMatchObject({
    healing: { formula: '3d8-2' }, amount: 10,
  });
  const dead = hero({ deathSaves: { ok: 0, fail: 3 } });
  dead.token.health!.current = 0;
  for (const target of [dead, mob('stone-golem'), mob('skeleton')]) {
    expect(one(spell('healing-word'), target, [])).toMatchObject({ healing: { kind: 'fixed', total: 0 }, amount: 0 });
  }
});

// SRD 5.1 pp. 76, 83, 256. Printed save bonuses take precedence even at +0.
it('reads all monster saves and honors trained bonuses, including zero', () => {
  for (const monster of monsters) {
    for (const stat of ['str', 'dex', 'con', 'int', 'wis', 'cha'] as const) {
      expect(Number.isInteger(monsterSave(monster, stat)), monster.id + ' ' + stat).toBe(true);
    }
  }
  expect(monsterSave(monsters.find(m => m.id === 'zombie'), 'wis')).toBe(0);
  expect(monsterSave(monsters.find(m => m.id === 'ancient-red-dragon'), 'dex')).toBe(7);
  expect(monsterSave(monsters.find(m => m.id === 'wolf'), 'con')).toBe(1);
});

// SRD 5.1 pp. 97, 261–357, 366–403. Check clauses of the bundled
// stat blocks independently from the localized dossier shown in play.
it('understands every published unconditional damage clause in both directions', () => {
  const fields = [
    ['Damage Resistances ', 'resistant'], ['Damage Immunities ', 'immune'],
    ['Damage Vulnerabilities ', 'vulnerable'],
  ] as const;
  for (const monster of monsters) {
    const target = mob(monster.id);
    for (const line of monster.text.split('\n')) {
      const field = fields.find(([prefix]) => line.startsWith(prefix));
      if (!field) continue;
      for (const list of line.slice(field[0].length).split('; ')) {
        for (const type of list.split(', ').filter(t => !t.includes(' ') && !list.includes(' from '))) {
          const flags = protection(target.token, undefined, { type, spell: true });
          expect(flags, monster.id + ' ' + type).toMatchObject({ [field[1]]: true });
        }
      }
    }
    const force = protection(target.token, undefined, { type: 'force', spell: true });
    expect(force, monster.id).toEqual(monster.id === 'archmage' ? { resistant: true } : {});
  }
});

// SRD 5.1 pp. 98, 161, 317, 341, 350, 356–357. Retain a real roll when
// a choice occurs after the hit and do not apply a fabricated HP delta.
it('defers absorption, spell immunity, reflection, legendary resistance and special drops to zero', () => {
  expect(one(spell('fire-bolt'), mob('iron-golem'), [15]).pending).toMatch(/поглощения/);
  expect(one(spell('fire-bolt'), mob('rakshasa'), []).pending).toMatch(/согласна/);
  expect(one(spell('magic-missile'), mob('tarrasque'), []).pending).toMatch(/отражение/);
  const cold = one(spell('cone-of-cold'), mob('ancient-red-dragon'), [...Array(8).fill(2), 1]);
  // The dragon's printed +16 on Constitution saves reaches DC 15 even on a 1.
  expect(cold).toMatchObject({ saved: true, amount: 8 });
  const bolt = one(spell('lightning-bolt'), mob('ancient-red-dragon'), [...Array(8).fill(2), 1]);
  expect(bolt).toMatchObject({ saved: false, pending: expect.stringMatching(/легендарное/) });
  expect(bolt.amount).toBeUndefined();
  const zombie = mob('zombie');
  zombie.token.health!.current = 3;
  expect(one(weapon({ damage: '5' }), zombie, [8])).toMatchObject({
    hit: true, damage: { total: 5 }, pending: expect.stringMatching(/стойкости/),
  });
  expect(one(weapon({ damage: '5' }), zombie, [20])).toMatchObject({ critical: true, amount: 5 });
  const down = hero();
  down.token.health!.current = 0;
  expect(one(spell('magic-missile'), down, []).pending).toMatch(/нулём/);
});

it('never invents missing stats, spends faces in manual mode or trusts a substituted spell profile', () => {
  for (const source of [
    spell('shield'), spell('burning-hands', 0), spell('fire-bolt', 1), spell('fire-bolt', 0, { attack: null }),
    spell('shatter', 2, { save: { ability: 'dex', dc: 15 } }), spell('cure-wounds', 1, { mod: undefined }),
    spell('healing-word', 1, { economy: 'action' }), spell('fireball', 3, { manual: true }),
    spell('magic-missile', 1, { attack: 6 }), spell('fireball', 3, { concentration: true }),
  ]) {
    expect(manualReason(source)).toBeTruthy();
    expect(resolve(source, [mob('wolf')], [])).toEqual({ pending: expect.any(String), results: [] });
  }
  expect(resolve(weapon(), [hero()], [], { manual: true }).pending).toBeTruthy();
  // A damage-type identifier from a weapon cannot opt into a healing spell.
  const custom = one(weapon({ damageType: 'heal', damage: '5' }), hero(), [1]);
  expect(custom).toMatchObject({ hit: false, amount: 0 });
  expect(custom.healing).toBeUndefined();
  const target = mob('goblin');
  target.token.stats!.ac = null;
  expect(one(weapon(), target, []).pending).toMatch(/КД/);
  delete target.token.health;
  expect(one(weapon(), target, []).pending).toMatch(/хиты/);
});

// PHB 2014 pp. 194–197. A single weapon hit has one HP consequence even
// when the target resists only one of several damage types.
it('resolves a magic dagger with no +1, typed dice, resistance, critical and miss', () => {
  const source = weapon({ magical: true, damage: '1к4 + 4', damageType: 'piercing',
    extraDamage: [{ type: 'psychic', dice: '3d6' }] });
  const target = hero({ resistances: ['psychic'] });
  const result = one(source, target, [12, 3, 4, 4, 4]);
  expect(result).toMatchObject({ amount: 13, damage: { total: 19 }, damageParts: [
    { type: 'piercing', roll: { total: 7 } }, { type: 'psychic', roll: { total: 12 } },
  ] });
  expect(JSON.stringify(result)).not.toMatch(/resistan|immune|vulnerable/);
  expect(one(source, target, [20, 3, 3, 4, 4, 4, 4, 4, 4])).toMatchObject({
    critical: true, amount: 22, damage: { total: 34, formula: '2d4+4+6d6' },
  });
  expect(one(source, target, [1])).toEqual(expect.objectContaining({ hit: false, amount: 0 }));
  expect(one(weapon({ damage: '1', damageType: 'psychic', extraDamage: [{ type: 'psychic', dice: '1' }] }),
    target, [12]).amount).toBe(1);
});
