import { expect, it } from 'vitest';
import { monsterDetails, searchMonsters } from '../src/srd/catalog.ts';
import { monsters } from '../src/srd/monsters.ts';
import { monsterAliases, monsterNames, monsterTypes } from '../src/srd/russian.ts';
import { creature, monsterId, sizeNames } from '@vtt/shared/table/bestiary.ts';
import { libraryInput } from '@vtt/shared/table/library.ts';
import { command } from '@vtt/shared/table/protocol.ts';

it('offers every SRD 5.1 heading as a valid local template without importing English text into a scene', () => {
  // SRD 5.1, pp. 261–357, 366–403. Alternate forms belong to their base creature.
  const rows = searchMonsters('');
  expect(new Set(rows.map(row => row.id)).size).toBe(317);
  expect(rows).toHaveLength(monsters.length);
  expect(new Set(rows.map(row => row.name)).size).toBe(rows.length);
  expect(Object.keys(monsterNames).sort()).toEqual(rows.map(row => row.english).sort());
  expect(Object.keys(monsterAliases).every(key => Object.hasOwn(monsterNames, key))).toBe(true);
  expect(new Set(rows.map(row => row.type))).toEqual(new Set(Object.values(monsterTypes)));
  expect(new Set(rows.map(row => row.size))).toEqual(new Set(Object.values(sizeNames)));
  for (const row of rows) {
    expect(monsterId.parse(row.id)).toBe(row.id);
    expect(row.name).toMatch(/[А-ЯЁ]/);
    const { mob, summary, text } = monsterDetails(row.id)!;
    expect(summary).toEqual(row);
    expect(text.length).toBeGreaterThan(100);
    expect(JSON.stringify(mob)).not.toContain('Armor Class');
    expect(libraryInput.parse(mob)).toEqual(mob);
    const placement = command.parse({ ...mob, type: 'add', at: { x: 1, y: 1 }, count: 12, hidden: true });
    expect(placement.type === 'add' && placement.creature?.srd).toBe(row.id);
    expect(mob.name.length).toBeLessThanOrEqual(29);
    expect(mob.creature?.initiative).toBe(Math.floor((monsters.find(m => m.id === row.id)!.stats[1]! - 10) / 2));
  }
});

it('preserves less common printed values, including zero reach and zero walking speed', () => {
  // SRD 5.1 pp. 265, 291, 324, 380, 389 and 398.
  expect(monsterDetails('basilisk')?.mob.ac).toBe(15);
  expect(monsterDetails('adult-brass-dragon')?.mob.creature?.speeds).toEqual({ fly: 80, burrow: 30 });
  expect(monsterDetails('kraken')?.mob.creature?.attacks.map(a => a.hit)).toEqual([17, 17]);
  expect(monsterDetails('giant-wasp')?.mob).toMatchObject({ speed: 10, creature: { speeds: { fly: 50 } } });
  expect(monsterDetails('swarm-of-bats')?.mob).toMatchObject({ speed: 0, reach: 0, creature: { speeds: { fly: 30 } } });
  expect(monsterDetails('cult-fanatic')?.mob.hp).toBe(33);
});

it('finds bilingual names, aliases and words out of order, ranking exact matches first', () => {
  for (const [input, id] of [
    ['гоблин', 'goblin'], ['GOBLIN', 'goblin'], ['БаГбир', 'bugbear'], ['Тёмный эльф', 'drow'],
    ['лютый-волк', 'dire-wolf'], ['ДРАКОН чёрный древний', 'ancient-black-dragon'],
  ] as const) expect(searchMonsters(input)[0]?.id).toBe(id);
  expect(searchMonsters('неизвестное создание')).toEqual([]);
  expect(monsterDetails('constructor')).toBeUndefined();
});

it('rejects malformed traits and unusable attack formulas on personal templates', () => {
  const { mob } = monsterDetails('goblin')!;
  const traits = mob.creature!, attack = traits.attacks[0]!;
  for (const patch of [
    { srd: '../library' }, { size: 'invalid' }, { initiative: 1.5 }, { darkvision: -5 },
    { speeds: { walk: 30 } }, { attacks: Array(25).fill(attack) },
    ...['-5', '10000', '1d0', '51d6', 'x'].map(damage => ({ attacks: [{ ...attack, damage }] })),
  ]) {
    const input = { ...traits, ...patch };
    expect(creature.safeParse(input).success).toBe(false);
    expect(libraryInput.safeParse({ ...mob, creature: input }).success).toBe(false);
  }
});
