import { samePlane } from '@garizs/dnd-core/data/borderStep';
import { grownSize } from '@garizs/dnd-core/influence';
import { sharesSpace } from '@garizs/dnd-core/data/sharedSpace';
import * as geometry from '@garizs/dnd-core/geometry/grid';
import { hostileSides } from '@garizs/dnd-core/geometry/path';
import { z } from 'zod';
import type { Cell, Grid, Token } from './protocol.ts';

export { tinyCapacity } from '@garizs/dnd-core/geometry/grid';
// Cosmetic only. Same primary class as the portrait in the personal sheet.
export const classEmblem = z.enum(['barbarian', 'bard', 'cleric', 'druid', 'fighter', 'monk', 'paladin',
  'ranger', 'rogue', 'sorcerer', 'warlock', 'wizard', 'artificer']);
export type ClassEmblem = z.infer<typeof classEmblem>;
export const figure = z.strictObject({
  emblem: classEmblem.optional(),
  size: z.enum(geometry.sizes),
  side: z.enum(['party', 'enemy', 'neutral']),
  facing: z.int().min(0).max(359),
  // The upper limit for gargantuan figures is a table convention, §6.
  space: z.int().min(4).max(8).optional(),
}).refine(f => f.space === undefined || f.size === 'gargantuan');
export type Figure = z.infer<typeof figure>;
export type Side = Figure['side'];
export type Size = Figure['size'];
export const sideNames = { party: 'Союзники', enemy: 'Противники', neutral: 'Нейтральные' } as const;
type Piece = Pick<Token, 'figure' | 'effects'>;
type Bounds = Pick<Grid, 'cols' | 'rows'>;
/** TCE RU, с. 45. «Мощь великана» делает героя Большим, пока держится: место на карте растёт вместе с ним. */
export function sizeOf({ figure, effects }: Piece): Size {
  const own = figure?.size ?? 'medium';
  return effects ? grownSize(own, effects) : own;
}
/** The figure as everybody sees it: the size is no secret, though the effect behind it is not told to all. */
export const shownFigure = (t: Pick<Token, 'kind' | 'figure' | 'effects'>): Figure | undefined => {
  const size = sizeOf(t);
  return size === (t.figure?.size ?? 'medium') ? t.figure : { ...t.figure ?? { side: sideOf(t), facing: 0 }, size };
};
export const sizeRank = (t: Piece) => geometry.sizeRank(sizeOf(t));
export const sideOf = (t: Pick<Token, 'kind' | 'figure'>): Side =>
  t.figure?.side ?? (t.kind === 'hero' ? 'party' : 'enemy');
export const figureOf = (t: Token): Figure => t.figure ?? { size: 'medium', side: sideOf(t), facing: 0 };
export const hostile = (a: Token, b: Token) => hostileSides(sideOf(a), sideOf(b));
export const span = (t: Piece) => geometry.spanOf(sizeOf(t), t.figure?.space);
/** The square a figure takes up, in the terms of the common rules. */
export const spaceOf = (t: Piece & Cell, at: Cell = t): geometry.Space => ({ x: at.x, y: at.y, width: span(t) });
export const footprint = (t: Token, at?: Cell): Cell[] => geometry.cellsOf(spaceOf(t, at));
export const contains = (t: Token, p: Cell) => geometry.contains(spaceOf(t), p);
export const fits = (t: Token, grid: Bounds, at?: Cell) => geometry.fits(spaceOf(t, at), grid);
export function fullyVisible(t: Token, grid: Bounds, open?: ReadonlySet<number>) {
  if (!fits(t, grid)) return false;
  if (!open) return true;
  const n = span(t);
  for (let y = t.y; y < t.y + n; y++) {
    for (let x = t.x; x < t.x + n; x++) if (!open.has(y * grid.cols + x)) return false;
  }
  return true;
}
export const overlaps = (t: Token, other: Token, at?: Cell) => geometry.overlaps(spaceOf(t, at), spaceOf(other));
export const swarm = (t: Token) => !!t.stats?.creature?.shares || sharesSpace(t.stats?.creature?.srd);
/** One of the two is a body and they lie in one place. That happens to whoever has died there, and nobody else gets onto a body:
 * docs/rework/around-combat.md, «Тела». */
export const onBody = (t: Token, other: Token) => (!!t.defeated || !!other.defeated) && !t.away && !other.away && other.id !== t.id && overlaps(t, other);
// A hero who is not on the map yet takes no cell and needs none. A swarm and anybody else stand in one while both are alive.
export function canPlace(tokens: readonly Token[], t: Token, at: Cell = t) {
  if (t.away) return true;
  let others = 0;
  for (const other of tokens) {
    if (other.away || other.id === t.id || !!t.hidden !== !!other.hidden || !overlaps(t, other, at) || !samePlane(t, other)) continue;
    if (t.defeated || other.defeated) return false;
    if (swarm(t) || swarm(other)) continue;
    if (sizeOf(t) !== 'tiny' || sizeOf(other) !== 'tiny' || ++others >= geometry.tinyCapacity) return false;
  }
  return true;
}

