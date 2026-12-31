import { expect, it } from 'vitest';
import { russian, type UiLabels } from '@garizs/dnd-ui/labels';
import { uiLabels } from './ui-labels.ts';

type Call = (...args: never[]) => string;
type Phrases = { [K in keyof UiLabels as UiLabels[K] extends Call ? K : never]: UiLabels[K] extends Call ? Parameters<UiLabels[K]> : never };

// Arguments of every phrase, and its text where the words around the fields matter.
const examples: { [K in keyof Phrases]: [args: Phrases[K], text?: string][] } = {
  descriptionOf: [[['Кинжал'], 'Описание. Кинжал']],
  breakdownOf: [[['Кинжал']]],
  chooseMore: [[[2], 'Выбрать ещё 2']],
  die: [[[2]]],
  dice: [[[1, 6], 'к6'], [[3, 6], '3к6']],
  rolling: [[[2]]],
  face: [[[20, '14'], 'к20: 14']],
  foretold: [[[2]]],
  dieAt: [[[1, 6, 4], 'Кость 1 · к6 · грань 4']],
  resultIs: [[[14], 'Итог 14'], [[14, 'Огонь'], 'Итог 14 · Огонь']],
  pairRolled: [[[14, 3, 3], 'Выпало 14 и 3, отброшено 3']],
  hitBy: [[['Кинжал']]],
  damage: [[['fire'], 'огонь']],
  damageOf: [[['Кинжал']]],
  slot: [[[{ source: 'pact', level: 2 }], 'Договор II']],
  slotBank: [[['II', true, 1, 3], 'Ячейки II 1/3'], [['Договор II', false, 1, 2], 'Договор II 1/2']],
  slotCell: [[['Кинжал', 2]]],
  hitsOf: [[[21, 24, 0], '21 из 24 хитов'], [[21, 24, 5], '21 из 24 хитов, временных 5']],
  hitsAbout: [[[40], 'Хиты: около 40%']],
  feetLeft: [[[30], 'Осталось 30 футов движения']],
  usesLeft: [[[1, 2], 'осталось 1 из 2']],
  blockedBy: [[['Рывок', 'действие потрачено'], 'Рывок, действие потрачено']],
  applyNamed: [[['Огненный шар'], 'Применить. Огненный шар']],
  breaksConcentration: [[['Паутина'], 'Прервёт: Паутина']],
  chosenOf: [[[2, 3], '2 из 3'], [[2], '2']],
  coverIs: [[[2], 'Укрытие +2']],
  cellsOf: [[['Лава', 3], 'Лава × 3']],
  ownDice: [[['Кинжал'], 'Свои кубики. Кинжал']],
  faceOn: [[[6], 'Что выпало на к6']],
  dieEmpty: [[[6], 'к6, не введено']],
  rerollDie: [[[20], 'Ещё раз к20']],
  naturalWas: [[[20], 'к20: 20']],
  rangeOnDice: [[['2к6', 2, 12], 'От 2 до 12']],
  rangeOwn: [[[7, 26], 'От 7 до 26']],
  doneWith: [[[14], 'Готово, 14']],
  studyOf: [[['Ветеран'], 'Осмотр. Ветеран']],
  deathCount: [[[1, 2], 'Успехи 1, провалы 2']],
  effectsNamed: [[['Благословение'], 'Эффекты на мне: Благословение']],
  fromWhom: [[['Норин'], 'Норин']],
  prepareSet: [[['Против босса'], 'Подготовить набор. Против босса']],
  openSet: [[['Против босса'], 'Открыть набор. Против босса']],
  editSet: [[['Против босса'], 'Изменить набор. Против босса']],
  overLimit: [[[2], 'Лишних: 2']],
  lostSpells: [[[1], 'Недоступно: 1']],
  prepared: [[['Кинжал']]],
  pick: [[['Кинжал']]],
  unpick: [[['Кинжал']]],
  alreadyPaid: [[['Кинжал']]],
  magicOf: [[['Кинжал']]],
};

it('has the same keys as the package', () => {
  expect(Object.keys(uiLabels).sort()).toEqual(Object.keys(russian).sort());
});

it.each(Object.keys(russian) as (keyof UiLabels)[])('says the same as the package: %s', key => {
  const own = uiLabels[key], original = russian[key];
  if (typeof original !== 'function') return expect(own).toEqual(original);
  const cases: [args: unknown[], text?: string][] | undefined = examples[key as keyof Phrases];
  if (!cases) throw Error('Добавьте пример для ' + key);
  for (const [args, text] of cases) {
    const said = (own as Call)(...args as never[]);
    expect(said).toBe((original as Call)(...args as never[]));
    if (text !== undefined) expect(said).toBe(text);
  }
});
