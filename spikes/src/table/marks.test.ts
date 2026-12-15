import { expect, it } from 'vitest';
import { applyMark, markChange, markKinds, publicMarks, type MapMark } from './marks.ts';

const grid = { cols: 3, rows: 2 };
const a = { x: 0, y: 0 }, b = { x: 1, y: 1 };
const trap: MapMark = { ...a, kind: 'trap', label: 'Арка', note: 'Ключ у стражи', revealed: false };
const door: MapMark = { ...b, kind: 'door', label: 'Балкон', note: 'За дверью дракон', revealed: true };

it('accepts all private kinds without a public name, requiring a name only for disclosure', () => {
  for (const kind of markKinds) {
    const mark = { ...trap, kind, label: '', note: '  Тайна  ' };
    expect(markChange.parse({ from: null, mark }).mark).toEqual({ ...mark, note: 'Тайна' });
  }
  for (const invalid of [
    { ...door, label: '   ' }, { ...door, label: 'Два\nряда' }, { ...door, label: 'я'.repeat(33) },
    { ...trap, x: -1 }, { ...trap, y: 0.5 }, { ...trap, revealed: 'false' }, { ...trap, kind: 'other' },
    { ...trap, note: 'я'.repeat(401) }, { ...trap, unexpected: true },
  ]) expect(markChange.safeParse({ from: a, mark: invalid }).success).toBe(false);
  expect(markChange.safeParse({ from: null, mark: null }).success).toBe(false);
  expect(markChange.safeParse({ from: trap, mark: null }).success).toBe(false);
});

it('creates, reveals, moves, hides and removes without mutating prior scenes', () => {
  const created = applyMark(undefined, { from: null, mark: trap }, grid);
  const revealed = applyMark(created, { from: a, mark: { ...trap, revealed: true } }, grid);
  const moved = applyMark(revealed, { from: a, mark: { ...trap, ...b, revealed: true } }, grid);
  const hidden = applyMark(moved, { from: b, mark: { ...trap, ...b } }, grid);
  expect(applyMark(hidden, { from: b, mark: null }, grid)).toEqual([]);
  expect(created).toEqual([trap]);
  expect(publicMarks(created, grid)).toBeUndefined();
  expect(publicMarks(revealed, grid)).toEqual([{ ...a, label: 'Арка' }]);
  expect(publicMarks(moved, grid)).toEqual([{ ...b, label: 'Арка' }]);
  expect(publicMarks(hidden, grid)).toBeUndefined();
});

it('rejects missing sources, occupied destinations and coordinates beyond the current map', () => {
  const marks = [trap, door];
  const missing = { x: 2, y: 1 };
  expect(applyMark(marks, { from: null, mark: trap }, grid)).toBeUndefined();
  expect(applyMark(marks, { from: a, mark: { ...trap, ...b } }, grid)).toBeUndefined();
  expect(applyMark(marks, { from: missing, mark: null }, grid)).toBeUndefined();
  expect(applyMark(marks, { from: missing, mark: { ...trap, ...missing } }, grid)).toBeUndefined();
  for (const at of [{ x: 3, y: 0 }, { x: 0, y: 2 }]) {
    expect(applyMark(marks, { from: null, mark: { ...trap, ...at } }, grid)).toBeUndefined();
    expect(applyMark(marks, { from: b, mark: { ...door, ...at } }, grid)).toBeUndefined();
  }
  expect(marks).toEqual([trap, door]);
});

it('projects only explicit public labels in revealed cells, including the second row of a packed mask', () => {
  const marks = [trap, door, { ...door, x: 3, y: 0 }, { ...door, x: 2, revealed: false }];
  const shown = [{ ...b, label: 'Балкон' }];
  expect(publicMarks(undefined, grid)).toBeUndefined();
  expect(publicMarks(marks, grid)).toEqual(shown);
  expect(publicMarks(marks, grid, '08')).toEqual(shown);
  for (const mask of ['00', 'f4', 'ff', 'invalid', '']) expect(publicMarks(marks, grid, mask)).toBeUndefined();
});
