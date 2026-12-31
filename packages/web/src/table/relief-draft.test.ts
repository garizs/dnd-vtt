import { expect, it } from 'vitest';
import { excludedCell, reliefFits, reliefSchema, visibleRelief, type Relief } from '@vtt/shared/table/relief.ts';
import { paintFog } from '@vtt/shared/table/fog.ts';
import { defaultGrid as grid } from '@vtt/shared/table/protocol.ts';
import { assignEdges, atHeight, obstacle, paintHeight, stamp, strokeEdges, zoneAt } from './relief-draft.ts';
import { detectFrame, excludeCells, resizeBox } from './relief-bounds.ts';

const p = (x: number, y: number) => ({ x, y });
const empty: Relief = { edges: {}, heights: {} };
const rectangle = stamp(grid, { kind: 'rect', radius: 0, points: [p(3, 2), p(6, 5)] });
const ledge = strokeEdges(p(3, 2), p(3, 6), grid);
const plateau = paintHeight(empty, rectangle, 10).value;

it('keeps a quick stroke through height changes, without mutating prior states', () => {
  expect(ledge).toEqual(['2,2,E', '2,3,E', '2,4,E', '2,5,E']);
  const quick = assignEdges(empty, ledge, 'ledge').value;
  const raised = paintHeight(quick, rectangle, 10).value;
  const stairs = assignEdges(raised, ['2,3,E'], 'stairs').value;
  const erased = paintHeight(stairs, rectangle, 0).value;
  expect(erased.edges['2,3,E']).toBe('stairs');
  expect(quick.edges['2,3,E']).toBe('ledge');
  expect(quick.heights).toEqual({});
  expect(raised.heights['3,2']).toBe(10);
  expect(paintHeight(raised, rectangle, 10).value).toBe(raised);
  const cleared = assignEdges(erased, ledge, 'clear').value;
  expect(cleared.edges).toEqual({});
  expect(cleared.quick).toBeUndefined();
  expect(reliefSchema.safeParse(cleared).success).toBe(true);
});

it('selects the perimeter, warns before removing a seam, clips outside the board', () => {
  const { keys } = zoneAt(plateau, p(4, 2), grid);
  expect(keys).toHaveLength(16);
  const cliff = assignEdges(plateau, keys, 'cliff').value;
  const changed = paintHeight(cliff, [p(3, 2)], 0);
  expect(changed.removed?.sort()).toEqual(['2,2,E', '3,1,S']);
  expect(atHeight(changed.value, p(4, 2))).toBe(10);
  expect(strokeEdges(p(0, 0), p(0, grid.rows), grid)).toEqual([]);
  const pos = strokeEdges(p(0, 0), p(grid.cols, grid.rows), grid);
  const neg = strokeEdges(p(grid.cols, grid.rows), p(0, 0), grid);
  expect(pos).toEqual(neg);
  expect(reliefFits(assignEdges(empty, pos, 'ledge').value, grid)).toBe(true);
});

it('uses closed contours and stamps a continuous path across sparse input', () => {
  const poly = stamp(grid, { kind: 'polygon', radius: 0, points: [p(3, 2), p(7, 2), p(7, 6), p(3, 6)] });
  expect(poly).toEqual(rectangle);
  expect(stamp(grid, { kind: 'brush', radius: 1, points: [p(0, 0), p(4, 0)] })).toHaveLength(11);
  const enclosed = zoneAt(plateau, p(4, 3), grid, {});
  expect(enclosed.exposed).toBe(false);
  expect(enclosed.cells).toHaveLength(16);
  expect(atHeight(paintHeight(plateau, enclosed.cells, -15).value, p(6, 5))).toBe(-15);
  expect(zoneAt(plateau, p(2, 3), grid, {}).exposed).toBe(true);
  const rim = assignEdges(empty, zoneAt(plateau, p(4, 3), grid).keys, 'ledge').value;
  expect(zoneAt(rim, p(4, 3), grid, {}).cells).toHaveLength(16);
});

it('explains a visible obstruction and suppresses its hint under fog', () => {
  const cliff = assignEdges(plateau, ledge, 'cliff').value;
  const hit = obstacle(cliff, p(2, 4), p(3, 4), 1, grid);
  expect(hit).toEqual({ key: '2,4,E', kind: 'cliff', difference: 10 });
  const fog = paintFog(undefined, grid, { kind: 'brush', radius: 0, points: [p(3, 4)] }, false);
  expect(obstacle(visibleRelief(cliff, grid, fog)!, p(2, 4), p(3, 4), 1, grid, fog)).toBeUndefined();
  const passage = assignEdges(cliff, ['2,4,E'], 'forward').value;
  expect(obstacle(passage, p(2, 4), p(3, 4), 1, grid)).toBeUndefined();
  expect(obstacle(passage, p(3, 4), p(2, 4), 1, grid)?.kind).toBe('forward');
});

it('detects flat margins, lets a GM adjust edges, remove a legend and restore it', () => {
  const cols = 20, rows = 14;
  const image = new Uint8ClampedArray(cols * rows * 4 * 4 * 4);
  expect(detectFrame(image, cols, rows)).toBeUndefined();
  for (let y = 2; y < rows - 1; y++) for (let x = 3; x < cols - 2; x++) {
    image[(y * 4 * cols * 4 + x * 4) * 4] = 255;
  }
  const box = detectFrame(image, cols, rows);
  expect(box).toEqual({ x: 3, y: 2, width: 15, height: 11 });
  expect(resizeBox(p(3, 4), p(5, 4), box)).toEqual({ x: 5, y: 2, width: 13, height: 11 });
  expect(resizeBox(p(17, 4), p(16, 4), box)).toEqual({ x: 3, y: 2, width: 14, height: 11 });
  expect(resizeBox(p(8, 2), p(8, 0), box)).toEqual({ x: 3, y: 0, width: 15, height: 13 });
  expect(resizeBox(p(8, 12), p(8, 9), box)).toEqual({ x: 3, y: 2, width: 15, height: 8 });
  const layer = excludeCells({ ...plateau, bounds: box }, rectangle, false);
  expect(excludedCell(layer, p(6, 4))).toBe(true);
  expect(excludedCell(layer, p(1, 5))).toBe(true);
  const restored = excludeCells(layer, rectangle, true);
  expect(excludedCell(restored, p(6, 4))).toBe(false);
  expect(atHeight(restored, p(6, 4))).toBe(10);
  expect(restored.bounds).toEqual(box);
});
