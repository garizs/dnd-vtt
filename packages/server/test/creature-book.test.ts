import { abilityModifier } from '@garizs/dnd-core/character';
import { checkBonus, doubtOf, evades, fliesBy, guardOf, inorganicOf, keenOf, magicOf, saveBonus, savesBetter, strikesMagical } from '@garizs/dnd-core/creature';
import { creature } from '@garizs/dnd-core/data/creatures';
import { skills } from '@garizs/dnd-core/data/skills';
import { damageTypes } from '@garizs/dnd-core/items';
import type { Ability, Creature, Effect, Outcome, Skill } from '@garizs/dnd-core/mechanic';
import { describe, expect, it } from 'vitest';
import { bookCreatures, type BookCreature } from '@garizs/dnd-core/book';

/* The records of Core against the printed cards of the SRD. The readers of the English text below are what the table
 * itself used to run in a fight. Now it asks the record, and here both have to say the same about all 317. */

const abilities: Ability[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const all = bookCreatures.map(m => ({ m, c: creature(m.id)! }));
const line = (m: BookCreature, title: string) => new RegExp(`^${title} (.+)$`, 'm').exec(m.text)?.[1];
const has = (m: BookCreature, title: string) => new RegExp(`^${title}`, 'm').test(m.text);
const differ = <T>(read: (m: BookCreature) => T, told: (c: Creature) => T) =>
  all.flatMap(({ m, c }) => JSON.stringify(read(m)) === JSON.stringify(told(c)) ? [] : [`${m.id}: ${JSON.stringify(read(m))} / ${JSON.stringify(told(c))}`]);

const headings: [string, 'resistant' | 'vulnerable' | 'immune'][] = [['Damage Resistances ', 'resistant'], ['Damage Resistance ', 'resistant'], ['Damage Vulnerabilities ', 'vulnerable'], ['Damage Immunities ', 'immune']];
const physical = ['bludgeoning', 'piercing', 'slashing'], known = new Set<string>(damageTypes);
type Damage = { type?: string; spell: boolean; magical?: boolean };
/** A clause of the card, SRD 5.1 pp. 261–357 and 366–403. */
function matches(clause: string, { type, spell, magical }: Damage): boolean | string {
  if (clause === 'damage from spells') return spell;
  if (!type || !known.has(type)) return 'Уточните тип урона для применения защит.';
  const list = clause.split(', ');
  if (list.every(word => known.has(word))) return list.includes(type);
  if (clause === 'piercing from magic weapons wielded by good creatures') return !spell && type === 'piercing' && magical !== false && 'Проверьте магическое оружие и мировоззрение атакующего.';
  if (clause === 'nonmagical bludgeoning, piercing, and slashing (from stoneskin)') return !spell && physical.includes(type) && magical !== true && 'Проверьте действие «Каменной кожи».';
  if (!/^(?:bludgeoning, piercing, and|piercing and) slashing from nonmagical attacks\b/.test(clause)) return 'Проверьте условие защиты в карточке существа.';
  if (magical || spell || !physical.includes(type) || !clause.includes(type)) return false;
  if (magical === undefined) return 'Уточните, является ли оружие магическим.';
  return clause.endsWith('nonmagical attacks') || 'Проверьте материал оружия и исключения из защиты существа.';
}
function printedGuard(m: BookCreature, damage: Damage) {
  const flags: Record<string, boolean> = {};
  for (const row of m.text.split('\n')) for (const [title, key] of headings) if (row.startsWith(title)) for (const clause of row.slice(title.length).split('; ')) {
    const match = matches(clause, damage);
    if (typeof match === 'string') return match;
    if (match) flags[key] = true;
  }
  return Object.keys(flags).sort();
}
const told = (answer: ReturnType<typeof guardOf>) => typeof answer === 'string' ? answer : Object.keys(answer).sort();

describe('записи Core и карточки SRD', () => {
  it('317 существ, у каждого есть запись', () => expect([all.length, all.filter(({ c }) => !c)]).toEqual([317, []]));

  it('защиты от урона: любой тип, заклинание и оружие, магическое, обычное и неизвестное', () => {
    for (const type of [...damageTypes, undefined, 'странный']) for (const spell of [true, false]) for (const magical of [true, false, undefined]) {
      expect(differ(m => printedGuard(m, { type, spell, magical }), c => told(guardOf(c, { type, spell, magical })))).toEqual([]);
    }
  });

  it('спасброски, навыки, проверки и состояния, которые не берут', () => {
    const save = (m: BookCreature, ability: Ability) => {
      const row = line(m, 'Saving Throws')?.split(', ').find(one => one.slice(0, 3).toLowerCase() === ability);
      return row ? Number(row.slice(4)) : abilityModifier(m.stats[abilities.indexOf(ability)]!);
    };
    for (const ability of abilities) expect(differ(m => save(m, ability), c => saveBonus(c, ability))).toEqual([]);
    for (const [skill, { ability }] of Object.entries(skills) as [Skill, { ability: Ability }][]) {
      const read = (m: BookCreature) => Number(new RegExp('^Skills .*\\b' + skill.replaceAll('-', ' ') + ' ([+-]\\d+)', 'im').exec(m.text)?.[1] ?? abilityModifier(m.stats[abilities.indexOf(ability)]!));
      expect(differ(read, c => checkBonus(c, ability, skill))).toEqual([]);
    }
    expect(differ(m => (line(m, 'Condition Immunities') ?? '').split(', ').filter(Boolean).sort(),
      c => [...c.mods.flatMap(mod => 'conditionImmune' in mod ? mod.conditionImmune : []), ...(c.exhaustionImmune ? ['exhaustion'] : [])].sort())).toEqual([]);
    expect(all.filter(({ c }) => c.exhaustionImmune)).toHaveLength(34);
  });

  // SRD 5.1 p. 327: only the rat shape of the wererat sees in the dark, so the number belongs to the shape and not to the record.
  it('чувства: число из строки Senses стоит в записи или в её облике', () => {
    const word = /(darkvision|blindsight|truesight|tremorsense) (\d+) ft\.(?: \((\w+) form only\))?/g;
    const read = (m: BookCreature) => [...line(m, 'Senses')!.matchAll(word)].map(([, sense, feet, form]) => `${form ? form + ': ' : ''}${sense} ${feet}`).sort();
    const told = ({ senses, forms = [] }: Creature) => [{ id: '', senses }, ...forms].flatMap(({ id, senses: own = {} }) =>
      Object.entries(own).map(([sense, feet]) => `${id && id + ': '}${sense} ${feet}`)).sort();
    expect(differ(read, told)).toEqual([]);
    expect([creature('wererat')!.senses, creature('wererat')!.forms!.find(form => form.id === 'rat')!.senses]).toEqual([{}, { darkvision: 60 }]);
    // The reader above misses no distance. «30 ft. or 10 ft. while deafened» of the grimlock is one sense with a condition.
    expect(all.filter(({ m }) => (line(m, 'Senses')!.match(/\d+ ft\./g) ?? []).length !== read(m).length).map(({ m }) => m.id)).toEqual(['grimlock']);
  });

  it('сложность и бонус заклинаний', () => expect(differ(m => {
    const [, word, dc, attack] = /spellcasting ability is (\w+)(?:\s+\(spell save DC (\d+)(?:,\s+\+(\d+)\s+to\s+hit)?)?/.exec(m.text) ?? [];
    return word && { mod: abilityModifier(m.stats[abilities.findIndex(a => word.toLowerCase().startsWith(a))]!), ...(dc && { dc: Number(dc) }), ...(attack && { attack: Number(attack) }) };
  }, magicOf)).toEqual([]));

  it('особенности: магия, оружие, уклонение, пролёт, слух и нюх, вопросы мастеру', () => {
    const magic = '(Magic Resistance|Limited Magic Immunity)\\.', spells = '(Magic Resistance|Duergar Resilience|Limited Magic Immunity)\\.';
    expect(differ(m => has(m, magic), c => savesBetter(c, { magical: true }))).toEqual([]);
    expect(differ(m => has(m, spells), c => savesBetter(c, { spell: true }))).toEqual([]);
    // The table used to miss «weapon attacks are magical» under any other title: three angels and the erinyes.
    expect(differ(m => /weapon attacks are magical/.test(m.text), strikesMagical)).toEqual([]);
    expect(differ(m => has(m, 'Magic Weapons\\.'), strikesMagical).map(row => row.split(':')[0])).toEqual(['deva', 'planetar', 'solar', 'erinyes']);
    expect(differ(m => has(m, 'Evasion\\.'), evades)).toEqual([]);
    expect(differ(m => has(m, 'Flyby\\.'), fliesBy)).toEqual([]);
    expect(differ(m => has(m, 'Keen (?!Sight\\.)'), keenOf)).toEqual([]);
    expect(differ(m => Number(/^Legendary Resistance \((\d)\/Day\)/m.exec(m.text)?.[1] ?? 0), c => c.legendaryResist ?? 0)).toEqual([]);
    expect(differ(m => has(m, 'Sunlight Weakness\\.'), c => !!doubtOf(c, { at: 'save' }))).toEqual([]);
    expect(differ(m => has(m, 'Limited Magic Immunity\\.'), c => !!doubtOf(c, { at: 'cast', level: 6, aim: [] }))).toEqual([]);
    for (const aim of ['line', 'ranged', 'darts'] as const) expect(differ(m => has(m, 'Reflective Carapace\\.'), c => !!doubtOf(c, { at: 'cast', level: 7, aim: [aim] }))).toEqual([]);
    expect(differ(m => has(m, 'Damage Transfer\\.'), c => !!doubtOf(c, { at: 'damage' }))).toEqual([]);
    for (const type of damageTypes) expect(differ(m => type !== 'poison' && has(m, type[0]!.toUpperCase() + type.slice(1) + ' Absorption\\.'), c => !!doubtOf(c, { at: 'damage', type }))).toEqual([]);
    for (const crit of [true, false]) for (const type of ['radiant', 'fire']) {
      expect(differ(m => (has(m, 'Undead Fortitude\\.') && !crit && type !== 'radiant') || has(m, 'Relentless '), c => !!doubtOf(c, { at: 'down', crit, types: [type] }))).toEqual([]);
    }
  });

  it('материал: неорганическое, живое и то, о чём книга молчит', () => {
    const stone = ['animated-armor', 'flying-sword', 'earth-elemental', 'gargoyle', 'clay-golem', 'iron-golem', 'stone-golem', 'ice-mephit'];
    expect(all.filter(({ c }) => inorganicOf(c)).map(({ c }) => c.id).sort()).toEqual([...stone].sort());
    expect(all.filter(({ m, c }) => inorganicOf(c) === undefined && !/^(construct|elemental)$/.test(m.type))).toEqual([]);
    expect(inorganicOf(creature('flesh-golem')!)).toBe(false);
  });

  // Printed numbers: «15 (2d10 + 4)» is an average and its dice, «DC 14», «+7 to hit».
  it('хиты, КД, опасность, атаки, урон и сложности из текста есть в записи', () => {
    const inside = (outcome: Outcome): Effect[] => Object.values(outcome).flat().flatMap(e => e.kind === 'check' ? [e, ...inside(e.outcome)] : [e]);
    const wrong: string[] = [];
    let strikes = 0, saves = 0;
    for (const { m, c } of all) {
      const mean = Math.floor(c.hp.dice.n * (c.hp.dice.d + 1) / 2 + (c.hp.dice.plus ?? 0)), hits = /^Hit Points (\d+)(?: \((\d+)d(\d+)(?: ?([+-]) ?(\d+))?\))?/m.exec(m.text)!;
      if ((c.hp.own ?? mean) !== Number(hits[1]) || (hits[2] && (c.hp.dice.n !== Number(hits[2]) || c.hp.dice.d !== Number(hits[3])))) wrong.push(m.id + ': хиты');
      if (c.ac !== Number(/^Armor Class (\d+)/m.exec(m.text)![1])) wrong.push(m.id + ': КД');
      if (c.cr !== /^Challenge (\S+)/m.exec(m.text)![1]) wrong.push(m.id + ': опасность');
      if (abilities.some((a, i) => c.scores[a] !== m.stats[i])) wrong.push(m.id + ': характеристики');
      for (const row of m.text.split('\n')) {
        const [, title, bonus, text] = /^([A-Z][^.(:]*?)(?: \([^)]*\))?\. (?:Melee or Ranged|Melee|Ranged) (?:Weapon|Spell) Attack: \+(\d+) to hit.*?Hit: (.*)$/.exec(row) ?? [];
        if (!title) continue;
        strikes++;
        const id = title.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-'), mine = c.acts.filter(act => act.when.kind === 'turn' && act.id.split(':')[0] === id), first = mine[0]?.check;
        if (first?.kind !== 'attack' || !('fixed' in first.bonus) || first.bonus.fixed !== Number(bonus)) { wrong.push(`${m.id}/${id}: бонус`); continue; }
        const dealt = mine.flatMap(act => inside(act.outcome)).flatMap(e => e.kind === 'damage' ? e.parts : []).flatMap(({ dice }) => 'fixed' in dice ? [String(dice.fixed)]
          : 'n' in dice ? [`${dice.n}d${dice.d}${dice.plus ? (dice.plus > 0 ? '+' : '') + dice.plus : ''}`] : []);
        const [, head, dice] = /^(\d+)(?: \(([^)]+)\))?/.exec(text!) ?? [];
        if (head && !dealt.includes(dice ? dice.replace(/\s/g, '').replace(/[−–]/, '-') : head)) wrong.push(`${m.id}/${id}: урон ${dice ?? head}, в записи ${dealt}`);
        for (const [, average, roll] of text!.matchAll(/(\d+) \((\d+d\d+(?: ?[+−–-] ?\d+)?)\)/g)) {
          const [, n, d, sign, plus] = /^(\d+)d(\d+)(?: ?([+−–-]) ?(\d+))?$/.exec(roll!)!;
          if (Math.max(1, Math.floor(Number(n) * (Number(d) + 1) / 2 + (plus ? (sign === '+' ? 1 : -1) * Number(plus) : 0))) !== Number(average)) wrong.push(`${m.id}/${id}: среднее ${average} (${roll})`);
        }
      }
      for (const act of c.acts) for (const check of [act.check, ...inside(act.outcome).map(e => e.kind === 'check' ? e.check : undefined)]) {
        if (check?.kind !== 'save' || !('fixed' in check.dc)) continue;
        saves++;
        if (!new RegExp(`DC ${check.dc.fixed}\\b`).test(m.text)) wrong.push(`${m.id}/${act.id}: сложность ${check.dc.fixed}`);
      }
    }
    expect(wrong).toEqual([]);
    // Of 514 attacks the diseased giant rat has one more: its bite is printed twice.
    expect([strikes, saves > 200]).toEqual([515, true]);
  });
});
