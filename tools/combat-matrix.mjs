// Optional input is the JSON report from the personal Sheet checkout.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { activeWeapons } from '../packages/server/src/combat-creatures.ts';
import { monsterDetails } from '../packages/server/src/srd/catalog.ts';
import { monsters } from '../packages/server/src/srd/monsters.ts';
const bestiary = monsters.flatMap(m => {
  const { creature } = monsterDetails(m.id).mob;
  const linked = activeWeapons({ kind: 'mob', stats: { creature } });
  return creature.attacks.map(({ name }, index) => ({ id: m.id + '#' + index, name, page: m.page,
    effect: linked?.[index] ? linked[index].rider ? 'атака и уточнение' : 'атака' : 'вручную' }));
});

assert.equal(new Set(bestiary.map(row => row.id)).size, bestiary.length);
const report = process.argv[3] ? JSON.parse(await readFile(process.argv[3], 'utf8')) : { summary: {} };
report.bestiary = bestiary;
report.summary.bestiary = { total: bestiary.length, ...Object.fromEntries(Object.entries(
  Object.groupBy(bestiary, row => row.effect)).map(([key, rows]) => [key, rows.length])) };
console.log(JSON.stringify(report.summary, null, 2));
if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify(report, null, 2) + '\n');
