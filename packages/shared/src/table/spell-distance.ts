import { gap } from '@garizs/dnd-core/geometry/grid';
import { liftOf } from '@garizs/dnd-core/influence';
import { spaceOf } from './footprint.ts';
import type { Cell, Token } from './protocol.ts';

const height = ({ id, effects }: Token) => effects?.some(e => e.mods?.some(mod => 'lifted' in mod)) ? liftOf(effects, id) : 0;
// Test a candidate position without cloning the moving token.
export function distanceToTargetAt(caster: Token, at: Cell, target: Token, alternating: boolean) {
  // PHB RU, с. 192, 234. Whoever hangs in the air is that much further, straight up.
  return Math.max(gap(spaceOf(caster, at), spaceOf(target), alternating), Math.abs(height(caster) - height(target)));
}

// PHB 2014 pp. 192, 202. Range to a creature uses its nearest occupied
// square. Adjacent creatures are one square apart even along a shared edge.
export function distanceToTarget(caster: Token, target: Token, alternating = false): number {
  return distanceToTargetAt(caster, caster, target, alternating);
}

