import { expect, test } from "vitest";
import { impliedFace, rollBounds } from "./rollBounds";
const d = (n: number, s: number) => Array.from({ length: n }, () => ({ d: s }));
test("урон: 1к6+3 от 4 до 9, крит вдвое больше костей", () => { expect(rollBounds(d(1, 6), 3)).toEqual([4, 9]); expect(rollBounds(d(2, 6), 3)).toEqual([5, 15]); expect(rollBounds(d(8, 6), 0)).toEqual([8, 48]); });
test("атака: из двух к20 одна, «Благословение» и «Порча»", () => { expect(rollBounds(d(1, 20), 6, true)).toEqual([7, 26]); expect(rollBounds(d(2, 20), 6, true)).toEqual([7, 26]); expect(rollBounds([...d(2, 20), { d: 4 }], 6, true)).toEqual([8, 30]); expect(rollBounds([{ d: 20 }, { d: 4, negative: true }], 0, true)).toEqual([-3, 19]); });
test("отмеченная грань сужает итог", () => { expect(rollBounds(d(1, 20), 6, true, 20)).toEqual([26, 26]); expect(rollBounds([{ d: 20 }, { d: 4 }], 6, true, 1)).toEqual([8, 11]); });
test("грань видна из итога", () => { expect(impliedFace(d(1, 20), 6, 26)).toBe(20); expect(impliedFace([{ d: 20 }, { d: 4 }], 6, 26)).toBeUndefined(); });
