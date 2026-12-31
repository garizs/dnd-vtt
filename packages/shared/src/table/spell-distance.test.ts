import { gapToPoint } from '@garizs/dnd-core/geometry/grid';
import { expect, it } from 'vitest';
import { distance } from './distance.ts';
import { footprint, spaceOf, type Figure } from './footprint.ts';
import { colors, type Token } from './protocol.ts';
import { distanceToTarget } from './spell-distance.ts';

const cell = (x: number, y: number) => ({ x, y });
const distanceToOrigin = (caster: Token, origin: { x: number; y: number }, alternating = false) => gapToPoint(spaceOf(caster), origin, alternating);
const piece = (x: number, y: number, size?: Figure['size'], space?: number): Token => ({
  x, y, id: `${x}:${y}:${size}`, kind: 'hero', name: 'Лия', color: colors[0], portrait: null,
  figure: size && { size, space, facing: 0, side: 'party' },
});

// PHB 2014 pp. 191–192, 202. Occupied squares and grid intersections
// are different targets even at the same pair of coordinates.
it('distinguishes adjacent targets, a shared Tiny square and an origin on a shared edge', () => {
  const caster = piece(2, 2, 'large');
  expect(distanceToTarget(caster, caster)).toBe(0);
  expect(distanceToTarget(caster, piece(4, 3))).toBe(5);
  expect(distanceToTarget(caster, piece(4, 4, 'small'))).toBe(5);
  expect(distanceToOrigin(caster, cell(4, 3))).toBe(0);
  expect(distanceToOrigin(caster, cell(4, 4))).toBe(0);
  const tiny = piece(1, 1, 'tiny');
  expect(distanceToTarget(tiny, { ...tiny, id: 'another' })).toBe(0);
  expect(distanceToTarget(tiny, piece(2, 1, 'tiny'))).toBe(5);
  expect(distanceToOrigin(tiny, cell(2, 2))).toBe(0);
});

// PHB 2014 p. 192 / DMG 2014 pp. 251–252. Measure afresh for each
// spell. Two diagonals measure 10 or 15, including after an odd step.
it('measures from both nearest occupied squares independently of movement parity', () => {
  const caster = { ...piece(1, 1, 'large'), movement: { speed: 30, spent: 5, odd: true } };
  const target = piece(4, 4, 'huge');
  expect(distanceToTarget(caster, target)).toBe(10);
  expect(distanceToTarget(target, caster, true)).toBe(15);
  expect(distanceToTarget(caster, target, true)).toBe(15);
  expect(distanceToOrigin(caster, cell(5, 5))).toBe(10);
  expect(distanceToOrigin(caster, cell(5, 5), true)).toBe(15);
  expect(distanceToOrigin(caster, cell(4, 4), true)).toBe(5);
});

// DMG 2014 p. 250 + table convention. The nearest corner may belong to
// a middle square of a large figure, including along the outer map edge.
it('includes every corner of an eight-square footprint and the outermost grid crossing', () => {
  const caster = piece(192, 192, 'gargantuan', 8);
  for (let x = 192; x <= 200; x++) for (let y = 192; y <= 200; y++) {
    expect(distanceToOrigin(caster, cell(x, y), true)).toBe(0);
  }
  expect(distanceToOrigin(caster, cell(191, 196))).toBe(5);
  expect(distanceToOrigin(caster, cell(190, 190), true)).toBe(15);
  const start = piece(0, 0);
  expect(distanceToTarget(start, piece(199, 199))).toBe(995);
  expect(distanceToTarget(start, piece(199, 199), true)).toBe(1490);
  expect(distanceToOrigin(start, cell(200, 200), true)).toBe(1490);
});

it('agrees with enumerating all occupied squares and their corners in both diagonal modes', () => {
  const sizes = ['tiny', 'small', 'medium', 'large', 'huge', 'gargantuan'] as const;
  const offsets = [[-6, -7], [6, -5], [-7, 5], [8, 9], [0, 8], [-5, 0], [1, -1], [0, 0]] as const;
  for (const alternating of [false, true]) for (const size of sizes) {
    const caster = piece(10, 10, size);
    const squares = footprint(caster);
    const corners = squares.flatMap(({ x, y }) => [cell(x, y), cell(x + 1, y), cell(x, y + 1), cell(x + 1, y + 1)]);
    for (const [dx, dy] of offsets) {
      const at = cell(caster.x + dx, caster.y + dy);
      const nearest = Math.min(...corners.map(c => distance([c, at], alternating)));
      expect(distanceToOrigin(caster, at, alternating)).toBe(nearest);
      for (const other of sizes) {
        const target = piece(at.x, at.y, other);
        const cells = footprint(target);
        const pairs = squares.flatMap(a => cells.map(b => distance([a, b], alternating)));
        expect(distanceToTarget(caster, target, alternating)).toBe(Math.min(...pairs));
      }
    }
  }
});
