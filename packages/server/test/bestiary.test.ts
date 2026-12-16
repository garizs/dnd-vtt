import { expect, it } from 'vitest';
import { monsterDetails, searchMonsters } from '../src/srd/catalog.ts';
import { monsters } from '../src/srd/monsters.ts';
import { monsterAliases, monsterNames, monsterTypes } from '../src/srd/russian.ts';
import { creature, monsterId, sizeNames } from '@vtt/shared/table/bestiary.ts';
import { libraryInput } from '@vtt/shared/table/library.ts';
import { command, defaultReach } from '@vtt/shared/table/protocol.ts';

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

// SRD 5.1 pp. 76, 90, 95, 261–357 and 366–403. Run offline on every
// checkout. tools/srd/generate.py --check independently checks the pinned PDF.
it('matches the actual playable values to all 317 printed blocks and 514 attacks', () => {
  let rolls = 0;
  expect(defaultReach).toBe(5);
  for (const entry of monsters) {
    const { summary, mob, text } = monsterDetails(entry.id)!;
    const printed = text.split('Variant:')[0]!;
    const at = entry.id + ', SRD 5.1 p. ' + entry.page;
    expect(summary.page, at).toBe(entry.page);
    expect(printed, at).toMatch(new RegExp('\\nArmor Class ' + mob.ac + '\\b'));
    expect(printed, at).toMatch(new RegExp('\\nHit Points ' + mob.hp + '\\b'));
    expect(printed, at).toContain('Speed ' + mob.speed + ' ft.');
    const traits = mob.creature!;
    for (const [kind, value] of Object.entries(traits.speeds)) {
      expect(printed, at).toContain(kind + ' ' + value + ' ft.');
    }
    if (traits.darkvision) expect(printed, at).toContain('darkvision ' + traits.darkvision + ' ft.');
    const stats = printed.split('STR DEX CON INT WIS CHA ')[1]!.split('\n')[0]!;
    const numbers = [...stats.matchAll(/(\d+) \(([+-]\d+)\)/g)];
    expect(numbers.map(m => Number(m[1])), at).toEqual(entry.stats);
    for (const [, score, modifier] of numbers) {
      expect(Math.floor((Number(score) - 10) / 2), at).toBe(Number(modifier));
    }
    expect(traits.initiative, at).toBe(Number(numbers[1]![2]));
    const lines = printed.split('\n').filter(line => line.includes('Attack:'));
    expect(traits.attacks, at).toHaveLength(lines.length);
    rolls += lines.length;
    const reaches: number[] = [];
    for (const [index, attack] of traits.attacks.entries()) {
      const line = lines[index]!;
      expect(Number(/([+-]\d+) to hit/.exec(line)?.[1]), at).toBe(attack.hit);
      const reach = /reach (\d+) ft\./.exec(line);
      if (reach) reaches.push(Number(reach[1]));
      expect(attack.reach, at).toBe(reach ? Number(reach[1]) : undefined);
      if (attack.damage) expect(line.split('Hit:')[1]!.replaceAll(' ', '').replaceAll('–', '-'), at).toContain(attack.damage);
    }
    expect(mob.reach, at).toBe(reaches.length ? Math.max(...reaches) : defaultReach);
  }
  expect(rolls).toBe(514);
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
