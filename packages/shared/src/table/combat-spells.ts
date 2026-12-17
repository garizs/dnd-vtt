import type { Area } from './protocol.ts';

type Rule = {
  level: number;
  range: number | 'self' | 'touch';
  economy: 'action' | 'bonus' | 'reaction';
  maxTargets?: number;
  targetGap?: number;
  /** A non-HP effect or trigger the table adjudicates separately. */
  rider?: string;
  dicePerSlot?: number;
  area?: { kind: Area['kind']; size: number; width?: number };
  attack?: 'ranged' | 'melee';
  save?: 'dex' | 'con';
  half?: boolean;
  type: string;
  dice: number;
  sides: number;
};

// Only the printed instantaneous effects below. SRD 5.1 page numbers
// precede the entries. The class and paid source select the spell profile,
// never the client's display name, free text, range or damage formula.
const rules = new Map<string, Rule>([
  // p. 114
  ['acid-splash', { level: 0, range: 60, economy: 'action', save: 'dex', type: 'acid', dice: 1, sides: 6,
    maxTargets: 2, targetGap: 5 }],
  // pp. 124, 174
  ['chill-touch', { level: 0, range: 120, economy: 'action', attack: 'ranged', type: 'necrotic', dice: 1, sides: 8,
    rider: 'При попадании мастер учитывает запрет лечения и помеху для нежити по карточке.' }],
  ['ray-of-frost', { level: 0, range: 60, economy: 'action', attack: 'ranged', type: 'cold', dice: 1, sides: 8,
    rider: 'При попадании мастер учитывает снижение скорости на 10 фт до начала следующего хода заклинателя.' }],
  // p. 144
  ['fire-bolt', { level: 0, range: 120, economy: 'action', attack: 'ranged', type: 'fire', dice: 1, sides: 10 }],
  // pp. 151–152, 154
  ['guiding-bolt', { level: 1, range: 120, economy: 'action', attack: 'ranged', type: 'radiant', dice: 4, sides: 6,
    rider: 'При попадании мастер отмечает преимущество следующей атаки по цели до конца следующего хода заклинателя.' }],
  ['hellish-rebuke', { level: 1, range: 60, economy: 'reaction', save: 'dex', half: true, type: 'fire', dice: 2, sides: 10,
    rider: 'Проверьте условие реакции. Цель должна только что нанести вам урон.' }],
  // p. 157
  ['inflict-wounds', { level: 1, range: 'touch', economy: 'action', attack: 'melee', type: 'necrotic', dice: 3, sides: 10 }],
  // p. 161. One target for all darts. Splitting them requires the GM.
  ['magic-missile', { level: 1, range: 120, economy: 'action', type: 'force', dice: 3, sides: 4 }],
  // pp. 132–133, 153
  ['cure-wounds', { level: 1, range: 'touch', economy: 'action', type: 'heal', dice: 1, sides: 8 }],
  ['healing-word', { level: 1, range: 60, economy: 'bonus', type: 'heal', dice: 1, sides: 4 }],
  // p. 163
  ['mass-healing-word', { level: 3, range: 60, economy: 'bonus', type: 'heal', dice: 1, sides: 4, maxTargets: 6 }],
  // pp. 169, 176
  ['poison-spray', { level: 0, range: 10, economy: 'action', save: 'con', type: 'poison', dice: 1, sides: 12 }],
  ['sacred-flame', { level: 0, range: 60, economy: 'action', save: 'dex', type: 'radiant', dice: 1, sides: 8 }],
  // p. 123
  ['burning-hands', { level: 1, range: 'self', economy: 'action', save: 'dex', half: true,
    area: { kind: 'cone', size: 15 }, type: 'fire', dice: 3, sides: 6 }],
  // pp. 178–179
  ['shatter', { level: 2, range: 60, economy: 'action', save: 'con', half: true,
    area: { kind: 'sphere', size: 10 }, type: 'thunder', dice: 3, sides: 8 }],
  // p. 144
  ['fireball', { level: 3, range: 150, economy: 'action', save: 'dex', half: true,
    area: { kind: 'sphere', size: 20 }, type: 'fire', dice: 8, sides: 6 }],
  // p. 159
  ['lightning-bolt', { level: 3, range: 'self', economy: 'action', save: 'dex', half: true,
    area: { kind: 'line', size: 100, width: 5 }, type: 'lightning', dice: 8, sides: 6 }],
  // p. 127
  ['cone-of-cold', { level: 5, range: 'self', economy: 'action', save: 'con', half: true,
    area: { kind: 'cone', size: 60 }, type: 'cold', dice: 8, sides: 8 }],
  // pp. 124–125, 187
  ['circle-of-death', { level: 6, range: 150, economy: 'action', save: 'con', half: true,
    area: { kind: 'sphere', size: 60 }, type: 'necrotic', dice: 8, sides: 6, dicePerSlot: 2 }],
  ['thunderwave', { level: 1, range: 'self', economy: 'action', save: 'con', half: true,
    area: { kind: 'cube', size: 15 }, type: 'thunder', dice: 2, sides: 8,
    rider: 'При провале спасброска мастер отталкивает цель на 10 фт. Воздействие на предметы и шум определяет мастер.' }],
]);

export function spellRule(id: string): Readonly<Rule> | undefined {
  return rules.get(id);
}

export const combatSpellIds = [...rules.keys()];
