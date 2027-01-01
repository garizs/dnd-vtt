import { expect, it } from 'vitest';
import { tableRussian } from '@garizs/dnd-ui/table/labels';
import { tableLabels } from './ui-table-labels.ts';

type Words = { [key: string]: unknown };
type Call = (...args: unknown[]) => string;

/** Every word and phrase by its path: "queue.mark.hit". */
function leaves(words: Words, path = ''): [path: string, value: unknown][] {
  return Object.entries(words).flatMap(([key, value]) => value && typeof value === 'object' ? leaves(value as Words, path + key + '.') : [[path + key, value]]);
}
const own = new Map(leaves(tableLabels as unknown as Words)), original = leaves(tableRussian as unknown as Words);

const name = [['Волк']], numbers = [[1], [3], [12]], onOff = [[true], [false]], counts = [[0], [1], [2], [5], [11], [14], [21], [104], [111]];
// Arguments of every phrase: each branch of it has a line of its own.
const examples: Record<string, unknown[][]> = {
  'base.hitsExact': [['Хиты', 7, 12, 0], ['Хиты', 7, 12, 5]], 'base.hitsShare': [['Хиты', true], ['Хиты', false]], 'base.deathMarks': [[1, 2]],
  'base.stock': [['Удары', 1, 2]], 'base.legendary': numbers, 'base.recharge': [['5–6', true], ['5–6', false]],
  'base.less': name, 'base.more': name, 'base.enter': [['Хиты', '12']],

  'queue.round': numbers, 'queue.hits': [[7, 12, 0], [7, 12, 5]], 'queue.armor': numbers, 'queue.concentration': name, 'queue.initiative': [[17], [-2], [null]],
  'queue.enter': [['Волк', 17], ['Волк', null]], 'queue.place': [['Волк', 2, 7]], 'queue.more': numbers, 'queue.fresh': numbers, 'queue.undoOf': name,
  'queue.kept': name, 'queue.pending': name, 'queue.total': [[18, 14], [18, null]], 'queue.need': numbers, 'queue.blocked': name,
  'queue.damage': [[9, 'огонь'], [9, '']], 'queue.heal': numbers, 'queue.temp': numbers, 'queue.absorbed': numbers, 'queue.fix': name,

  'turn.panel': name, 'turn.spend': name, 'turn.giveBack': [['Реакция', true], ['Действие', false]], 'turn.move': [[10, 30], [10, 30, 'полёт']],
  'turn.legendaryOf': name, 'turn.settings': name, 'turn.about': name, 'turn.secretWord': [[true], [false]], 'turn.wave': [['Засада'], ['Засада', 3]], 'turn.waveSelf': numbers, 'turn.round': numbers, 'turn.rest': numbers,

  'edit.flag.visible': onOff, 'edit.flag.health': onOff, 'edit.flag.reaction': onOff, 'edit.flag.auto': onOff, 'edit.flag.inspired': onOff, 'edit.flag.defeated': onOff,
  'edit.fall': [[0], [10], [200]], 'edit.save': name, 'edit.level': [['Истощение', 2]], 'edit.place': name, 'edit.placing': name, 'edit.initiative': numbers, 'edit.rollFor': name, 'edit.writeFor': name,
  'edit.waiting': numbers, 'edit.waited': [[0], [59], [60], [3599], [3600], [9000]], 'edit.about': name, 'edit.causedBy': name,

  'prep.difficulty': [['Тяжёлая', ''], ['Тяжёлая', '900 опыта']], 'prep.foesMore': numbers, 'prep.open': [['Мельница', ''], ['Мельница', 'Идёт бой']],
  'prep.waveCount': counts, 'prep.undo': [[], ['стена']], 'prep.widthOf': counts, 'prep.wallCount': counts,
  'prep.segment': [['Стена', 'В3'], ['Дверь', 'В3', true], ['Дверь', 'В3', false]], 'prep.finish': numbers, 'prep.finishNeeds': numbers, 'prep.feet': [[10], [0], [-10]],
  'prep.decimal': [[1.5], [-0.255], [3]], 'prep.percent': [[0.355], [1]], 'prep.wave': numbers, 'prep.waveTab': [['Засада', 3]], 'prep.moreMobs': numbers,
  'prep.place': [['Волк', '1/4', true], ['Волк', '1/4', false]], 'prep.lookAt': name, 'prep.placedOf': [['Волк', 3]], 'prep.waveOf': name,

  'mob.tile': [['Волк', '1/4', 13, 11]], 'mob.from': name, 'mob.about': [['Удалить', 'Волк']], 'mob.notAbove': [['1/4']], 'mob.openPlace': name,
  'mob.reveal': [['КД', true], ['КД', false]], 'mob.revealConditions': onOff, 'mob.wordsHint': [[''], ['Дрожит']], 'mob.card': name, 'mob.feet': numbers, 'mob.score': [['Сила', '16', '+3'], ['Сила', undefined, '+3']], 'mob.byBook': numbers,
  'mob.saves': [['Сила', true], ['Сила', false]], 'mob.remove': name, 'mob.byRule': [['13']], 'mob.fullTray': [[24]], 'mob.strikes': [['Укус', 2]], 'mob.circle': numbers, 'mob.act': name,
  'mob.damagePart': numbers, 'mob.fullDamage': numbers, 'mob.die': [['к6']], 'mob.sum': [[6], [6, 'колющий']], 'mob.challengeOf': [['2', '1', '3']],

  'tv.more': numbers, 'tv.total': numbers, 'tv.targets': numbers, 'tv.damage': [[9, 'огонь'], [9, '']], 'tv.heal': numbers, 'tv.temp': numbers, 'tv.initiative': numbers,
};

it('has the same keys as the package, all the way down', () => {
  expect([...own.keys()].sort()).toEqual(original.map(([path]) => path).sort());
});

it('has no example for a phrase that is gone', () => {
  const phrases = new Set(original.filter(([, value]) => typeof value === 'function').map(([path]) => path));
  expect(Object.keys(examples).filter(path => !phrases.has(path))).toEqual([]);
});

it.each(original)('says the same as the package: %s', (path, value) => {
  const said = own.get(path);
  if (typeof value !== 'function') return expect(said).toBe(value);
  if (!examples[path]) throw Error('Добавьте пример для ' + path);
  for (const args of examples[path]) expect((said as Call)(...args)).toBe((value as Call)(...args));
});
