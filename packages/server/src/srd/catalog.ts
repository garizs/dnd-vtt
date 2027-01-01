import { challenge } from '@garizs/dnd-core/challenge';
import { creature as record } from '@garizs/dnd-core/data/creatures';
import { z } from 'zod';
import { sizeNames, type MonsterDetails, type MonsterSummary } from '@vtt/shared/table/bestiary.ts';
import { colors } from '@vtt/shared/table/protocol.ts';
import { creatureArt } from './art.ts';
import { bookCreatures, type BookCreature } from '@garizs/dnd-core/book';
import { creatureCards, creatureTypeNames } from '@garizs/dnd-core/data/creatureCards';

export const fold = (text: string) => text.normalize().toLowerCase().replaceAll('ё', 'е')
  .replace(/['’]/gu, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
const byId = new Map(bookCreatures.map(m => [m.id, m]));

function summary(m: BookCreature): MonsterSummary {
  return {
    id: m.id, name: record(m.id)!.name, english: m.name, size: sizeNames[m.size],
    type: creatureTypeNames[m.type]!, family: m.type, cr: m.cr, page: m.page, hp: m.hp, ac: m.ac, art: creatureArt(m.id, m.type),
  };
}

/** Every name the book has for it, in both languages. */
export const bookNames = (m: BookCreature): string[] => [record(m.id)!.name, m.name, ...creatureCards[m.id]!.aliases ?? []];
const index = bookCreatures.map(m => {
  const row = summary(m);
  const names = bookNames(m).map(fold);
  const tokens = fold([...names, m.id, m.type, row.type, m.size, row.size].join(' '));
  return { row, tokens, names };
}).sort((a, b) => a.row.name.localeCompare(b.row.name, 'ru'));

export const monsterQuery = z.strictObject({ q: z.string().max(480).default('') });
export function searchMonsters(q: string) {
  const query = fold(q), words = query.split(' ');
  const matches = index.filter(entry => words.every(word => entry.tokens.includes(word)));
  // «Они» is whole in one name, begins another and hides inside «Пони». Equally near ones go from the weakest.
  const near = ({ names }: typeof index[number]) => names.includes(query) ? 0 : names.some(name => name.startsWith(query)) ? 1 : names.some(name => name.includes(' ' + query)) ? 2 : 3;
  const danger = ({ row }: typeof index[number]) => challenge(row.cr)?.value ?? 0;
  if (query) matches.sort((a, b) => near(a) - near(b) || danger(a) - danger(b));
  return matches.map(entry => entry.row);
}

/** «Острый слух и нюх. Волк совершает с преимуществом…» Three cards of the SRD have no actions to stop at. */
export function traitsOf(text: string): { name: string; text: string }[] {
  const lines = text.split('\n'), rest = lines.slice(lines.findIndex(line => line.startsWith('Показатель опасности')) + 1);
  const end = rest.findIndex(line => /^(Действия|Реакции|Легендарные действия)$/.test(line)), list: { name: string; text: string }[] = [];
  for (const line of end < 0 ? rest : rest.slice(0, end)) {
    const [, name, about] = /^([^.:«]+(?:\([^)]*\))?)\. (.+)$/.exec(line) ?? [], last = list.at(-1);
    if (name) list.push({ name, text: about! });
    // The spells of a caster stand under its trait, a line for every level.
    else if (last) last.text += '\n' + line;
  }
  return list;
}

export function monsterDetails(id: string): MonsterDetails | undefined {
  const m = byId.get(id);
  if (!m) return;
  const { walk, ...speeds } = m.speeds;
  const row = summary(m);
  const localized = creatureCards[id]!;
  return {
    summary: row, text: localized.text, record: record(id)!, traits: traitsOf(localized.text),
    mob: {
      kind: 'mob', name: row.name, note: '', color: colors[4], image: null,
      hp: m.hp, ac: m.ac, speed: walk, reach: m.reach,
      creature: {
        srd: id, size: m.size, type: row.type, initiative: m.initiative, darkvision: m.darkvision,
        speeds, attacks: m.attacks.map((attack, index) => ({ ...attack, name: localized.attacks[index]![1] })),
      },
    },
  };
}
