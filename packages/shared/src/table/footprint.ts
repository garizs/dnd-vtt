import { z } from 'zod';
import type { Cell, Grid, Token } from './protocol.ts';

// PHB 2014 pp. 191–192. Four tiny figures sharing a cell and the
// upper editor limit for gargantuan figures are table conventions, §6.
const sizes = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'] as const;
export const tinyCapacity = 4;
// Cosmetic only. Same primary class as the portrait in the personal sheet.
export const classEmblem = z.enum(['barbarian', 'bard', 'cleric', 'druid', 'fighter', 'monk', 'paladin',
  'ranger', 'rogue', 'sorcerer', 'warlock', 'wizard', 'artificer']);
export type ClassEmblem = z.infer<typeof classEmblem>;
export const figure = z.strictObject({
  emblem: classEmblem.optional(),
  size: z.enum(sizes),
  side: z.enum(['party', 'enemy', 'neutral']),
  facing: z.int().min(0).max(359),
  space: z.int().min(4).max(8).optional(),
}).refine(f => f.space === undefined || f.size === 'gargantuan');
export type Figure = z.infer<typeof figure>;
export type Side = Figure['side'];
export type Size = Figure['size'];
export const sideNames = { party: 'Союзники', enemy: 'Противники', neutral: 'Нейтральные' } as const;
type Piece = Pick<Token, 'figure'>;
type Bounds = Pick<Grid, 'cols' | 'rows'>;
export const sizeOf = (t: Piece): Size => t.figure?.size ?? 'medium';
export const sizeRank = (t: Piece) => sizes.indexOf(sizeOf(t));
export const sideOf = (t: Pick<Token, 'kind' | 'figure'>): Side =>
  t.figure?.side ?? (t.kind === 'hero' ? 'party' : 'enemy');
export const figureOf = (t: Token): Figure => t.figure ?? { size: sizeOf(t), side: sideOf(t), facing: 0 };
export function hostile(a: Token, b: Token) {
  const left = sideOf(a), right = sideOf(b);
  return left !== right && left !== 'neutral' && right !== 'neutral';
}
// PHB 2014 pp. 191–192 / SRD 5.1 p. 92. Convert 5, 10, 15 and ≥20 ft
// to cell widths. Tiny has a single anchor and uses the table capacity above.
export function span(t: Piece) {
  switch (sizeOf(t)) {
    case 'large': return 2;
    case 'huge': return 3;
    case 'gargantuan': return t.figure?.space ?? 4;
    default: return 1;
  }
}
export function footprint(t: Token, at: Cell = t) {
  const n = span(t), cells: Cell[] = [];
  for (let y = at.y; y < at.y + n; y++) {
    for (let x = at.x; x < at.x + n; x++) cells.push({ x, y });
  }
  return cells;
}
export function contains(t: Token, p: Cell) {
  const n = span(t);
  return t.x <= p.x && p.x < t.x + n && t.y <= p.y && p.y < t.y + n;
}
export function fits(t: Token, grid: Bounds, at: Cell = t) {
  const n = span(t);
  return Number.isInteger(at.x) && Number.isInteger(at.y)
    && at.x >= 0 && at.y >= 0 && at.x + n <= grid.cols && at.y + n <= grid.rows;
}
export function fullyVisible(t: Token, grid: Bounds, open?: ReadonlySet<number>) {
  if (!fits(t, grid)) return false;
  if (!open) return true;
  const n = span(t);
  for (let y = t.y; y < t.y + n; y++) {
    for (let x = t.x; x < t.x + n; x++) if (!open.has(y * grid.cols + x)) return false;
  }
  return true;
}
export function overlaps(t: Token, other: Token, at: Cell = t) {
  const n = span(t), m = span(other);
  return at.x < other.x + m && at.x + n > other.x && at.y < other.y + m && at.y + n > other.y;
}
export function canPlace(tokens: readonly Token[], t: Token, at: Cell = t) {
  let others = 0;
  for (const other of tokens) {
    if (other.id === t.id || !!t.hidden !== !!other.hidden || !overlaps(t, other, at)) continue;
    if (sizeOf(t) !== 'tiny' || sizeOf(other) !== 'tiny' || ++others >= tinyCapacity) return false;
  }
  return true;
}
