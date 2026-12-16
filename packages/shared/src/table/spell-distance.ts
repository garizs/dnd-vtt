import { distance } from './distance.ts';
import { span } from './footprint.ts';
import type { Cell, Token } from './protocol.ts';

const zero = { x: 0, y: 0 };

// PHB 2014 pp. 191–192 / DMG 2014 pp. 251–252. The nearest pair
// minimizes both axis gaps under either diagonal rule. Compare the square
// from at to at + extent with the inclusive bounds of the other space.
export function distanceToBounds(at: Cell, extent: number, first: Cell, last: Cell, alternating: boolean) {
  const x = Math.max(0, at.x - last.x, first.x - at.x - extent);
  const y = Math.max(0, at.y - last.y, first.y - at.y - extent);
  return distance([zero, { x, y }], alternating);
}

// Test a candidate position without cloning the moving token.
export function distanceToTargetAt(caster: Token, at: Cell, target: Token, alternating: boolean) {
  const a = span(caster) - 1, b = span(target) - 1;
  if (!a && !b) return distance([target, at], alternating);
  return distanceToBounds(at, a, target, { x: target.x + b, y: target.y + b }, alternating);
}

// PHB 2014 pp. 192, 202. Range to a creature uses its nearest occupied
// square. Adjacent creatures are one square apart even along a shared edge.
export function distanceToTarget(caster: Token, target: Token, alternating = false): number {
  return distanceToTargetAt(caster, caster, target, alternating);
}

// PHB 2014 pp. 202, 204–205 / DMG 2014 p. 250. The point of origin is a
// grid intersection. By table agreement measure from the nearest corner
// of any occupied square, so all intersections on or inside the caster cost 0.
export function distanceToOrigin(caster: Token, origin: Cell, alternating = false): number {
  return distanceToBounds(caster, span(caster), origin, origin, alternating);
}
