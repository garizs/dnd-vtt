import { z } from 'zod';
import { sizeNames, type MonsterDetails, type MonsterSummary } from '@vtt/shared/table/bestiary.ts';
import { colors } from '@vtt/shared/table/protocol.ts';
import { russianCards } from './localized.ts';
import { monsters, type SrdMonster } from './monsters.ts';
import { monsterAliases, monsterNames, monsterTypes } from './russian.ts';

const fold = (text: string) => text.normalize().toLowerCase().replaceAll('ё', 'е')
  .replace(/['’]/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const byId = new Map(monsters.map(m => [m.id, m]));

function summary(m: SrdMonster): MonsterSummary {
  return {
    id: m.id, name: monsterNames[m.name]!, english: m.name, size: sizeNames[m.size],
    type: monsterTypes[m.type]!, cr: m.cr, page: m.page, hp: m.hp, ac: m.ac,
  };
}

const index = monsters.map(m => {
  const row = summary(m);
  const names = [row.name, m.name, ...monsterAliases[m.name] ?? []].map(fold);
  const tokens = fold([...names, m.id, m.type, row.type, m.size, row.size].join(' '));
  return { row, tokens, names };
}).sort((a, b) => a.row.name.localeCompare(b.row.name, 'ru'));

export const monsterQuery = z.strictObject({ q: z.string().max(480).default('') });
export function searchMonsters(q: string) {
  const query = fold(q), words = query.split(' ');
  const matches = index.filter(entry => words.every(word => entry.tokens.includes(word)));
  if (query) matches.sort((a, b) => Number(b.names.includes(query)) - Number(a.names.includes(query)));
  return matches.map(entry => entry.row);
}

export function monsterDetails(id: string): MonsterDetails | undefined {
  const m = byId.get(id);
  if (!m) return;
  const { walk, ...speeds } = m.speeds;
  const row = summary(m);
  const localized = russianCards[id]!;
  return {
    summary: row, text: localized.text,
    mob: {
      kind: 'mob', name: row.name, note: '', color: colors[4], image: null,
      hp: m.hp, ac: m.ac, speed: walk, reach: m.reach,
      creature: {
        srd: id, size: m.size, type: row.type, initiative: m.initiative, darkvision: m.darkvision,
        speeds, attacks: m.attacks.map((attack, index) => ({ ...attack, name: localized.attacks[index]! })),
      },
    },
  };
}
