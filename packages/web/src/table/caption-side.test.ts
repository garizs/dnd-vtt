import { expect, it } from 'vitest';
import { arcReach, phoneEdges } from './battle-camera.ts';
import { captionSide } from './caption-side.ts';

// A phone of 844 points, the arc of actions takes 204 on the right.
const { left, right } = phoneEdges.right, from = left, to = 844 - right;

it('turns the caption of a line away from the tiles only when it does not fit', () => {
  expect(captionSide(457, from, to, 150, false)).toEqual({ back: false, shift: 0, room: 183 });
  expect(captionSide(457, from, to, 280, false)).toEqual({ back: true, shift: 0, room: 393 });
  // It fits nowhere: the roomier side, the name is cut there.
  expect(captionSide(300, from, to, 500, true)).toEqual({ back: false, shift: 0, room: 340 });
});

it('knows that the arc of actions comes out further by the lower rows', () => {
  // The strips of the caption at the heights 111–137 and 249–275 of a phone of 390 points.
  expect(arcReach(390 - 137, 390 - 111)).toBeLessThan(right);
  expect(Math.round(arcReach(390 - 275, 390 - 249))).toBe(268);
  expect(arcReach(300, 330)).toBe(0);
});

it('brings the caption out when the end of the line lies under the tiles', () => {
  expect(captionSide(700, from, to, 280, false)).toEqual({ back: true, shift: -60, room: 576 });
  expect(captionSide(20, from, to, 280, true)).toEqual({ back: false, shift: 44, room: 576 });
});
