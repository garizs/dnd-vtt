import { expect, it } from 'vitest';
import { tvCamera, type Box, type Cover, type Frame } from './tv-camera.ts';

const tv: Frame = { width: 1920, height: 1080 };
const at = (x: number, y: number, width = 1): Box => ({ x, y, width });
/** Where the camera puts each figure, in points of the frame. */
const queue: Cover = { from: .3, to: .7, depth: .16 }, name: Cover = { from: .02, to: .3, depth: .15 }, dice: Cover = { from: .25, to: .75, depth: .3 };
function look(cols: number, rows: number, visible: Box[], focus: Box[], turn?: Box, rolling?: boolean) {
  const cell = Math.min(tv.width / cols, tv.height / rows);
  const camera = tvCamera({ cols, rows, cell, frame: tv, visible, focus, stay: turn && [turn], top: queue, bottom: focus.length || rolling ? dice : name });
  const unit = cell * camera.zoom, left = tv.width / 2 - camera.x * cols * unit, top = tv.height / 2 - camera.y * rows * unit;
  return { ...camera, place: (box: Box) => ({ left: left + box.x * unit, top: top + box.y * unit, right: left + (box.x + box.width) * unit, bottom: top + (box.y + box.width) * unit }) };
}
function inFrame({ left, top, right, bottom }: ReturnType<ReturnType<typeof look>['place']>) {
  for (const n of [left, top]) expect(n).toBeGreaterThanOrEqual(-1e-6);
  expect(right).toBeLessThanOrEqual(tv.width + 1e-6);
  expect(bottom).toBeLessThanOrEqual(tv.height + 1e-6);
}

it.each([['4:3', 24, 18], ['vertical', 14, 30], ['wide', 40, 16]])('keeps everybody in the frame and those who act between the panels: %s', (_, cols, rows) => {
  const corners = [at(0, 0), at(cols - 1, 0), at(0, rows - 1), at(cols - 2, rows - 2, 2)];
  // Between the actions it steps back only for those who stand under the queue or under the name.
  const idle = look(cols, rows, corners, []);
  expect(idle.zoom).toBeCloseTo(cols === 40 ? 1 : cols === 24 ? .85 : .84);
  corners.forEach(box => inFrame(idle.place(box)));
  for (const focus of [corners.slice(2), corners.slice(0, 2), corners.slice(0, 1), [corners[0]!, corners[3]!]]) {
    const { place } = look(cols, rows, corners, focus);
    corners.forEach(box => inFrame(place(box)));
    for (const box of focus.map(place)) {
      expect(box.top).toBeGreaterThanOrEqual(tv.height * .16 - 1e-6);
      expect(box.bottom).toBeLessThanOrEqual(tv.height * .7 + 1e-6);
    }
  }
});

it('comes 1.14 times closer to those who stand together', () => {
  const pair = [at(11, 8), at(12, 8)], camera = look(24, 18, [...pair, at(9, 10)], pair);
  expect(camera.zoom).toBeCloseTo(1.14);
  expect(camera.place(pair[0]!).right).toBeCloseTo(tv.width / 2);
});

it.each<[string, number, number, Box, Box[], number]>([
  ['the upper row', 16, 9, at(4, 0), [at(9, 4)], 1], ['the lower row', 16, 9, at(4, 8), [at(9, 4)], 1],
  ['the upper row, enemies in the lower one', 16, 9, at(4, 0), [at(0, 8), at(15, 8)], .69], ['a huge one below', 24, 18, at(4, 14, 4), [at(23, 0)], .85],
])('moves the map only as far as whoever has the turn is covered: %s', (_, cols, rows, turn, others, zoom) => {
  const camera = look(cols, rows, [turn, ...others], [], turn), box = camera.place(turn);
  expect(camera.zoom).toBeCloseTo(zoom);
  [turn, ...others].forEach(one => inFrame(camera.place(one)));
  // Nobody is left under the name.
  for (const { left, bottom } of [turn, ...others].map(camera.place)) if (left < tv.width * .3) expect(bottom).toBeLessThanOrEqual(tv.height * .85 + 1);
  if (turn.y === 0) expect(box.top).toBeCloseTo(tv.height * .16);
  else expect(box.bottom).toBeCloseTo(tv.height * .85);
});

it('does not move the map for whoever is seen anyway', () => {
  const corners = [at(0, 0), at(15, 8)];
  for (const turn of [at(0, 2), at(8, 4), at(15, 6)]) expect(look(16, 9, [turn, ...corners], [], turn)).toMatchObject({ x: .5, y: .5, zoom: 1 });
  // The panel with dice is taller than the name.
  const turn = at(8, 6), { place } = look(16, 9, [turn], [], turn, true);
  expect(place(turn).bottom).toBeCloseTo(tv.height * .7);
});

it('leaves the camera of the GM where it is, within the map', () => {
  const cell = 60, saved = { x: .1, y: .5, zoom: 2 };
  const camera = tvCamera({ cols: 24, rows: 18, cell, frame: tv, visible: [at(20, 2)], focus: [], stay: [at(20, 0)], top: queue, bottom: name, saved });
  expect(camera).toEqual({ x: 1 / 3, y: .5, zoom: 2 });
});

it('keeps those who act out from under the panels with the camera of the GM too, at its own scale', () => {
  const cell = 60, unit = cell * 2, saved = { x: .5, y: .5, zoom: 2 };
  const top = (box: Box, focus = [box]) => {
    const { y, zoom } = tvCamera({ cols: 24, rows: 18, cell, frame: tv, visible: focus, focus, top: queue, bottom: dice, saved });
    expect(zoom).toBe(2);
    return tv.height / 2 - y * 18 * unit + box.y * unit;
  };
  expect(top(at(12, 9))).toBeCloseTo(540);
  expect(top(at(12, 12))).toBeCloseTo(tv.height * .7 - unit);
  expect(top(at(12, 4))).toBeGreaterThanOrEqual(tv.height * .16 - 1e-6);
  // Whom the GM has left outside, the camera does not look for.
  expect(top(at(12, 9), [at(12, 17)])).toBeCloseTo(540);
});

it('leaves nobody under the queue while another one has the turn, and does not move for those beside it', () => {
  const turn = at(8, 5), under = look(16, 9, [turn, at(7, 0), at(3, 8)], [], turn), box = under.place(at(7, 0));
  expect(box.top).toBeCloseTo(tv.height * .16);
  expect(look(16, 9, [turn, at(0, 0), at(15, 0)], [], turn)).toMatchObject({ x: .5, y: .5, zoom: 1 });
  // Nobody has the turn: the mob is hidden.
  expect(look(16, 9, [at(7, 0)], []).place(at(7, 0)).top).toBeCloseTo(tv.height * .16);
  // Whoever has nothing to do with the action comes out from under the panel as long as the map stays large.
  const act = [at(7, 4), at(8, 4)], quiet = look(16, 9, [...act, at(8, 7)], act);
  expect(quiet.place(at(8, 7)).bottom).toBeLessThanOrEqual(tv.height * .7 + 1e-6);
  expect(quiet.zoom).toBeGreaterThanOrEqual(.8);
});
