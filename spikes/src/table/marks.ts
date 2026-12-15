import { z } from 'zod';
import { revealedCells, visibleCell } from './fog.ts';
import type { Cell, Grid } from './protocol.ts';

export const markKinds = ['trap', 'cache', 'door', 'exit', 'note'] as const;
export const markLabelLimit = 32;
export const markNoteLimit = 400;
const position = z.strictObject({ x: z.int().nonnegative(), y: z.int().nonnegative() });
const mapMark = position.extend({
  kind: z.enum(markKinds),
  label: z.string().trim().max(markLabelLimit).regex(/^[^\r\n]*$/),
  note: z.string().trim().max(markNoteLimit),
  revealed: z.boolean(),
}).refine(mark => !mark.revealed || !!mark.label);

// A scene revision protects cell identities across moves and replacements.
export const markChange = z.strictObject({
  from: position.nullable(),
  mark: mapMark.nullable(),
}).refine(change => !!change.from || !!change.mark);
export type MarkChange = z.infer<typeof markChange>;
export type MapMark = z.infer<typeof mapMark>;
export type PublicMark = Pick<MapMark, 'x' | 'y' | 'label'>;
type Bounds = Pick<Grid, 'cols' | 'rows'>;

export function applyMark(marks: MapMark[] = [], { from, mark }: MarkChange, grid: Bounds): MapMark[] | undefined {
  const index = (at: Cell) => marks.findIndex(m => m.x === at.x && m.y === at.y);
  const source = from ? index(from) : -1;
  if (from && (source < 0 || !visibleCell(undefined, grid, from))) return;
  if (!mark) return from ? marks.toSpliced(source, 1) : undefined;
  if (!visibleCell(undefined, grid, mark)) return;
  const target = index(mark);
  if (target >= 0 && target !== source) return;
  return from ? marks.with(source, mark) : [...marks, mark];
}

// Never disclose the kind (a "door" could be a trap), note, or even a
// marker count when every mark is private or under fog.
export function publicMarks(marks: MapMark[] | undefined, grid: Bounds, fog?: string): PublicMark[] | undefined {
  if (!marks?.length) return;
  const open = revealedCells(fog, grid);
  const shown: PublicMark[] = [];
  for (const mark of marks) {
    const { x, y, label } = mark;
    if (mark.revealed === true && visibleCell(undefined, grid, mark) && (!open || open.has(y * grid.cols + x))) {
      shown.push({ x, y, label });
    }
  }
  return shown.length ? shown : undefined;
}
