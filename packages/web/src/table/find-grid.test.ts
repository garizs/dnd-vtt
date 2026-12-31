import { expect, it } from 'vitest';
import { scaleGrid } from '@vtt/shared/table/calibration.ts';
import { defaultGrid } from '@vtt/shared/table/protocol.ts';
import { alignmentError } from './find-grid.ts';

const saved = { ...defaultGrid, cols: 80, rows: 60, offsetX: 7, offsetY: 11, cellPx: 14, printedFeet: 10 };

it('says why a grid cannot be saved: the field is too big, the cell too small, the step is not a number', () => {
  // The offset leaves fewer than 201 complete columns of 2814 pixels.
  const lay = (width: number) => scaleGrid({ width, height: 862 }, { ...saved, cellPx: 28 }, 10);
  expect(lay(2814)).toMatchObject({ cols: 200, rows: 60, cellPx: 14 });
  const over = lay(2821);
  expect(alignmentError(over, 10)).toContain('Поле 201 × 60 превышает предел 200 × 200');
  expect(alignmentError(over, 0)).toBe('Введите длину стороны больше нуля.');
  expect(alignmentError({ ...over, cellPx: .5 }, 10)).toContain('меньше пикселя');
});
