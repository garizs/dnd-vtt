import { describe, expect, it } from 'vitest';
import { cellSize, cleared, covered, covers, fitted, phoneEdges, placed, type Box, type Eye } from './battle-camera.ts';

const boards = [{ cols: 16, rows: 9 }, { cols: 40, rows: 30 }], phones = [{ width: 844, height: 390 }, { width: 667, height: 375 }];

describe.each(boards)('a map of $cols × $rows', board => describe.each(phones)('on a phone of $width × $height', frame => {
  const edges = phoneEdges.right, full = (eye: Eye) => covers(eye, board, frame);
  it('covers the whole frame when it opens and after the phone is turned', () => {
    expect(full(fitted('cover', board, frame, edges))).toBe(true);
    for (const x of [-9e3, 0, 9e3]) for (const y of [-9e3, 0, 9e3]) for (const scale of [.1, 1, 3]) expect(full(covered({ x, y, scale }, board, frame))).toBe(true);
  });
  it('leaves the edge of the frame only for a figure under a panel, which then stands in sight', () => {
    for (let x = .5; x < board.cols; x++) for (let y = .5; y < board.rows; y++) {
      const eye = placed({ x, y }, 1, board, frame, edges), at = { x: eye.x + x * cellSize * eye.scale, y: eye.y + y * cellSize * eye.scale };
      expect(at.x >= edges.left && at.x <= frame.width - edges.right && at.y >= edges.top && at.y <= frame.height - edges.bottom, `${x}, ${y}`).toBe(true);
    }
    expect(full(placed({ x: board.cols / 2, y: board.rows / 2 }, 1, board, frame, edges))).toBe(true);
  });
}));

describe.each(['right', 'left'] as const)('the plate of an aim, the %s hand', hand => {
  const board = { cols: 14, rows: 9 }, frame = { width: 844, height: 390 }, tall = 99, edges = { ...phoneEdges[hand], bottom: tall };
  const mirror = (box: Box) => hand === 'right' ? box : { ...box, x: frame.width - box.x - box.width };
  /** The plate of «Порча» on a phone, the queue, the portrait, the cross and the button of the answer. */
  const plate = mirror({ x: 30, y: frame.height - tall, width: 596, height: 89 }), queue = { x: 306, y: 4, width: 306, height: 54 };
  const panels = [plate, queue, mirror({ x: 8, y: 6, width: 120, height: 52 }), mirror({ x: 663, y: 307, width: 50, height: 50 }), mirror({ x: 747, y: 293, width: 78, height: 78 })];
  const cell = (x: number, y: number, side = 1): Box => ({ x, y, width: side, height: side });
  const seen = (eye: Eye, { x, y, width, height }: Box) => {
    const unit = cellSize * eye.scale, left = eye.x + x * unit, top = eye.y + y * unit, right = left + width * unit, bottom = top + height * unit;
    return left >= 0 && top >= 0 && right <= frame.width && bottom <= frame.height
      && panels.every(p => right <= p.x || left >= p.x + p.width || bottom <= p.y || top >= p.y + p.height);
  };
  const from: Eye = { x: 0, y: 0, scale: 844 / 14 / cellSize }, near = cell(6, 3), under = cell(7, 5);

  it('uncovers a target under it and keeps the others in sight', () => {
    expect(seen(from, under)).toBe(false);
    const eye = cleared(from, [near, under], panels, board, frame, edges);
    expect([seen(eye, near), seen(eye, under), eye.scale]).toEqual([true, true, from.scale]);
    expect(Math.hypot(eye.x, eye.y), 'no further than needed').toBeLessThan(2 * cellSize);
    // Taken once more, the same aim finds everybody in sight.
    expect(cleared(eye, [near, under], panels, board, frame, edges)).toBe(eye);
  });
  it('leaves the map alone while everybody is in sight', () => {
    expect(cleared(from, [near, cell(8, 2)], panels, board, frame, edges)).toBe(from);
    expect(cleared(from, [], panels, board, frame, edges)).toBe(from);
  });
  it('shows the first one when there is no room for all', () => {
    const close: Eye = { x: 0, y: -400, scale: 2 }, first = cell(6, 8), eye = cleared(close, [first, cell(6, 1), cell(6, 0)], panels, board, frame, edges);
    expect([seen(close, first), seen(eye, first), seen(eye, cell(6, 1))]).toEqual([false, true, false]);
  });
  it('goes away until all the chosen ones are in sight, and no further than a cell for a finger', () => {
    const rays = [cell(5, 6), cell(6, 3, 2), cell(8, 1)], least = 34 / cellSize, eye = cleared(from, rays, panels, board, frame, edges, least);
    expect(rays.every(ray => seen(eye, ray))).toBe(true);
    expect(eye.scale).toBeLessThan(from.scale);
    expect(eye.scale).toBeGreaterThanOrEqual(least);
    expect(cleared(from, [near, under], panels, board, frame, edges, least).scale, 'there was room without it').toBe(from.scale);
  });
  it('brings out any cell of the map, those under the queue and in the last row too', () => {
    for (let x = 0; x < board.cols; x++) for (let y = 0; y < board.rows; y++) {
      const eye = cleared(from, [cell(x, y)], panels, board, frame, edges);
      expect(seen(eye, cell(x, y)) || eye === from, `${x}, ${y}`).toBe(true);
    }
  });
  it('puts a giant with no room between the panels into the middle', () => {
    const giant = cell(5, 4, 4), close: Eye = { x: 0, y: 0, scale: 2 };
    expect(cleared(close, [giant], panels, board, frame, edges)).toEqual(placed({ x: 7, y: 6 }, 2, board, frame, edges));
  });
});
