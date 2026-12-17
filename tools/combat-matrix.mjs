// Optional proof for a paired checkout. Node imports the actual markup batches
// and the table's rules. No workstation saves or player profiles are read.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import { activeWeapons } from '../packages/server/src/combat-creatures.ts';
import { monsterDetails } from '../packages/server/src/srd/catalog.ts';
import { monsters } from '../packages/server/src/srd/monsters.ts';
import { combatSpellIds, spellRule } from '../packages/shared/src/table/combat-spells.ts';
import { manualAbilityIds } from '../packages/shared/src/table/manual-abilities.ts';

const sheet = new URL('../../dnd-sheet/src/data/', import.meta.url);
const catalog = async name => JSON.parse(await readFile(new URL('gen/' + name + '.json', sheet), 'utf8'));
const count = rows => Object.fromEntries(Object.entries(Object.groupBy(rows, row => row.effect))
  .map(([effect, group]) => [effect, group.length]));
const economy = cast => cast.startsWith('1 бонусное') ? 'bonus' : cast.startsWith('1 реакция') ? 'reaction'
  : cast.startsWith('1 действие') ? 'action' : 'passive';
let formulas = 0;
function checkSpell(s, rule) {
  // SRD 5.1 pages per ID in docs/checks/combat-resolution.md. Check the
  // sheet fields, including every paid level and each cantrip threshold.
  const eq = (actual, expected) => assert.deepEqual(actual, expected, s.id + ' · ' + actual + ' ≠ ' + expected);
  eq(s.level, rule.level);
  eq(economy(s.cast), rule.economy);
  eq(!!s.conc || !!s.ritual, false);
  eq(s.attack, rule.attack ?? null);
  eq(s.save?.ability, rule.save);
  eq(s.save?.success, rule.save ? rule.half ? 'half' : 'none' : undefined);
  eq(s.aoe?.type, rule.area?.kind);
  eq(s.aoe?.size, rule.area?.size);
  eq(s.range === 'Касание' ? 'touch' : s.range === 'На себя' ? 'self' : parseInt(s.range), rule.range);
  const dmg = s.dmg?.[0];
  eq(s.heal ? 'heal' : dmg.type, rule.type);
  for (let i = 0; i < (rule.level ? 10 - rule.level : 4); i++) {
    const n = rule.dice + i * (rule.dicePerSlot ?? 1);
    const effect = n + 'd' + rule.sides + (s.heal ? ' + MOD' : s.id === 'magic-missile' ? ' + ' + n : '');
    eq(rule.level ? (s.heal ?? dmg.slot)[rule.level + i] : dmg.char[[1, 5, 11, 17][i]], effect);
    formulas++;
  }
}
const spells = (await catalog('spells')).map(s => {
  const rule = spellRule(s.id);
  if (rule) checkSpell(s, rule);
  const effect = rule ? rule.rider ? 'мгновенный и уточнение' : 'мгновенный'
    : s.conc ? 'концентрация и вручную' : 'вручную';
  return { id: s.id, economy: economy(s.cast), level: s.level, effect };
});
assert.deepEqual(spells.filter(s => spellRule(s.id)).map(s => s.id).sort(), [...combatSpellIds].sort());

const weapons = (await catalog('equipment')).filter(item => item.weapon).map(({ id, weapon }) =>
  ({ id, effect: weapon.dice && weapon.type ? 'атака' : 'вручную' }));
assert.deepEqual(weapons.filter(row => row.effect === 'вручную').map(row => row.id), ['net']);
const bestiary = monsters.flatMap(m => {
  const { creature } = monsterDetails(m.id).mob;
  const linked = activeWeapons({ kind: 'mob', stats: { creature } });
  return creature.attacks.map(({ name }, index) => ({ id: m.id + '#' + index, name, page: m.page,
    effect: linked?.[index] ? linked[index].rider ? 'атака и уточнение' : 'атака' : 'вручную' }));
});

// Mirror the card identifiers from resolveAct, including every level variant.
// The complete list is an envelope, not a single hero's available actions.
const index = await readFile(new URL('acts/index.ts', sheet), 'utf8');
const batches = [...index.matchAll(/import \{ (\w+) \} from "\.\/(.+?)";/g)];
assert(batches.length);
const cards = [];
const { actGuidance, requiresManual } = await import(new URL('../rules/manualActs.ts', sheet));
assert.deepEqual([...manualAbilityIds].sort(), Object.keys(actGuidance).filter(requiresManual).sort(),
  'Правила ручного учёта в листе и на столе должны совпадать.');
function classify(key, row) {
  if (row.economy === 'passive') return 'пассивно';
  if (row.on) return 'при попадании';
  if (row.addsAction || row.attacks || ['base:ready', 'base:dash', 'base:disengage', 'rage'].includes(key))
    return 'состояние хода';
  if (['none', 'free'].includes(row.economy) && !row.cost && !row.uses && !row.dice && !row.perTurn)
    return 'подсказка';
  return 'расход и вручную';
}
for (const [, symbol, batch] of batches) {
  const markup = (await import(new URL('acts/' + batch + '.ts', sheet)))[symbol];
  for (const [key, variants] of Object.entries(markup)) {
    for (const [i, card] of [variants].flat().entries()) {
      const id = key + '#' + i;
      const guide = actGuidance[id];
      cards.push({ id, batch, economy: card.economy,
        effect: requiresManual(id) ? 'полностью вручную' : classify(key, card),
        ...(guide && { guide }),
        cost: card.cost?.res ?? (card.uses ? 'uses' : card.cost?.slot ? 'slot' : undefined) });
    }
  }
}
const summary = { formulas };
const byId = new Map(cards.map(card => [card.id, card]));
for (const id of Object.keys(actGuidance)) assert(byId.has(id), 'Не найдена карточка ' + id);
// Optional review data is local to the author. Keep only the checked
// field and source references in the report, never any private book text.
if (process.argv[3]) {
  const [header, ...rows] = (await readFile(process.argv[3], 'utf8')).trim().split(/\r?\n/).map(row => row.split('\t'));
  assert.deepEqual(header.slice(0, 5), ['id', 'field', 'owner', 'authorFile', 'claimedPage']);
  const coverage = new Set();
  for (const [id, field, , source, page] of rows) {
    const card = byId.get(id);
    assert(card?.guide?.hint && source && field && page, 'Нет решения или источника для ' + id);
    (card.review ??= []).push({ field, source, page });
    coverage.add(id);
  }
  const checked = [...coverage].map(id => ({ effect: byId.get(id).guide.mode }));
  summary.review = { fields: rows.length, variants: coverage.size, ...count(checked) };
}
for (const [name, rows] of Object.entries({ spells, weapons, bestiary, cards })) {
  assert.equal(new Set(rows.map(row => row.id)).size, rows.length, name);
  summary[name] = { total: rows.length, ...count(rows) };
}
console.log(JSON.stringify(summary, null, 2));
if (process.argv[2]) await writeFile(process.argv[2], JSON.stringify({ summary, spells, weapons, cards, bestiary }, null, 2) + '\n');
