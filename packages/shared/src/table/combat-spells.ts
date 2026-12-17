import type { Area } from './protocol.ts';

type Rule = {
  level: number;
  range: number | 'self' | 'touch';
  economy: 'action' | 'bonus';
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
  // p. 144
  ['fire-bolt', { level: 0, range: 120, economy: 'action', attack: 'ranged', type: 'fire', dice: 1, sides: 10 }],
  // p. 157
  ['inflict-wounds', { level: 1, range: 'touch', economy: 'action', attack: 'melee', type: 'necrotic', dice: 3, sides: 10 }],
  // p. 161. One target for all darts. Splitting them requires the GM.
  ['magic-missile', { level: 1, range: 120, economy: 'action', type: 'force', dice: 3, sides: 4 }],
  // pp. 132–133, 153
  ['cure-wounds', { level: 1, range: 'touch', economy: 'action', type: 'heal', dice: 1, sides: 8 }],
  ['healing-word', { level: 1, range: 60, economy: 'bonus', type: 'heal', dice: 1, sides: 4 }],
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
]);

export function spellRule(id: string): Readonly<Rule> | undefined {
  return rules.get(id);
}
