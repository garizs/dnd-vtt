import type { HeroProfile } from '@vtt/shared/table/profile.ts';
import type { Token } from '@vtt/shared/table/protocol.ts';
import { srdDossier } from './srd/dossier.ts';
import { monsters, type SrdMonster } from './srd/monsters.ts';
import { monsterTypes } from './srd/russian.ts';

type Stat = keyof HeroProfile['saves'];
type Defense = 'immune' | 'resistant' | 'vulnerable';
type Protection = Partial<Record<Defense, boolean>>;
type Damage = { type?: string; spell: boolean; magical?: boolean };
const stats: Stat[] = ['str', 'dex', 'con', 'int', 'wis', 'cha'];
const physical = ['bludgeoning', 'piercing', 'slashing'];
// SRD 5.1 pp. 96–97. The English keys are stable in both catalogues.
const damageTypes = new Set([...physical, 'acid', 'cold', 'fire', 'force', 'lightning', 'necrotic', 'poison',
  'psychic', 'radiant', 'thunder']);
const rows = new Map(monsters.map(m => [m.id, m]));

export function monsterFor(token: Token) {
  const id = token.stats?.creature?.srd;
  return token.kind === 'mob' && id ? rows.get(id) : undefined;
}

// SRD 5.1 pp. 76, 83, 256. Listed monster saves include proficiency.
// Use the raw ability modifier only for abilities without a listed bonus.
export function monsterSave(m: SrdMonster | undefined, stat: Stat) {
  if (!m) return;
  const line = /^Saving Throws (.+)$/m.exec(m.text)?.[1];
  if (line) {
    if (!/^[a-z]{3} [+-]\d+(, [a-z]{3} [+-]\d+)*$/i.test(line)) return;
    const entry = line.split(', ').find(row => row.slice(0, 3).toLowerCase() === stat);
    if (entry) return Number(entry.slice(4));
  }
  const score = m.stats[stats.indexOf(stat)];
  if (score !== undefined) return Math.floor((score - 10) / 2);
}

// A GM's edited dossier is authoritative. Never interpret user prose or
// silently replace a changed defense with the printed stat block.
export function manualTarget(token: Token, monster?: SrdMonster) {
  if (token.kind !== 'mob') return;
  if (token.stats?.creature?.srd && !monster) return 'Уточните характеристики существа. Его нет в каталоге.';
  const card = monster && srdDossier(monster.id);
  if (token.dossier && ((token.dossier.defenses || '') !== (card?.defenses || '')
      || (token.dossier.features || '') !== (card?.features || '') || token.dossier.conditions)) {
    return 'Проверьте указанные мастером защиты, особенности и состояния существа.';
  }
}

export function creatureType(token: Token) {
  if (token.kind === 'hero') return 'humanoid';
  const type = token.stats?.creature?.type.trim().toLowerCase();
  return type ? Object.keys(monsterTypes).find(k => type === k || monsterTypes[k]!.toLowerCase() === type)
    : monsterFor(token)?.type;
}

// SRD 5.1 pp. 178–179. Material, not the construct classification, matters.
// The obvious examples refer to pp. 263–264, 306, 309, 315, 317 and 331.
// An ambiguous composition is a private question for the GM.
const inorganic = new Set(['animated-armor', 'flying-sword', 'earth-elemental', 'gargoyle',
  'clay-golem', 'iron-golem', 'stone-golem', 'ice-mephit']);
export function shatterDisadvantage(token: Token, monster?: SrdMonster) {
  if (token.movement?.conditions?.petrified) return true; // SRD 5.1 p. 359
  if (!monster) return token.kind === 'hero' ? false : undefined;
  if (inorganic.has(monster.id)) return true;
  if (monster.id === 'flesh-golem') return false;
  if (monster.type !== 'construct' && monster.type !== 'elemental') return false;
}

const headings: [string, Defense][] = [
  ['Damage Resistances ', 'resistant'], ['Damage Resistance ', 'resistant'],
  ['Damage Vulnerabilities ', 'vulnerable'], ['Damage Immunities ', 'immune'],
];

// SRD 5.1 pp. 261–357 and 366–403. Match full clauses in the bundled
// SRD, including conditions. An unrecognized qualifier is never ignored.
function matches(clause: string, { type, spell, magical }: Damage): boolean | string {
  if (clause === 'damage from spells') return spell; // Archmage, p. 395
  if (!type || !damageTypes.has(type)) return 'Уточните тип урона для применения защит.';
  const list = clause.split(', ');
  if (list.every(word => damageTypes.has(word))) return list.includes(type);
  if (clause === 'piercing from magic weapons wielded by good creatures') { // Rakshasa, p. 341
    return !spell && type === 'piercing' && magical !== false
      && 'Проверьте магическое оружие и мировоззрение атакующего.';
  }
  if (clause === 'nonmagical bludgeoning, piercing, and slashing (from stoneskin)') {
    return !spell && physical.includes(type) && magical !== true && 'Проверьте действие «Каменной кожи».';
  }
  if (/^(?:bludgeoning, piercing, and|piercing and) slashing from nonmagical attacks\b/.test(clause)) {
    if (magical || spell || !physical.includes(type) || !clause.includes(type)) return false;
    if (magical === undefined) return 'Уточните, является ли оружие магическим.';
    if (clause.endsWith('nonmagical attacks')) return true;
    return 'Проверьте материал оружия и исключения из защиты существа.';
  }
  return 'Проверьте условие защиты в карточке существа.';
}

export function protection(token: Token, profile: HeroProfile | undefined, damage: Damage): Protection | string {
  const state = token.movement?.conditions;
  const flags: Protection = {};
  if (state?.petrified) { // SRD 5.1 p. 359
    flags.resistant = true;
    if (damage.type === 'poison') flags.immune = true;
  }
  // VGM p. 122. Old sheets also carried a spurious poison resistance.
  // The passive immunity takes precedence for poison damage alone.
  const immuneToPoison = profile?.abilities.some(card => card.id === 'trait:poison-immunity#0'
    && card.economy === 'passive' && (card.key ?? 'trait:poison-immunity') === 'trait:poison-immunity');
  if (profile?.resistances?.length || immuneToPoison || state?.petrified || token.raging) {
    if (!damage.type || !damageTypes.has(damage.type)) return 'Уточните тип урона для применения защит.';
    if (immuneToPoison && damage.type === 'poison') flags.immune = true;
    else if (profile?.resistances?.includes(damage.type)) flags.resistant = true;
    // SRD 5.1 p. 8. Heavy armor precludes the benefit. A rage flag alone
    // does not establish armor type or entitlement to resistance.
    if (token.raging && physical.includes(damage.type) && !flags.resistant) {
      return 'Уточните, действует ли сопротивление ярости с надетым доспехом.';
    }
  }
  const monster = monsterFor(token);
  if (!monster) return flags;
  for (const line of monster.text.split('\n')) {
    const field = headings.find(([key]) => line.startsWith(key));
    if (!field) continue;
    const [prefix, key] = field;
    for (const clause of line.slice(prefix.length).split('; ')) {
      const match = matches(clause, damage);
      if (typeof match === 'string') return match;
      if (match) flags[key] = true;
    }
  }
  return flags;
}

// SRD 5.1 pp. 96–97. Apply resistance once, then vulnerability once,
// after save modifiers. PHB 2014 p. 7 rounds each division down.
export function adjustedDamage(amount: number, flags: Protection) {
  if (flags.immune) return 0;
  const reduced = flags.resistant ? Math.floor(amount / 2) : amount;
  return Math.max(0, flags.vulnerable ? 2 * reduced : reduced);
}
