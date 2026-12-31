import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { expect, it } from 'vitest';
import { spells as monsterSpells } from '@garizs/dnd-core/mob-spells';
import { ref } from '@garizs/dnd-core/engine/book';
import { canJoin, heroActor } from '@garizs/dnd-core/engine/hero';
import { battleBook } from '../src/battle-world.ts';
import { profile } from './battle-fixture.ts';

const spells = battleBook.entries.filter(e => e.kind === 'spell');
const allowed = spells.filter(s => s.level <= 6);

it('редактор содержит 477 заклинаний, на лист героя до 12 уровня проходят 410', () => {
  expect(Object.keys(monsterSpells)).toHaveLength(477);
  expect(Object.values(monsterSpells).filter(s => s.spell.level > 6)).toHaveLength(67);
  expect(allowed.map(s => s.id).sort()).toEqual(Object.values(monsterSpells).filter(s => s.spell.level <= 6).map(s => s.id).sort());
  expect(new Set(spells.map(ref)).size).toEqual(spells.length);
  expect(allowed).toHaveLength(410);
  for (const spell of spells) {
    const p = { ...profile, level: 12, spells: [{ ...profile.spells[0]!, level: spell.level, id: spell.id, ability: 'wis' }] };
    expect(battleBook.get(ref(spell))).toBe(spell);
    expect(canJoin(p), spell.name).toBe(spell.level <= 6);
    expect(!!heroActor(battleBook, 'hero', p).magic?.[ref(spell)], spell.name).toBe(spell.level <= 6);
  }
});

it('для проверенных героических заклинаний в реестре указаны дата и пример', () => {
  const rows = new Map(readFileSync(join(import.meta.dirname, '../../../docs/rework/spec/spells-checked.tsv'), 'utf8')
    .trim().split('\n').map(line => line.split('\t')).map(([id, ...rest]) => [id, rest]));
  expect(allowed.filter(s => !(rows.get(s.id)?.[0] && rows.get(s.id)?.[1])).map(s => s.id).sort())
    .toEqual([
      // Раньше эти долгие заклинания вёл мастер. Их нет в реестре заключительных проверок вехи 4.
      'awaken', 'conjure-elemental', 'conjure-fey', 'create-undead', 'dream', 'infernal-calling', 'magic-jar',
      'phantom-steed', 'planar-ally', 'planar-binding', 'scrying', 'tiny-servant', 'wind-walk',
    ]);
});
