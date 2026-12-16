import { expect, it } from 'vitest';
import { spellRange } from '@vtt/shared/table/casting.ts';
import { sheetRange } from './spellRange.ts';

// PHB 2014 pp. 202, 257. Never turn a self-centred area's size into a range.
// One mile = 5,280 feet (NBS Letter Circular 1002, Linear Measure, PDF p. 2).
it.each([
  ['120 футов', 120], ['30\u00a0фт.', 30], ['1 миля', 5280], ['500 миль', 2640000],
  ['2 мили', 10560], ['5 миль', 26400],
  ['На себя (конус 60 футов)', 'self'], ['На себя', 'self'], ['Касание', 'touch'],
  ['В пределах видимости', 'sight'], ['Неограниченная', 'unlimited'], ['Особая', 'special'],
  ['10 или 30 футов', 'special'], ['0 футов', 'special'], ['-5 футов', 'special'],
] as const)('reads localized range %s as %s', (input, hint) => {
  expect(sheetRange(input)).toBe(hint);
});

it('keeps the localized range within the wire limit (table policy)', () => {
  expect(spellRange.parse(sheetRange('10000000 футов'))).toBe(10_000_000);
  expect(sheetRange('10000001 футов')).toBe('special');
  for (const invalid of [0, -1, 1.5, 10_000_001]) expect(spellRange.safeParse(invalid).success).toBe(false);
});
