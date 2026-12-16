import { expect, it } from 'vitest';
import { sheetRange } from './spellRange.ts';

// PHB 2014 pp. 202, 257. Never turn a self-centred area's size into a range.
it.each([
  ['120 футов', 120], ['30\u00a0фт.', 30], ['1 миля', 5280], ['500 миль', 2640000],
  ['На себя (конус 60 футов)', 'self'], ['На себя', 'self'], ['Касание', 'touch'],
  ['В пределах видимости', 'sight'], ['Неограниченная', 'unlimited'], ['Особая', 'special'],
  ['10 или 30 футов', 'special'], ['0 футов', 'special'], ['-5 футов', 'special'],
] as const)('reads localized range %s as %s', (input, hint) => {
  expect(sheetRange(input)).toBe(hint);
});
