import type { SpellRange } from '../../shared/src/table/casting.ts';

// Accept the sheet's localized range field only. A radius or the length of
// a cone following "self" belongs to the area, not the casting distance.
export function sheetRange(value: string): SpellRange {
  const label = value.trim().toLowerCase().replace(/\s+/gu, ' ');
  if (/^на себя(?:$| \()/.test(label)) return 'self';
  if (/^касание$/.test(label)) return 'touch';
  if (/^(видимость|область видимости|в пределах видимости)$/.test(label)) return 'sight';
  if (/^(неограниченная|без ограничений)$/.test(label)) return 'unlimited';
  const match = /^(\d+) (фут(?:а|ов)?|фт\.?|мил(?:я|и|ь))$/.exec(label);
  if (!match) return 'special';
  const feet = Number(match[1]) * (/^мил/.test(match[2]!) ? 5280 : 1);
  return feet > 0 && feet <= 10_000_000 ? feet : 'special';
}
